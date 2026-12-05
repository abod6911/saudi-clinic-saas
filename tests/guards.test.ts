import { describe, expect, it } from "vitest";
import { evaluateModuleAccess } from "@/lib/modules/guards";
import { resolveEffectiveModules } from "@/lib/modules/resolver";
import {
  createClinicSchema,
  toggleClinicModuleSchema,
} from "@/lib/validation/schemas";

const STARTER_PLAN = {
  appointments_whatsapp: true,
  live_queue: true,
  smart_emr: false,
  billing_packages: false,
  auto_recall: false,
  smart_reviews: false,
};

describe("Route & Module Guard Enforcement (403)", () => {
  it("rejects with 403 when a module is toggled OFF even for clinic_owner", () => {
    const effective = resolveEffectiveModules(STARTER_PLAN, [
      { module_key: "appointments_whatsapp", is_enabled: false },
    ]);

    const result = evaluateModuleAccess({
      moduleKey: "appointments_whatsapp",
      effectiveModules: effective,
      role: "clinic_owner",
    });

    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.status).toBe(403);
      expect(result.reason).toBe("module_disabled");
      expect(result.messageAr).toBe("الموديول غير مفعّل في باقتك الحالية");
    }
  });

  it("rejects with 403 when a receptionist accesses smart_emr even if enabled", () => {
    const effective = resolveEffectiveModules(STARTER_PLAN, [
      { module_key: "smart_emr", is_enabled: true },
    ]);

    const result = evaluateModuleAccess({
      moduleKey: "smart_emr",
      effectiveModules: effective,
      role: "receptionist",
    });

    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.status).toBe(403);
      expect(result.reason).toBe("role_forbidden");
    }
  });

  it("rejects with 403 when a doctor accesses billing_packages even if enabled", () => {
    const effective = resolveEffectiveModules(STARTER_PLAN, [
      { module_key: "billing_packages", is_enabled: true },
    ]);

    const result = evaluateModuleAccess({
      moduleKey: "billing_packages",
      effectiveModules: effective,
      role: "doctor",
    });

    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.status).toBe(403);
      expect(result.reason).toBe("role_forbidden");
    }
  });

  it("rejects unknown module keys with 403 (fail-closed)", () => {
    const effective = resolveEffectiveModules(STARTER_PLAN, []);

    const result = evaluateModuleAccess({
      moduleKey: "hacker_module",
      effectiveModules: effective,
      role: "super_admin",
    });

    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.status).toBe(403);
      expect(result.reason).toBe("invalid_module");
    }
  });

  it("allows access (200) when module is toggled ON and role is permitted", () => {
    const effective = resolveEffectiveModules(STARTER_PLAN, [
      { module_key: "smart_emr", is_enabled: true },
    ]);

    const result = evaluateModuleAccess({
      moduleKey: "smart_emr",
      effectiveModules: effective,
      role: "doctor",
    });

    expect(result.allowed).toBe(true);
    if (result.allowed) {
      expect(result.status).toBe(200);
      expect(result.module.key).toBe("smart_emr");
    }
  });
});

describe("Zod Payload Validation", () => {
  it("accepts valid clinic creation payload and rejects malformed slugs", () => {
    const valid = createClinicSchema.safeParse({
      name: "عيادات النخبة لطب الأسنان",
      slug: "nokhba-dental",
      specialty: "dental",
      planCode: "growth",
      status: "active",
    });
    expect(valid.success).toBe(true);

    const invalidSlug = createClinicSchema.safeParse({
      name: "عيادة اختبار",
      slug: "Invalid Slug With Spaces!",
      specialty: "dental",
      planCode: "starter",
    });
    expect(invalidSlug.success).toBe(false);
  });

  it("rejects unknown module keys in feature override payloads", () => {
    const invalidModule = toggleClinicModuleSchema.safeParse({
      clinicId: "11111111-1111-4111-8111-111111111111",
      moduleKey: "unknown_module",
      isEnabled: true,
    });
    expect(invalidModule.success).toBe(false);
  });
});
