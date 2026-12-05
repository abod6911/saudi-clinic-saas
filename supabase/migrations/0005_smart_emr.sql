-- ==============================================================================
-- Migration: 0005_smart_emr.sql
-- Purpose:   Phase 4 — Module 3 (`smart_emr`):
--            Encrypted Clinical Records, Specialty Dental/Dermatology Charts,
--            Immutable Signed Encounters (Addendum-Only Amendments),
--            Structured Prescriptions, Private Media Storage (`clinic-emr-media`),
--            and Strict 4-Layer Receptionist Lockout RLS.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Tables
-- ------------------------------------------------------------------------------

CREATE TABLE public.emr_patient_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  blood_type text CHECK (
    blood_type IS NULL
    OR blood_type IN ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-')
  ),
  allergies_encrypted text,
  chronic_conditions_encrypted text,
  medications_history_encrypted text,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT emr_patient_profiles_clinic_patient_unique UNIQUE (
    clinic_id,
    patient_id
  )
);

CREATE TABLE public.emr_encounters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE RESTRICT,
  doctor_id uuid NOT NULL REFERENCES public.doctors(id) ON DELETE RESTRICT,
  appointment_id uuid REFERENCES public.appointments(id) ON DELETE SET NULL,
  specialty_template text NOT NULL CHECK (
    specialty_template IN ('dental', 'dermatology_laser', 'physiotherapy', 'general')
  ),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'signed')),
  parent_encounter_id uuid REFERENCES public.emr_encounters(id) ON DELETE RESTRICT,
  chief_complaint_encrypted text NOT NULL,
  clinical_notes_encrypted text NOT NULL,
  diagnosis_encrypted text NOT NULL,
  treatment_plan_encrypted text NOT NULL,
  chart_data jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (
    jsonb_typeof(chart_data) = 'object'
  ),
  signed_at timestamptz,
  signed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT emr_encounters_signed_consistency CHECK (
    (status = 'draft' AND signed_at IS NULL)
    OR (status = 'signed' AND signed_at IS NOT NULL)
  )
);

CREATE TABLE public.emr_prescriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  encounter_id uuid NOT NULL REFERENCES public.emr_encounters(id) ON DELETE RESTRICT,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE RESTRICT,
  doctor_id uuid NOT NULL REFERENCES public.doctors(id) ON DELETE RESTRICT,
  prescription_number text NOT NULL CHECK (
    char_length(trim(prescription_number)) BETWEEN 4 AND 40
  ),
  items jsonb NOT NULL CHECK (
    jsonb_typeof(items) = 'array' AND jsonb_array_length(items) > 0
  ),
  notes_encrypted text,
  sent_via_whatsapp_at timestamptz,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT emr_prescriptions_clinic_number_unique UNIQUE (
    clinic_id,
    prescription_number
  )
);

CREATE TABLE public.emr_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE RESTRICT,
  encounter_id uuid REFERENCES public.emr_encounters(id) ON DELETE SET NULL,
  category text NOT NULL CHECK (
    category IN ('before', 'after', 'xray', 'lab', 'document')
  ),
  storage_path text NOT NULL UNIQUE CHECK (char_length(trim(storage_path)) > 0),
  original_filename text NOT NULL CHECK (
    char_length(trim(original_filename)) BETWEEN 1 AND 200
  ),
  mime_type text NOT NULL CHECK (
    mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')
  ),
  file_size_bytes integer NOT NULL CHECK (
    file_size_bytes > 0 AND file_size_bytes <= 10485760
  ),
  label text,
  uploaded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------------------------
-- 2. Indexes
-- ------------------------------------------------------------------------------

CREATE INDEX idx_emr_profiles_clinic_patient
  ON public.emr_patient_profiles (clinic_id, patient_id);

CREATE INDEX idx_emr_encounters_clinic_patient_created
  ON public.emr_encounters (clinic_id, patient_id, created_at DESC);

CREATE INDEX idx_emr_encounters_clinic_doctor_created
  ON public.emr_encounters (clinic_id, doctor_id, created_at DESC);

CREATE INDEX idx_emr_encounters_parent_id
  ON public.emr_encounters (parent_encounter_id)
  WHERE parent_encounter_id IS NOT NULL;

CREATE INDEX idx_emr_prescriptions_clinic_patient_created
  ON public.emr_prescriptions (clinic_id, patient_id, created_at DESC);

CREATE INDEX idx_emr_prescriptions_encounter_id
  ON public.emr_prescriptions (encounter_id);

CREATE INDEX idx_emr_attachments_clinic_patient_created
  ON public.emr_attachments (clinic_id, patient_id, created_at DESC);

CREATE INDEX idx_emr_attachments_encounter_id
  ON public.emr_attachments (encounter_id)
  WHERE encounter_id IS NOT NULL;

-- ------------------------------------------------------------------------------
-- 3. Timestamp, Cross-Tenant Integrity & Medical Record Immutability Triggers
-- ------------------------------------------------------------------------------

CREATE TRIGGER trg_emr_patient_profiles_updated_at
  BEFORE UPDATE ON public.emr_patient_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_emr_encounters_updated_at
  BEFORE UPDATE ON public.emr_encounters
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.enforce_emr_profile_tenant_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_patient_clinic uuid;
BEGIN
  SELECT clinic_id INTO v_patient_clinic FROM public.patients WHERE id = NEW.patient_id;
  IF v_patient_clinic IS NULL OR v_patient_clinic <> NEW.clinic_id THEN
    RAISE EXCEPTION 'Cross-tenant EMR profile patient reference denied'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_emr_profiles_tenant_integrity
  BEFORE INSERT OR UPDATE ON public.emr_patient_profiles
  FOR EACH ROW EXECUTE FUNCTION public.enforce_emr_profile_tenant_integrity();

CREATE OR REPLACE FUNCTION public.enforce_emr_encounter_tenant_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_patient_clinic uuid;
  v_doctor_clinic uuid;
  v_appt_clinic uuid;
  v_parent_rec RECORD;
BEGIN
  SELECT clinic_id INTO v_patient_clinic FROM public.patients WHERE id = NEW.patient_id;
  IF v_patient_clinic IS NULL OR v_patient_clinic <> NEW.clinic_id THEN
    RAISE EXCEPTION 'Cross-tenant EMR encounter patient reference denied'
      USING ERRCODE = '42501';
  END IF;

  SELECT clinic_id INTO v_doctor_clinic FROM public.doctors WHERE id = NEW.doctor_id;
  IF v_doctor_clinic IS NULL OR v_doctor_clinic <> NEW.clinic_id THEN
    RAISE EXCEPTION 'Cross-tenant EMR encounter doctor reference denied'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.appointment_id IS NOT NULL THEN
    SELECT clinic_id INTO v_appt_clinic FROM public.appointments WHERE id = NEW.appointment_id;
    IF v_appt_clinic IS NULL OR v_appt_clinic <> NEW.clinic_id THEN
      RAISE EXCEPTION 'Cross-tenant EMR encounter appointment reference denied'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.parent_encounter_id IS NOT NULL THEN
    SELECT clinic_id, patient_id INTO v_parent_rec
    FROM public.emr_encounters
    WHERE id = NEW.parent_encounter_id;

    IF NOT FOUND
       OR v_parent_rec.clinic_id <> NEW.clinic_id
       OR v_parent_rec.patient_id <> NEW.patient_id THEN
      RAISE EXCEPTION 'Cross-tenant or mismatched addendum parent encounter denied'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_emr_encounters_tenant_integrity
  BEFORE INSERT OR UPDATE ON public.emr_encounters
  FOR EACH ROW EXECUTE FUNCTION public.enforce_emr_encounter_tenant_integrity();

-- Immutable medical record lock:
-- 1. DELETE on emr_encounters is forbidden for all non-service roles.
-- 2. Any UPDATE on a signed encounter (OLD.status = 'signed') is strictly forbidden;
--    amendments must be recorded as linked addendum encounters via parent_encounter_id.
CREATE OR REPLACE FUNCTION public.lock_signed_emr_encounter()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_user NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
      RAISE EXCEPTION 'Clinical encounters cannot be deleted'
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status = 'signed' THEN
    RAISE EXCEPTION 'Signed clinical encounters are immutable; create an addendum instead'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_emr_encounters_lock_signed
  BEFORE UPDATE OR DELETE ON public.emr_encounters
  FOR EACH ROW EXECUTE FUNCTION public.lock_signed_emr_encounter();

CREATE OR REPLACE FUNCTION public.enforce_emr_prescription_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_enc RECORD;
  v_doctor_clinic uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_user NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
      RAISE EXCEPTION 'Clinical prescriptions cannot be deleted'
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.items IS DISTINCT FROM OLD.items
       OR NEW.notes_encrypted IS DISTINCT FROM OLD.notes_encrypted
       OR NEW.prescription_number IS DISTINCT FROM OLD.prescription_number
       OR NEW.encounter_id IS DISTINCT FROM OLD.encounter_id
       OR NEW.patient_id IS DISTINCT FROM OLD.patient_id
       OR NEW.doctor_id IS DISTINCT FROM OLD.doctor_id
       OR NEW.clinic_id IS DISTINCT FROM OLD.clinic_id THEN
      RAISE EXCEPTION 'Prescriptions are append-only after issuance; only WhatsApp delivery timestamp may be updated'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  SELECT clinic_id, patient_id INTO v_enc
  FROM public.emr_encounters
  WHERE id = NEW.encounter_id;

  IF NOT FOUND OR v_enc.clinic_id <> NEW.clinic_id OR v_enc.patient_id <> NEW.patient_id THEN
    RAISE EXCEPTION 'Cross-tenant or mismatched prescription encounter/patient reference denied'
      USING ERRCODE = '42501';
  END IF;

  SELECT clinic_id INTO v_doctor_clinic FROM public.doctors WHERE id = NEW.doctor_id;
  IF v_doctor_clinic IS NULL OR v_doctor_clinic <> NEW.clinic_id THEN
    RAISE EXCEPTION 'Cross-tenant prescription doctor reference denied'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_emr_prescriptions_integrity_and_lock
  BEFORE INSERT OR UPDATE OR DELETE ON public.emr_prescriptions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_emr_prescription_integrity();

CREATE OR REPLACE FUNCTION public.enforce_emr_attachment_tenant_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_patient_clinic uuid;
  v_enc RECORD;
BEGIN
  SELECT clinic_id INTO v_patient_clinic FROM public.patients WHERE id = NEW.patient_id;
  IF v_patient_clinic IS NULL OR v_patient_clinic <> NEW.clinic_id THEN
    RAISE EXCEPTION 'Cross-tenant EMR attachment patient reference denied'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.encounter_id IS NOT NULL THEN
    SELECT clinic_id, patient_id INTO v_enc
    FROM public.emr_encounters
    WHERE id = NEW.encounter_id;

    IF NOT FOUND OR v_enc.clinic_id <> NEW.clinic_id OR v_enc.patient_id <> NEW.patient_id THEN
      RAISE EXCEPTION 'Cross-tenant EMR attachment encounter reference denied'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_emr_attachments_tenant_integrity
  BEFORE INSERT OR UPDATE ON public.emr_attachments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_emr_attachment_tenant_integrity();

-- ------------------------------------------------------------------------------
-- 4. Table Privileges (Zero anon Access; Append-Only Clinical Records)
-- ------------------------------------------------------------------------------

REVOKE ALL ON public.emr_patient_profiles FROM anon;
REVOKE ALL ON public.emr_encounters FROM anon;
REVOKE ALL ON public.emr_prescriptions FROM anon;
REVOKE ALL ON public.emr_attachments FROM anon;

REVOKE DELETE ON public.emr_patient_profiles FROM authenticated;
REVOKE DELETE ON public.emr_encounters FROM authenticated;
REVOKE DELETE ON public.emr_prescriptions FROM authenticated;

GRANT SELECT, INSERT, UPDATE ON public.emr_patient_profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.emr_encounters TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.emr_prescriptions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.emr_attachments TO authenticated;

-- ------------------------------------------------------------------------------
-- 5. Enable & FORCE Row Level Security
-- ------------------------------------------------------------------------------

ALTER TABLE public.emr_patient_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.emr_patient_profiles FORCE ROW LEVEL SECURITY;

ALTER TABLE public.emr_encounters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.emr_encounters FORCE ROW LEVEL SECURITY;

ALTER TABLE public.emr_prescriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.emr_prescriptions FORCE ROW LEVEL SECURITY;

ALTER TABLE public.emr_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.emr_attachments FORCE ROW LEVEL SECURITY;

-- ------------------------------------------------------------------------------
-- 6. Strict 4-Layer Receptionist Lockout RLS Policies (TO authenticated)
--    Explicitly ONLY super_admin, clinic_owner, and doctor with smart_emr enabled.
--    Receptionists are STRICTLY DENIED across all 4 EMR tables.
-- ------------------------------------------------------------------------------

-- === emr_patient_profiles ===
CREATE POLICY emr_profiles_select_clinical
  ON public.emr_patient_profiles
  FOR SELECT
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'smart_emr') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'doctor'])
    )
  );

CREATE POLICY emr_profiles_insert_clinical
  ON public.emr_patient_profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'smart_emr') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'doctor'])
    )
  );

CREATE POLICY emr_profiles_update_clinical
  ON public.emr_patient_profiles
  FOR UPDATE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'smart_emr') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'doctor'])
    )
  )
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'smart_emr') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'doctor'])
    )
  );

-- === emr_encounters ===
CREATE POLICY emr_encounters_select_clinical
  ON public.emr_encounters
  FOR SELECT
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'smart_emr') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'doctor'])
    )
  );

CREATE POLICY emr_encounters_insert_clinical
  ON public.emr_encounters
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'smart_emr') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'doctor'])
    )
  );

CREATE POLICY emr_encounters_update_draft_clinical
  ON public.emr_encounters
  FOR UPDATE
  TO authenticated
  USING (
    status = 'draft'
    AND public.is_clinic_module_enabled(clinic_id, 'smart_emr') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'doctor'])
    )
  )
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'smart_emr') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'doctor'])
    )
  );

-- === emr_prescriptions ===
CREATE POLICY emr_prescriptions_select_clinical
  ON public.emr_prescriptions
  FOR SELECT
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'smart_emr') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'doctor'])
    )
  );

CREATE POLICY emr_prescriptions_insert_clinical
  ON public.emr_prescriptions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'smart_emr') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'doctor'])
    )
  );

CREATE POLICY emr_prescriptions_update_whatsapp_clinical
  ON public.emr_prescriptions
  FOR UPDATE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'smart_emr') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'doctor'])
    )
  )
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'smart_emr') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'doctor'])
    )
  );

-- === emr_attachments ===
CREATE POLICY emr_attachments_select_clinical
  ON public.emr_attachments
  FOR SELECT
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'smart_emr') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'doctor'])
    )
  );

CREATE POLICY emr_attachments_insert_clinical
  ON public.emr_attachments
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'smart_emr') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner', 'doctor'])
    )
  );

CREATE POLICY emr_attachments_delete_owner_clinical
  ON public.emr_attachments
  FOR DELETE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'smart_emr') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

-- ------------------------------------------------------------------------------
-- 7. Private Supabase Storage Bucket (`clinic-emr-media`) & Strict RLS
-- ------------------------------------------------------------------------------

INSERT INTO storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
) VALUES (
  'clinic-emr-media',
  'clinic-emr-media',
  false,
  10485760,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.try_extract_uuid_segment(
  path text,
  segment_index integer
)
RETURNS uuid
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_parts text[];
  v_seg text;
BEGIN
  IF path IS NULL OR segment_index IS NULL OR segment_index < 1 THEN
    RETURN NULL;
  END IF;

  v_parts := string_to_array(path, '/');
  IF array_length(v_parts, 1) IS NULL OR segment_index > array_length(v_parts, 1) THEN
    RETURN NULL;
  END IF;

  v_seg := v_parts[segment_index];
  IF v_seg !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    RETURN NULL;
  END IF;

  RETURN v_seg::uuid;
EXCEPTION
  WHEN others THEN
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.try_extract_uuid_segment(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.try_extract_uuid_segment(text, integer) TO authenticated, service_role;

CREATE POLICY emr_storage_select_clinical
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'clinic-emr-media'
    AND public.try_extract_uuid_segment(name, 1) IS NOT NULL
    AND public.is_clinic_module_enabled(
      public.try_extract_uuid_segment(name, 1),
      'smart_emr'
    ) = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(
        public.try_extract_uuid_segment(name, 1),
        ARRAY['clinic_owner', 'doctor']
      )
    )
  );

CREATE POLICY emr_storage_insert_clinical
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'clinic-emr-media'
    AND public.try_extract_uuid_segment(name, 1) IS NOT NULL
    AND public.is_clinic_module_enabled(
      public.try_extract_uuid_segment(name, 1),
      'smart_emr'
    ) = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(
        public.try_extract_uuid_segment(name, 1),
        ARRAY['clinic_owner', 'doctor']
      )
    )
  );

CREATE POLICY emr_storage_delete_owner_clinical
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'clinic-emr-media'
    AND public.try_extract_uuid_segment(name, 1) IS NOT NULL
    AND public.is_clinic_module_enabled(
      public.try_extract_uuid_segment(name, 1),
      'smart_emr'
    ) = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(
        public.try_extract_uuid_segment(name, 1),
        ARRAY['clinic_owner']
      )
    )
  );
