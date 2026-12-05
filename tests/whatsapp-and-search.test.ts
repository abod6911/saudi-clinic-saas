import { afterEach, describe, expect, it } from "vitest";
import {
  clampPatientSearchLimit,
  MAX_PATIENT_SEARCH_RESULTS,
  sanitizePatientSearchQuery,
} from "@/lib/patients/search";
import { normalizePhoneToE164, phoneE164Schema } from "@/lib/validation/schemas";
import {
  buildConfirmationUrl,
  formatArabicReminderMessage,
  sendWhatsAppReminder,
} from "@/lib/whatsapp/provider";

const ORIGINAL_WA_TOKEN = process.env.WHATSAPP_ACCESS_TOKEN;
const ORIGINAL_WA_PHONE_ID = process.env.WHATSAPP_PHONE_NUMBER_ID;

afterEach(() => {
  if (ORIGINAL_WA_TOKEN === undefined) {
    delete process.env.WHATSAPP_ACCESS_TOKEN;
  } else {
    process.env.WHATSAPP_ACCESS_TOKEN = ORIGINAL_WA_TOKEN;
  }

  if (ORIGINAL_WA_PHONE_ID === undefined) {
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
  } else {
    process.env.WHATSAPP_PHONE_NUMBER_ID = ORIGINAL_WA_PHONE_ID;
  }
});

describe("WhatsApp Provider Sandbox Mode & Formatting", () => {
  it("builds clean public /confirm/[token] URLs without trailing double slashes", () => {
    const url = buildConfirmationUrl(
      "550e8400-e29b-41d4-a716-446655440000",
      "https://clinic.sa///"
    );
    expect(url).toBe(
      "https://clinic.sa/confirm/550e8400-e29b-41d4-a716-446655440000"
    );
  });

  it("formats realistic Arabic reminder messages containing clinic, doctor, and confirmation link", () => {
    const msg = formatArabicReminderMessage({
      clinicName: "عيادات النخبة لطب الأسنان",
      doctorName: "سارة العتيبي",
      serviceLabel: "تنظيف وتلميع الأسنان",
      startsAt: "2026-12-10T10:00:00+03:00",
      reminderType: "t_minus_24h",
      confirmationUrl:
        "https://clinic.sa/confirm/550e8400-e29b-41d4-a716-446655440000",
    });

    expect(msg).toContain("عيادات النخبة لطب الأسنان");
    expect(msg).toContain("د. سارة العتيبي");
    expect(msg).toContain("تذكير بموعدك غداً");
    expect(msg).toContain(
      "https://clinic.sa/confirm/550e8400-e29b-41d4-a716-446655440000"
    );
  });

  it("runs safely in Sandbox Mode when Meta credentials are absent", async () => {
    delete process.env.WHATSAPP_ACCESS_TOKEN;
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;

    const result = await sendWhatsAppReminder({
      recipientPhone: "+966551234567",
      clinicName: "عيادة الابتسامة",
      doctorName: "فهد الدوسري",
      serviceLabel: "استشارة تقويم",
      startsAt: "2026-12-10T14:00:00+03:00",
      reminderType: "t_minus_2h",
      confirmationToken: "550e8400-e29b-41d4-a716-446655440000",
      baseUrl: "https://app.clinic.sa",
    });

    expect(result.mode).toBe("sandbox");
    expect(result.status).toBe("sandbox_logged");
    expect(result.providerMessageId).toMatch(/^sandbox_/);
    expect(result.errorMessage).toBeNull();
    expect(result.confirmationUrl).toBe(
      "https://app.clinic.sa/confirm/550e8400-e29b-41d4-a716-446655440000"
    );
    expect(result.payload.body).toBe(result.formattedMessage);
  });
});

describe("Patient Search Sanitization & Anti-Scraping Cap", () => {
  it("rejects empty and single-character queries", () => {
    expect(sanitizePatientSearchQuery("   ")).toMatchObject({
      ok: false,
      reason: "empty",
    });
    expect(sanitizePatientSearchQuery("5")).toMatchObject({
      ok: false,
      reason: "too_short",
    });
  });

  it("strips PostgREST filter injection characters while preserving valid search terms", () => {
    const res = sanitizePatientSearchQuery("5678,phone.neq.null()%*");
    expect(res.ok).toBe(true);
    expect(res.query).not.toMatch(/[,()%*'"]/);
    expect(res.digitsOnly).toBe("5678");
  });

  it("strictly caps patient search results to MAX_PATIENT_SEARCH_RESULTS (10)", () => {
    expect(MAX_PATIENT_SEARCH_RESULTS).toBe(10);
    expect(clampPatientSearchLimit(500)).toBe(10);
    expect(clampPatientSearchLimit(100)).toBe(10);
    expect(clampPatientSearchLimit(5)).toBe(5);
    expect(clampPatientSearchLimit(0)).toBe(10);
    expect(clampPatientSearchLimit(undefined)).toBe(10);
  });

  it("normalizes Saudi mobile formats into strict E.164", () => {
    expect(normalizePhoneToE164("0551234567")).toBe("+966551234567");
    expect(normalizePhoneToE164("551234567")).toBe("+966551234567");
    expect(normalizePhoneToE164("00966551234567")).toBe("+966551234567");
    expect(phoneE164Schema.safeParse("0509876543").success).toBe(true);
    expect(phoneE164Schema.safeParse("123").success).toBe(false);
  });
});
