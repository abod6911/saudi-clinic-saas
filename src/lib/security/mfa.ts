import type { AppRole } from "@/types/database";

export type AssuranceLevel = "aal1" | "aal2" | null;

export interface MfaEvaluationInput {
  readonly currentLevel: AssuranceLevel;
  readonly nextLevel: AssuranceLevel;
  readonly hasVerifiedTotpFactor: boolean;
  readonly isPrivilegedRole: boolean;
  readonly enforcePrivilegedMfa: boolean;
}

export type MfaDecision =
  | { readonly action: "allow" }
  | {
      readonly action: "require_challenge";
      readonly redirectTo: "/login/mfa";
      readonly reason: "aal2_challenge_required";
    }
  | {
      readonly action: "require_enrollment";
      readonly redirectTo: "/security/mfa?required=1";
      readonly reason: "privileged_mfa_enrollment_required";
    };

export function isPrivilegedMfaRole(role: AppRole | null | undefined): boolean {
  return role === "super_admin" || role === "clinic_owner";
}

export function isPrivilegedMfaEnforcedFromEnv(
  envValue: string | undefined = process.env.ENFORCE_PRIVILEGED_MFA
): boolean {
  return envValue?.trim().toLowerCase() === "true";
}

/**
 * Pure deterministic MFA / AAL2 policy evaluator:
 * 1. Any user with an enrolled verified TOTP factor (`nextLevel === 'aal2'` or `hasVerifiedTotpFactor`)
 *    whose current session is still `aal1` MUST complete `/login/mfa` step-up.
 * 2. When `ENFORCE_PRIVILEGED_MFA=true`, `super_admin` and `clinic_owner` accounts without
 *    a verified TOTP factor MUST enroll at `/security/mfa?required=1`.
 */
export function evaluateMfaRequirement(input: MfaEvaluationInput): MfaDecision {
  const needsStepUp =
    (input.hasVerifiedTotpFactor || input.nextLevel === "aal2") &&
    input.currentLevel !== "aal2";

  if (needsStepUp) {
    return {
      action: "require_challenge",
      redirectTo: "/login/mfa",
      reason: "aal2_challenge_required",
    };
  }

  if (
    input.enforcePrivilegedMfa &&
    input.isPrivilegedRole &&
    !input.hasVerifiedTotpFactor
  ) {
    return {
      action: "require_enrollment",
      redirectTo: "/security/mfa?required=1",
      reason: "privileged_mfa_enrollment_required",
    };
  }

  return { action: "allow" };
}
