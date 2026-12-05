-- ==============================================================================
-- Migration: 0006_billing_packages.sql
-- Purpose:   Phase 5 — Module 4 (`billing_packages`):
--            Saudi ZATCA Phase 1 TLV QR Invoicing, Immutable Tax Invoices &
--            Credit Notes, Multi-Session Packages, Partial Payments,
--            Daily Cash Register Closeouts, Doctor Commission Ledger,
--            Strict Financial Immutability Triggers, Atomic RPCs, and RBAC RLS.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Tables
-- ------------------------------------------------------------------------------

CREATE TABLE public.clinic_billing_settings (
  clinic_id uuid PRIMARY KEY REFERENCES public.clinics(id) ON DELETE CASCADE,
  legal_name_ar text NOT NULL CHECK (char_length(trim(legal_name_ar)) BETWEEN 2 AND 160),
  legal_name_en text,
  vat_number text CHECK (vat_number IS NULL OR vat_number ~ '^[0-9]{15}$'),
  commercial_registration text,
  address_ar text,
  default_vat_rate numeric(5,2) NOT NULL DEFAULT 15.00 CHECK (
    default_vat_rate IN (0, 15)
  ),
  invoice_prefix text NOT NULL DEFAULT 'INV' CHECK (
    invoice_prefix ~ '^[A-Z0-9]{2,10}$'
  ),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.service_catalog (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  name_ar text NOT NULL CHECK (char_length(trim(name_ar)) BETWEEN 2 AND 140),
  name_en text,
  category text NOT NULL CHECK (
    category IN ('consultation', 'procedure', 'package', 'lab')
  ),
  unit_price_halala integer NOT NULL CHECK (unit_price_halala >= 0),
  vat_rate numeric(5,2) NOT NULL DEFAULT 15.00 CHECK (vat_rate IN (0, 15)),
  package_sessions_count integer CHECK (
    package_sessions_count IS NULL OR package_sessions_count > 0
  ),
  package_validity_days integer CHECK (
    package_validity_days IS NULL OR package_validity_days > 0
  ),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT service_catalog_package_sessions_check CHECK (
    category <> 'package' OR package_sessions_count IS NOT NULL
  )
);

CREATE TABLE public.invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  invoice_number text NOT NULL CHECK (char_length(trim(invoice_number)) BETWEEN 4 AND 40),
  invoice_type text NOT NULL CHECK (invoice_type IN ('tax_invoice', 'credit_note')),
  original_invoice_id uuid REFERENCES public.invoices(id) ON DELETE RESTRICT,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE RESTRICT,
  doctor_id uuid REFERENCES public.doctors(id) ON DELETE RESTRICT,
  appointment_id uuid REFERENCES public.appointments(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'issued' CHECK (
    status IN ('issued', 'partially_paid', 'paid', 'refunded')
  ),
  subtotal_halala integer NOT NULL CHECK (subtotal_halala >= 0),
  discount_halala integer NOT NULL DEFAULT 0 CHECK (
    discount_halala >= 0 AND discount_halala <= subtotal_halala
  ),
  vat_halala integer NOT NULL CHECK (vat_halala >= 0),
  total_halala integer NOT NULL CHECK (total_halala >= 0),
  paid_halala integer NOT NULL DEFAULT 0 CHECK (
    paid_halala >= 0 AND paid_halala <= total_halala
  ),
  vat_rate numeric(5,2) NOT NULL CHECK (vat_rate IN (0, 15)),
  zatca_qr_base64 text NOT NULL CHECK (char_length(trim(zatca_qr_base64)) > 0),
  notes text,
  issued_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invoices_clinic_number_unique UNIQUE (clinic_id, invoice_number),
  CONSTRAINT invoices_credit_note_original_check CHECK (
    (invoice_type = 'tax_invoice' AND original_invoice_id IS NULL)
    OR (invoice_type = 'credit_note' AND original_invoice_id IS NOT NULL)
  )
);

CREATE TABLE public.invoice_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE RESTRICT,
  service_id uuid REFERENCES public.service_catalog(id) ON DELETE SET NULL,
  description_ar text NOT NULL CHECK (char_length(trim(description_ar)) BETWEEN 2 AND 180),
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price_halala integer NOT NULL CHECK (unit_price_halala >= 0),
  vat_rate numeric(5,2) NOT NULL CHECK (vat_rate IN (0, 15)),
  line_subtotal_halala integer NOT NULL CHECK (line_subtotal_halala >= 0),
  line_vat_halala integer NOT NULL CHECK (line_vat_halala >= 0),
  line_total_halala integer NOT NULL CHECK (line_total_halala >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.invoice_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE RESTRICT,
  amount_halala integer NOT NULL CHECK (amount_halala > 0),
  payment_method text NOT NULL CHECK (
    payment_method IN ('cash', 'mada', 'card', 'tabby', 'tamara', 'bank_transfer')
  ),
  reference_no text,
  paid_at timestamptz NOT NULL DEFAULT now(),
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.patient_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE RESTRICT,
  service_id uuid REFERENCES public.service_catalog(id) ON DELETE SET NULL,
  invoice_id uuid REFERENCES public.invoices(id) ON DELETE SET NULL,
  package_name_ar text NOT NULL CHECK (char_length(trim(package_name_ar)) BETWEEN 2 AND 140),
  total_sessions integer NOT NULL CHECK (total_sessions > 0),
  used_sessions integer NOT NULL DEFAULT 0 CHECK (
    used_sessions >= 0 AND used_sessions <= total_sessions
  ),
  status text NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'completed', 'expired', 'cancelled')
  ),
  expires_at timestamptz,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.package_session_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  patient_package_id uuid NOT NULL REFERENCES public.patient_packages(id) ON DELETE RESTRICT,
  doctor_id uuid REFERENCES public.doctors(id) ON DELETE SET NULL,
  appointment_id uuid REFERENCES public.appointments(id) ON DELETE SET NULL,
  notes text,
  redeemed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  redeemed_at timestamptz NOT NULL DEFAULT now()
);

-- Doctor commission basis is explicitly net pre-VAT collected revenue: (subtotal_halala - discount_halala).
CREATE TABLE public.doctor_commission_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  doctor_id uuid NOT NULL REFERENCES public.doctors(id) ON DELETE RESTRICT,
  invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE RESTRICT,
  entry_type text NOT NULL CHECK (entry_type IN ('earning', 'reversal')),
  basis_halala integer NOT NULL CHECK (basis_halala >= 0),
  commission_rate numeric(5,2) NOT NULL CHECK (
    commission_rate >= 0 AND commission_rate <= 100
  ),
  commission_halala integer NOT NULL,
  status text NOT NULL DEFAULT 'accrued' CHECK (status IN ('accrued', 'settled')),
  settled_at timestamptz,
  settled_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT doctor_commission_entry_sign_check CHECK (
    (entry_type = 'earning' AND commission_halala >= 0)
    OR (entry_type = 'reversal' AND commission_halala <= 0)
  ),
  CONSTRAINT doctor_commission_invoice_type_unique UNIQUE (invoice_id, entry_type)
);

CREATE TABLE public.daily_cash_closeouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  closeout_date date NOT NULL,
  expected_cash_halala integer NOT NULL DEFAULT 0 CHECK (expected_cash_halala >= 0),
  expected_mada_halala integer NOT NULL DEFAULT 0 CHECK (expected_mada_halala >= 0),
  expected_card_halala integer NOT NULL DEFAULT 0 CHECK (expected_card_halala >= 0),
  expected_bnpl_halala integer NOT NULL DEFAULT 0 CHECK (expected_bnpl_halala >= 0),
  expected_transfer_halala integer NOT NULL DEFAULT 0 CHECK (expected_transfer_halala >= 0),
  counted_cash_halala integer NOT NULL CHECK (counted_cash_halala >= 0),
  counted_mada_halala integer NOT NULL CHECK (counted_mada_halala >= 0),
  variance_cash_halala integer NOT NULL,
  variance_mada_halala integer NOT NULL,
  notes text,
  closed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  closed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT daily_cash_closeouts_clinic_date_unique UNIQUE (
    clinic_id,
    closeout_date
  )
);

-- ------------------------------------------------------------------------------
-- 2. Indexes
-- ------------------------------------------------------------------------------

CREATE INDEX idx_service_catalog_clinic_active
  ON public.service_catalog (clinic_id, is_active, category);

CREATE INDEX idx_invoices_clinic_issued_at
  ON public.invoices (clinic_id, issued_at DESC);

CREATE INDEX idx_invoices_clinic_patient
  ON public.invoices (clinic_id, patient_id, issued_at DESC);

CREATE INDEX idx_invoices_clinic_status
  ON public.invoices (clinic_id, status);

CREATE INDEX idx_invoice_items_invoice_id
  ON public.invoice_items (invoice_id);

CREATE INDEX idx_invoice_payments_clinic_paid_at
  ON public.invoice_payments (clinic_id, paid_at DESC);

CREATE INDEX idx_invoice_payments_invoice_id
  ON public.invoice_payments (invoice_id);

CREATE INDEX idx_patient_packages_clinic_patient_status
  ON public.patient_packages (clinic_id, patient_id, status);

CREATE INDEX idx_package_redemptions_package_id
  ON public.package_session_redemptions (patient_package_id, redeemed_at DESC);

CREATE INDEX idx_doctor_commissions_clinic_doctor_status
  ON public.doctor_commission_entries (clinic_id, doctor_id, status, created_at DESC);

CREATE INDEX idx_daily_closeouts_clinic_date
  ON public.daily_cash_closeouts (clinic_id, closeout_date DESC);

-- ------------------------------------------------------------------------------
-- 3. Timestamp, Cross-Tenant Integrity & Strict Financial Immutability Triggers
-- ------------------------------------------------------------------------------

CREATE TRIGGER trg_clinic_billing_settings_updated_at
  BEFORE UPDATE ON public.clinic_billing_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_service_catalog_updated_at
  BEFORE UPDATE ON public.service_catalog
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_patient_packages_updated_at
  BEFORE UPDATE ON public.patient_packages
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.enforce_invoice_tenant_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_clinic uuid;
BEGIN
  SELECT clinic_id INTO v_clinic FROM public.patients WHERE id = NEW.patient_id;
  IF v_clinic IS NULL OR v_clinic <> NEW.clinic_id THEN
    RAISE EXCEPTION 'Cross-tenant invoice patient reference denied' USING ERRCODE = '42501';
  END IF;

  IF NEW.doctor_id IS NOT NULL THEN
    SELECT clinic_id INTO v_clinic FROM public.doctors WHERE id = NEW.doctor_id;
    IF v_clinic IS NULL OR v_clinic <> NEW.clinic_id THEN
      RAISE EXCEPTION 'Cross-tenant invoice doctor reference denied' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.appointment_id IS NOT NULL THEN
    SELECT clinic_id INTO v_clinic FROM public.appointments WHERE id = NEW.appointment_id;
    IF v_clinic IS NULL OR v_clinic <> NEW.clinic_id THEN
      RAISE EXCEPTION 'Cross-tenant invoice appointment reference denied' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.original_invoice_id IS NOT NULL THEN
    SELECT clinic_id INTO v_clinic FROM public.invoices WHERE id = NEW.original_invoice_id;
    IF v_clinic IS NULL OR v_clinic <> NEW.clinic_id THEN
      RAISE EXCEPTION 'Cross-tenant credit note original invoice reference denied' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_invoices_tenant_integrity
  BEFORE INSERT ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.enforce_invoice_tenant_integrity();

-- Strict financial immutability trigger on invoices:
-- Blocks ALL DELETE operations and blocks changes to immutable tax invoice fields.
-- Allows ONLY status and paid_halala transitions (via atomic RPCs).
CREATE OR REPLACE FUNCTION public.enforce_invoices_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_user NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
      RAISE EXCEPTION 'Financial invoices cannot be deleted; issue a credit_note instead'
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.clinic_id IS DISTINCT FROM OLD.clinic_id
       OR NEW.invoice_number IS DISTINCT FROM OLD.invoice_number
       OR NEW.invoice_type IS DISTINCT FROM OLD.invoice_type
       OR NEW.original_invoice_id IS DISTINCT FROM OLD.original_invoice_id
       OR NEW.patient_id IS DISTINCT FROM OLD.patient_id
       OR NEW.doctor_id IS DISTINCT FROM OLD.doctor_id
       OR NEW.subtotal_halala IS DISTINCT FROM OLD.subtotal_halala
       OR NEW.discount_halala IS DISTINCT FROM OLD.discount_halala
       OR NEW.vat_halala IS DISTINCT FROM OLD.vat_halala
       OR NEW.total_halala IS DISTINCT FROM OLD.total_halala
       OR NEW.vat_rate IS DISTINCT FROM OLD.vat_rate
       OR NEW.zatca_qr_base64 IS DISTINCT FROM OLD.zatca_qr_base64
       OR NEW.issued_at IS DISTINCT FROM OLD.issued_at THEN
      RAISE EXCEPTION 'Tax invoice financial fields are immutable after issuance'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_invoices_immutable
  BEFORE UPDATE OR DELETE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.enforce_invoices_immutable();

CREATE OR REPLACE FUNCTION public.enforce_financial_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
    RAISE EXCEPTION '% is append-only: % operations are forbidden', TG_TABLE_NAME, TG_OP
      USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER trg_invoice_items_append_only
  BEFORE UPDATE OR DELETE ON public.invoice_items
  FOR EACH ROW EXECUTE FUNCTION public.enforce_financial_append_only();

CREATE TRIGGER trg_invoice_payments_append_only
  BEFORE UPDATE OR DELETE ON public.invoice_payments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_financial_append_only();

CREATE TRIGGER trg_package_redemptions_append_only
  BEFORE UPDATE OR DELETE ON public.package_session_redemptions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_financial_append_only();

CREATE TRIGGER trg_daily_cash_closeouts_append_only
  BEFORE UPDATE OR DELETE ON public.daily_cash_closeouts
  FOR EACH ROW EXECUTE FUNCTION public.enforce_financial_append_only();

CREATE OR REPLACE FUNCTION public.enforce_commission_immutability()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_user NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
      RAISE EXCEPTION 'Doctor commission ledger entries cannot be deleted'
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.clinic_id IS DISTINCT FROM OLD.clinic_id
       OR NEW.doctor_id IS DISTINCT FROM OLD.doctor_id
       OR NEW.invoice_id IS DISTINCT FROM OLD.invoice_id
       OR NEW.entry_type IS DISTINCT FROM OLD.entry_type
       OR NEW.basis_halala IS DISTINCT FROM OLD.basis_halala
       OR NEW.commission_rate IS DISTINCT FROM OLD.commission_rate
       OR NEW.commission_halala IS DISTINCT FROM OLD.commission_halala THEN
      RAISE EXCEPTION 'Commission amounts are immutable; only settlement status may be updated'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_doctor_commissions_immutable
  BEFORE UPDATE OR DELETE ON public.doctor_commission_entries
  FOR EACH ROW EXECUTE FUNCTION public.enforce_commission_immutability();

-- ------------------------------------------------------------------------------
-- 4. Table Privileges (Zero anon Access; Zero DELETE on Financial Ledgers)
-- ------------------------------------------------------------------------------

REVOKE ALL ON public.clinic_billing_settings FROM anon;
REVOKE ALL ON public.service_catalog FROM anon;
REVOKE ALL ON public.invoices FROM anon;
REVOKE ALL ON public.invoice_items FROM anon;
REVOKE ALL ON public.invoice_payments FROM anon;
REVOKE ALL ON public.patient_packages FROM anon;
REVOKE ALL ON public.package_session_redemptions FROM anon;
REVOKE ALL ON public.doctor_commission_entries FROM anon;
REVOKE ALL ON public.daily_cash_closeouts FROM anon;

GRANT SELECT, INSERT, UPDATE ON public.clinic_billing_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.service_catalog TO authenticated;

REVOKE DELETE ON public.invoices FROM authenticated;
REVOKE UPDATE, DELETE ON public.invoice_items FROM authenticated;
REVOKE UPDATE, DELETE ON public.invoice_payments FROM authenticated;
REVOKE DELETE ON public.patient_packages FROM authenticated;
REVOKE UPDATE, DELETE ON public.package_session_redemptions FROM authenticated;
REVOKE DELETE ON public.doctor_commission_entries FROM authenticated;
REVOKE UPDATE, DELETE ON public.daily_cash_closeouts FROM authenticated;

GRANT SELECT, INSERT, UPDATE ON public.invoices TO authenticated;
GRANT SELECT, INSERT ON public.invoice_items TO authenticated;
GRANT SELECT, INSERT ON public.invoice_payments TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.patient_packages TO authenticated;
GRANT SELECT, INSERT ON public.package_session_redemptions TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.doctor_commission_entries TO authenticated;
GRANT SELECT, INSERT ON public.daily_cash_closeouts TO authenticated;

-- ------------------------------------------------------------------------------
-- 5. Enable & FORCE Row Level Security on ALL 9 Tables
-- ------------------------------------------------------------------------------

ALTER TABLE public.clinic_billing_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinic_billing_settings FORCE ROW LEVEL SECURITY;

ALTER TABLE public.service_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_catalog FORCE ROW LEVEL SECURITY;

ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices FORCE ROW LEVEL SECURITY;

ALTER TABLE public.invoice_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_items FORCE ROW LEVEL SECURITY;

ALTER TABLE public.invoice_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_payments FORCE ROW LEVEL SECURITY;

ALTER TABLE public.patient_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patient_packages FORCE ROW LEVEL SECURITY;

ALTER TABLE public.package_session_redemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.package_session_redemptions FORCE ROW LEVEL SECURITY;

ALTER TABLE public.doctor_commission_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctor_commission_entries FORCE ROW LEVEL SECURITY;

ALTER TABLE public.daily_cash_closeouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_cash_closeouts FORCE ROW LEVEL SECURITY;

-- ------------------------------------------------------------------------------
-- 6. Strict Module-Gated & Role-Scoped RLS Policies (TO authenticated)
--    doctor role is EXPLICITLY EXCLUDED from all billing tables.
-- ------------------------------------------------------------------------------

-- === clinic_billing_settings ===
CREATE POLICY billing_settings_select_scoped
  ON public.clinic_billing_settings
  FOR SELECT
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'receptionist'])
    )
  );

CREATE POLICY billing_settings_insert_owner
  ON public.clinic_billing_settings
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

CREATE POLICY billing_settings_update_owner
  ON public.clinic_billing_settings
  FOR UPDATE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  )
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

-- === service_catalog ===
CREATE POLICY service_catalog_select_scoped
  ON public.service_catalog
  FOR SELECT
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'receptionist'])
    )
  );

CREATE POLICY service_catalog_insert_owner
  ON public.service_catalog
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

CREATE POLICY service_catalog_update_owner
  ON public.service_catalog
  FOR UPDATE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  )
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

CREATE POLICY service_catalog_delete_owner
  ON public.service_catalog
  FOR DELETE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

-- === invoices ===
CREATE POLICY invoices_select_scoped
  ON public.invoices
  FOR SELECT
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'receptionist'])
    )
  );

CREATE POLICY invoices_insert_scoped
  ON public.invoices
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
      OR (
        invoice_type = 'tax_invoice'
        AND discount_halala = 0
        AND public.auth_has_clinic_role(clinic_id, ARRAY['receptionist'])
      )
    )
  );

CREATE POLICY invoices_update_scoped
  ON public.invoices
  FOR UPDATE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'receptionist'])
    )
  )
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'receptionist'])
    )
  );

-- === invoice_items ===
CREATE POLICY invoice_items_select_scoped
  ON public.invoice_items
  FOR SELECT
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'receptionist'])
    )
  );

CREATE POLICY invoice_items_insert_scoped
  ON public.invoice_items
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'receptionist'])
    )
  );

-- === invoice_payments ===
CREATE POLICY invoice_payments_select_scoped
  ON public.invoice_payments
  FOR SELECT
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'receptionist'])
    )
  );

CREATE POLICY invoice_payments_insert_scoped
  ON public.invoice_payments
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'receptionist'])
    )
  );

-- === patient_packages ===
CREATE POLICY patient_packages_select_scoped
  ON public.patient_packages
  FOR SELECT
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'receptionist'])
    )
  );

CREATE POLICY patient_packages_insert_scoped
  ON public.patient_packages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'receptionist'])
    )
  );

CREATE POLICY patient_packages_update_scoped
  ON public.patient_packages
  FOR UPDATE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'receptionist'])
    )
  )
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'receptionist'])
    )
  );

-- === package_session_redemptions ===
CREATE POLICY package_redemptions_select_scoped
  ON public.package_session_redemptions
  FOR SELECT
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'receptionist'])
    )
  );

CREATE POLICY package_redemptions_insert_scoped
  ON public.package_session_redemptions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'receptionist'])
    )
  );

-- === doctor_commission_entries (Owner & Super Admin ONLY) ===
CREATE POLICY doctor_commissions_select_owner
  ON public.doctor_commission_entries
  FOR SELECT
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

CREATE POLICY doctor_commissions_insert_owner
  ON public.doctor_commission_entries
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

CREATE POLICY doctor_commissions_update_owner
  ON public.doctor_commission_entries
  FOR UPDATE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  )
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

-- === daily_cash_closeouts ===
CREATE POLICY daily_closeouts_select_scoped
  ON public.daily_cash_closeouts
  FOR SELECT
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'receptionist'])
    )
  );

CREATE POLICY daily_closeouts_insert_scoped
  ON public.daily_cash_closeouts
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'billing_packages') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'receptionist'])
    )
  );

-- ------------------------------------------------------------------------------
-- 7. Atomic Financial RPCs (SECURITY DEFINER, SET search_path = public)
-- ------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.issue_clinic_invoice(
  target_clinic_id uuid,
  target_patient_id uuid,
  target_doctor_id uuid,
  target_appointment_id uuid,
  target_vat_rate numeric,
  target_discount_halala integer,
  target_items jsonb,
  target_zatca_qr_base64 text,
  target_notes text DEFAULT NULL,
  target_initial_payment_halala integer DEFAULT 0,
  target_initial_payment_method text DEFAULT NULL,
  target_initial_payment_ref text DEFAULT NULL
)
RETURNS public.invoices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_actor_role text;
  v_prefix text := 'INV';
  v_year integer := EXTRACT(YEAR FROM (now() AT TIME ZONE 'Asia/Riyadh'))::integer;
  v_seq integer;
  v_invoice_number text;
  v_subtotal integer := 0;
  v_discount integer := GREATEST(0, COALESCE(target_discount_halala, 0));
  v_taxable integer;
  v_vat integer;
  v_total integer;
  v_paid integer := GREATEST(0, COALESCE(target_initial_payment_halala, 0));
  v_status text := 'issued';
  v_item jsonb;
  v_qty integer;
  v_unit integer;
  v_line_sub integer;
  v_line_vat integer;
  v_line_tot integer;
  v_service RECORD;
  v_doctor_rate numeric(5,2);
  v_commission integer;
  v_inserted public.invoices;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF public.is_clinic_module_enabled(target_clinic_id, 'billing_packages') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'billing_packages module is not enabled' USING ERRCODE = '42501';
  END IF;

  IF public.auth_is_super_admin() THEN
    v_actor_role := 'super_admin';
  ELSE
    SELECT cm.role INTO v_actor_role
    FROM public.clinic_memberships cm
    WHERE cm.clinic_id = target_clinic_id
      AND cm.user_id = v_uid
      AND cm.is_active = true
      AND cm.role IN ('clinic_owner', 'receptionist')
    LIMIT 1;

    IF v_actor_role IS NULL THEN
      RAISE EXCEPTION 'Forbidden: caller lacks billing access' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_discount > 0 AND v_actor_role NOT IN ('super_admin', 'clinic_owner') THEN
    RAISE EXCEPTION 'Only clinic_owner may apply invoice discounts' USING ERRCODE = '42501';
  END IF;

  IF target_vat_rate NOT IN (0, 15) THEN
    RAISE EXCEPTION 'Invalid Saudi VAT rate (must be 0 or 15)' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(target_items) <> 'array' OR jsonb_array_length(target_items) = 0 THEN
    RAISE EXCEPTION 'Invoice must contain at least one line item' USING ERRCODE = '22023';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(target_items)
  LOOP
    v_qty := (v_item ->> 'quantity')::integer;
    v_unit := (v_item ->> 'unit_price_halala')::integer;
    IF v_qty IS NULL OR v_qty <= 0 OR v_unit IS NULL OR v_unit < 0 THEN
      RAISE EXCEPTION 'Invalid line item quantity or unit price' USING ERRCODE = '22023';
    END IF;
    v_subtotal := v_subtotal + (v_qty * v_unit);
  END LOOP;

  IF v_discount > v_subtotal THEN
    RAISE EXCEPTION 'Discount cannot exceed invoice subtotal' USING ERRCODE = '22023';
  END IF;

  v_taxable := v_subtotal - v_discount;
  v_vat := ROUND((v_taxable::numeric * target_vat_rate) / 100.0)::integer;
  v_total := v_taxable + v_vat;

  IF v_paid > v_total THEN
    RAISE EXCEPTION 'Initial payment cannot exceed invoice total' USING ERRCODE = '22023';
  END IF;

  IF v_paid > 0 AND (target_initial_payment_method IS NULL OR target_initial_payment_method NOT IN ('cash', 'mada', 'card', 'tabby', 'tamara', 'bank_transfer')) THEN
    RAISE EXCEPTION 'Valid initial payment method is required' USING ERRCODE = '22023';
  END IF;

  IF v_total = 0 OR v_paid = v_total THEN
    v_status := 'paid';
  ELSIF v_paid > 0 THEN
    v_status := 'partially_paid';
  ELSE
    v_status := 'issued';
  END IF;

  -- Serialize sequential gap-free invoice numbering per clinic + year.
  PERFORM pg_advisory_xact_lock(
    hashtext('inv:' || target_clinic_id::text || ':' || v_year::text)
  );

  SELECT COALESCE(NULLIF(trim(invoice_prefix), ''), 'INV')
  INTO v_prefix
  FROM public.clinic_billing_settings
  WHERE clinic_id = target_clinic_id;

  SELECT COUNT(*)::integer + 1
  INTO v_seq
  FROM public.invoices
  WHERE clinic_id = target_clinic_id
    AND invoice_type = 'tax_invoice'
    AND EXTRACT(YEAR FROM (issued_at AT TIME ZONE 'Asia/Riyadh'))::integer = v_year;

  v_invoice_number := v_prefix || '-' || v_year::text || '-' || lpad(v_seq::text, 4, '0');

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
    v_invoice_number,
    'tax_invoice',
    NULL,
    target_patient_id,
    target_doctor_id,
    target_appointment_id,
    v_status,
    v_subtotal,
    v_discount,
    v_vat,
    v_total,
    v_paid,
    target_vat_rate,
    target_zatca_qr_base64,
    NULLIF(trim(COALESCE(target_notes, '')), ''),
    v_uid
  )
  RETURNING * INTO v_inserted;

  -- Insert line items and auto-provision patient_packages for package catalog items.
  FOR v_item IN SELECT * FROM jsonb_array_elements(target_items)
  LOOP
    v_qty := (v_item ->> 'quantity')::integer;
    v_unit := (v_item ->> 'unit_price_halala')::integer;
    v_line_sub := v_qty * v_unit;
    v_line_vat := ROUND((v_line_sub::numeric * target_vat_rate) / 100.0)::integer;
    v_line_tot := v_line_sub + v_line_vat;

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
    ) VALUES (
      target_clinic_id,
      v_inserted.id,
      NULLIF(v_item ->> 'service_id', '')::uuid,
      trim(v_item ->> 'description_ar'),
      v_qty,
      v_unit,
      target_vat_rate,
      v_line_sub,
      v_line_vat,
      v_line_tot
    );

    IF NULLIF(v_item ->> 'service_id', '') IS NOT NULL THEN
      SELECT id, name_ar, category, package_sessions_count, package_validity_days
      INTO v_service
      FROM public.service_catalog
      WHERE id = (v_item ->> 'service_id')::uuid
        AND clinic_id = target_clinic_id;

      IF FOUND AND v_service.category = 'package' AND v_service.package_sessions_count IS NOT NULL THEN
        INSERT INTO public.patient_packages (
          clinic_id,
          patient_id,
          service_id,
          invoice_id,
          package_name_ar,
          total_sessions,
          used_sessions,
          status,
          expires_at,
          created_by
        ) VALUES (
          target_clinic_id,
          target_patient_id,
          v_service.id,
          v_inserted.id,
          v_service.name_ar,
          v_service.package_sessions_count * v_qty,
          0,
          'active',
          CASE
            WHEN v_service.package_validity_days IS NOT NULL
              THEN now() + make_interval(days => v_service.package_validity_days)
            ELSE NULL
          END,
          v_uid
        );
      END IF;
    END IF;
  END LOOP;

  -- Record initial payment if provided
  IF v_paid > 0 THEN
    INSERT INTO public.invoice_payments (
      clinic_id,
      invoice_id,
      amount_halala,
      payment_method,
      reference_no,
      recorded_by
    ) VALUES (
      target_clinic_id,
      v_inserted.id,
      v_paid,
      target_initial_payment_method,
      NULLIF(trim(COALESCE(target_initial_payment_ref, '')), ''),
      v_uid
    );
  END IF;

  -- Accrue doctor commission on net pre-VAT revenue when invoice is fully paid
  IF v_status = 'paid' AND target_doctor_id IS NOT NULL AND v_taxable > 0 THEN
    SELECT commission_rate INTO v_doctor_rate
    FROM public.doctors
    WHERE id = target_doctor_id AND clinic_id = target_clinic_id;

    IF v_doctor_rate IS NOT NULL AND v_doctor_rate > 0 THEN
      v_commission := ROUND((v_taxable::numeric * v_doctor_rate) / 100.0)::integer;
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
        target_doctor_id,
        v_inserted.id,
        'earning',
        v_taxable,
        v_doctor_rate,
        v_commission,
        'accrued'
      )
      ON CONFLICT (invoice_id, entry_type) DO NOTHING;
    END IF;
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
    'billing.invoice_issued',
    'invoice',
    v_inserted.id::text,
    jsonb_build_object(
      'invoiceNumber', v_inserted.invoice_number,
      'totalHalala', v_inserted.total_halala,
      'paidHalala', v_inserted.paid_halala,
      'vatRate', target_vat_rate,
      'status', v_inserted.status
    )
  );

  RETURN v_inserted;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_invoice_payment(
  target_clinic_id uuid,
  target_invoice_id uuid,
  target_amount_halala integer,
  target_payment_method text,
  target_reference_no text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_actor_role text;
  v_inv public.invoices;
  v_new_paid integer;
  v_new_status text;
  v_taxable integer;
  v_doctor_rate numeric(5,2);
  v_commission integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF public.is_clinic_module_enabled(target_clinic_id, 'billing_packages') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'billing_packages module is not enabled' USING ERRCODE = '42501';
  END IF;

  IF public.auth_is_super_admin() THEN
    v_actor_role := 'super_admin';
  ELSE
    SELECT cm.role INTO v_actor_role
    FROM public.clinic_memberships cm
    WHERE cm.clinic_id = target_clinic_id
      AND cm.user_id = v_uid
      AND cm.is_active = true
      AND cm.role IN ('clinic_owner', 'receptionist')
    LIMIT 1;

    IF v_actor_role IS NULL THEN
      RAISE EXCEPTION 'Forbidden: caller lacks billing access' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF target_amount_halala IS NULL OR target_amount_halala <= 0 THEN
    RAISE EXCEPTION 'Payment amount must be greater than zero' USING ERRCODE = '22023';
  END IF;

  IF target_payment_method NOT IN ('cash', 'mada', 'card', 'tabby', 'tamara', 'bank_transfer') THEN
    RAISE EXCEPTION 'Invalid payment method' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_inv
  FROM public.invoices
  WHERE id = target_invoice_id AND clinic_id = target_clinic_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_inv.invoice_type <> 'tax_invoice' OR v_inv.status NOT IN ('issued', 'partially_paid') THEN
    RAISE EXCEPTION 'Invoice cannot accept additional payments in its current status' USING ERRCODE = '22023';
  END IF;

  v_new_paid := v_inv.paid_halala + target_amount_halala;
  IF v_new_paid > v_inv.total_halala THEN
    RAISE EXCEPTION 'Payment exceeds remaining invoice balance' USING ERRCODE = '22023';
  END IF;

  v_new_status := CASE
    WHEN v_new_paid = v_inv.total_halala THEN 'paid'
    ELSE 'partially_paid'
  END;

  INSERT INTO public.invoice_payments (
    clinic_id,
    invoice_id,
    amount_halala,
    payment_method,
    reference_no,
    recorded_by
  ) VALUES (
    target_clinic_id,
    target_invoice_id,
    target_amount_halala,
    target_payment_method,
    NULLIF(trim(COALESCE(target_reference_no, '')), ''),
    v_uid
  );

  UPDATE public.invoices
  SET
    paid_halala = v_new_paid,
    status = v_new_status
  WHERE id = target_invoice_id;

  -- Accrue doctor commission on completion without duplication
  IF v_new_status = 'paid' AND v_inv.doctor_id IS NOT NULL THEN
    v_taxable := v_inv.subtotal_halala - v_inv.discount_halala;
    IF v_taxable > 0 THEN
      SELECT commission_rate INTO v_doctor_rate
      FROM public.doctors
      WHERE id = v_inv.doctor_id AND clinic_id = target_clinic_id;

      IF v_doctor_rate IS NOT NULL AND v_doctor_rate > 0 THEN
        v_commission := ROUND((v_taxable::numeric * v_doctor_rate) / 100.0)::integer;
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
          v_inv.doctor_id,
          v_inv.id,
          'earning',
          v_taxable,
          v_doctor_rate,
          v_commission,
          'accrued'
        )
        ON CONFLICT (invoice_id, entry_type) DO NOTHING;
      END IF;
    END IF;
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
    'billing.payment_recorded',
    'invoice',
    target_invoice_id::text,
    jsonb_build_object(
      'invoiceNumber', v_inv.invoice_number,
      'amountHalala', target_amount_halala,
      'paymentMethod', target_payment_method,
      'newPaidHalala', v_new_paid,
      'newStatus', v_new_status
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'paid_halala', v_new_paid,
    'remaining_halala', v_inv.total_halala - v_new_paid,
    'status', v_new_status
  );
END;
$$;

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

  -- Copy original invoice items to credit note for full auditability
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
      'totalHalala', v_cn.total_halala
    )
  );

  RETURN v_cn;
END;
$$;

CREATE OR REPLACE FUNCTION public.redeem_package_session(
  target_clinic_id uuid,
  target_patient_package_id uuid,
  target_doctor_id uuid DEFAULT NULL,
  target_appointment_id uuid DEFAULT NULL,
  target_notes text DEFAULT NULL
)
RETURNS public.patient_packages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_actor_role text;
  v_pkg public.patient_packages;
  v_next_used integer;
  v_next_status text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF public.is_clinic_module_enabled(target_clinic_id, 'billing_packages') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'billing_packages module is not enabled' USING ERRCODE = '42501';
  END IF;

  IF public.auth_is_super_admin() THEN
    v_actor_role := 'super_admin';
  ELSE
    SELECT cm.role INTO v_actor_role
    FROM public.clinic_memberships cm
    WHERE cm.clinic_id = target_clinic_id
      AND cm.user_id = v_uid
      AND cm.is_active = true
      AND cm.role IN ('clinic_owner', 'receptionist')
    LIMIT 1;

    IF v_actor_role IS NULL THEN
      RAISE EXCEPTION 'Forbidden: caller lacks package redemption access' USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT * INTO v_pkg
  FROM public.patient_packages
  WHERE id = target_patient_package_id AND clinic_id = target_clinic_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Patient package not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_pkg.status <> 'active' THEN
    RAISE EXCEPTION 'Package is not active' USING ERRCODE = '22023';
  END IF;

  IF v_pkg.expires_at IS NOT NULL AND v_pkg.expires_at <= now() THEN
    UPDATE public.patient_packages SET status = 'expired' WHERE id = v_pkg.id;
    RAISE EXCEPTION 'Package has expired' USING ERRCODE = '22023';
  END IF;

  IF v_pkg.used_sessions >= v_pkg.total_sessions THEN
    RAISE EXCEPTION 'All sessions in this package have already been redeemed' USING ERRCODE = '22023';
  END IF;

  v_next_used := v_pkg.used_sessions + 1;
  v_next_status := CASE
    WHEN v_next_used = v_pkg.total_sessions THEN 'completed'
    ELSE 'active'
  END;

  UPDATE public.patient_packages
  SET
    used_sessions = v_next_used,
    status = v_next_status
  WHERE id = v_pkg.id
  RETURNING * INTO v_pkg;

  INSERT INTO public.package_session_redemptions (
    clinic_id,
    patient_package_id,
    doctor_id,
    appointment_id,
    notes,
    redeemed_by
  ) VALUES (
    target_clinic_id,
    v_pkg.id,
    target_doctor_id,
    target_appointment_id,
    NULLIF(trim(COALESCE(target_notes, '')), ''),
    v_uid
  );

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
    'billing.package_session_redeemed',
    'patient_package',
    v_pkg.id::text,
    jsonb_build_object(
      'packageNameAr', v_pkg.package_name_ar,
      'usedSessions', v_next_used,
      'totalSessions', v_pkg.total_sessions,
      'status', v_next_status
    )
  );

  RETURN v_pkg;
END;
$$;

REVOKE ALL ON FUNCTION public.issue_clinic_invoice(uuid, uuid, uuid, uuid, numeric, integer, jsonb, text, text, integer, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.issue_clinic_invoice(uuid, uuid, uuid, uuid, numeric, integer, jsonb, text, text, integer, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.record_invoice_payment(uuid, uuid, integer, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_invoice_payment(uuid, uuid, integer, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.issue_credit_note(uuid, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.issue_credit_note(uuid, uuid, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.redeem_package_session(uuid, uuid, uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_package_session(uuid, uuid, uuid, uuid, text) TO authenticated, service_role;
