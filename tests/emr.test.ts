import crypto from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  ALL_FDI_TEETH,
  canMutateEncounter,
  DERMATOLOGY_ZONES,
  validateDentalChartData,
  validateDermatologyChartData,
} from "@/lib/emr/charts";
import {
  buildEmrStoragePath,
  EMR_MAX_FILE_SIZE_BYTES,
  sanitizeOriginalFilename,
  SIGNED_URL_TTL_SECONDS,
  validateEmrUploadMeta,
} from "@/lib/emr/media";
import { evaluateModuleAccess } from "@/lib/modules/guards";
import {
  decryptClinicalText,
  EmrDecryptionError,
  EmrEncryptionConfigError,
  encryptClinicalText,
} from "@/lib/security/crypto";
import type { EffectiveModuleMap } from "@/types/database";

const TEST_HEX_KEY = crypto.randomBytes(32).toString("hex");
const TEST_B64_KEY = crypto.randomBytes(32).toString("base64");
const ORIGINAL_EMR_KEY = process.env.EMR_ENCRYPTION_KEY;

afterEach(() => {
  if (ORIGINAL_EMR_KEY === undefined) {
    delete process.env.EMR_ENCRYPTION_KEY;
  } else {
    process.env.EMR_ENCRYPTION_KEY = ORIGINAL_EMR_KEY;
  }
});

describe("AES-256-GCM Clinical Encryption (Fail-Closed)", () => {
  it("encrypts and decrypts bilingual Arabic + English clinical text cleanly with hex and base64 keys", () => {
    const sample =
      "حساسية شديدة من البنسلين — Severe Penicillin Allergy (ICD-10: Z88.0)";

    const encHex = encryptClinicalText(sample, TEST_HEX_KEY);
    expect(encHex.startsWith("v1:")).toBe(true);
    expect(encHex).not.toContain("Penicillin");
    expect(encHex).not.toContain("البنسلين");
    expect(decryptClinicalText(encHex, TEST_HEX_KEY)).toBe(sample);

    const encB64 = encryptClinicalText(sample, TEST_B64_KEY);
    expect(decryptClinicalText(encB64, TEST_B64_KEY)).toBe(sample);
  });

  it("produces a unique random IV and ciphertext on every encryption of identical plaintext", () => {
    const plaintext = "Routine dental scaling completed";
    const c1 = encryptClinicalText(plaintext, TEST_HEX_KEY);
    const c2 = encryptClinicalText(plaintext, TEST_HEX_KEY);

    expect(c1).not.toBe(c2);
    expect(c1.split(":")[1]).not.toBe(c2.split(":")[1]);
    expect(decryptClinicalText(c1, TEST_HEX_KEY)).toBe(plaintext);
    expect(decryptClinicalText(c2, TEST_HEX_KEY)).toBe(plaintext);
  });

  it("rejects tampered ciphertext, tampered auth tag, or wrong decryption key", () => {
    const envelope = encryptClinicalText("Sensitive clinical note", TEST_HEX_KEY);
    const parts = envelope.split(":");
    const tamperedCipher = [
      parts[0],
      parts[1],
      parts[2],
      Buffer.from("tampered-payload").toString("base64"),
    ].join(":");

    expect(() => decryptClinicalText(tamperedCipher, TEST_HEX_KEY)).toThrow(
      EmrDecryptionError
    );
    expect(() => decryptClinicalText(envelope, TEST_B64_KEY)).toThrow(
      EmrDecryptionError
    );
    expect(() => decryptClinicalText("plaintext-without-v1", TEST_HEX_KEY)).toThrow(
      EmrDecryptionError
    );
  });

  it("fails closed when EMR_ENCRYPTION_KEY is missing or invalid length", () => {
    delete process.env.EMR_ENCRYPTION_KEY;
    expect(() => encryptClinicalText("clinical data")).toThrow(
      EmrEncryptionConfigError
    );
    expect(() => encryptClinicalText("clinical data", "short-key")).toThrow(
      EmrEncryptionConfigError
    );
  });
});

describe("Specialty Chart Validation (Dental FDI & Dermatology/Laser)", () => {
  it("validates 32-tooth FDI dental chart and rejects invalid tooth numbers or conditions", () => {
    expect(ALL_FDI_TEETH).toHaveLength(32);

    const valid = validateDentalChartData({
      type: "dental",
      teeth: {
        "16": { condition: "caries", note: "MOD occlusal caries" },
        "21": { condition: "crown" },
      },
    });
    expect(valid.ok).toBe(true);

    const invalidTooth = validateDentalChartData({
      teeth: { "99": { condition: "caries" } },
    });
    expect(invalidTooth.ok).toBe(false);

    const invalidCond = validateDentalChartData({
      teeth: { "11": { condition: "invalid_state" } },
    });
    expect(invalidCond.ok).toBe(false);
  });

  it("validates 12-zone dermatology & laser map and rejects invalid zones or presets", () => {
    expect(DERMATOLOGY_ZONES).toHaveLength(12);

    const valid = validateDermatologyChartData({
      type: "dermatology_laser",
      zones: {
        forehead: {
          treatment: "Botox",
          units: "16 U",
          sessionNumber: 1,
        },
        underarms: {
          treatment: "Laser Hair Removal",
          energyFluence: "14 J/cm²",
          sessionNumber: 3,
        },
      },
    });
    expect(valid.ok).toBe(true);

    const invalidZone = validateDermatologyChartData({
      zones: { unknown_zone: { treatment: "Botox" } },
    });
    expect(invalidZone.ok).toBe(false);

    const invalidTreatment = validateDermatologyChartData({
      zones: { cheeks: { treatment: "Unknown Treatment" } },
    });
    expect(invalidTreatment.ok).toBe(false);
  });
});

describe("EMR Media Security (MIME Allowlist, Size Cap, Path Traversal, 120s TTL)", () => {
  const CLINIC_UUID = "11111111-1111-4111-8111-111111111111";
  const PATIENT_UUID = "22222222-2222-4222-8222-222222222222";
  const ENCOUNTER_UUID = "33333333-3333-4333-8333-333333333333";

  it("enforces strict 120-second signed URL TTL constant and 10MB file size cap", () => {
    expect(SIGNED_URL_TTL_SECONDS).toBe(120);
    expect(EMR_MAX_FILE_SIZE_BYTES).toBe(10 * 1024 * 1024);

    const valid = validateEmrUploadMeta({
      filename: "panorama-xray.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 512_000,
    });
    expect(valid.ok).toBe(true);

    const tooLarge = validateEmrUploadMeta({
      filename: "huge.png",
      mimeType: "image/png",
      sizeBytes: EMR_MAX_FILE_SIZE_BYTES + 1,
    });
    expect(tooLarge.ok).toBe(false);

    const badSvg = validateEmrUploadMeta({
      filename: "xss.svg",
      mimeType: "image/svg+xml",
      sizeBytes: 1024,
    });
    expect(badSvg.ok).toBe(false);

    const badHtml = validateEmrUploadMeta({
      filename: "script.html",
      mimeType: "text/html",
      sizeBytes: 500,
    });
    expect(badHtml.ok).toBe(false);
  });

  it("prevents path traversal in storage paths and sanitizes filenames", () => {
    expect(sanitizeOriginalFilename("../../etc/passwd")).not.toContain("..");
    expect(sanitizeOriginalFilename("C:\\Users\\evil\\xray.png")).toBe(
      "xray.png"
    );

    const safePath = buildEmrStoragePath({
      clinicId: CLINIC_UUID,
      patientId: PATIENT_UUID,
      encounterId: ENCOUNTER_UUID,
      mimeType: "image/webp",
    });
    expect(safePath.startsWith(`${CLINIC_UUID}/${PATIENT_UUID}/${ENCOUNTER_UUID}/`)).toBe(
      true
    );
    expect(safePath.endsWith(".webp")).toBe(true);
    expect(safePath).not.toContain("..");

    expect(() =>
      buildEmrStoragePath({
        clinicId: "../other-clinic",
        patientId: PATIENT_UUID,
        mimeType: "image/jpeg",
      })
    ).toThrow();
  });
});

describe("Receptionist 403 Lockout & Signed Encounter Immutability", () => {
  const EMR_ENABLED: EffectiveModuleMap = {
    appointments_whatsapp: true,
    live_queue: true,
    smart_emr: true,
    billing_packages: false,
    auto_recall: false,
    smart_reviews: false,
  };

  it("strictly denies receptionist (403) while allowing doctor and clinic_owner on smart_emr", () => {
    const receptionistRes = evaluateModuleAccess({
      moduleKey: "smart_emr",
      effectiveModules: EMR_ENABLED,
      role: "receptionist",
    });
    expect(receptionistRes.allowed).toBe(false);
    if (!receptionistRes.allowed) {
      expect(receptionistRes.status).toBe(403);
      expect(receptionistRes.reason).toBe("role_forbidden");
    }

    const doctorRes = evaluateModuleAccess({
      moduleKey: "smart_emr",
      effectiveModules: EMR_ENABLED,
      role: "doctor",
    });
    expect(doctorRes.allowed).toBe(true);

    const ownerRes = evaluateModuleAccess({
      moduleKey: "smart_emr",
      effectiveModules: EMR_ENABLED,
      role: "clinic_owner",
    });
    expect(ownerRes.allowed).toBe(true);
  });

  it("forbids mutating signed encounters (addendum-only enforcement)", () => {
    expect(canMutateEncounter("draft")).toBe(true);
    expect(canMutateEncounter("signed")).toBe(false);
  });
});
