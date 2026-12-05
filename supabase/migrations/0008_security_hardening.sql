-- ==============================================================================
-- Phase 7: Security Hardening, Financial Reconciliation & RLS Posture Audit
-- Forward-compatible migration (does NOT modify committed 0001-0007 files):
--   1. Hardens Phase 6 SECURITY DEFINER automation RPCs against cross-tenant IDOR
--      & disabled-module bypass (`enqueue_auto_recall_for_visit`,
--      `enqueue_smart_review_for_invoice`, `mark_review_invite_dispatched`).
--   2. Reconciles `patient_packages` automatically inside `issue_credit_note`
--      (cancels active packages tied to refunded invoice_id + logs count).
--   3. Adds `clinic_security_policies` (idle timeout 5..30 min default 10, MFA flag)
--      with strict RLS + FORCE RLS + REVOKE ALL FROM anon.
--   4. Adds `public.audit_rls_posture()` diagnostic function (super_admin/service_role only).
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Harden Phase 6 Cross-Module Automation RPCs (Audit Check A)
-- ------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enqueue_auto_recall_for_visit(
  target_clinic_id uuid,
  target_patient_id uuid,
  target_doctor_id uuid DEFAULT NULL,
  target_appointment_id uuid DEFAULT NULL,
  target_invoice_id uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clinic_name text;
  v_patient_name text;
  v_doctor_name text;
  v_rule RECORD;
  v_msg text;
  v_count integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN 0;
  END IF;

  IF NOT (
    public.auth_is_super_admin()
    OR public.auth_has_clinic_role(
      target_clinic_id,
      ARRAY['clinic_owner', 'doctor', 'receptionist']
    )
  ) THEN
    RETURN 0;
  END IF;

  IF public.is_clinic_module_enabled(target_clinic_id, 'auto_recall') IS DISTINCT FROM true THEN
    RETURN 0;
  END IF;

  SELECT name INTO v_clinic_name FROM public.clinics WHERE id = target_clinic_id;
  SELECT full_name INTO v_patient_name
  FROM public.patients
  WHERE id = target_patient_id AND clinic_id = target_clinic_id;

  IF v_clinic_name IS NULL OR v_patient_name IS NULL THEN
    RETURN 0;
  END IF;

  -- Strict cross-tenant ownership verification for optional source references (anti-IDOR)
  IF target_appointment_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.appointments
      WHERE id = target_appointment_id
        AND clinic_id = target_clinic_id
        AND patient_id = target_patient_id
    ) THEN
      RETURN 0;
    END IF;
  END IF;

  IF target_invoice_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.invoices
      WHERE id = target_invoice_id
        AND clinic_id = target_clinic_id
        AND patient_id = target_patient_id
    ) THEN
      RETURN 0;
    END IF;
  END IF;

  IF target_doctor_id IS NOT NULL THEN
    SELECT full_name INTO v_doctor_name
    FROM public.doctors
    WHERE id = target_doctor_id AND clinic_id = target_clinic_id;

    IF v_doctor_name IS NULL THEN
      RETURN 0;
    END IF;
  END IF;

  FOR v_rule IN
    SELECT id, recall_type, delay_days, message_template_ar
    FROM public.clinic_recall_rules
    WHERE clinic_id = target_clinic_id
      AND is_active = true
  LOOP
    v_msg := replace(
      replace(
        replace(v_rule.message_template_ar, '{{patient_name}}', v_patient_name),
        '{{clinic_name}}',
        v_clinic_name
      ),
      '{{doctor_name}}',
      COALESCE(v_doctor_name, 'الفريق الطبي')
    );

    BEGIN
      INSERT INTO public.recall_tasks (
        clinic_id,
        patient_id,
        doctor_id,
        rule_id,
        source_appointment_id,
        source_invoice_id,
        recall_type,
        due_at,
        status,
        message_body,
        created_by
      ) VALUES (
        target_clinic_id,
        target_patient_id,
        target_doctor_id,
        v_rule.id,
        target_appointment_id,
        target_invoice_id,
        v_rule.recall_type,
        now() + make_interval(days => v_rule.delay_days),
        'pending',
        v_msg,
        v_uid
      );
      v_count := v_count + 1;
    EXCEPTION
      WHEN unique_violation THEN
        NULL;
    END;
  END LOOP;

  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.enqueue_smart_review_for_invoice(
  target_clinic_id uuid,
  target_patient_id uuid,
  target_doctor_id uuid DEFAULT NULL,
  target_invoice_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_settings RECORD;
  v_clinic_name text;
  v_patient_phone text;
  v_doctor_name text;
  v_invite RECORD;
BEGIN
  IF v_uid IS NULL OR target_invoice_id IS NULL THEN
    RETURN jsonb_build_object('created', false);
  END IF;

  IF NOT (
    public.auth_is_super_admin()
    OR public.auth_has_clinic_role(
      target_clinic_id,
      ARRAY['clinic_owner', 'receptionist']
    )
  ) THEN
    RETURN jsonb_build_object('created', false);
  END IF;

  IF public.is_clinic_module_enabled(target_clinic_id, 'smart_reviews') IS DISTINCT FROM true THEN
    RETURN jsonb_build_object('created', false);
  END IF;

  -- Strict cross-tenant paid-invoice ownership check (anti-IDOR)
  IF NOT EXISTS (
    SELECT 1
    FROM public.invoices
    WHERE id = target_invoice_id
      AND clinic_id = target_clinic_id
      AND patient_id = target_patient_id
      AND invoice_type = 'tax_invoice'
      AND status = 'paid'
  ) THEN
    RETURN jsonb_build_object('created', false);
  END IF;

  SELECT auto_send_after_paid_invoice, is_active
  INTO v_settings
  FROM public.clinic_review_settings
  WHERE clinic_id = target_clinic_id;

  IF FOUND AND (
    v_settings.is_active IS DISTINCT FROM true
    OR v_settings.auto_send_after_paid_invoice IS DISTINCT FROM true
  ) THEN
    RETURN jsonb_build_object('created', false);
  END IF;

  SELECT name INTO v_clinic_name FROM public.clinics WHERE id = target_clinic_id;
  SELECT phone INTO v_patient_phone
  FROM public.patients
  WHERE id = target_patient_id AND clinic_id = target_clinic_id;

  IF v_clinic_name IS NULL OR v_patient_phone IS NULL THEN
    RETURN jsonb_build_object('created', false);
  END IF;

  IF target_doctor_id IS NOT NULL THEN
    SELECT full_name INTO v_doctor_name
    FROM public.doctors
    WHERE id = target_doctor_id AND clinic_id = target_clinic_id;

    IF v_doctor_name IS NULL THEN
      RETURN jsonb_build_object('created', false);
    END IF;
  END IF;

  BEGIN
    INSERT INTO public.review_invites (
      clinic_id,
      patient_id,
      doctor_id,
      invoice_id,
      source,
      whatsapp_status,
      created_by
    ) VALUES (
      target_clinic_id,
      target_patient_id,
      target_doctor_id,
      target_invoice_id,
      'post_invoice_whatsapp',
      'pending',
      v_uid
    )
    RETURNING id, invite_token INTO v_invite;
  EXCEPTION
    WHEN unique_violation THEN
      RETURN jsonb_build_object('created', false);
  END;

  RETURN jsonb_build_object(
    'created', true,
    'invite_id', v_invite.id,
    'invite_token', v_invite.invite_token,
    'recipient_phone', v_patient_phone,
    'clinic_name', v_clinic_name,
    'doctor_name', COALESCE(v_doctor_name, '')
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_review_invite_dispatched(
  target_clinic_id uuid,
  target_invite_id uuid,
  target_status text,
  target_provider_message_id text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;

  IF NOT (
    public.auth_is_super_admin()
    OR public.auth_has_clinic_role(
      target_clinic_id,
      ARRAY['clinic_owner', 'receptionist']
    )
  ) THEN
    RETURN;
  END IF;

  -- Enforce module enablement gate (Audit Check A fix)
  IF public.is_clinic_module_enabled(target_clinic_id, 'smart_reviews') IS DISTINCT FROM true THEN
    RETURN;
  END IF;

  IF target_status NOT IN ('sent', 'sandbox_logged', 'failed') THEN
    RETURN;
  END IF;

  -- Restrict mutation strictly to matching clinic_id AND pending state (anti-IDOR & anti-replay)
  UPDATE public.review_invites
  SET
    whatsapp_status = target_status,
    provider_message_id = target_provider_message_id,
    sent_at = CASE WHEN target_status = 'failed' THEN NULL ELSE now() END
  WHERE id = target_invite_id
    AND clinic_id = target_clinic_id
    AND whatsapp_status = 'pending';
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_auto_recall_for_visit(uuid, uuid, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enqueue_auto_recall_for_visit(uuid, uuid, uuid, uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.enqueue_smart_review_for_invoice(uuid, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enqueue_smart_review_for_invoice(uuid, uuid, uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.mark_review_invite_dispatched(uuid, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_review_invite_dispatched(uuid, uuid, text, text) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 2. Reconcile Patient Packages on Full Credit-Note Refund (Audit Check B)
-- ------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.issue_credit_note(
  target_clinic_id uuid,
  target_original_invoice_id uuid,
  target_zatca_qr_base64 text,
  target_reason text DEFAULT NULL
)
RETURNS public.invoices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_actor_role text;
  v_orig public.invoices;
  v_year integer := EXTRACT(YEAR FROM (now() AT TIME ZONE 'Asia/Riyadh'))::integer;
  v_seq integer;
  v_cn_number text;
  v_cn public.invoices;
  v_earning RECORD;
  v_cancelled_packages integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF public.is_clinic_module_enabled(target_clinic_id, 'billing_packages') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'billing_packages module is not enabled' USING ERRCODE = '42501';
  END IF;

  IF public.auth_is_super_admin() THEN
    v_actor_role := 'super_admin';
  ELSIF public.auth_has_clinic_role(target_clinic_id, ARRAY['clinic_owner']) THEN
    v_actor_role := 'clinic_owner';
  ELSE
    RAISE EXCEPTION 'Forbidden: only clinic_owner may issue credit notes' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_orig
  FROM public.invoices
  WHERE id = target_original_invoice_id AND clinic_id = target_clinic_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Original invoice not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_orig.invoice_type <> 'tax_invoice' THEN
    RAISE EXCEPTION 'Credit notes can only be issued against a tax_invoice' USING ERRCODE = '22023';
  END IF;

  IF v_orig.status = 'refunded' THEN
    RAISE EXCEPTION 'Invoice has already been refunded' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtext('cn:' || target_clinic_id::text || ':' || v_year::text)
  );

  SELECT COUNT(*)::integer + 1
  INTO v_seq
  FROM public.invoices
  WHERE clinic_id = target_clinic_id
    AND invoice_type = 'credit_note'
    AND EXTRACT(YEAR FROM (issued_at AT TIME ZONE 'Asia/Riyadh'))::integer = v_year;

  v_cn_number := 'CN-' || v_year::text || '-' || lpad(v_seq::text, 4, '0');

  INSERT INTO public.invoices (
    clinic_id,
    invoice_number,
    invoice_type,
    original_invoice_id,
    patient_id,
    doctor_id,
    appointment_id,
    status,
    subtotal_halala,
    discount_halala,
    vat_halala,
    total_halala,
    paid_halala,
    vat_rate,
    zatca_qr_base64,
    notes,
    created_by
  ) VALUES (
    target_clinic_id,
    v_cn_number,
    'credit_note',
    v_orig.id,
    v_orig.patient_id,
    v_orig.doctor_id,
    v_orig.appointment_id,
    'refunded',
    v_orig.subtotal_halala,
    v_orig.discount_halala,
    v_orig.vat_halala,
    v_orig.total_halala,
    0,
    v_orig.vat_rate,
    target_zatca_qr_base64,
    COALESCE(NULLIF(trim(COALESCE(target_reason, '')), ''), 'إشعار دائن / مرتجع فاتورة رقم ' || v_orig.invoice_number),
    v_uid
  )
  RETURNING * INTO v_cn;

  INSERT INTO public.invoice_items (
    clinic_id,
    invoice_id,
    service_id,
    description_ar,
    quantity,
    unit_price_halala,
    vat_rate,
    line_subtotal_halala,
    line_vat_halala,
    line_total_halala
  )
  SELECT
    clinic_id,
    v_cn.id,
    service_id,
    description_ar,
    quantity,
    unit_price_halala,
    vat_rate,
    line_subtotal_halala,
    line_vat_halala,
    line_total_halala
  FROM public.invoice_items
  WHERE invoice_id = v_orig.id;

  UPDATE public.invoices
  SET status = 'refunded'
  WHERE id = v_orig.id;

  -- Reconcile & cancel any active patient_packages provisioned by the refunded invoice
  UPDATE public.patient_packages
  SET status = 'cancelled'
  WHERE clinic_id = target_clinic_id
    AND invoice_id = v_orig.id
    AND status = 'active';
  GET DIAGNOSTICS v_cancelled_packages = ROW_COUNT;

  -- Reverse doctor commission if an earning was accrued for the original invoice
  SELECT * INTO v_earning
  FROM public.doctor_commission_entries
  WHERE invoice_id = v_orig.id
    AND entry_type = 'earning'
  LIMIT 1;

  IF FOUND THEN
    INSERT INTO public.doctor_commission_entries (
      clinic_id,
      doctor_id,
      invoice_id,
      entry_type,
      basis_halala,
      commission_rate,
      commission_halala,
      status
    ) VALUES (
      target_clinic_id,
      v_earning.doctor_id,
      v_cn.id,
      'reversal',
      v_earning.basis_halala,
      v_earning.commission_rate,
      -ABS(v_earning.commission_halala),
      'accrued'
    )
    ON CONFLICT (invoice_id, entry_type) DO NOTHING;
  END IF;

  INSERT INTO public.audit_logs (
    clinic_id,
    actor_user_id,
    actor_role,
    action,
    entity_type,
    entity_id,
    metadata
  ) VALUES (
    target_clinic_id,
    v_uid,
    v_actor_role,
    'billing.credit_note_issued',
    'invoice',
    v_cn.id::text,
    jsonb_build_object(
      'creditNoteNumber', v_cn.invoice_number,
      'originalInvoiceId', v_orig.id,
      'originalInvoiceNumber', v_orig.invoice_number,
      'totalHalala', v_cn.total_halala,
      'cancelled_packages_count', v_cancelled_packages
    )
  );

  RETURN v_cn;
END;
$$;

REVOKE ALL ON FUNCTION public.issue_credit_note(uuid, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.issue_credit_note(uuid, uuid, text, text) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 3. Per-Clinic Security Policies (Idle Timeout & MFA Preference)
-- ------------------------------------------------------------------------------

CREATE TABLE public.clinic_security_policies (
  clinic_id uuid PRIMARY KEY REFERENCES public.clinics(id) ON DELETE CASCADE,
  idle_timeout_minutes integer NOT NULL DEFAULT 10 CHECK (idle_timeout_minutes BETWEEN 5 AND 30),
  require_owner_mfa boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_clinic_security_policies_updated_at
  BEFORE UPDATE ON public.clinic_security_policies
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.clinic_security_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinic_security_policies FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.clinic_security_policies FROM anon;
REVOKE DELETE ON public.clinic_security_policies FROM authenticated;

CREATE POLICY clinic_security_policies_select_members
  ON public.clinic_security_policies
  FOR SELECT
  TO authenticated
  USING (
    public.auth_is_super_admin()
    OR public.auth_has_clinic_role(
      clinic_id,
      ARRAY['clinic_owner', 'doctor', 'receptionist']
    )
  );

CREATE POLICY clinic_security_policies_insert_owner
  ON public.clinic_security_policies
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.auth_is_super_admin()
    OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
  );

CREATE POLICY clinic_security_policies_update_owner
  ON public.clinic_security_policies
  FOR UPDATE
  TO authenticated
  USING (
    public.auth_is_super_admin()
    OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
  )
  WITH CHECK (
    public.auth_is_super_admin()
    OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
  );

-- ------------------------------------------------------------------------------
-- 4. Read-Only RLS Posture Audit Diagnostic Function (super_admin / service_role)
--    Returns any `public.*` table missing ENABLE or FORCE ROW LEVEL SECURITY.
--    Expected production output: 0 rows.
-- ------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.audit_rls_posture()
RETURNS TABLE (
  table_name text,
  rls_enabled boolean,
  rls_forced boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF current_user NOT IN ('service_role', 'postgres', 'supabase_admin')
     AND NOT public.auth_is_super_admin() THEN
    RAISE EXCEPTION 'Forbidden: super_admin or service_role required'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    t.tablename::text AS table_name,
    t.rowsecurity AS rls_enabled,
    c.relforcerowsecurity AS rls_forced
  FROM pg_catalog.pg_tables t
  JOIN pg_catalog.pg_namespace n
    ON n.nspname = t.schemaname
  JOIN pg_catalog.pg_class c
    ON c.relname = t.tablename
    AND c.relnamespace = n.oid
  WHERE t.schemaname = 'public'
    AND (t.rowsecurity IS DISTINCT FROM true OR c.relforcerowsecurity IS DISTINCT FROM true)
  ORDER BY t.tablename;
END;
$$;

REVOKE ALL ON FUNCTION public.audit_rls_posture() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.audit_rls_posture() TO authenticated, service_role;
