import {
  isValidModuleKey,
  MODULE_KEYS,
  MODULE_REGISTRY,
} from "@/lib/modules/registry";
import type { EffectiveModuleMap, ModuleKey } from "@/types/database";

export interface OverrideRecordInput {
  readonly module_key: string;
  readonly is_enabled: boolean;
}

export type OverrideCollectionInput =
  | readonly OverrideRecordInput[]
  | Readonly<Record<string, boolean | null | undefined>>
  | null
  | undefined;

export interface ResolvedModuleState {
  readonly key: ModuleKey;
  readonly effectiveEnabled: boolean;
  readonly planDefault: boolean;
  readonly overrideValue: boolean | null;
  readonly source: "override" | "plan" | "fallback";
}

export class ModuleDisabledError extends Error {
  public readonly statusCode = 403 as const;
  public readonly code = "MODULE_DISABLED" as const;
  public readonly clinicId: string;
  public readonly moduleKey: ModuleKey;
  public readonly messageAr: string;

  constructor(clinicId: string, moduleKey: ModuleKey) {
    const def = MODULE_REGISTRY[moduleKey];
    super(`Module "${moduleKey}" is disabled for clinic "${clinicId}".`);
    this.name = "ModuleDisabledError";
    this.clinicId = clinicId;
    this.moduleKey = moduleKey;
    this.messageAr = `الموديول (${def.nameAr}) غير مفعّل في باقتك الحالية.`;
  }
}

function isOverrideArray(
  input: OverrideCollectionInput
): input is readonly OverrideRecordInput[] {
  return Array.isArray(input);
}

function normalizeOverrides(
  overrides: OverrideCollectionInput
): Partial<Record<ModuleKey, boolean>> {
  const map: Partial<Record<ModuleKey, boolean>> = {};
  if (!overrides) {
    return map;
  }

  if (isOverrideArray(overrides)) {
    for (const item of overrides) {
      if (
        item &&
        typeof item.module_key === "string" &&
        isValidModuleKey(item.module_key) &&
        typeof item.is_enabled === "boolean"
      ) {
        map[item.module_key] = item.is_enabled;
      }
    }
    return map;
  }

  for (const [key, value] of Object.entries(overrides)) {
    if (isValidModuleKey(key) && typeof value === "boolean") {
      map[key] = value;
    }
  }
  return map;
}

function extractPlanDefault(
  planDefaults: Readonly<Record<string, unknown>> | null | undefined,
  key: ModuleKey
): boolean | undefined {
  if (!planDefaults || typeof planDefaults !== "object") {
    return undefined;
  }
  const raw = planDefaults[key];
  return typeof raw === "boolean" ? raw : undefined;
}

/**
 * Pure deterministic module resolution matching PostgreSQL `is_clinic_module_enabled`:
 *   COALESCE(override.is_enabled, (plan.default_modules->>module_key)::boolean, false)
 */
export function resolveEffectiveModules(
  planDefaults: Readonly<Record<string, unknown>> | null | undefined,
  overrides?: OverrideCollectionInput
): EffectiveModuleMap {
  const normalizedOverrides = normalizeOverrides(overrides);

  const result: EffectiveModuleMap = {
    appointments_whatsapp: false,
    live_queue: false,
    smart_emr: false,
    billing_packages: false,
    auto_recall: false,
    smart_reviews: false,
  };

  for (const key of MODULE_KEYS) {
    const overrideVal = normalizedOverrides[key];
    if (typeof overrideVal === "boolean") {
      result[key] = overrideVal;
      continue;
    }
    const planVal = extractPlanDefault(planDefaults, key);
    result[key] = typeof planVal === "boolean" ? planVal : false;
  }

  return result;
}

/**
 * Deterministic check for a single module key string.
 * Any unknown/invalid module key ALWAYS evaluates to false (fail-closed).
 */
export function resolveEffectiveModule(
  planDefaults: Readonly<Record<string, unknown>> | null | undefined,
  overrides: OverrideCollectionInput,
  moduleKey: string
): boolean {
  if (!isValidModuleKey(moduleKey)) {
    return false;
  }
  const map = resolveEffectiveModules(planDefaults, overrides);
  return map[moduleKey];
}

/**
 * Detailed breakdown per module showing plan default, explicit override, and effective result.
 */
export function resolveModuleStates(
  planDefaults: Readonly<Record<string, unknown>> | null | undefined,
  overrides?: OverrideCollectionInput
): ResolvedModuleState[] {
  const normalizedOverrides = normalizeOverrides(overrides);

  return MODULE_KEYS.map((key) => {
    const rawPlan = extractPlanDefault(planDefaults, key);
    const planDefault = typeof rawPlan === "boolean" ? rawPlan : false;
    const rawOverride = normalizedOverrides[key];
    const overrideValue = typeof rawOverride === "boolean" ? rawOverride : null;

    if (overrideValue !== null) {
      return {
        key,
        effectiveEnabled: overrideValue,
        planDefault,
        overrideValue,
        source: "override" as const,
      };
    }

    if (typeof rawPlan === "boolean") {
      return {
        key,
        effectiveEnabled: rawPlan,
        planDefault,
        overrideValue: null,
        source: "plan" as const,
      };
    }

    return {
      key,
      effectiveEnabled: false,
      planDefault: false,
      overrideValue: null,
      source: "fallback" as const,
    };
  });
}
