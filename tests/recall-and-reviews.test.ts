import { afterEach, describe, expect, it } from "vitest";
import { evaluateModuleAccess } from "@/lib/modules/guards";
import {
  computeRecallDueAt,
  DEFAULT_RECALL_RULE_PRESETS,
  isRecallTaskDue,
  renderRecallTemplate,
} from "@/lib/recall/logic";
import {
  computeReviewMetrics,
  evaluateReviewRoute,
  isValidGoogleReviewUrl,
} from "@/lib/reviews/logic";
import { canAccessModule } from "@/lib/security/rbac";
import {
  sendWhatsAppRecallMessage,
  sendWhatsAppReviewInvite,
} from "@/lib/whatsapp/provider";
import type { EffectiveModuleMap } from "@/types/database";

const ALL_ENABLED: EffectiveModuleMap = {
  appointments_whatsapp: true,
  live_queue: true,
  smart_emr: true,
  billing_packages: true,
  auto_recall: true,
  smart_reviews: true,
};

const PHASE6_DISABLED: EffectiveModuleMap = {
  appointments_whatsapp: true,
  live_queue: true,
  smart_emr: true,
  billing_packages: true,
  auto_recall: false,
  smart_reviews: false,
};

describe("Module 5: auto_recall — Due Date & Arabic Template Engine", () => {
  it("computes deterministic UTC due dates for +3d, +14d, +90d, and +180d", () => {
    const base = "2026-01-01T10:00:00.000Z";
    expect(computeRecallDueAt(base, 3)).toBe("2026-01-04T10:00:00.000Z");
    expect(computeRecallDueAt(base, 14)).toBe("2026-01-15T10:00:00.000Z");
    expect(computeRecallDueAt(base, 90)).toBe("2026-04-01T10:00:00.000Z");
    expect(computeRecallDueAt(base, 180)).toBe("2026-06-30T10:00:00.000Z");
  });

  it("rejects out-of-range delay days and invalid timestamps", () => {
    expect(() => computeRecallDueAt("not-a-date", 3)).toThrow();
    expect(() => computeRecallDueAt("2026-01-01T10:00:00.000Z", 0)).toThrow();
    expect(() => computeRecallDueAt("2026-01-01T10:00:00.000Z", 731)).toThrow();
  });

  it("interpolates Arabic recall templates safely including $ characters and missing doctor", () => {
    const template =
      "مرحباً {{patient_name}}، نتمنى لك العافية في {{clinic_name}} مع {{doctor_name}}.";

    const withDoctor = renderRecallTemplate(template, {
      patientName: "سارة العتيبي $1",
      clinicName: "عيادات النخبة",
      doctorName: "خالد المنصور",
    });
    expect(withDoctor).toBe(
      "مرحباً سارة العتيبي $1، نتمنى لك العافية في عيادات النخبة مع د. خالد المنصور."
    );

    const withoutDoctor = renderRecallTemplate(template, {
      patientName: "فهد الدوسري",
      clinicName: "عيادات النخبة",
      doctorName: null,
    });
    expect(withoutDoctor).toContain("الفريق الطبي");
    expect(DEFAULT_RECALL_RULE_PRESETS.map((p) => p.delayDays)).toEqual([
      3, 14, 90, 180,
    ]);
  });

  it("correctly detects whether a recall task is due", () => {
    const now = new Date("2026-05-10T12:00:00.000Z");
    expect(isRecallTaskDue("2026-05-10T11:59:59.000Z", now)).toBe(true);
    expect(isRecallTaskDue("2026-05-10T12:00:00.000Z", now)).toBe(true);
    expect(isRecallTaskDue("2026-05-11T00:00:00.000Z", now)).toBe(false);
  });
});

describe("Module 6: smart_reviews — Routing, HTTPS Validation & Metrics", () => {
  const validGoogleUrl = "https://g.page/r/CYx123456789EAI/review";

  it("routes 4–5 stars to google_maps with URL and 1–3 stars to internal_inbox with null URL", () => {
    expect(evaluateReviewRoute(5, 4, validGoogleUrl)).toEqual({
      routedTo: "google_maps",
      googleReviewUrl: validGoogleUrl,
      resolutionStatus: "not_required",
    });

    expect(evaluateReviewRoute(4, 4, validGoogleUrl)).toEqual({
      routedTo: "google_maps",
      googleReviewUrl: validGoogleUrl,
      resolutionStatus: "not_required",
    });

    for (const badRating of [1, 2, 3]) {
      expect(evaluateReviewRoute(badRating, 4, validGoogleUrl)).toEqual({
        routedTo: "internal_inbox",
        googleReviewUrl: null,
        resolutionStatus: "open",
      });
    }
  });

  it("falls back to internal_inbox when rating is 5 but Google Review URL is missing or invalid", () => {
    expect(evaluateReviewRoute(5, 4, null)).toEqual({
      routedTo: "internal_inbox",
      googleReviewUrl: null,
      resolutionStatus: "open",
    });

    expect(evaluateReviewRoute(5, 4, "javascript:alert(1)")).toEqual({
      routedTo: "internal_inbox",
      googleReviewUrl: null,
      resolutionStatus: "open",
    });

    // Threshold 5 routes 4-star ratings to internal_inbox
    expect(evaluateReviewRoute(4, 5, validGoogleUrl)).toEqual({
      routedTo: "internal_inbox",
      googleReviewUrl: null,
      resolutionStatus: "open",
    });
  });

  it("strictly validates HTTPS Google Review URLs and rejects unsafe schemes", () => {
    expect(isValidGoogleReviewUrl("https://g.page/r/clinic-123/review")).toBe(
      true
    );
    expect(
      isValidGoogleReviewUrl(
        "https://search.google.com/local/writereview?placeid=ChIJ123"
      )
    ).toBe(true);
    expect(isValidGoogleReviewUrl("https://maps.app.goo.gl/abc123xyz")).toBe(
      true
    );

    expect(isValidGoogleReviewUrl("javascript:alert(1)")).toBe(false);
    expect(isValidGoogleReviewUrl("data:text/html,<h1>x</h1>")).toBe(false);
    expect(isValidGoogleReviewUrl("http://g.page/r/clinic-123/review")).toBe(
      false
    );
    expect(isValidGoogleReviewUrl("https://localhost/review")).toBe(false);
    expect(isValidGoogleReviewUrl("")).toBe(false);
    expect(isValidGoogleReviewUrl(null)).toBe(false);
  });

  it("aggregates review metrics accurately", () => {
    const metrics = computeReviewMetrics([
      { rating: 5, routed_to: "google_maps", resolution_status: "not_required" },
      { rating: 4, routed_to: "google_maps", resolution_status: "not_required" },
      { rating: 2, routed_to: "internal_inbox", resolution_status: "open" },
      {
        rating: 3,
        routed_to: "internal_inbox",
        resolution_status: "in_progress",
      },
      { rating: 1, routed_to: "internal_inbox", resolution_status: "resolved" },
    ]);

    expect(metrics).toEqual({
      totalResponses: 5,
      averageRating: 3,
      positiveCount: 2,
      positiveSharePercent: 40,
      googleMapsCount: 2,
      googleMapsSharePercent: 40,
      openComplaintsCount: 2,
      resolvedComplaintsCount: 1,
    });

    expect(computeReviewMetrics([])).toEqual({
      totalResponses: 0,
      averageRating: 0,
      positiveCount: 0,
      positiveSharePercent: 0,
      googleMapsCount: 0,
      googleMapsSharePercent: 0,
      openComplaintsCount: 0,
      resolvedComplaintsCount: 0,
    });
  });
});

describe("Phase 6 WhatsApp Sandbox Formatting & RBAC / Module-Disabled 403 Guards", () => {
  const prevToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const prevPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;

  afterEach(() => {
    if (prevToken === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN;
    else process.env.WHATSAPP_ACCESS_TOKEN = prevToken;
    if (prevPhoneId === undefined) delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    else process.env.WHATSAPP_PHONE_NUMBER_ID = prevPhoneId;
  });

  it("formats recall messages and review invites cleanly in WhatsApp Sandbox Mode", async () => {
    delete process.env.WHATSAPP_ACCESS_TOKEN;
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;

    const recallRes = await sendWhatsAppRecallMessage({
      recipientPhone: "+966501234567",
      clinicName: "عيادات النخبة",
      messageBody: "مرحباً نورة، حان موعد جلسة رتوش الليزر.",
    });

    expect(recallRes.mode).toBe("sandbox");
    expect(recallRes.status).toBe("sandbox_logged");
    expect(recallRes.providerMessageId).toMatch(/^sandbox_recall_/);
    expect(recallRes.formattedMessage).toContain("رتوش الليزر");

    const reviewRes = await sendWhatsAppReviewInvite({
      recipientPhone: "+966501234567",
      clinicName: "عيادات النخبة",
      doctorName: "سارة الأحمد",
      reviewToken: "11111111-1111-4111-8111-111111111111",
      baseUrl: "https://clinic.example.sa",
    });

    expect(reviewRes.mode).toBe("sandbox");
    expect(reviewRes.status).toBe("sandbox_logged");
    expect(reviewRes.providerMessageId).toMatch(/^sandbox_review_/);
    expect(reviewRes.reviewUrl).toBe(
      "https://clinic.example.sa/review/11111111-1111-4111-8111-111111111111"
    );
    expect(reviewRes.formattedMessage).toContain("عيادات النخبة");
    expect(reviewRes.formattedMessage).toContain("د. سارة الأحمد");
    expect(reviewRes.formattedMessage).toContain(reviewRes.reviewUrl);
  });

  it("enforces exact RBAC & module-disabled 403 guards for auto_recall and smart_reviews", () => {
    // auto_recall: allows clinic_owner, receptionist, super_admin; denies doctor
    expect(canAccessModule("clinic_owner", "auto_recall")).toBe(true);
    expect(canAccessModule("receptionist", "auto_recall")).toBe(true);
    expect(canAccessModule("super_admin", "auto_recall")).toBe(true);
    expect(canAccessModule("doctor", "auto_recall")).toBe(false);

    const doctorRecallGuard = evaluateModuleAccess({
      moduleKey: "auto_recall",
      effectiveModules: ALL_ENABLED,
      role: "doctor",
    });
    expect(doctorRecallGuard.allowed).toBe(false);
    if (!doctorRecallGuard.allowed) {
      expect(doctorRecallGuard.status).toBe(403);
      expect(doctorRecallGuard.reason).toBe("role_forbidden");
    }

    const disabledRecallGuard = evaluateModuleAccess({
      moduleKey: "auto_recall",
      effectiveModules: PHASE6_DISABLED,
      role: "clinic_owner",
    });
    expect(disabledRecallGuard.allowed).toBe(false);
    if (!disabledRecallGuard.allowed) {
      expect(disabledRecallGuard.status).toBe(403);
      expect(disabledRecallGuard.reason).toBe("module_disabled");
    }

    // smart_reviews: strictly clinic_owner & super_admin ONLY; denies doctor & receptionist
    expect(canAccessModule("clinic_owner", "smart_reviews")).toBe(true);
    expect(canAccessModule("super_admin", "smart_reviews")).toBe(true);
    expect(canAccessModule("receptionist", "smart_reviews")).toBe(false);
    expect(canAccessModule("doctor", "smart_reviews")).toBe(false);

    for (const forbiddenRole of ["receptionist", "doctor"] as const) {
      const guard = evaluateModuleAccess({
        moduleKey: "smart_reviews",
        effectiveModules: ALL_ENABLED,
        role: forbiddenRole,
      });
      expect(guard.allowed).toBe(false);
      if (!guard.allowed) {
        expect(guard.status).toBe(403);
        expect(guard.reason).toBe("role_forbidden");
      }
    }

    const disabledReviewGuard = evaluateModuleAccess({
      moduleKey: "smart_reviews",
      effectiveModules: PHASE6_DISABLED,
      role: "clinic_owner",
    });
    expect(disabledReviewGuard.allowed).toBe(false);
    if (!disabledReviewGuard.allowed) {
      expect(disabledReviewGuard.status).toBe(403);
      expect(disabledReviewGuard.reason).toBe("module_disabled");
    }
  });
});
