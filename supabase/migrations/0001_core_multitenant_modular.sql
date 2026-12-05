-- ==============================================================================
-- Migration: 0001_core_multitenant_modular.sql
-- Purpose:   Multi-Tenant Core Schema, Strict RLS, Security Helper Functions,
--            Modular Package/Feature-Flag Engine, and Immutable Audit Logging.
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ------------------------------------------------------------------------------
-- 1. Tables
-- ------------------------------------------------------------------------------

CREATE TABLE public.plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code IN ('starter', 'growth', 'pro', 'custom')),
  name_ar text NOT NULL CHECK (char_length(trim(name_ar)) > 0),
  name_en text NOT NULL CHECK (char_length(trim(name_en)) > 0),
  monthly_price_sar integer NOT NULL CHECK (monthly_price_sar >= 0),
  default_modules jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(default_modules) = 'object'),
  limits jsonb NOT NULL DEFAULT '{"max_doctors": 3, "max_staff": 5, "max_monthly_reminders": 500}'::jsonb CHECK (jsonb_typeof(limits) = 'object'),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.clinics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 120),
  slug text NOT NULL UNIQUE CHECK (
    slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
    AND char_length(slug) BETWEEN 2 AND 64
  ),
  specialty text NOT NULL CHECK (
    specialty IN ('dental', 'dermatology_laser', 'physiotherapy', 'general')
  ),
  plan_id uuid NOT NULL REFERENCES public.plans(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'suspended', 'trial')
  ),
  settings jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(settings) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.clinic_feature_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  module_key text NOT NULL CHECK (
    module_key IN (
      'appointments_whatsapp',
      'live_queue',
      'smart_emr',
      'billing_packages',
      'auto_recall',
      'smart_reviews'
    )
  ),
  is_enabled boolean NOT NULL,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT clinic_feature_overrides_clinic_module_unique UNIQUE (clinic_id, module_key)
);

CREATE TABLE public.clinic_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid REFERENCES public.clinics(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (
    role IN ('super_admin', 'clinic_owner', 'doctor', 'receptionist')
  ),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT clinic_memberships_scope_check CHECK (
    (role = 'super_admin' AND clinic_id IS NULL)
    OR (role <> 'super_admin' AND clinic_id IS NOT NULL)
  )
);

CREATE TABLE public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id uuid REFERENCES public.clinics(id) ON DELETE SET NULL,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_role text NOT NULL CHECK (
    actor_role IN ('super_admin', 'clinic_owner', 'doctor', 'receptionist', 'system')
  ),
  action text NOT NULL CHECK (char_length(trim(action)) > 0),
  entity_type text NOT NULL CHECK (char_length(trim(entity_type)) > 0),
  entity_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object'),
  ip_address text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------------------------
-- 2. Indexes (Foreign Keys, RLS Lookups, and Audit Queries)
-- ------------------------------------------------------------------------------

CREATE INDEX idx_clinics_plan_id ON public.clinics (plan_id);
CREATE INDEX idx_clinics_status ON public.clinics (status);

CREATE INDEX idx_clinic_feature_overrides_clinic_id
  ON public.clinic_feature_overrides (clinic_id);

CREATE UNIQUE INDEX idx_clinic_memberships_super_admin_unique
  ON public.clinic_memberships (user_id)
  WHERE role = 'super_admin';

CREATE UNIQUE INDEX idx_clinic_memberships_tenant_unique
  ON public.clinic_memberships (clinic_id, user_id)
  WHERE clinic_id IS NOT NULL;

CREATE INDEX idx_clinic_memberships_user_id
  ON public.clinic_memberships (user_id)
  WHERE is_active = true;

CREATE INDEX idx_clinic_memberships_clinic_user_role
  ON public.clinic_memberships (clinic_id, user_id, role)
  WHERE is_active = true;

CREATE INDEX idx_audit_logs_clinic_created_at
  ON public.audit_logs (clinic_id, created_at DESC);

CREATE INDEX idx_audit_logs_actor_created_at
  ON public.audit_logs (actor_user_id, created_at DESC);

CREATE INDEX idx_audit_logs_created_at
  ON public.audit_logs (created_at DESC);

-- ------------------------------------------------------------------------------
-- 3. Timestamp & Audit Immutability Triggers
-- ------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_plans_updated_at
  BEFORE UPDATE ON public.plans
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_clinics_updated_at
  BEFORE UPDATE ON public.clinics
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_clinic_memberships_updated_at
  BEFORE UPDATE ON public.clinic_memberships
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_clinic_feature_overrides_updated_at
  BEFORE UPDATE ON public.clinic_feature_overrides
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.prevent_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'audit_logs is append-only: % operations are forbidden', TG_OP
      USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER trg_audit_logs_append_only
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_log_mutation();

-- ------------------------------------------------------------------------------
-- 4. SECURITY DEFINER Authorization & Module Helper Functions
--    (Fixed search_path = public; EXECUTE revoked from PUBLIC/anon)
-- ------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.auth_is_super_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.clinic_memberships cm
      WHERE cm.user_id = auth.uid()
        AND cm.role = 'super_admin'
        AND cm.clinic_id IS NULL
        AND cm.is_active = true
    );
$$;

CREATE OR REPLACE FUNCTION public.auth_has_clinic_role(
  target_clinic_id uuid,
  allowed_roles text[]
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    auth.uid() IS NOT NULL
    AND allowed_roles IS NOT NULL
    AND (
      (
        'super_admin' = ANY(allowed_roles)
        AND EXISTS (
          SELECT 1
          FROM public.clinic_memberships cm
          WHERE cm.user_id = auth.uid()
            AND cm.role = 'super_admin'
            AND cm.clinic_id IS NULL
            AND cm.is_active = true
        )
      )
      OR (
        target_clinic_id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM public.clinic_memberships cm
          WHERE cm.clinic_id = target_clinic_id
            AND cm.user_id = auth.uid()
            AND cm.is_active = true
            AND cm.role = ANY(allowed_roles)
        )
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.is_clinic_module_enabled(
  target_clinic_id uuid,
  target_module text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN target_clinic_id IS NULL OR target_module IS NULL THEN false
    WHEN target_module NOT IN (
      'appointments_whatsapp',
      'live_queue',
      'smart_emr',
      'billing_packages',
      'auto_recall',
      'smart_reviews'
    ) THEN false
    WHEN NOT (
      current_user IN ('service_role', 'postgres', 'supabase_admin')
      OR public.auth_is_super_admin()
      OR public.auth_has_clinic_role(
        target_clinic_id,
        ARRAY['clinic_owner', 'doctor', 'receptionist']
      )
    ) THEN false
    ELSE COALESCE(
      (
        SELECT COALESCE(
          cfo.is_enabled,
          (p.default_modules ->> target_module)::boolean,
          false
        )
        FROM public.clinics c
        JOIN public.plans p ON p.id = c.plan_id
        LEFT JOIN public.clinic_feature_overrides cfo
          ON cfo.clinic_id = c.id
          AND cfo.module_key = target_module
        WHERE c.id = target_clinic_id
      ),
      false
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.auth_is_super_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.auth_is_super_admin() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.auth_has_clinic_role(uuid, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.auth_has_clinic_role(uuid, text[]) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_clinic_module_enabled(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_clinic_module_enabled(uuid, text) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 5. Table Privileges (Least Privilege & Append-Only Audit Logs)
-- ------------------------------------------------------------------------------

REVOKE ALL ON public.plans FROM anon;
REVOKE ALL ON public.clinics FROM anon;
REVOKE ALL ON public.clinic_feature_overrides FROM anon;
REVOKE ALL ON public.clinic_memberships FROM anon;
REVOKE ALL ON public.audit_logs FROM anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.plans TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.clinics TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.clinic_feature_overrides TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.clinic_memberships TO authenticated;

REVOKE UPDATE, DELETE ON public.audit_logs FROM authenticated;
GRANT SELECT, INSERT ON public.audit_logs TO authenticated;

-- ------------------------------------------------------------------------------
-- 6. Enable & FORCE Row Level Security on All Tables
-- ------------------------------------------------------------------------------

ALTER TABLE public.plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plans FORCE ROW LEVEL SECURITY;

ALTER TABLE public.clinics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinics FORCE ROW LEVEL SECURITY;

ALTER TABLE public.clinic_feature_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinic_feature_overrides FORCE ROW LEVEL SECURITY;

ALTER TABLE public.clinic_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinic_memberships FORCE ROW LEVEL SECURITY;

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs FORCE ROW LEVEL SECURITY;

-- ------------------------------------------------------------------------------
-- 7. Strict RLS Policies
-- ------------------------------------------------------------------------------

-- === plans ===
CREATE POLICY plans_select_authenticated
  ON public.plans
  FOR SELECT
  TO authenticated
  USING (is_active = true OR public.auth_is_super_admin());

CREATE POLICY plans_insert_super_admin
  ON public.plans
  FOR INSERT
  TO authenticated
  WITH CHECK (public.auth_is_super_admin());

CREATE POLICY plans_update_super_admin
  ON public.plans
  FOR UPDATE
  TO authenticated
  USING (public.auth_is_super_admin())
  WITH CHECK (public.auth_is_super_admin());

CREATE POLICY plans_delete_super_admin
  ON public.plans
  FOR DELETE
  TO authenticated
  USING (public.auth_is_super_admin());

-- === clinics ===
CREATE POLICY clinics_select_scoped
  ON public.clinics
  FOR SELECT
  TO authenticated
  USING (
    public.auth_is_super_admin()
    OR public.auth_has_clinic_role(
      id,
      ARRAY['clinic_owner', 'doctor', 'receptionist']
    )
  );

CREATE POLICY clinics_insert_super_admin
  ON public.clinics
  FOR INSERT
  TO authenticated
  WITH CHECK (public.auth_is_super_admin());

CREATE POLICY clinics_update_super_admin
  ON public.clinics
  FOR UPDATE
  TO authenticated
  USING (public.auth_is_super_admin())
  WITH CHECK (public.auth_is_super_admin());

CREATE POLICY clinics_delete_super_admin
  ON public.clinics
  FOR DELETE
  TO authenticated
  USING (public.auth_is_super_admin());

-- === clinic_feature_overrides ===
CREATE POLICY overrides_select_scoped
  ON public.clinic_feature_overrides
  FOR SELECT
  TO authenticated
  USING (
    public.auth_is_super_admin()
    OR public.auth_has_clinic_role(
      clinic_id,
      ARRAY['clinic_owner', 'doctor', 'receptionist']
    )
  );

CREATE POLICY overrides_insert_super_admin
  ON public.clinic_feature_overrides
  FOR INSERT
  TO authenticated
  WITH CHECK (public.auth_is_super_admin());

CREATE POLICY overrides_update_super_admin
  ON public.clinic_feature_overrides
  FOR UPDATE
  TO authenticated
  USING (public.auth_is_super_admin())
  WITH CHECK (public.auth_is_super_admin());

CREATE POLICY overrides_delete_super_admin
  ON public.clinic_feature_overrides
  FOR DELETE
  TO authenticated
  USING (public.auth_is_super_admin());

-- === clinic_memberships ===
-- Doctors and receptionists can read ONLY their own membership row (cannot export clinic rosters).
-- Clinic owners can read memberships for their own clinic.
-- Super admins can read and manage all memberships.
CREATE POLICY memberships_select_scoped
  ON public.clinic_memberships
  FOR SELECT
  TO authenticated
  USING (
    public.auth_is_super_admin()
    OR user_id = (SELECT auth.uid())
    OR (
      clinic_id IS NOT NULL
      AND public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

CREATE POLICY memberships_insert_super_admin
  ON public.clinic_memberships
  FOR INSERT
  TO authenticated
  WITH CHECK (public.auth_is_super_admin());

CREATE POLICY memberships_update_super_admin
  ON public.clinic_memberships
  FOR UPDATE
  TO authenticated
  USING (public.auth_is_super_admin())
  WITH CHECK (public.auth_is_super_admin());

CREATE POLICY memberships_delete_super_admin
  ON public.clinic_memberships
  FOR DELETE
  TO authenticated
  USING (public.auth_is_super_admin());

-- === audit_logs (Append-Only) ===
-- Receptionists and doctors are explicitly denied SELECT.
-- Clinic owners see only logs for their clinic; super_admin sees all logs.
CREATE POLICY audit_logs_select_scoped
  ON public.audit_logs
  FOR SELECT
  TO authenticated
  USING (
    public.auth_is_super_admin()
    OR (
      clinic_id IS NOT NULL
      AND public.auth_has_clinic_role(clinic_id, ARRAY['clinic_owner'])
    )
  );

-- Controlled INSERT: actor_user_id must match authenticated caller and role must be verified.
CREATE POLICY audit_logs_insert_controlled
  ON public.audit_logs
  FOR INSERT
  TO authenticated
  WITH CHECK (
    actor_user_id = (SELECT auth.uid())
    AND (
      (actor_role = 'super_admin' AND public.auth_is_super_admin())
      OR (
        clinic_id IS NOT NULL
        AND actor_role IN ('clinic_owner', 'doctor', 'receptionist')
        AND public.auth_has_clinic_role(clinic_id, ARRAY[actor_role])
      )
    )
  );
-- Explicitly NO UPDATE or DELETE policies on public.audit_logs.
