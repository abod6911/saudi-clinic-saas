"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import {
  checkRateLimit,
  extractClientIpFromHeaders,
  RATE_LIMIT_POLICIES,
} from "@/lib/security/rate-limit";
import { createSupabaseAnonServerClient } from "@/lib/supabase/anon";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import {
  publicTokenDecisionSchema,
  type PublicTokenDecisionInput,
} from "@/lib/validation/schemas";

export interface PublicTokenDecisionResult {
  ok: boolean;
  code: string;
  messageAr: string;
  status?: string;
  confirmedAt?: string | null;
}

export async function respondToPublicAppointmentAction(
  rawInput: PublicTokenDecisionInput
): Promise<PublicTokenDecisionResult> {
  const hdrs = await headers();
  const ip = extractClientIpFromHeaders(hdrs);
  const rl = await checkRateLimit(RATE_LIMIT_POLICIES.publicConfirmAction, ip);
  if (!rl.allowed) {
    return {
      ok: false,
      code: "RATE_LIMITED",
      messageAr: `تم تجاوز الحد المسموح للطلبات مؤقتاً. يرجى المحاولة بعد ${rl.retryAfterSeconds} ثانية.`,
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      code: "NOT_CONFIGURED",
      messageAr: "الخدمة غير مهيّأة حالياً.",
    };
  }

  const parsed = publicTokenDecisionSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      messageAr: "رابط التأكيد غير صالح.",
    };
  }

  const supabase = createSupabaseAnonServerClient();
  const { data, error } = await supabase.rpc("respond_to_appointment_token", {
    target_token: parsed.data.token,
    decision: parsed.data.decision,
  });

  if (error || !data) {
    return {
      ok: false,
      code: "RPC_ERROR",
      messageAr: "تعذّر تنفيذ طلبك حالياً. يرجى المحاولة مجدداً.",
    };
  }

  const payload = data as {
    ok?: boolean;
    code?: string;
    message_ar?: string;
    status?: string;
    confirmed_at?: string | null;
  };

  revalidatePath(`/confirm/${parsed.data.token}`);

  return {
    ok: Boolean(payload.ok),
    code: payload.code ?? "UNKNOWN",
    messageAr: payload.message_ar ?? "تمت معالجة الطلب.",
    status: payload.status,
    confirmedAt: payload.confirmed_at ?? null,
  };
}
