import {
  getModuleDefinition,
  isValidModuleKey,
  type ModuleDefinition,
} from "@/lib/modules/registry";
import {
  ModuleDisabledError,
  requireClinicModule,
} from "@/lib/modules/resolver";
import { canAccessModule } from "@/lib/security/rbac";
import type { AppRole, EffectiveModuleMap, ModuleKey } from "@/types/database";

export type ModuleGuardDenialReason =
  | "invalid_module"
  | "module_disabled"
  | "role_forbidden";

export type ModuleGuardResult =
  | {
      readonly allowed: true;
      readonly status: 200;
      readonly module: ModuleDefinition;
    }
  | {
      readonly allowed: false;
      readonly status: 403;
      readonly reason: ModuleGuardDenialReason;
      readonly messageAr: string;
      readonly module: ModuleDefinition | null;
    };

/**
 * Pure deterministic Layer 2 / Layer 3 evaluator for route & API module guards.
 * Enforces:
 * 1. Valid module key in the 6-module registry
 * 2. Module is effectively enabled for the clinic (plan + overrides)
 * 3. Active role is permitted by the RBAC matrix
 */
export function evaluateModuleAccess(params: {
  moduleKey: string;
  effectiveModules: EffectiveModuleMap;
  role: AppRole | null | undefined;
}): ModuleGuardResult {
  const { moduleKey, effectiveModules, role } = params;

  if (!isValidModuleKey(moduleKey)) {
    return {
      allowed: false,
      status: 403,
      reason: "invalid_module",
      messageAr: "الموديول المطلوب غير معرّف في النظام.",
      module: null,
    };
  }

  const definition = getModuleDefinition(moduleKey);

  if (!effectiveModules[moduleKey]) {
    return {
      allowed: false,
      status: 403,
      reason: "module_disabled",
      messageAr: "الموديول غير مفعّل في باقتك الحالية",
      module: definition,
    };
  }

  if (!canAccessModule(role, moduleKey)) {
    return {
      allowed: false,
      status: 403,
      reason: "role_forbidden",
      messageAr: "صلاحيات دورك الوظيفي لا تسمح بالوصول إلى هذا الموديول.",
      module: definition,
    };
  }

  return {
    allowed: true,
    status: 200,
    module: definition,
  };
}

/**
 * Server-side combined Layer 3 guard for API endpoints and Server Actions.
 * Calls `requireClinicModule(clinicId, moduleKey)` and verifies RBAC.
 */
export async function enforceClinicModuleGuard(params: {
  clinicId: string;
  moduleKey: string;
  role: AppRole | null | undefined;
}): Promise<ModuleGuardResult> {
  const { clinicId, moduleKey, role } = params;

  if (!isValidModuleKey(moduleKey)) {
    return {
      allowed: false,
      status: 403,
      reason: "invalid_module",
      messageAr: "الموديول المطلوب غير معرّف في النظام.",
      module: null,
    };
  }

  const validKey: ModuleKey = moduleKey;
  const definition = getModuleDefinition(validKey);

  try {
    const effective = await requireClinicModule(clinicId, validKey);
    return evaluateModuleAccess({
      moduleKey: validKey,
      effectiveModules: effective,
      role,
    });
  } catch (err) {
    if (err instanceof ModuleDisabledError) {
      return {
        allowed: false,
        status: 403,
        reason: "module_disabled",
        messageAr: "الموديول غير مفعّل في باقتك الحالية",
        module: definition,
      };
    }
    throw err;
  }
}
