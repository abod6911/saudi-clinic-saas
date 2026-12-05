import { describe, expect, it } from "vitest";
import {
  assertAdminAccess,
  assertAuditLogAccess,
  AuthorizationError,
  canAccessAdminPanel,
  canAccessModule,
  canManageBillingFinancials,
  canViewAuditLogs,
  canViewClinicRoster,
  getVisibleModulesForRole,
} from "@/lib/security/rbac";
import type { EffectiveModuleMap } from "@/types/database";

const ALL_ENABLED: EffectiveModuleMap = {
  appointments_whatsapp: true,
  live_queue: true,
  smart_emr: true,
  billing_packages: true,
  auto_recall: true,
  smart_reviews: true,
};

describe("RBAC Matrix Enforcement", () => {
  it("denies /admin access to clinic_owner, doctor, receptionist, and null", () => {
    expect(canAccessAdminPanel("super_admin")).toBe(true);
    expect(canAccessAdminPanel("clinic_owner")).toBe(false);
    expect(canAccessAdminPanel("doctor")).toBe(false);
    expect(canAccessAdminPanel("receptionist")).toBe(false);
    expect(canAccessAdminPanel(null)).toBe(false);

    expect(() => assertAdminAccess("clinic_owner")).toThrowError(
      AuthorizationError
    );
    expect(() => assertAdminAccess("super_admin")).not.toThrow();
  });

  it("denies receptionist access to smart_emr, smart_reviews, and audit_logs", () => {
    expect(canAccessModule("receptionist", "smart_emr")).toBe(false);
    expect(canAccessModule("receptionist", "smart_reviews")).toBe(false);
    expect(canViewAuditLogs("receptionist")).toBe(false);
    expect(canViewClinicRoster("receptionist")).toBe(false);
    expect(() => assertAuditLogAccess("receptionist")).toThrowError(
      AuthorizationError
    );

    // Allowed receptionist modules
    expect(canAccessModule("receptionist", "appointments_whatsapp")).toBe(true);
    expect(canAccessModule("receptionist", "live_queue")).toBe(true);
    expect(canAccessModule("receptionist", "billing_packages")).toBe(true);
    expect(canAccessModule("receptionist", "auto_recall")).toBe(true);
  });

  it("denies doctor access to billing_packages, financial settings, audit_logs, and full clinic roster", () => {
    expect(canAccessModule("doctor", "billing_packages")).toBe(false);
    expect(canAccessModule("doctor", "auto_recall")).toBe(false);
    expect(canAccessModule("doctor", "smart_reviews")).toBe(false);
    expect(canManageBillingFinancials("doctor")).toBe(false);
    expect(canViewAuditLogs("doctor")).toBe(false);
    expect(canViewClinicRoster("doctor")).toBe(false);

    // Allowed doctor modules
    expect(canAccessModule("doctor", "smart_emr")).toBe(true);
    expect(canAccessModule("doctor", "appointments_whatsapp")).toBe(true);
    expect(canAccessModule("doctor", "live_queue")).toBe(true);
  });

  it("grants clinic_owner access to all enabled modules and clinic audit logs, but NOT /admin", () => {
    expect(canAccessAdminPanel("clinic_owner")).toBe(false);
    expect(canViewAuditLogs("clinic_owner")).toBe(true);
    expect(canViewClinicRoster("clinic_owner")).toBe(true);
    expect(canManageBillingFinancials("clinic_owner")).toBe(true);

    const visible = getVisibleModulesForRole(ALL_ENABLED, "clinic_owner");
    expect(visible).toHaveLength(6);
  });

  it("filters sidebar visible modules strictly by BOTH enabled state and role", () => {
    const partialEnabled: EffectiveModuleMap = {
      appointments_whatsapp: true,
      live_queue: false,
      smart_emr: true,
      billing_packages: true,
      auto_recall: false,
      smart_reviews: true,
    };

    const receptionistVisible = getVisibleModulesForRole(
      partialEnabled,
      "receptionist"
    ).map((m) => m.key);
    expect(receptionistVisible).toEqual([
      "appointments_whatsapp",
      "billing_packages",
    ]);

    const doctorVisible = getVisibleModulesForRole(
      partialEnabled,
      "doctor"
    ).map((m) => m.key);
    expect(doctorVisible).toEqual(["appointments_whatsapp", "smart_emr"]);
  });
});
