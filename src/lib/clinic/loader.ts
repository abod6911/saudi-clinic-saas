import { redirect } from "next/navigation";
import { resolveEffectiveModules } from "@/lib/modules/resolver";
import { clampIdleTimeoutMinutes } from "@/lib/security/idle";
import {
  getVisibleModulesForRole,
  isTenantRole,
} from "@/lib/security/rbac";
import {
  getAuthenticatedContext,
  resolveRoleForClinic,
} from "@/lib/security/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { clinicSlugSchema } from "@/lib/validation/schemas";
import type { ModuleDefinition } from "@/lib/modules/registry";
import type {
  AppRole,
  ClinicFeatureOverrideRow,
  ClinicWithPlan,
  EffectiveModuleMap,
  PlanRow,
} from "@/types/database";

export interface ClinicWorkspaceContext {
  userId: string;
  userEmail: string;
  isSuperAdmin: boolean;
  actualRole: AppRole;
  effectiveViewRole: AppRole;
  isSimulatingRole: boolean;
  clinic: ClinicWithPlan;
  effectiveModules: EffectiveModuleMap;
  visibleModules: ModuleDefinition[];
  idleTimeoutMinutes: number;
}

interface RawClinicWorkspaceRow {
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

export async function loadClinicWorkspaceContext(
  slug: string,
  previewAsParam?: string
): Promise<ClinicWorkspaceContext | null> {
  const parsedSlug = clinicSlugSchema.safeParse(slug);
  if (!parsedSlug.success) {
    return null;
  }

  const ctx = await getAuthenticatedContext();
  if (!ctx) {
    redirect(`/login?next=/clinic/${encodeURIComponent(parsedSlug.data)}`);
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("clinics")
    .select(
      "id, name, slug, specialty, plan_id, status, settings, created_at, updated_at, plan:plans(id, code, name_ar, name_en, monthly_price_sar, default_modules, limits, is_active, created_at, updated_at), clinic_feature_overrides(id, clinic_id, module_key, is_enabled, updated_by, updated_at)"
    )
    .eq("slug", parsedSlug.data)
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  const row = data as unknown as RawClinicWorkspaceRow;
  const planObj = Array.isArray(row.plan) ? row.plan[0] : row.plan;
  if (!planObj) {
    return null;
  }

  const actualRole = resolveRoleForClinic(ctx, row.id);
  if (!actualRole) {
    redirect("/forbidden");
  }

  const clinic: ClinicWithPlan = {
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

  // ONLY super_admin may simulate tenant roles via ?as= query parameter.
  // Non-super_admin users ALWAYS execute under their real DB membership role.
  let effectiveViewRole: AppRole = actualRole;
  let isSimulatingRole = false;
  if (ctx.isSuperAdmin) {
    if (previewAsParam && isTenantRole(previewAsParam)) {
      effectiveViewRole = previewAsParam;
      isSimulatingRole = true;
    } else {
      effectiveViewRole = "clinic_owner";
      isSimulatingRole = true;
    }
  }

  const effectiveModules = resolveEffectiveModules(
    clinic.plan.default_modules,
    clinic.overrides
  );

  const visibleModules = getVisibleModulesForRole(
    effectiveModules,
    effectiveViewRole
  );

  let idleTimeoutMinutes = clampIdleTimeoutMinutes(10);
  try {
    const { data: secPolicy } = await supabase
      .from("clinic_security_policies")
      .select("idle_timeout_minutes")
      .eq("clinic_id", clinic.id)
      .maybeSingle();
    if (
      secPolicy &&
      typeof secPolicy.idle_timeout_minutes === "number"
    ) {
      idleTimeoutMinutes = clampIdleTimeoutMinutes(
        secPolicy.idle_timeout_minutes
      );
    }
  } catch {
    // Gracefully fall back to 10-minute default if 0008 migration is not yet applied
  }

  return {
    userId: ctx.userId,
    userEmail: ctx.email,
    isSuperAdmin: ctx.isSuperAdmin,
    actualRole,
    effectiveViewRole,
    isSimulatingRole,
    clinic,
    effectiveModules,
    visibleModules,
    idleTimeoutMinutes,
  };
}
