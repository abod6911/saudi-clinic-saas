export type PlanCode = "starter" | "growth" | "pro" | "custom";

export type ClinicSpecialty =
  | "dental"
  | "dermatology_laser"
  | "physiotherapy"
  | "general";

export type ClinicStatus = "active" | "suspended" | "trial";

export type TenantRole = "clinic_owner" | "doctor" | "receptionist";

export type AppRole = "super_admin" | TenantRole;

export type AuditActorRole = AppRole | "system";

export type ModuleKey =
  | "appointments_whatsapp"
  | "live_queue"
  | "smart_emr"
  | "billing_packages"
  | "auto_recall"
  | "smart_reviews";

export type EffectiveModuleMap = Record<ModuleKey, boolean>;

export interface PlanLimits {
  max_doctors: number;
  max_staff: number;
  max_monthly_reminders: number;
}

export interface PlanRow {
  id: string;
  code: PlanCode;
  name_ar: string;
  name_en: string;
  monthly_price_sar: number;
  default_modules: Record<string, boolean>;
  limits: PlanLimits;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ClinicRow {
  id: string;
  name: string;
  slug: string;
  specialty: ClinicSpecialty;
  plan_id: string;
  status: ClinicStatus;
  settings: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface ClinicFeatureOverrideRow {
  id: string;
  clinic_id: string;
  module_key: ModuleKey;
  is_enabled: boolean;
  updated_by: string | null;
  updated_at: string;
}

export interface ClinicMembershipRow {
  id: string;
  clinic_id: string | null;
  user_id: string;
  role: AppRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface AuditLogRow {
  id: string;
  clinic_id: string | null;
  actor_user_id: string | null;
  actor_role: AuditActorRole;
  action: string;
  entity_type: string;
  entity_id: string | null;
  metadata: Record<string, unknown>;
  ip_address: string | null;
  created_at: string;
}

export interface ClinicWithPlan extends ClinicRow {
  plan: PlanRow;
  overrides: ClinicFeatureOverrideRow[];
}
