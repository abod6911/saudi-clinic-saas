"use server";

import { headers } from "next/headers";
import {
  checkRateLimit,
  extractClientIpFromHeaders,
  RATE_LIMIT_POLICIES,
} from "@/lib/security/rate-limit";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loginSchema, type LoginInput } from "@/lib/validation/schemas";

export interface LoginActionResult {
  ok: boolean;
  requiresMfa?: boolean;
  messageAr?: string;
  fieldErrors?: {
    email?: string[];
    password?: string[];
  };
  retryAfterSeconds?: number;
}

export async function signInWithPasswordAction(
  rawInput: LoginInput
): Promise<LoginActionResult> {
  if (!isSupabaseConfigured()) {
    return { ok: false, messageAr: "إعدادات Supabase غير مكتملة." };
  }

  const hdrs = await headers();
  const ip = extractClientIpFromHeaders(hdrs);
  const rl = await checkRateLimit(RATE_LIMIT_POLICIES.loginAttempt, `login:${ip}`);
  if (!rl.allowed) {
    return {
      ok: false,
      messageAr: `تم تجاوز عدد محاولات تسجيل الدخول المسموحة. يرجى الانتظار ${rl.retryAfterSeconds} ثانية ثم المحاولة مجدداً.`,
      retryAfterSeconds: rl.retryAfterSeconds,
    };
  }

  const parsed = loginSchema.safeParse(rawInput);
  if (!parsed.success) {
    const flattened = parsed.error.flatten().fieldErrors;
    return {
      ok: false,
      fieldErrors: {
        email: flattened.email,
        password: flattened.password,
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error) {
    return {
      ok: false,
      messageAr:
        "تعذّر تسجيل الدخول. يرجى التحقق من البريد الإلكتروني وكلمة المرور.",
    };
  }

  const { data: aalData } =
    await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  const requiresMfa =
    aalData?.nextLevel === "aal2" && aalData.currentLevel !== "aal2";

  return { ok: true, requiresMfa };
}
