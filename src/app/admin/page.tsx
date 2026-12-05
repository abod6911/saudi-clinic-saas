import { redirect } from "next/navigation";
import { SetupRequiredBanner } from "@/components/common/SetupRequiredBanner";
import { SuperAdminConsole } from "@/components/admin/SuperAdminConsole";
import { canAccessAdminPanel } from "@/lib/security/rbac";
import { getAuthenticatedContext } from "@/lib/security/session";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type {
  AuditLogRow,
  ClinicFeatureOverrideRow,
  ClinicWithPlan,
  PlanRow,
} from "@/types/database";

export const dynamic = "force-dynamic";

interface RawClinicQueryRow {
  id: string;
  name: string;
  slug: string;
  specialty: ClinicWithPlan["specialty"];
  plan_id: string;
  status: ClinicWithPlan["status"];
  settings: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  plan: PlanRow | PlanRow[] | null;
  clinic_feature_overrides: ClinicFeatureOverrideRow[] | null;
}

export default async function AdminPage() {
  if (!isSupabaseConfigured()) {
    return <SetupRequiredBanner />;
  }

  const ctx = await getAuthenticatedContext();
  if (!ctx) {
    redirect("/login?next=/admin");
  }

  if (!canAccessAdminPanel(ctx.isSuperAdmin ? "super_admin" : null)) {
    redirect("/forbidden");
  }

  const supabase = await createSupabaseServerClient();

  const [plansResult, clinicsResult, auditResult] = await Promise.all([
    supabase
      .from("plans")
      .select(
        "id, code, name_ar, name_en, monthly_price_sar, default_modules, limits, is_active, created_at, updated_at"
      )
      .order("monthly_price_sar", { ascending: true }),
    supabase
      .from("clinics")
      .select(
        "id, name, slug, specialty, plan_id, status, settings, created_at, updated_at, plan:plans(id, code, name_ar, name_en, monthly_price_sar, default_modules, limits, is_active, created_at, updated_at), clinic_feature_overrides(id, clinic_id, module_key, is_enabled, updated_by, updated_at)"
      )
      .order("created_at", { ascending: false }),
    supabase
      .from("audit_logs")
      .select(
        "id, clinic_id, actor_user_id, actor_role, action, entity_type, entity_id, metadata, ip_address, created_at"
      )
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  const plans = (plansResult.data ?? []) as PlanRow[];
  const rawClinics = (clinicsResult.data ?? []) as unknown as RawClinicQueryRow[];
  const clinics: ClinicWithPlan[] = rawClinics
    .map((row) => {
      const planObj = Array.isArray(row.plan) ? row.plan[0] : row.plan;
      if (!planObj) return null;
      return {
        id: row.id,
        name: row.name,
        slug: row.slug,
        specialty: row.specialty,
        plan_id: row.plan_id,
        status: row.status,
        settings: row.settings ?? {},
        created_at: row.created_at,
        updated_at: row.updated_at,
        plan: planObj,
        overrides: row.clinic_feature_overrides ?? [],
      };
    })
    .filter((item): item is ClinicWithPlan => item !== null);

  const auditLogs = (auditResult.data ?? []) as AuditLogRow[];

  return (
    <SuperAdminConsole
      adminEmail={ctx.email}
      plans={plans}
      clinics={clinics}
      auditLogs={auditLogs}
    />
  );
}
