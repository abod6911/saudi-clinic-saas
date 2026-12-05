import { describe, expect, it } from "vitest";
import {
  resolveEffectiveModule,
  resolveEffectiveModules,
  resolveModuleStates,
} from "@/lib/modules/resolver";

const STARTER_DEFAULTS = {
  appointments_whatsapp: true,
  live_queue: true,
  smart_emr: false,
  billing_packages: false,
  auto_recall: false,
  smart_reviews: false,
};

const PRO_DEFAULTS = {
  appointments_whatsapp: true,
  live_queue: true,
  smart_emr: true,
  billing_packages: true,
  auto_recall: true,
  smart_reviews: true,
};

describe("resolveEffectiveModules", () => {
  it("applies plan defaults accurately when no overrides exist", () => {
    const resolved = resolveEffectiveModules(STARTER_DEFAULTS, []);
    expect(resolved).toEqual({
      appointments_whatsapp: true,
      live_queue: true,
      smart_emr: false,
      billing_packages: false,
      auto_recall: false,
      smart_reviews: false,
    });
  });

  it("lets explicit TRUE override win over FALSE plan default", () => {
    const resolved = resolveEffectiveModules(STARTER_DEFAULTS, [
      { module_key: "smart_emr", is_enabled: true },
      { module_key: "smart_reviews", is_enabled: true },
    ]);

    expect(resolved.smart_emr).toBe(true);
    expect(resolved.smart_reviews).toBe(true);
    expect(resolved.billing_packages).toBe(false);
    expect(resolved.appointments_whatsapp).toBe(true);
  });

  it("lets explicit FALSE override win over TRUE plan default", () => {
    const resolved = resolveEffectiveModules(PRO_DEFAULTS, [
      { module_key: "live_queue", is_enabled: false },
      { module_key: "auto_recall", is_enabled: false },
    ]);

    expect(resolved.live_queue).toBe(false);
    expect(resolved.auto_recall).toBe(false);
    expect(resolved.smart_emr).toBe(true);
    expect(resolved.billing_packages).toBe(true);
  });

  it("supports record-shaped override maps in addition to DB row arrays", () => {
    const resolved = resolveEffectiveModules(STARTER_DEFAULTS, {
      billing_packages: true,
      live_queue: false,
      unknown_module: true,
    });

    expect(resolved.billing_packages).toBe(true);
    expect(resolved.live_queue).toBe(false);
    expect(Object.keys(resolved)).toHaveLength(6);
  });

  it("falls back to false for unknown keys and missing/null defaults (fail-closed)", () => {
    expect(
      resolveEffectiveModule(PRO_DEFAULTS, [], "non_existent_module")
    ).toBe(false);
    expect(
      resolveEffectiveModule(
        { non_existent_module: true },
        [{ module_key: "non_existent_module", is_enabled: true }],
        "non_existent_module"
      )
    ).toBe(false);

    const allFalse = resolveEffectiveModules(null, undefined);
    expect(Object.values(allFalse).every((v) => v === false)).toBe(true);
  });

  it("reports accurate resolution source metadata (override vs plan vs fallback)", () => {
    const states = resolveModuleStates(
      { appointments_whatsapp: true },
      [{ module_key: "smart_emr", is_enabled: true }]
    );

    const appt = states.find((s) => s.key === "appointments_whatsapp");
    const emr = states.find((s) => s.key === "smart_emr");
    const recall = states.find((s) => s.key === "auto_recall");

    expect(appt).toMatchObject({
      effectiveEnabled: true,
      planDefault: true,
      overrideValue: null,
      source: "plan",
    });
    expect(emr).toMatchObject({
      effectiveEnabled: true,
      planDefault: false,
      overrideValue: true,
      source: "override",
    });
    expect(recall).toMatchObject({
      effectiveEnabled: false,
      planDefault: false,
      overrideValue: null,
      source: "fallback",
    });
  });
});
