import {
  ModuleDisabledError,
  resolveEffectiveModules,
  type OverrideRecordInput,
} from "@/lib/modules/pure-resolver";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { EffectiveModuleMap, ModuleKey } from "@/types/database";

export {
  ModuleDisabledError,
  resolveEffectiveModule,
  resolveEffectiveModules,
  resolveModuleStates,
  type OverrideCollectionInput,
  type OverrideRecordInput,
  type ResolvedModuleState,
} from "@/lib/modules/pure-resolver";

interface ClinicPlanQueryRow {
  id: string;
  plan:
    | { default_modules: Record<string, unknown> }
    | { default_modules: Record<string, unknown> }[]
    | null;
  clinic_feature_overrides: OverrideRecordInput[] | null;
}

/**
 * Server-side resolver: loads a clinic's plan defaults + feature overrides via RLS-governed
 * Supabase server client and computes the deterministic EffectiveModuleMap.
 */
export async function getClinicEffectiveModules(
  clinicId: string
): Promise<EffectiveModuleMap> {
  const supabase = await createSupabaseServerClient();

  const { data, error } = await supabase
    .from("clinics")
    .select(
      "id, plan:plans(default_modules), clinic_feature_overrides(module_key, is_enabled)"
    )
    .eq("id", clinicId)
    .maybeSingle();

  if (error || !data) {
    return resolveEffectiveModules(null, null);
  }

  const row = data as unknown as ClinicPlanQueryRow;
  const planObj = Array.isArray(row.plan) ? row.plan[0] : row.plan;
  const defaults = planObj?.default_modules ?? null;
  const overrides = row.clinic_feature_overrides ?? [];

  return resolveEffectiveModules(defaults, overrides);
}

/**
 * Layer 3 Server/API enforcement gate.
 * Verifies module enablement for the given clinic and throws ModuleDisabledError (403) if disabled.
 */
export async function requireClinicModule(
  clinicId: string,
  moduleKey: ModuleKey
): Promise<EffectiveModuleMap> {
  const effective = await getClinicEffectiveModules(clinicId);
  if (!effective[moduleKey]) {
    throw new ModuleDisabledError(clinicId, moduleKey);
  }
  return effective;
}
