import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildEmrStoragePath,
  sanitizeOriginalFilename,
  validateEmrUploadMeta,
} from "@/lib/emr/media";
import { evaluateModuleAccess } from "@/lib/modules/guards";
import { MODULE_KEYS } from "@/lib/modules/registry";
import {
  evaluateReviewRoute,
  isValidGoogleReviewUrl,
} from "@/lib/reviews/logic";
import {
  decryptClinicalText,
  EmrDecryptionError,
  encryptClinicalText,
} from "@/lib/security/crypto";
import { getSecurityHeaders } from "@/lib/security/headers";
import {
  clampIdleTimeoutMinutes,
  getIdleTimeoutMs,
  hasIdleTimeoutElapsed,
  persistLockState,
  readPersistedLockState,
  type StorageLike,
} from "@/lib/security/idle";
import { evaluateMfaRequirement, isPrivilegedMfaRole } from "@/lib/security/mfa";
import {
  InMemorySlidingWindowLimiter,
  RATE_LIMIT_POLICIES,
} from "@/lib/security/rate-limit";
import { canAccessModule } from "@/lib/security/rbac";
import {
  resolveRoleForClinic,
  type AuthenticatedContext,
} from "@/lib/security/session";
import type { AppRole, EffectiveModuleMap } from "@/types/database";

const MIGRATIONS_DIR = path.resolve(process.cwd(), "supabase/migrations");

function readAllMigrationsSql(): { files: string[]; fullSql: string } {
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const fullSql = files
    .map((f) => `\n-- FILE: ${f}\n${fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf8")}`)
    .join("\n");
  return { files, fullSql };
}

describe("1. Static SQL RLS, Immutability & SECURITY DEFINER Posture Audit (0001–0008)", () => {
  const { files, fullSql } = readAllMigrationsSql();

  it("enforces ENABLE RLS, FORCE RLS, and REVOKE ALL FROM anon on EVERY public table", () => {
    expect(files.length).toBeGreaterThanOrEqual(8);
    expect(files).toContain("0008_security_hardening.sql");

    const tables = [
      ...fullSql.matchAll(
        /CREATE TABLE(?:\s+IF NOT EXISTS)?\s+public\.([a-z0-9_]+)/gi
      ),
    ].map((m) => m[1] ?? "");

    expect(tables.length).toBeGreaterThanOrEqual(31);

    for (const table of tables) {
      const hasEnable = new RegExp(
        `ALTER TABLE\\s+public\\.${table}\\s+ENABLE ROW LEVEL SECURITY`,
        "i"
      ).test(fullSql);
      const hasForce = new RegExp(
        `ALTER TABLE\\s+public\\.${table}\\s+FORCE ROW LEVEL SECURITY`,
        "i"
      ).test(fullSql);
      const hasRevokeAnon = new RegExp(
        `REVOKE ALL ON (?:TABLE\\s+)?public\\.${table}\\s+FROM\\s+[^;]*anon`,
        "i"
      ).test(fullSql);

      expect(hasEnable, `Missing ENABLE RLS on public.${table}`).toBe(true);
      expect(hasForce, `Missing FORCE RLS on public.${table}`).toBe(true);
      expect(hasRevokeAnon, `Missing REVOKE ALL FROM anon on public.${table}`).toBe(
        true
      );
    }
  });

  it("ensures EVERY SECURITY DEFINER function declares SET search_path = public and revokes PUBLIC execute", () => {
    const fnBlocks = fullSql.split(/CREATE OR REPLACE FUNCTION\s+/i).slice(1);
    const secDefNames: string[] = [];

    for (const blk of fnBlocks) {
      const name = (blk.match(/^([a-z0-9_.]+)\s*\(/i) ?? [])[1] ?? "";
      const header = blk.split(/\bAS\s+\$\$/i)[0] ?? "";
      if (/SECURITY DEFINER/i.test(header)) {
        secDefNames.push(name);
        expect(
          /SET\s+search_path\s*=\s*public/i.test(header),
          `Missing SET search_path = public on ${name}`
        ).toBe(true);

        const escaped = name.replace(".", "\\.");
        expect(
          new RegExp(`REVOKE ALL ON FUNCTION\\s+${escaped}`, "i").test(fullSql),
          `Missing REVOKE ALL ON FUNCTION for ${name}`
        ).toBe(true);
      }
    }

    expect(secDefNames.length).toBeGreaterThanOrEqual(19);
    expect(secDefNames).toContain("public.audit_rls_posture");
  });

  it("contains ZERO anon policies on any public table and enforces immutability triggers on critical ledgers", () => {
    const anonPolicies = [
      ...fullSql.matchAll(
        /CREATE POLICY\s+([a-z0-9_]+)\s+ON\s+public\.([a-z0-9_]+)[\s\S]*?TO\s+([^\n;]+)/gi
      ),
    ].filter((m) => /\banon\b/i.test(m[3] ?? ""));

    expect(anonPolicies).toHaveLength(0);

    // Immutability / append-only triggers across critical clinical, financial, review, and audit tables
    expect(fullSql).toMatch(/ON\s+public\.audit_logs[\s\S]{0,120}prevent_audit_log_mutation/i);
    expect(fullSql).toMatch(/ON\s+public\.invoices[\s\S]{0,120}enforce_invoices_immutable/i);
    expect(fullSql).toMatch(/ON\s+public\.invoice_payments[\s\S]{0,120}enforce_financial_append_only/i);
    expect(fullSql).toMatch(/ON\s+public\.emr_encounters[\s\S]{0,120}lock_signed_emr_encounter/i);
    expect(fullSql).toMatch(/ON\s+public\.review_responses[\s\S]{0,120}enforce_review_responses_immutable_core/i);

    // Phase 7 hardening checks inside 0008_security_hardening.sql
    const migration0008 = fs.readFileSync(
      path.join(MIGRATIONS_DIR, "0008_security_hardening.sql"),
      "utf8"
    );
    expect(migration0008).toContain("cancelled_packages_count");
    expect(migration0008).toMatch(/UPDATE\s+public\.patient_packages[\s\S]*?SET\s+status\s*=\s*'cancelled'/i);
    expect(migration0008).toMatch(
      /mark_review_invite_dispatched[\s\S]*?is_clinic_module_enabled\(target_clinic_id,\s*'smart_reviews'\)/i
    );
  });
});

describe("2. Cross-Tenant (Clinic A vs Clinic B) & 6-Module × 4-Role Isolation Matrix", () => {
  const CLINIC_A = "11111111-1111-4111-8111-111111111111";
  const CLINIC_B = "22222222-2222-4222-8222-222222222222";

  it("denies Clinic A users any role inside Clinic B regardless of role level", () => {
    for (const role of ["clinic_owner", "doctor", "receptionist"] as const) {
      const clinicAUser: AuthenticatedContext = {
        userId: "33333333-3333-4333-8333-333333333333",
        email: `${role}@clinica.sa`,
        isSuperAdmin: false,
        memberships: [
          {
            id: "44444444-4444-4444-8444-444444444444",
            user_id: "33333333-3333-4333-8333-333333333333",
            clinic_id: CLINIC_A,
            role,
            is_active: true,
            created_at: "2026-01-01T00:00:00.000Z",
            updated_at: "2026-01-01T00:00:00.000Z",
          },
        ],
      };

      expect(resolveRoleForClinic(clinicAUser, CLINIC_A)).toBe(role);
      expect(resolveRoleForClinic(clinicAUser, CLINIC_B)).toBeNull();
    }
  });

  it("enforces all 6 modules × 4 roles × enabled/disabled flags with strict 403 denials", () => {
    const allEnabled: EffectiveModuleMap = {
      appointments_whatsapp: true,
      live_queue: true,
      smart_emr: true,
      billing_packages: true,
      auto_recall: true,
      smart_reviews: true,
    };

    const allDisabled: EffectiveModuleMap = {
      appointments_whatsapp: false,
      live_queue: false,
      smart_emr: false,
      billing_packages: false,
      auto_recall: false,
      smart_reviews: false,
    };

    const roles: readonly AppRole[] = [
      "super_admin",
      "clinic_owner",
      "doctor",
      "receptionist",
    ];

    for (const modKey of MODULE_KEYS) {
      for (const role of roles) {
        // Disabled module ALWAYS returns 403 even for super_admin & clinic_owner
        const disabledGuard = evaluateModuleAccess({
          moduleKey: modKey,
          effectiveModules: allDisabled,
          role,
        });
        expect(disabledGuard.allowed).toBe(false);
        if (!disabledGuard.allowed) {
          expect(disabledGuard.status).toBe(403);
          expect(disabledGuard.reason).toBe("module_disabled");
        }

        // Enabled module strictly follows RBAC matrix
        const enabledGuard = evaluateModuleAccess({
          moduleKey: modKey,
          effectiveModules: allEnabled,
          role,
        });
        expect(enabledGuard.allowed).toBe(canAccessModule(role, modKey));
        if (!enabledGuard.allowed) {
          expect(enabledGuard.status).toBe(403);
          expect(enabledGuard.reason).toBe("role_forbidden");
        }
      }
    }
  });
});

describe("3. Attack Vector Simulations (Storage Traversal, Crypto Tampering, XSS URLs)", () => {
  const VALID_CLINIC = "11111111-1111-4111-8111-111111111111";
  const VALID_PATIENT = "22222222-2222-4222-8222-222222222222";

  it("blocks path traversal, null bytes, and double-extension executables in EMR media uploads", () => {
    expect(() =>
      buildEmrStoragePath({
        clinicId: "../etc/passwd",
        patientId: VALID_PATIENT,
        mimeType: "image/jpeg",
      })
    ).toThrow();

    expect(() =>
      buildEmrStoragePath({
        clinicId: VALID_CLINIC,
        patientId: "..\\..\\clinic-b",
        mimeType: "image/png",
      })
    ).toThrow();

    expect(() =>
      buildEmrStoragePath({
        clinicId: VALID_CLINIC,
        patientId: VALID_PATIENT,
        encounterId: "../../secret",
        mimeType: "application/pdf",
      })
    ).toThrow();

    const sanitized = sanitizeOriginalFilename("../../evil\0/xray.pdf.exe");
    expect(sanitized).not.toContain("..");
    expect(sanitized).not.toContain("/");
    expect(sanitized).not.toContain("\0");

    const rejectedExe = validateEmrUploadMeta({
      filename: "shell.pdf.exe",
      mimeType: "application/x-msdownload",
      sizeBytes: 1024,
    });
    expect(rejectedExe.ok).toBe(false);
  });

  it("rejects AES-256-GCM ciphertext bit-flipping, IV tampering, authTag tampering, and wrong keys", () => {
    const keyA = crypto.randomBytes(32).toString("hex");
    const keyB = crypto.randomBytes(32).toString("hex");
    const envelope = encryptClinicalText("تشخيص سري: التهاب عصب السن 16", keyA);
    const parts = envelope.split(":");
    expect(parts).toHaveLength(4);

    // Wrong key
    expect(() => decryptClinicalText(envelope, keyB)).toThrow(EmrDecryptionError);

    // Flip 1 bit in ciphertext
    const ctBuf = Buffer.from(parts[3] ?? "", "base64");
    ctBuf[0] = (ctBuf[0] ?? 0) ^ 0x01;
    const tamperedCt = [parts[0], parts[1], parts[2], ctBuf.toString("base64")].join(":");
    expect(() => decryptClinicalText(tamperedCt, keyA)).toThrow(EmrDecryptionError);

    // Flip 1 bit in IV
    const ivBuf = Buffer.from(parts[1] ?? "", "base64");
    ivBuf[0] = (ivBuf[0] ?? 0) ^ 0x80;
    const tamperedIv = [parts[0], ivBuf.toString("base64"), parts[2], parts[3]].join(":");
    expect(() => decryptClinicalText(tamperedIv, keyA)).toThrow(EmrDecryptionError);

    // Flip 1 bit in AuthTag
    const tagBuf = Buffer.from(parts[2] ?? "", "base64");
    tagBuf[0] = (tagBuf[0] ?? 0) ^ 0x04;
    const tamperedTag = [parts[0], parts[1], tagBuf.toString("base64"), parts[3]].join(":");
    expect(() => decryptClinicalText(tamperedTag, keyA)).toThrow(EmrDecryptionError);
  });

  it("rejects XSS/malicious schemes in Smart Reviews Google URL validator", () => {
    const payloads = [
      "javascript:alert(document.cookie)",
      "JAVASCRIPT:void(0)",
      "data:text/html,<script>alert(1)</script>",
      "http://g.page/r/insecure/review",
      "https://user:pass@g.page/r/phish",
      "https://evil.com/review\nSet-Cookie: a=b",
    ];
    for (const payload of payloads) {
      expect(isValidGoogleReviewUrl(payload)).toBe(false);
      const route = evaluateReviewRoute(5, 4, payload);
      expect(route.routedTo).toBe("internal_inbox");
      expect(route.googleReviewUrl).toBeNull();
    }
  });
});

describe("4. Idle Auto-Lock Clock Drift, MFA AAL2 Matrix, Rate Limiter & Security Headers", () => {
  it("triggers idle lock immediately after laptop sleep (>10 min) and persists lock across reload", () => {
    const timeoutMs = getIdleTimeoutMs(10);
    expect(timeoutMs).toBe(600_000);
    expect(clampIdleTimeoutMinutes(2)).toBe(5);
    expect(clampIdleTimeoutMinutes(99)).toBe(30);

    const t0 = 1_700_000_000_000;
    // 9m 59s elapsed -> still unlocked
    expect(hasIdleTimeoutElapsed(t0, t0 + 599_000, timeoutMs)).toBe(false);
    // Laptop wakes up after 14 minutes of sleep -> immediately locked!
    expect(hasIdleTimeoutElapsed(t0, t0 + 14 * 60_000, timeoutMs)).toBe(true);

    // Simulate sessionStorage across browser refresh
    const backing = new Map<string, string>();
    const mockStorage: StorageLike = {
      getItem: (k) => backing.get(k) ?? null,
      setItem: (k, v) => backing.set(k, v),
      removeItem: (k) => backing.delete(k),
    };

    expect(readPersistedLockState(mockStorage)).toBe(false);
    persistLockState(mockStorage, true);
    expect(readPersistedLockState(mockStorage)).toBe(true);
    persistLockState(mockStorage, false);
    expect(readPersistedLockState(mockStorage)).toBe(false);
  });

  it("enforces MFA AAL2 step-up and ENFORCE_PRIVILEGED_MFA correctly across roles", () => {
    expect(isPrivilegedMfaRole("super_admin")).toBe(true);
    expect(isPrivilegedMfaRole("clinic_owner")).toBe(true);
    expect(isPrivilegedMfaRole("doctor")).toBe(false);
    expect(isPrivilegedMfaRole("receptionist")).toBe(false);

    // Enrolled TOTP user at AAL1 MUST always step up at /login/mfa
    expect(
      evaluateMfaRequirement({
        currentLevel: "aal1",
        nextLevel: "aal2",
        hasVerifiedTotpFactor: true,
        isPrivilegedRole: false,
        enforcePrivilegedMfa: false,
      })
    ).toEqual({
      action: "require_challenge",
      redirectTo: "/login/mfa",
      reason: "aal2_challenge_required",
    });

    // Already at AAL2 -> allowed
    expect(
      evaluateMfaRequirement({
        currentLevel: "aal2",
        nextLevel: "aal2",
        hasVerifiedTotpFactor: true,
        isPrivilegedRole: true,
        enforcePrivilegedMfa: true,
      })
    ).toEqual({ action: "allow" });

    // ENFORCE_PRIVILEGED_MFA=true blocks unenrolled super_admin / clinic_owner
    expect(
      evaluateMfaRequirement({
        currentLevel: "aal1",
        nextLevel: "aal1",
        hasVerifiedTotpFactor: false,
        isPrivilegedRole: true,
        enforcePrivilegedMfa: true,
      })
    ).toEqual({
      action: "require_enrollment",
      redirectTo: "/security/mfa?required=1",
      reason: "privileged_mfa_enrollment_required",
    });

    // ENFORCE_PRIVILEGED_MFA=true allows unenrolled receptionist / doctor
    expect(
      evaluateMfaRequirement({
        currentLevel: "aal1",
        nextLevel: "aal1",
        hasVerifiedTotpFactor: false,
        isPrivilegedRole: false,
        enforcePrivilegedMfa: true,
      })
    ).toEqual({ action: "allow" });
  });

  it("enforces sliding-window rate limits cleanly and resets after window expires", () => {
    const limiter = new InMemorySlidingWindowLimiter();
    const policy = RATE_LIMIT_POLICIES.loginAttempt; // 10 req / 60s
    const startMs = 1_700_000_000_000;

    for (let i = 0; i < policy.limit; i++) {
      const res = limiter.check(policy, "203.0.113.10", startMs + i * 100);
      expect(res.allowed).toBe(true);
      expect(res.remaining).toBe(policy.limit - i - 1);
    }

    // Request N+1 is blocked with Retry-After > 0
    const blocked = limiter.check(policy, "203.0.113.10", startMs + 2000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);

    // Separate IP is unaffected
    const otherIp = limiter.check(policy, "203.0.113.11", startMs + 2000);
    expect(otherIp.allowed).toBe(true);

    // After sliding window expires (> 60s), original IP passes again
    const afterWindow = limiter.check(
      policy,
      "203.0.113.10",
      startMs + policy.windowSeconds * 1000 + 5000
    );
    expect(afterWindow.allowed).toBe(true);
  });

  it("emits strict production HTTP security headers with zero unsafe-eval in CSP", () => {
    const headers = getSecurityHeaders({
      isProduction: true,
      supabaseUrl: "https://demo-clinic.supabase.co",
    });
    const map = new Map(headers.map((h) => [h.key, h.value]));

    expect(map.get("X-Frame-Options")).toBe("DENY");
    expect(map.get("X-Content-Type-Options")).toBe("nosniff");
    expect(map.get("Referrer-Policy")).toBe("no-referrer");
    expect(map.get("Permissions-Policy")).toBe(
      "camera=(), microphone=(), geolocation=()"
    );
    expect(map.get("Strict-Transport-Security")).toContain("max-age=63072000");

    const csp = map.get("Content-Security-Policy") ?? "";
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("wss://demo-clinic.supabase.co");
  });
});
