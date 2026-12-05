-- ==============================================================================
-- Migration: 0007_auto_recall_and_smart_reviews.sql
-- Purpose:   Phase 6 — Module 5 (`auto_recall`) & Module 6 (`smart_reviews`):
--            Automated Recall Rules & Tasks, Smart Review Settings & NFC/QR
--            Tokens, Review Invites, Immutable Manager Complaint Inbox,
--            Strict Layer-3 Module-Gated RLS, Controlled Automation RPCs,
--            and Zero-PII Public Review Submission RPCs.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Tables
-- ------------------------------------------------------------------------------

CREATE TABLE public.clinic_recall_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  name_ar text NOT NULL CHECK (char_length(trim(name_ar)) BETWEEN 2 AND 140),
  recall_type text NOT NULL CHECK (
    recall_type IN (
      'post_visit_checkin',
      'laser_touchup',
      'routine_recall',
      'dental_cleaning',
      'custom'
    )
  ),
  delay_days integer NOT NULL CHECK (delay_days >= 1 AND delay_days <= 730),
  message_template_ar text NOT NULL CHECK (
    char_length(trim(message_template_ar)) BETWEEN 5 AND 1000
  ),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.recall_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE RESTRICT,
  doctor_id uuid REFERENCES public.doctors(id) ON DELETE SET NULL,
  rule_id uuid REFERENCES public.clinic_recall_rules(id) ON DELETE SET NULL,
  source_appointment_id uuid REFERENCES public.appointments(id) ON DELETE SET NULL,
  source_invoice_id uuid REFERENCES public.invoices(id) ON DELETE SET NULL,
  recall_type text NOT NULL CHECK (
    recall_type IN (
      'post_visit_checkin',
      'laser_touchup',
      'routine_recall',
      'dental_cleaning',
      'custom'
    )
  ),
  due_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (
    status IN (
      'pending',
      'sent',
      'sandbox_logged',
      'booked_followup',
      'dismissed',
      'failed'
    )
  ),
  message_body text NOT NULL CHECK (char_length(trim(message_body)) > 0),
  provider_message_id text,
  sent_at timestamptz,
  error_message text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.clinic_review_settings (
  clinic_id uuid PRIMARY KEY REFERENCES public.clinics(id) ON DELETE CASCADE,
  google_review_url text CHECK (
    google_review_url IS NULL
    OR google_review_url ~ '^https://[A-Za-z0-9.\-/_?=&%+:#~@!]+$'
  ),
  positive_threshold integer NOT NULL DEFAULT 4 CHECK (
    positive_threshold >= 4 AND positive_threshold <= 5
  ),
  welcome_message_ar text NOT NULL DEFAULT 'رأيك يهمنا! كيف كانت تجربتك معنا اليوم؟' CHECK (
    char_length(trim(welcome_message_ar)) BETWEEN 5 AND 300
  ),
  auto_send_after_paid_invoice boolean NOT NULL DEFAULT true,
  nfc_qr_token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  is_active boolean NOT NULL DEFAULT true,
  rotated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.review_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  patient_id uuid REFERENCES public.patients(id) ON DELETE SET NULL,
  doctor_id uuid REFERENCES public.doctors(id) ON DELETE SET NULL,
  invoice_id uuid REFERENCES public.invoices(id) ON DELETE SET NULL,
  appointment_id uuid REFERENCES public.appointments(id) ON DELETE SET NULL,
  source text NOT NULL CHECK (
    source IN ('post_invoice_whatsapp', 'manual_whatsapp', 'nfc_qr_stand')
  ),
  invite_token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  whatsapp_status text NOT NULL DEFAULT 'not_applicable' CHECK (
    whatsapp_status IN (
      'not_applicable',
      'pending',
      'sent',
      'sandbox_logged',
      'failed'
    )
  ),
  provider_message_id text,
  sent_at timestamptz,
  responded_at timestamptz,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.review_responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  invite_id uuid REFERENCES public.review_invites(id) ON DELETE SET NULL,
  patient_id uuid REFERENCES public.patients(id) ON DELETE SET NULL,
  doctor_id uuid REFERENCES public.doctors(id) ON DELETE SET NULL,
  source text NOT NULL CHECK (
    source IN ('post_invoice_whatsapp', 'manual_whatsapp', 'nfc_qr_stand')
  ),
  rating integer NOT NULL CHECK (rating >= 1 AND rating <= 5),
  routed_to text NOT NULL CHECK (routed_to IN ('google_maps', 'internal_inbox')),
  comment text,
  contact_phone_optional text,
  resolution_status text NOT NULL DEFAULT 'not_required' CHECK (
    resolution_status IN ('not_required', 'open', 'in_progress', 'resolved')
  ),
  manager_notes text,
  resolved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------------------------
-- 2. Indexes & Deduplication Partial Unique Indexes
-- ------------------------------------------------------------------------------

CREATE INDEX idx_recall_rules_clinic_active
  ON public.clinic_recall_rules (clinic_id, is_active);

CREATE UNIQUE INDEX idx_recall_tasks_unique_appt_rule
  ON public.recall_tasks (clinic_id, source_appointment_id, rule_id)
  WHERE source_appointment_id IS NOT NULL AND rule_id IS NOT NULL;

CREATE UNIQUE INDEX idx_recall_tasks_unique_invoice_rule
  ON public.recall_tasks (clinic_id, source_invoice_id, rule_id)
  WHERE source_invoice_id IS NOT NULL AND rule_id IS NOT NULL;

CREATE INDEX idx_recall_tasks_clinic_status_due
  ON public.recall_tasks (clinic_id, status, due_at);

CREATE INDEX idx_recall_tasks_clinic_patient
  ON public.recall_tasks (clinic_id, patient_id, due_at DESC);

CREATE UNIQUE INDEX idx_review_invites_unique_post_invoice
  ON public.review_invites (clinic_id, invoice_id)
  WHERE invoice_id IS NOT NULL AND source = 'post_invoice_whatsapp';

CREATE INDEX idx_review_invites_clinic_created
  ON public.review_invites (clinic_id, created_at DESC);

CREATE INDEX idx_review_responses_clinic_created
  ON public.review_responses (clinic_id, created_at DESC);

CREATE INDEX idx_review_responses_clinic_inbox
  ON public.review_responses (clinic_id, routed_to, resolution_status, created_at DESC);

-- ------------------------------------------------------------------------------
-- 3. Timestamp, Cross-Tenant Integrity & Anti-Tampering Triggers
-- ------------------------------------------------------------------------------

CREATE TRIGGER trg_clinic_recall_rules_updated_at
  BEFORE UPDATE ON public.clinic_recall_rules
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_recall_tasks_updated_at
  BEFORE UPDATE ON public.recall_tasks
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_clinic_review_settings_updated_at
  BEFORE UPDATE ON public.clinic_review_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_review_responses_updated_at
  BEFORE UPDATE ON public.review_responses
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.enforce_recall_task_tenant_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_clinic uuid;
BEGIN
  SELECT clinic_id INTO v_clinic FROM public.patients WHERE id = NEW.patient_id;
  IF v_clinic IS NULL OR v_clinic <> NEW.clinic_id THEN
    RAISE EXCEPTION 'Cross-tenant recall task patient reference denied' USING ERRCODE = '42501';
  END IF;

  IF NEW.doctor_id IS NOT NULL THEN
    SELECT clinic_id INTO v_clinic FROM public.doctors WHERE id = NEW.doctor_id;
    IF v_clinic IS NULL OR v_clinic <> NEW.clinic_id THEN
      RAISE EXCEPTION 'Cross-tenant recall task doctor reference denied' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.rule_id IS NOT NULL THEN
    SELECT clinic_id INTO v_clinic FROM public.clinic_recall_rules WHERE id = NEW.rule_id;
    IF v_clinic IS NULL OR v_clinic <> NEW.clinic_id THEN
      RAISE EXCEPTION 'Cross-tenant recall task rule reference denied' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.source_appointment_id IS NOT NULL THEN
    SELECT clinic_id INTO v_clinic FROM public.appointments WHERE id = NEW.source_appointment_id;
    IF v_clinic IS NULL OR v_clinic <> NEW.clinic_id THEN
      RAISE EXCEPTION 'Cross-tenant recall task appointment reference denied' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.source_invoice_id IS NOT NULL THEN
    SELECT clinic_id INTO v_clinic FROM public.invoices WHERE id = NEW.source_invoice_id;
    IF v_clinic IS NULL OR v_clinic <> NEW.clinic_id THEN
      RAISE EXCEPTION 'Cross-tenant recall task invoice reference denied' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_recall_tasks_tenant_integrity
  BEFORE INSERT OR UPDATE ON public.recall_tasks
  FOR EACH ROW EXECUTE FUNCTION public.enforce_recall_task_tenant_integrity();

CREATE OR REPLACE FUNCTION public.enforce_review_invite_tenant_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_clinic uuid;
BEGIN
  IF NEW.patient_id IS NOT NULL THEN
    SELECT clinic_id INTO v_clinic FROM public.patients WHERE id = NEW.patient_id;
    IF v_clinic IS NULL OR v_clinic <> NEW.clinic_id THEN
      RAISE EXCEPTION 'Cross-tenant review invite patient reference denied' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.doctor_id IS NOT NULL THEN
    SELECT clinic_id INTO v_clinic FROM public.doctors WHERE id = NEW.doctor_id;
    IF v_clinic IS NULL OR v_clinic <> NEW.clinic_id THEN
      RAISE EXCEPTION 'Cross-tenant review invite doctor reference denied' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.invoice_id IS NOT NULL THEN
    SELECT clinic_id INTO v_clinic FROM public.invoices WHERE id = NEW.invoice_id;
    IF v_clinic IS NULL OR v_clinic <> NEW.clinic_id THEN
      RAISE EXCEPTION 'Cross-tenant review invite invoice reference denied' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.appointment_id IS NOT NULL THEN
    SELECT clinic_id INTO v_clinic FROM public.appointments WHERE id = NEW.appointment_id;
    IF v_clinic IS NULL OR v_clinic <> NEW.clinic_id THEN
      RAISE EXCEPTION 'Cross-tenant review invite appointment reference denied' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_review_invites_tenant_integrity
  BEFORE INSERT OR UPDATE ON public.review_invites
  FOR EACH ROW EXECUTE FUNCTION public.enforce_review_invite_tenant_integrity();

-- Anti-Tampering Feedback Trigger:
-- Forbids DELETE for all non-service roles and forbids altering rating, comment,
-- routed_to, contact_phone_optional, source, invite_id, patient_id, or doctor_id.
-- ONLY resolution_status, manager_notes, resolved_by, and resolved_at may be updated.
CREATE OR REPLACE FUNCTION public.enforce_review_responses_immutable_core()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_user NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
      RAISE EXCEPTION 'Patient feedback records cannot be deleted'
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.clinic_id IS DISTINCT FROM OLD.clinic_id
       OR NEW.invite_id IS DISTINCT FROM OLD.invite_id
       OR NEW.patient_id IS DISTINCT FROM OLD.patient_id
       OR NEW.doctor_id IS DISTINCT FROM OLD.doctor_id
       OR NEW.source IS DISTINCT FROM OLD.source
       OR NEW.rating IS DISTINCT FROM OLD.rating
       OR NEW.routed_to IS DISTINCT FROM OLD.routed_to
       OR NEW.comment IS DISTINCT FROM OLD.comment
       OR NEW.contact_phone_optional IS DISTINCT FROM OLD.contact_phone_optional THEN
      RAISE EXCEPTION 'Patient review rating and comment are immutable; only manager resolution fields may be updated'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_review_responses_immutable_core
  BEFORE UPDATE OR DELETE ON public.review_responses
  FOR EACH ROW EXECUTE FUNCTION public.enforce_review_responses_immutable_core();

-- ------------------------------------------------------------------------------
-- 4. Table Privileges (Zero anon Access; Zero DELETE on review_responses)
-- ------------------------------------------------------------------------------

REVOKE ALL ON public.clinic_recall_rules FROM anon;
REVOKE ALL ON public.recall_tasks FROM anon;
REVOKE ALL ON public.clinic_review_settings FROM anon;
REVOKE ALL ON public.review_invites FROM anon;
REVOKE ALL ON public.review_responses FROM anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.clinic_recall_rules TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.recall_tasks TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.clinic_review_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.review_invites TO authenticated;

REVOKE DELETE ON public.review_responses FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON public.review_responses TO authenticated;

-- ------------------------------------------------------------------------------
-- 5. Enable & FORCE Row Level Security
-- ------------------------------------------------------------------------------

ALTER TABLE public.clinic_recall_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinic_recall_rules FORCE ROW LEVEL SECURITY;

ALTER TABLE public.recall_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recall_tasks FORCE ROW LEVEL SECURITY;

ALTER TABLE public.clinic_review_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinic_review_settings FORCE ROW LEVEL SECURITY;

ALTER TABLE public.review_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.review_invites FORCE ROW LEVEL SECURITY;

ALTER TABLE public.review_responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.review_responses FORCE ROW LEVEL SECURITY;

-- ------------------------------------------------------------------------------
-- 6. Strict Layer-3 Module-Gated RLS Policies (Aligned with registry.ts)
--    - auto_recall: clinic_owner, receptionist (+ super_admin); rules owner-only
--    - smart_reviews: clinic_owner (+ super_admin) ONLY
-- ------------------------------------------------------------------------------

-- === clinic_recall_rules ===
CREATE POLICY recall_rules_select_scoped
  ON public.clinic_recall_rules
  FOR SELECT
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'auto_recall') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'receptionist'])
    )
  );

CREATE POLICY recall_rules_insert_owner
  ON public.clinic_recall_rules
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'auto_recall') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

CREATE POLICY recall_rules_update_owner
  ON public.clinic_recall_rules
  FOR UPDATE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'auto_recall') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  )
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'auto_recall') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

CREATE POLICY recall_rules_delete_owner
  ON public.clinic_recall_rules
  FOR DELETE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'auto_recall') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

-- === recall_tasks ===
CREATE POLICY recall_tasks_select_scoped
  ON public.recall_tasks
  FOR SELECT
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'auto_recall') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'receptionist'])
    )
  );

CREATE POLICY recall_tasks_insert_scoped
  ON public.recall_tasks
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'auto_recall') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'receptionist'])
    )
  );

CREATE POLICY recall_tasks_update_scoped
  ON public.recall_tasks
  FOR UPDATE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'auto_recall') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'receptionist'])
    )
  )
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'auto_recall') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'receptionist'])
    )
  );

CREATE POLICY recall_tasks_delete_owner
  ON public.recall_tasks
  FOR DELETE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'auto_recall') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

-- === clinic_review_settings (Owner & Super Admin ONLY) ===
CREATE POLICY review_settings_select_owner
  ON public.clinic_review_settings
  FOR SELECT
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'smart_reviews') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

CREATE POLICY review_settings_insert_owner
  ON public.clinic_review_settings
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'smart_reviews') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

CREATE POLICY review_settings_update_owner
  ON public.clinic_review_settings
  FOR UPDATE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'smart_reviews') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  )
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'smart_reviews') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

-- === review_invites (Owner & Super Admin ONLY) ===
CREATE POLICY review_invites_select_owner
  ON public.review_invites
  FOR SELECT
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'smart_reviews') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

CREATE POLICY review_invites_insert_owner
  ON public.review_invites
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'smart_reviews') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

CREATE POLICY review_invites_update_owner
  ON public.review_invites
  FOR UPDATE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'smart_reviews') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  )
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'smart_reviews') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

-- === review_responses (Owner & Super Admin ONLY; NO DELETE policy) ===
CREATE POLICY review_responses_select_owner
  ON public.review_responses
  FOR SELECT
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'smart_reviews') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

CREATE POLICY review_responses_update_owner
  ON public.review_responses
  FOR UPDATE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'smart_reviews') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  )
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'smart_reviews') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

-- ------------------------------------------------------------------------------
-- 7. Controlled Cross-Module Automation RPCs
--    Allows doctors completing appointments or receptionists collecting payments
--    to safely enqueue deduplicated recalls / review invites without granting
--    them direct read/write access to auto_recall or smart_reviews tables.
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

  IF target_doctor_id IS NOT NULL THEN
    SELECT full_name INTO v_doctor_name
    FROM public.doctors
    WHERE id = target_doctor_id AND clinic_id = target_clinic_id;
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
        -- Deduplicated cleanly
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

  SELECT auto_send_after_paid_invoice, is_active
  INTO v_settings
  FROM public.clinic_review_settings
  WHERE clinic_id = target_clinic_id;

  IF FOUND AND (v_settings.is_active IS DISTINCT FROM true OR v_settings.auto_send_after_paid_invoice IS DISTINCT FROM true) THEN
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

  IF target_status NOT IN ('sent', 'sandbox_logged', 'failed') THEN
    RETURN;
  END IF;

  UPDATE public.review_invites
  SET
    whatsapp_status = target_status,
    provider_message_id = target_provider_message_id,
    sent_at = CASE WHEN target_status = 'failed' THEN NULL ELSE now() END
  WHERE id = target_invite_id
    AND clinic_id = target_clinic_id;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_auto_recall_for_visit(uuid, uuid, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enqueue_auto_recall_for_visit(uuid, uuid, uuid, uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.enqueue_smart_review_for_invoice(uuid, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.enqueue_smart_review_for_invoice(uuid, uuid, uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.mark_review_invite_dispatched(uuid, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_review_invite_dispatched(uuid, uuid, text, text) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 8. Zero-PII Public Review RPCs (anon, authenticated)
--    NEVER returns patient name, phone, national ID, or internal UUIDs.
-- ------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_public_review_context(
  target_token uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_invite RECORD;
  v_stand RECORD;
BEGIN
  IF target_token IS NULL THEN
    RETURN NULL;
  END IF;

  -- Check 1: Single-use patient invite token
  SELECT
    ri.responded_at,
    c.name AS clinic_name,
    c.status AS clinic_status,
    d.full_name AS doctor_name,
    COALESCE(rs.welcome_message_ar, 'رأيك يهمنا! كيف كانت تجربتك معنا اليوم؟') AS welcome_message_ar,
    COALESCE(
      cfo.is_enabled,
      (p.default_modules ->> 'smart_reviews')::boolean,
      false
    ) AS module_enabled
  INTO v_invite
  FROM public.review_invites ri
  JOIN public.clinics c ON c.id = ri.clinic_id
  JOIN public.plans p ON p.id = c.plan_id
  LEFT JOIN public.clinic_review_settings rs ON rs.clinic_id = c.id
  LEFT JOIN public.doctors d ON d.id = ri.doctor_id
  LEFT JOIN public.clinic_feature_overrides cfo
    ON cfo.clinic_id = c.id
    AND cfo.module_key = 'smart_reviews'
  WHERE ri.invite_token = target_token
  LIMIT 1;

  IF FOUND THEN
    IF v_invite.clinic_status <> 'active' OR v_invite.module_enabled IS DISTINCT FROM true THEN
      RETURN NULL;
    END IF;
    RETURN jsonb_build_object(
      'mode', 'invite',
      'clinic_name', v_invite.clinic_name,
      'doctor_name', v_invite.doctor_name,
      'welcome_message_ar', v_invite.welcome_message_ar,
      'already_submitted', (v_invite.responded_at IS NOT NULL)
    );
  END IF;

  -- Check 2: Reusable clinic reception NFC / QR stand token
  SELECT
    rs.is_active AS stand_active,
    rs.welcome_message_ar,
    c.name AS clinic_name,
    c.status AS clinic_status,
    COALESCE(
      cfo.is_enabled,
      (p.default_modules ->> 'smart_reviews')::boolean,
      false
    ) AS module_enabled
  INTO v_stand
  FROM public.clinic_review_settings rs
  JOIN public.clinics c ON c.id = rs.clinic_id
  JOIN public.plans p ON p.id = c.plan_id
  LEFT JOIN public.clinic_feature_overrides cfo
    ON cfo.clinic_id = c.id
    AND cfo.module_key = 'smart_reviews'
  WHERE rs.nfc_qr_token = target_token
  LIMIT 1;

  IF FOUND THEN
    IF v_stand.stand_active IS DISTINCT FROM true
       OR v_stand.clinic_status <> 'active'
       OR v_stand.module_enabled IS DISTINCT FROM true THEN
      RETURN NULL;
    END IF;
    RETURN jsonb_build_object(
      'mode', 'stand',
      'clinic_name', v_stand.clinic_name,
      'doctor_name', NULL,
      'welcome_message_ar', v_stand.welcome_message_ar,
      'already_submitted', false
    );
  END IF;

  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_public_review(
  target_token uuid,
  target_rating integer,
  target_comment text DEFAULT NULL,
  target_contact_phone text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_invite RECORD;
  v_stand RECORD;
  v_clinic_id uuid;
  v_invite_id uuid := NULL;
  v_patient_id uuid := NULL;
  v_doctor_id uuid := NULL;
  v_source text;
  v_threshold integer := 4;
  v_google_url text := NULL;
  v_routed_to text;
  v_resolution text;
  v_response_id uuid;
BEGIN
  IF target_token IS NULL OR target_rating IS NULL OR target_rating < 1 OR target_rating > 5 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'INVALID_INPUT',
      'message_ar', 'يرجى اختيار تقييم صحيح من 1 إلى 5 نجوم.'
    );
  END IF;

  -- Check 1: Single-use patient invite token (row-locked)
  SELECT
    ri.id,
    ri.clinic_id,
    ri.patient_id,
    ri.doctor_id,
    ri.source,
    ri.responded_at,
    c.status AS clinic_status,
    COALESCE(rs.positive_threshold, 4) AS positive_threshold,
    rs.google_review_url,
    COALESCE(
      cfo.is_enabled,
      (p.default_modules ->> 'smart_reviews')::boolean,
      false
    ) AS module_enabled
  INTO v_invite
  FROM public.review_invites ri
  JOIN public.clinics c ON c.id = ri.clinic_id
  JOIN public.plans p ON p.id = c.plan_id
  LEFT JOIN public.clinic_review_settings rs ON rs.clinic_id = c.id
  LEFT JOIN public.clinic_feature_overrides cfo
    ON cfo.clinic_id = c.id
    AND cfo.module_key = 'smart_reviews'
  WHERE ri.invite_token = target_token
  FOR UPDATE OF ri;

  IF FOUND THEN
    IF v_invite.clinic_status <> 'active' OR v_invite.module_enabled IS DISTINCT FROM true THEN
      RETURN jsonb_build_object(
        'ok', false,
        'code', 'NOT_FOUND',
        'message_ar', 'رابط التقييم غير متاح حالياً.'
      );
    END IF;

    IF v_invite.responded_at IS NOT NULL THEN
      RETURN jsonb_build_object(
        'ok', false,
        'code', 'ALREADY_SUBMITTED',
        'message_ar', 'تم استلام تقييمك مسبقاً. شكراً لمشاركتك.'
      );
    END IF;

    v_clinic_id := v_invite.clinic_id;
    v_invite_id := v_invite.id;
    v_patient_id := v_invite.patient_id;
    v_doctor_id := v_invite.doctor_id;
    v_source := v_invite.source;
    v_threshold := v_invite.positive_threshold;
    v_google_url := v_invite.google_review_url;
  ELSE
    -- Check 2: Reusable clinic reception NFC/QR stand token
    SELECT
      rs.clinic_id,
      rs.is_active AS stand_active,
      rs.positive_threshold,
      rs.google_review_url,
      c.status AS clinic_status,
      COALESCE(
        cfo.is_enabled,
        (p.default_modules ->> 'smart_reviews')::boolean,
        false
      ) AS module_enabled
    INTO v_stand
    FROM public.clinic_review_settings rs
    JOIN public.clinics c ON c.id = rs.clinic_id
    JOIN public.plans p ON p.id = c.plan_id
    LEFT JOIN public.clinic_feature_overrides cfo
      ON cfo.clinic_id = c.id
      AND cfo.module_key = 'smart_reviews'
    WHERE rs.nfc_qr_token = target_token
    LIMIT 1;

    IF NOT FOUND
       OR v_stand.stand_active IS DISTINCT FROM true
       OR v_stand.clinic_status <> 'active'
       OR v_stand.module_enabled IS DISTINCT FROM true THEN
      RETURN jsonb_build_object(
        'ok', false,
        'code', 'NOT_FOUND',
        'message_ar', 'رابط التقييم غير صالح أو غير مفعّل.'
      );
    END IF;

    v_clinic_id := v_stand.clinic_id;
    v_source := 'nfc_qr_stand';
    v_threshold := v_stand.positive_threshold;
    v_google_url := v_stand.google_review_url;
  END IF;

  IF target_rating >= v_threshold
     AND v_google_url IS NOT NULL
     AND v_google_url ~ '^https://' THEN
    v_routed_to := 'google_maps';
    v_resolution := 'not_required';
  ELSE
    v_routed_to := 'internal_inbox';
    v_resolution := 'open';
    v_google_url := NULL; -- Never expose Google URL when routed to internal inbox
  END IF;

  INSERT INTO public.review_responses (
    clinic_id,
    invite_id,
    patient_id,
    doctor_id,
    source,
    rating,
    routed_to,
    comment,
    contact_phone_optional,
    resolution_status
  ) VALUES (
    v_clinic_id,
    v_invite_id,
    v_patient_id,
    v_doctor_id,
    v_source,
    target_rating,
    v_routed_to,
    NULLIF(left(trim(COALESCE(target_comment, '')), 1500), ''),
    NULLIF(left(trim(COALESCE(target_contact_phone, '')), 30), ''),
    v_resolution
  )
  RETURNING id INTO v_response_id;

  IF v_invite_id IS NOT NULL THEN
    UPDATE public.review_invites
    SET responded_at = now()
    WHERE id = v_invite_id;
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
    v_clinic_id,
    NULL,
    'system',
    'reviews.response_submitted',
    'review_response',
    v_response_id::text,
    jsonb_build_object(
      'source', v_source,
      'rating', target_rating,
      'routedTo', v_routed_to
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'routed_to', v_routed_to,
    'google_review_url', v_google_url,
    'message_ar', CASE
      WHEN v_routed_to = 'google_maps' THEN 'شكراً لتقييمك الرائع! يسعدنا مشاركتك رأيك على خرائط جوجل.'
      ELSE 'وصلت ملاحظتك مباشرة لمدير العيادة وسنتواصل معك لمعالجتها.'
    END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_review_context(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_review_context(uuid) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.submit_public_review(uuid, integer, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_public_review(uuid, integer, text, text) TO anon, authenticated;
