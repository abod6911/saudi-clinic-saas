-- ==============================================================================
-- Migration: 0003_patients_doctors_appointments.sql
-- Purpose:   Phase 2 — Clinic Doctors Directory, Patient Registry,
--            Appointments with Overlap Protection, Waitlist, WhatsApp Reminders,
--            Strict Layer-3 Module-Gated RLS, and Zero-PII Token RPCs.
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ------------------------------------------------------------------------------
-- 1. Tables
-- ------------------------------------------------------------------------------

CREATE TABLE public.doctors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  full_name text NOT NULL CHECK (char_length(trim(full_name)) BETWEEN 2 AND 120),
  specialty text NOT NULL CHECK (char_length(trim(specialty)) BETWEEN 2 AND 100),
  slot_duration_minutes integer NOT NULL DEFAULT 30 CHECK (
    slot_duration_minutes BETWEEN 10 AND 180
  ),
  commission_rate numeric(5,2) NOT NULL DEFAULT 0 CHECK (
    commission_rate >= 0 AND commission_rate <= 100
  ),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.patients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  full_name text NOT NULL CHECK (char_length(trim(full_name)) BETWEEN 2 AND 120),
  phone text NOT NULL CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
  phone_last4 text GENERATED ALWAYS AS (right(phone, 4)) STORED,
  national_id text CHECK (
    national_id IS NULL OR national_id ~ '^[0-9]{10}$'
  ),
  gender text NOT NULL CHECK (gender IN ('male', 'female')),
  date_of_birth date,
  notes text NOT NULL DEFAULT '',
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT patients_clinic_phone_unique UNIQUE (clinic_id, phone)
);

CREATE TABLE public.appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE RESTRICT,
  doctor_id uuid NOT NULL REFERENCES public.doctors(id) ON DELETE RESTRICT,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'scheduled' CHECK (
    status IN (
      'scheduled',
      'waiting',
      'in_progress',
      'completed',
      'no_show',
      'cancelled'
    )
  ),
  service_label text NOT NULL DEFAULT 'استشارة طبية' CHECK (
    char_length(trim(service_label)) BETWEEN 2 AND 120
  ),
  confirmation_token uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  confirmed_at timestamptz,
  cancellation_reason text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT appointments_time_order_check CHECK (ends_at > starts_at),
  CONSTRAINT appointments_no_doctor_overlap
    EXCLUDE USING gist (
      clinic_id WITH =,
      doctor_id WITH =,
      tstzrange(starts_at, ends_at, '[)') WITH &&
    )
    WHERE (status IN ('scheduled', 'waiting', 'in_progress'))
);

CREATE TABLE public.appointment_waitlist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  doctor_id uuid REFERENCES public.doctors(id) ON DELETE SET NULL,
  preferred_date date NOT NULL,
  notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'waiting' CHECK (
    status IN ('waiting', 'converted', 'dismissed')
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.whatsapp_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  appointment_id uuid NOT NULL REFERENCES public.appointments(id) ON DELETE CASCADE,
  reminder_type text NOT NULL CHECK (
    reminder_type IN ('t_minus_24h', 't_minus_2h', 'manual_confirmation')
  ),
  recipient_phone text NOT NULL CHECK (recipient_phone ~ '^\+[1-9][0-9]{7,14}$'),
  scheduled_for timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'sent', 'sandbox_logged', 'failed', 'cancelled')
  ),
  provider_message_id text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  sent_at timestamptz,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------------------------
-- 2. Indexes (Tenant Isolation, Instant Search, Agenda & Reminder Dispatch)
-- ------------------------------------------------------------------------------

CREATE INDEX idx_doctors_clinic_active
  ON public.doctors (clinic_id, is_active);

CREATE INDEX idx_doctors_user_id
  ON public.doctors (user_id)
  WHERE user_id IS NOT NULL;

CREATE INDEX idx_patients_clinic_phone_last4
  ON public.patients (clinic_id, phone_last4);

CREATE INDEX idx_patients_clinic_national_id
  ON public.patients (clinic_id, national_id)
  WHERE national_id IS NOT NULL;

CREATE INDEX idx_patients_clinic_created_at
  ON public.patients (clinic_id, created_at DESC);

CREATE INDEX idx_appointments_clinic_starts_at
  ON public.appointments (clinic_id, starts_at);

CREATE INDEX idx_appointments_clinic_doctor_starts
  ON public.appointments (clinic_id, doctor_id, starts_at);

CREATE INDEX idx_appointments_clinic_patient
  ON public.appointments (clinic_id, patient_id, starts_at DESC);

CREATE INDEX idx_waitlist_clinic_date_status
  ON public.appointment_waitlist (clinic_id, preferred_date, status);

CREATE INDEX idx_waitlist_clinic_doctor_date
  ON public.appointment_waitlist (clinic_id, doctor_id, preferred_date)
  WHERE status = 'waiting';

CREATE INDEX idx_whatsapp_reminders_clinic_status_scheduled
  ON public.whatsapp_reminders (clinic_id, status, scheduled_for);

CREATE INDEX idx_whatsapp_reminders_appointment_id
  ON public.whatsapp_reminders (appointment_id);

-- ------------------------------------------------------------------------------
-- 3. Timestamp & Cross-Tenant Integrity Triggers
-- ------------------------------------------------------------------------------

CREATE TRIGGER trg_doctors_updated_at
  BEFORE UPDATE ON public.doctors
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_patients_updated_at
  BEFORE UPDATE ON public.patients
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_appointments_updated_at
  BEFORE UPDATE ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_appointment_waitlist_updated_at
  BEFORE UPDATE ON public.appointment_waitlist
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_whatsapp_reminders_updated_at
  BEFORE UPDATE ON public.whatsapp_reminders
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.enforce_appointment_tenant_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_patient_clinic uuid;
  v_doctor_clinic uuid;
BEGIN
  SELECT clinic_id INTO v_patient_clinic FROM public.patients WHERE id = NEW.patient_id;
  SELECT clinic_id INTO v_doctor_clinic FROM public.doctors WHERE id = NEW.doctor_id;

  IF v_patient_clinic IS NULL OR v_patient_clinic <> NEW.clinic_id THEN
    RAISE EXCEPTION 'Cross-tenant patient reference denied'
      USING ERRCODE = '42501';
  END IF;

  IF v_doctor_clinic IS NULL OR v_doctor_clinic <> NEW.clinic_id THEN
    RAISE EXCEPTION 'Cross-tenant doctor reference denied'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_appointments_tenant_integrity
  BEFORE INSERT OR UPDATE ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_appointment_tenant_integrity();

CREATE OR REPLACE FUNCTION public.enforce_waitlist_tenant_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_patient_clinic uuid;
  v_doctor_clinic uuid;
BEGIN
  SELECT clinic_id INTO v_patient_clinic FROM public.patients WHERE id = NEW.patient_id;
  IF v_patient_clinic IS NULL OR v_patient_clinic <> NEW.clinic_id THEN
    RAISE EXCEPTION 'Cross-tenant waitlist patient reference denied'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.doctor_id IS NOT NULL THEN
    SELECT clinic_id INTO v_doctor_clinic FROM public.doctors WHERE id = NEW.doctor_id;
    IF v_doctor_clinic IS NULL OR v_doctor_clinic <> NEW.clinic_id THEN
      RAISE EXCEPTION 'Cross-tenant waitlist doctor reference denied'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_waitlist_tenant_integrity
  BEFORE INSERT OR UPDATE ON public.appointment_waitlist
  FOR EACH ROW EXECUTE FUNCTION public.enforce_waitlist_tenant_integrity();

CREATE OR REPLACE FUNCTION public.enforce_reminder_tenant_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_appt_clinic uuid;
BEGIN
  SELECT clinic_id INTO v_appt_clinic FROM public.appointments WHERE id = NEW.appointment_id;
  IF v_appt_clinic IS NULL OR v_appt_clinic <> NEW.clinic_id THEN
    RAISE EXCEPTION 'Cross-tenant reminder appointment reference denied'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_reminders_tenant_integrity
  BEFORE INSERT OR UPDATE ON public.whatsapp_reminders
  FOR EACH ROW EXECUTE FUNCTION public.enforce_reminder_tenant_integrity();

-- ------------------------------------------------------------------------------
-- 4. Table Privileges (Zero anon direct table access)
-- ------------------------------------------------------------------------------

REVOKE ALL ON public.doctors FROM anon;
REVOKE ALL ON public.patients FROM anon;
REVOKE ALL ON public.appointments FROM anon;
REVOKE ALL ON public.appointment_waitlist FROM anon;
REVOKE ALL ON public.whatsapp_reminders FROM anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.doctors TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.patients TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.appointments TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.appointment_waitlist TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.whatsapp_reminders TO authenticated;

-- ------------------------------------------------------------------------------
-- 5. Enable & FORCE Row Level Security
-- ------------------------------------------------------------------------------

ALTER TABLE public.doctors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctors FORCE ROW LEVEL SECURITY;

ALTER TABLE public.patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patients FORCE ROW LEVEL SECURITY;

ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments FORCE ROW LEVEL SECURITY;

ALTER TABLE public.appointment_waitlist ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointment_waitlist FORCE ROW LEVEL SECURITY;

ALTER TABLE public.whatsapp_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_reminders FORCE ROW LEVEL SECURITY;

-- ------------------------------------------------------------------------------
-- 6. Strict RLS Policies
-- ------------------------------------------------------------------------------

-- === doctors ===
CREATE POLICY doctors_select_scoped
  ON public.doctors
  FOR SELECT
  TO authenticated
  USING (
    public.auth_is_super_admin()
    OR public.auth_has_clinic_role(
      clinic_id,
      ARRAY['clinic_owner', 'doctor', 'receptionist']
    )
  );

CREATE POLICY doctors_insert_owner
  ON public.doctors
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.auth_is_super_admin()
    OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
  );

CREATE POLICY doctors_update_owner
  ON public.doctors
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

CREATE POLICY doctors_delete_owner
  ON public.doctors
  FOR DELETE
  TO authenticated
  USING (
    public.auth_is_super_admin()
    OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
  );

-- === patients ===
-- Note: doctor & receptionist have NO DELETE policy on patients.
CREATE POLICY patients_select_scoped
  ON public.patients
  FOR SELECT
  TO authenticated
  USING (
    public.auth_is_super_admin()
    OR public.auth_has_clinic_role(
      clinic_id,
      ARRAY['clinic_owner', 'doctor', 'receptionist']
    )
  );

CREATE POLICY patients_insert_scoped
  ON public.patients
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.auth_is_super_admin()
    OR public.auth_has_clinic_role(
      clinic_id,
      ARRAY['clinic_owner', 'receptionist', 'doctor']
    )
  );

CREATE POLICY patients_update_scoped
  ON public.patients
  FOR UPDATE
  TO authenticated
  USING (
    public.auth_is_super_admin()
    OR public.auth_has_clinic_role(
      clinic_id,
      ARRAY['clinic_owner', 'receptionist', 'doctor']
    )
  )
  WITH CHECK (
    public.auth_is_super_admin()
    OR public.auth_has_clinic_role(
      clinic_id,
      ARRAY['clinic_owner', 'receptionist', 'doctor']
    )
  );

CREATE POLICY patients_delete_owner_only
  ON public.patients
  FOR DELETE
  TO authenticated
  USING (
    public.auth_is_super_admin()
    OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
  );

-- === appointments (Layer 3 DB Module Gate: appointments_whatsapp) ===
CREATE POLICY appointments_select_module_gated
  ON public.appointments
  FOR SELECT
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'appointments_whatsapp') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(
        clinic_id,
        ARRAY['clinic_owner', 'doctor', 'receptionist']
      )
    )
  );

CREATE POLICY appointments_insert_module_gated
  ON public.appointments
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'appointments_whatsapp') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(
        clinic_id,
        ARRAY['clinic_owner', 'doctor', 'receptionist']
      )
    )
  );

CREATE POLICY appointments_update_module_gated
  ON public.appointments
  FOR UPDATE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'appointments_whatsapp') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(
        clinic_id,
        ARRAY['clinic_owner', 'doctor', 'receptionist']
      )
    )
  )
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'appointments_whatsapp') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(
        clinic_id,
        ARRAY['clinic_owner', 'doctor', 'receptionist']
      )
    )
  );

CREATE POLICY appointments_delete_owner_module_gated
  ON public.appointments
  FOR DELETE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'appointments_whatsapp') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

-- === appointment_waitlist (Layer 3 DB Module Gate: appointments_whatsapp) ===
CREATE POLICY waitlist_select_module_gated
  ON public.appointment_waitlist
  FOR SELECT
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'appointments_whatsapp') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(
        clinic_id,
        ARRAY['clinic_owner', 'doctor', 'receptionist']
      )
    )
  );

CREATE POLICY waitlist_insert_module_gated
  ON public.appointment_waitlist
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'appointments_whatsapp') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(
        clinic_id,
        ARRAY['clinic_owner', 'doctor', 'receptionist']
      )
    )
  );

CREATE POLICY waitlist_update_module_gated
  ON public.appointment_waitlist
  FOR UPDATE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'appointments_whatsapp') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(
        clinic_id,
        ARRAY['clinic_owner', 'doctor', 'receptionist']
      )
    )
  )
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'appointments_whatsapp') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(
        clinic_id,
        ARRAY['clinic_owner', 'doctor', 'receptionist']
      )
    )
  );

CREATE POLICY waitlist_delete_owner_module_gated
  ON public.appointment_waitlist
  FOR DELETE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'appointments_whatsapp') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

-- === whatsapp_reminders (Layer 3 DB Module Gate: appointments_whatsapp) ===
CREATE POLICY reminders_select_module_gated
  ON public.whatsapp_reminders
  FOR SELECT
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'appointments_whatsapp') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(
        clinic_id,
        ARRAY['clinic_owner', 'doctor', 'receptionist']
      )
    )
  );

CREATE POLICY reminders_insert_module_gated
  ON public.whatsapp_reminders
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'appointments_whatsapp') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(
        clinic_id,
        ARRAY['clinic_owner', 'doctor', 'receptionist']
      )
    )
  );

CREATE POLICY reminders_update_module_gated
  ON public.whatsapp_reminders
  FOR UPDATE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'appointments_whatsapp') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(
        clinic_id,
        ARRAY['clinic_owner', 'doctor', 'receptionist']
      )
    )
  )
  WITH CHECK (
    public.is_clinic_module_enabled(clinic_id, 'appointments_whatsapp') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(
        clinic_id,
        ARRAY['clinic_owner', 'doctor', 'receptionist']
      )
    )
  );

CREATE POLICY reminders_delete_owner_module_gated
  ON public.whatsapp_reminders
  FOR DELETE
  TO authenticated
  USING (
    public.is_clinic_module_enabled(clinic_id, 'appointments_whatsapp') = true
    AND (
      public.auth_is_super_admin()
      OR public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

-- ------------------------------------------------------------------------------
-- 7. Public Zero-PII Confirmation Token RPC Functions
--    (Strictly scoped by unguessable UUID token; NEVER leaks patient PII or IDs)
-- ------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_appointment_confirmation_preview(
  target_token uuid
)
RETURNS TABLE (
  clinic_name text,
  doctor_name text,
  service_label text,
  starts_at timestamptz,
  ends_at timestamptz,
  status text,
  confirmed_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    c.name AS clinic_name,
    d.full_name AS doctor_name,
    a.service_label,
    a.starts_at,
    a.ends_at,
    a.status,
    a.confirmed_at
  FROM public.appointments a
  JOIN public.clinics c ON c.id = a.clinic_id
  JOIN public.doctors d ON d.id = a.doctor_id
  JOIN public.plans p ON p.id = c.plan_id
  LEFT JOIN public.clinic_feature_overrides cfo
    ON cfo.clinic_id = c.id
    AND cfo.module_key = 'appointments_whatsapp'
  WHERE a.confirmation_token = target_token
    AND COALESCE(
      cfo.is_enabled,
      (p.default_modules ->> 'appointments_whatsapp')::boolean,
      false
    ) = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.respond_to_appointment_token(
  target_token uuid,
  decision text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_appt RECORD;
  v_module_enabled boolean;
  v_now timestamptz := now();
BEGIN
  IF target_token IS NULL OR decision NOT IN ('confirm', 'cancel') THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'INVALID_INPUT',
      'message_ar', 'طلب غير صالح.'
    );
  END IF;

  SELECT
    a.id,
    a.clinic_id,
    a.status,
    a.confirmed_at,
    a.starts_at,
    COALESCE(
      cfo.is_enabled,
      (p.default_modules ->> 'appointments_whatsapp')::boolean,
      false
    ) AS module_enabled
  INTO v_appt
  FROM public.appointments a
  JOIN public.clinics c ON c.id = a.clinic_id
  JOIN public.plans p ON p.id = c.plan_id
  LEFT JOIN public.clinic_feature_overrides cfo
    ON cfo.clinic_id = c.id
    AND cfo.module_key = 'appointments_whatsapp'
  WHERE a.confirmation_token = target_token
  FOR UPDATE OF a;

  IF NOT FOUND OR v_appt.module_enabled IS DISTINCT FROM true THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'NOT_FOUND',
      'message_ar', 'رابط الموعد غير صالح أو لم يعد متاحاً.'
    );
  END IF;

  IF v_appt.status <> 'scheduled' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'INVALID_STATE',
      'status', v_appt.status,
      'message_ar', 'لا يمكن تعديل حالة هذا الموعد في وضعه الحالي.'
    );
  END IF;

  IF decision = 'confirm' THEN
    UPDATE public.appointments
    SET confirmed_at = COALESCE(confirmed_at, v_now)
    WHERE id = v_appt.id;

    INSERT INTO public.audit_logs (
      clinic_id,
      actor_user_id,
      actor_role,
      action,
      entity_type,
      entity_id,
      metadata
    ) VALUES (
      v_appt.clinic_id,
      NULL,
      'system',
      'appointment.patient_confirmed',
      'appointment',
      v_appt.id::text,
      jsonb_build_object('via', 'public_confirmation_token')
    );

    RETURN jsonb_build_object(
      'ok', true,
      'code', 'CONFIRMED',
      'status', 'scheduled',
      'confirmed_at', COALESCE(v_appt.confirmed_at, v_now),
      'message_ar', 'تم تأكيد حضورك للموعد بنجاح. نسعد بخدمتك.'
    );
  ELSE
    UPDATE public.appointments
    SET
      status = 'cancelled',
      cancellation_reason = 'إلغاء من قبل المريض عبر رابط التأكيد'
    WHERE id = v_appt.id;

    UPDATE public.whatsapp_reminders
    SET status = 'cancelled'
    WHERE appointment_id = v_appt.id
      AND status = 'pending';

    INSERT INTO public.audit_logs (
      clinic_id,
      actor_user_id,
      actor_role,
      action,
      entity_type,
      entity_id,
      metadata
    ) VALUES (
      v_appt.clinic_id,
      NULL,
      'system',
      'appointment.patient_cancelled',
      'appointment',
      v_appt.id::text,
      jsonb_build_object('via', 'public_confirmation_token')
    );

    RETURN jsonb_build_object(
      'ok', true,
      'code', 'CANCELLED',
      'status', 'cancelled',
      'confirmed_at', NULL,
      'message_ar', 'تم إلغاء الموعد بنجاح وإتاحة الوقت للمرضى الآخرين.'
    );
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.get_appointment_confirmation_preview(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_appointment_confirmation_preview(uuid) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.respond_to_appointment_token(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.respond_to_appointment_token(uuid, text) TO anon, authenticated;
