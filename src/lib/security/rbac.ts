import { MODULE_LIST, MODULE_REGISTRY } from "@/lib/modules/registry";
import type { ModuleDefinition } from "@/lib/modules/registry";
import type {
  AppRole,
  EffectiveModuleMap,
  ModuleKey,
  TenantRole,
} from "@/types/database";

export class AuthorizationError extends Error {
  public readonly statusCode: 401 | 403;
  public readonly code: string;
  public readonly messageAr: string;

  constructor(params: {
    statusCode: 401 | 403;
    code: string;
    message: string;
    messageAr: string;
  }) {
    super(params.message);
    this.name = "AuthorizationError";
    this.statusCode = params.statusCode;
    this.code = params.code;
    this.messageAr = params.messageAr;
  }
}

export const ROLE_LABELS_AR: Readonly<Record<AppRole, string>> = {
  super_admin: "مدير المنصة",
  clinic_owner: "مالك العيادة",
  doctor: "طبيب",
  receptionist: "موظف استقبال",
};

export const TENANT_ROLES: readonly TenantRole[] = [
  "clinic_owner",
  "doctor",
  "receptionist",
];

export function isTenantRole(value: string): value is TenantRole {
  return (TENANT_ROLES as readonly string[]).includes(value);
}

/**
 * Only platform super_admin can access /admin control panel and tenant provisioning APIs.
 * clinic_owner, doctor, and receptionist are strictly denied.
 */
export function canAccessAdminPanel(role: AppRole | null | undefined): boolean {
  return role === "super_admin";
}

/**
 * Strict module-level RBAC check.
 * - super_admin: allowed (for platform previews)
 * - clinic_owner: allowed for all 6 modules
 * - doctor: allowed for appointments_whatsapp, live_queue, smart_emr ONLY (NO billing_packages, auto_recall, smart_reviews)
 * - receptionist: allowed for appointments_whatsapp, live_queue, billing_packages, auto_recall ONLY (NO smart_emr, smart_reviews)
 */
export function canAccessModule(
  role: AppRole | null | undefined,
  moduleKey: ModuleKey
): boolean {
  if (!role) {
    return false;
  }
  if (role === "super_admin") {
    return true;
  }
  const definition = MODULE_REGISTRY[moduleKey];
  if (!definition) {
    return false;
  }
  return definition.allowedRoles.includes(role);
}

/**
 * Receptionists and doctors CANNOT view audit logs.
 * Only super_admin (global) and clinic_owner (own clinic) are permitted.
 */
export function canViewAuditLogs(role: AppRole | null | undefined): boolean {
  return role === "super_admin" || role === "clinic_owner";
}

/**
 * Doctors and receptionists CANNOT query or export full clinic staff rosters.
 */
export function canViewClinicRoster(role: AppRole | null | undefined): boolean {
  return role === "super_admin" || role === "clinic_owner";
}

/**
 * Doctors CANNOT access financial billing configuration or settings.
 */
export function canManageBillingFinancials(
  role: AppRole | null | undefined
): boolean {
  return role === "super_admin" || role === "clinic_owner";
}

/**
 * Filters the 6-module registry to ONLY modules that are BOTH enabled for the clinic
 * AND permitted for the active role.
 */
export function getVisibleModulesForRole(
  effectiveModules: EffectiveModuleMap,
  role: AppRole
): ModuleDefinition[] {
  return MODULE_LIST.filter(
    (mod) => effectiveModules[mod.key] === true && canAccessModule(role, mod.key)
  );
}

export function assertAdminAccess(role: AppRole | null | undefined): void {
  if (!canAccessAdminPanel(role)) {
    throw new AuthorizationError({
      statusCode: 403,
      code: "ADMIN_ACCESS_DENIED",
      message: "Forbidden: super_admin role is required to access /admin.",
      messageAr: "غير مصرح لك بالوصول إلى لوحة إدارة المنصة.",
    });
  }
}

export function assertAuditLogAccess(role: AppRole | null | undefined): void {
  if (!canViewAuditLogs(role)) {
    throw new AuthorizationError({
      statusCode: 403,
      code: "AUDIT_LOG_ACCESS_DENIED",
      message: "Forbidden: role cannot view audit logs.",
      messageAr: "ليس لديك صلاحية الاطلاع على سجل التدقيق.",
    });
  }
}
