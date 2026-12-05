"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { writeAuditLog } from "@/lib/security/audit";
import { clampIdleTimeoutMinutes } from "@/lib/security/idle";
import {
  checkRateLimit,
  extractClientIpFromHeaders,
  RATE_LIMIT_POLICIES,
} from "@/lib/security/rate-limit";
import {
  getAuthenticatedContext,
  resolveRoleForClinic,
} from "@/lib/security/session";
import { createSupabaseAnonServerClient } from "@/lib/supabase/anon";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const idleLockAuditSchema = z.object({
  clinicId: z.string().uuid().optional().nullable(),
  reason: z.enum(["idle_timeout", "manual_lock"]).default("idle_timeout"),
});

const unlockIdleSessionSchema = z.object({
  clinicId: z.string().uuid().optional().nullable(),
  password: z
    .string()
    .min(6, "يرجى إدخال كلمة المرور الصحيحة.")
    .max(200, "كلمة المرور طويلة جداً."),
});

const mfaAuditSchema = z.object({
  action: z.enum([
    "security.mfa_enrolled",
    "security.mfa_verified",
    "security.mfa_unenrolled",
  ]),
});

const updateClinicSecurityPolicySchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح."),
  idleTimeoutMinutes: z.coerce.number().int().min(5).max(30),
  requireOwnerMfa: z.boolean(),
});

export interface SecurityActionResult {
  ok: boolean;
  messageAr: string;
  retryAfterSeconds?: number;
}

export async function recordIdleLockAuditAction(rawInput: {
  clinicId?: string | null;
  reason?: "idle_timeout" | "manual_lock";
}): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const parsed = idleLockAuditSchema.safeParse(rawInput);
  if (!parsed.success) return;

  const ctx = await getAuthenticatedContext();
  if (!ctx) return;

  const role = parsed.data.clinicId
    ? resolveRoleForClinic(ctx, parsed.data.clinicId) ??
      (ctx.isSuperAdmin ? "super_admin" : null)
    : ctx.isSuperAdmin
      ? "super_admin"
      : ctx.memberships[0]?.role ?? null;

  if (!role) return;

  await writeAuditLog({
    clinicId: parsed.data.clinicId ?? null,
    actorUserId: ctx.userId,
    actorRole: role,
    action: "security.session_locked",
    entityType: "user_session",
    entityId: ctx.userId,
    metadata: { reason: parsed.data.reason },
  });
}

export async function unlockIdleSessionAction(rawInput: {
  clinicId?: string | null;
  password: string;
}): Promise<SecurityActionResult> {
  if (!isSupabaseConfigured()) {
    return { ok: false, messageAr: "إعدادات Supabase غير مكتملة." };
  }

  const hdrs = await headers();
  const ip = extractClientIpFromHeaders(hdrs);
  const rl = await checkRateLimit(RATE_LIMIT_POLICIES.loginAttempt, `unlock:${ip}`);
  if (!rl.allowed) {
    return {
      ok: false,
      messageAr: `تم تجاوز عدد محاولات فك القفل المسموحة. يرجى الانتظار ${rl.retryAfterSeconds} ثانية.`,
      retryAfterSeconds: rl.retryAfterSeconds,
    };
  }

  const parsed = unlockIdleSessionSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr:
        parsed.error.flatten().fieldErrors.password?.[0] ??
        "يرجى إدخال كلمة المرور.",
    };
  }

  const ctx = await getAuthenticatedContext();
  if (!ctx || !ctx.email) {
    return {
      ok: false,
      messageAr: "انتهت الجلسة الحالية. يرجى تسجيل الدخول من جديد.",
    };
  }

  // Verify credentials using stateless anon client so existing AAL2 SSR cookies are never downgraded.
  const statelessClient = createSupabaseAnonServerClient();
  const { data, error } = await statelessClient.auth.signInWithPassword({
    email: ctx.email,
    password: parsed.data.password,
  });

  if (error || !data.user || data.user.id !== ctx.userId) {
    return {
      ok: false,
      messageAr: "كلمة المرور غير صحيحة. يرجى المحاولة مجدداً.",
    };
  }

  const role = parsed.data.clinicId
    ? resolveRoleForClinic(ctx, parsed.data.clinicId) ??
      (ctx.isSuperAdmin ? "super_admin" : null)
    : ctx.isSuperAdmin
      ? "super_admin"
      : ctx.memberships[0]?.role ?? null;

  if (role) {
    await writeAuditLog({
      clinicId: parsed.data.clinicId ?? null,
      actorUserId: ctx.userId,
      actorRole: role,
      action: "security.session_unlocked",
      entityType: "user_session",
      entityId: ctx.userId,
      metadata: { verifiedBy: "password_reauth" },
    });
  }

  return { ok: true, messageAr: "تم التحقق وفتح الجلسة بنجاح." };
}

export async function recordMfaAuditAction(rawInput: {
  action:
    | "security.mfa_enrolled"
    | "security.mfa_verified"
    | "security.mfa_unenrolled";
}): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const parsed = mfaAuditSchema.safeParse(rawInput);
  if (!parsed.success) return;

  const ctx = await getAuthenticatedContext();
  if (!ctx) return;

  const role = ctx.isSuperAdmin
    ? "super_admin"
    : ctx.memberships[0]?.role ?? null;
  if (!role) return;

  await writeAuditLog({
    clinicId: ctx.isSuperAdmin ? null : ctx.memberships[0]?.clinic_id ?? null,
    actorUserId: ctx.userId,
    actorRole: role,
    action: parsed.data.action,
    entityType: "user_mfa",
    entityId: ctx.userId,
    metadata: {},
  });
}

export async function updateClinicSecurityPolicyAction(rawInput: {
  clinicId: string;
  idleTimeoutMinutes: number;
  requireOwnerMfa: boolean;
}): Promise<SecurityActionResult> {
  if (!isSupabaseConfigured()) {
    return { ok: false, messageAr: "إعدادات Supabase غير مكتملة." };
  }

  const parsed = updateClinicSecurityPolicySchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "يرجى إدخال مدة قفل بين 5 و 30 دقيقة.",
    };
  }

  const ctx = await getAuthenticatedContext();
  if (!ctx) {
    return { ok: false, messageAr: "يرجى تسجيل الدخول أولاً." };
  }

  const role = resolveRoleForClinic(ctx, parsed.data.clinicId);
  if (role !== "clinic_owner" && role !== "super_admin") {
    return {
      ok: false,
      messageAr: "غير مصرح (403): تعديل سياسة أمان العيادة محصور بمالك العيادة فقط.",
    };
  }

  const clampedMinutes = clampIdleTimeoutMinutes(parsed.data.idleTimeoutMinutes);
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("clinic_security_policies").upsert(
    {
      clinic_id: parsed.data.clinicId,
      idle_timeout_minutes: clampedMinutes,
      require_owner_mfa: parsed.data.requireOwnerMfa,
      updated_by: ctx.userId,
    },
    { onConflict: "clinic_id" }
  );

  if (error) {
    return {
      ok: false,
      messageAr: `تعذّر حفظ سياسة الأمان: ${error.message}`,
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: ctx.userId,
    actorRole: role,
    action: "security.clinic_policy_updated",
    entityType: "clinic_security_policy",
    entityId: parsed.data.clinicId,
    metadata: {
      idleTimeoutMinutes: clampedMinutes,
      requireOwnerMfa: parsed.data.requireOwnerMfa,
    },
  });

  return {
    ok: true,
    messageAr: `تم حفظ سياسة القفل التلقائي (${clampedMinutes} دقيقة) بنجاح.`,
  };
}
