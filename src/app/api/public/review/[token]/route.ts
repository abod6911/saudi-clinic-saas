import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseAnonServerClient } from "@/lib/supabase/anon";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { submitPublicReviewSchema } from "@/lib/validation/schemas";
import type { PublicReviewContextPayload } from "@/types/database";

const tokenUuidSchema = z.string().uuid();

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
};

export async function GET(
  _request: Request,
  context: { params: Promise<{ token: string }> }
) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "SUPABASE_NOT_CONFIGURED", messageAr: "الخدمة غير مهيأة حالياً." },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const { token } = await context.params;
  const parsedToken = tokenUuidSchema.safeParse(token);
  if (!parsedToken.success) {
    return NextResponse.json(
      { error: "INVALID_TOKEN", messageAr: "رابط التقييم غير صالح." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const anonClient = createSupabaseAnonServerClient();
  const { data, error } = await anonClient.rpc("get_public_review_context", {
    target_token: parsedToken.data,
  });

  if (error || !data || typeof data !== "object") {
    return NextResponse.json(
      { error: "NOT_FOUND", messageAr: "رابط التقييم غير صالح أو لم يعد مفعّلاً." },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const payload = data as PublicReviewContextPayload;
  return NextResponse.json(payload, { status: 200, headers: NO_STORE_HEADERS });
}

interface SubmitReviewRpcResponse {
  ok?: boolean;
  code?: string;
  routed_to?: "google_maps" | "internal_inbox";
  google_review_url?: string | null;
  message_ar?: string;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ token: string }> }
) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { ok: false, message_ar: "الخدمة غير مهيأة حالياً." },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const { token } = await context.params;
  const parsedToken = tokenUuidSchema.safeParse(token);
  if (!parsedToken.success) {
    return NextResponse.json(
      { ok: false, message_ar: "رابط التقييم غير صالح." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, message_ar: "صيغة الطلب غير صالحة." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const parsed = submitPublicReviewSchema.safeParse({
    ...(body && typeof body === "object" ? body : {}),
    token: parsedToken.data,
  });
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, message_ar: "يرجى اختيار تقييم صحيح من 1 إلى 5 نجوم." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const anonClient = createSupabaseAnonServerClient();
  const { data, error } = await anonClient.rpc("submit_public_review", {
    target_token: parsed.data.token,
    target_rating: parsed.data.rating,
    target_comment: parsed.data.comment ?? null,
    target_contact_phone: parsed.data.contactPhone ?? null,
  });

  if (error || !data || typeof data !== "object") {
    return NextResponse.json(
      { ok: false, message_ar: "تعذّر حفظ التقييم حالياً. يرجى المحاولة لاحقاً." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const result = data as SubmitReviewRpcResponse;
  if (!result.ok) {
    const statusCode =
      result.code === "ALREADY_SUBMITTED"
        ? 409
        : result.code === "NOT_FOUND"
          ? 404
          : 400;
    return NextResponse.json(
      {
        ok: false,
        code: result.code ?? "ERROR",
        message_ar: result.message_ar ?? "تعذّر استلام التقييم.",
      },
      { status: statusCode, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json(
    {
      ok: true,
      routed_to: result.routed_to ?? "internal_inbox",
      google_review_url:
        result.routed_to === "google_maps"
          ? result.google_review_url ?? null
          : null,
      message_ar: result.message_ar ?? "شكراً لمشاركتك رأيك معنا.",
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
