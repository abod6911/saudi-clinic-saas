import { NextResponse } from "next/server";
import {
  clampPatientSearchLimit,
  sanitizePatientSearchQuery,
} from "@/lib/patients/search";
import {
  getAuthenticatedContext,
  resolveRoleForClinic,
} from "@/lib/security/session";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { clinicSlugSchema } from "@/lib/validation/schemas";

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "SUPABASE_NOT_CONFIGURED", message: "إعدادات Supabase غير مكتملة." },
      { status: 503 }
    );
  }

  const ctx = await getAuthenticatedContext();
  if (!ctx) {
    return NextResponse.json(
      { error: "UNAUTHORIZED", message: "يجب تسجيل الدخول أولاً." },
      { status: 401 }
    );
  }

  const { slug } = await context.params;
  const parsedSlug = clinicSlugSchema.safeParse(slug);
  if (!parsedSlug.success) {
    return NextResponse.json(
      { error: "INVALID_SLUG", message: "معرّف العيادة غير صالح." },
      { status: 400 }
    );
  }

  const url = new URL(request.url);
  const rawQuery = url.searchParams.get("q") ?? "";
  const requestedLimit = Number(url.searchParams.get("limit") ?? "10");

  const sanitized = sanitizePatientSearchQuery(rawQuery);
  if (!sanitized.ok) {
    return NextResponse.json(
      {
        error: "INVALID_SEARCH_QUERY",
        message:
          sanitized.reason === "empty"
            ? "يرجى إدخال عبارة بحث (الاسم أو آخر 4 أرقام أو رقم الهوية)."
            : "عبارة البحث يجب أن تكون حرفين أو رقمين على الأقل.",
        patients: [],
      },
      { status: 400 }
    );
  }

  const limit = clampPatientSearchLimit(requestedLimit);
  const supabase = await createSupabaseServerClient();

  const { data: clinic, error: clinicError } = await supabase
    .from("clinics")
    .select("id, slug")
    .eq("slug", parsedSlug.data)
    .maybeSingle();

  if (clinicError || !clinic) {
    return NextResponse.json(
      { error: "CLINIC_NOT_FOUND", message: "العيادة غير موجودة أو غير مصرح بها." },
      { status: 404 }
    );
  }

  const role = resolveRoleForClinic(ctx, clinic.id as string);
  if (!role) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "غير مصرح لك بالوصول إلى هذه العيادة." },
      { status: 403 }
    );
  }

  const filters: string[] = [`full_name.ilike.%${sanitized.query}%`];
  if (sanitized.digitsOnly.length >= 2) {
    filters.push(`phone_last4.ilike.%${sanitized.digitsOnly}%`);
    filters.push(`phone.ilike.%${sanitized.digitsOnly}%`);
    filters.push(`national_id.ilike.%${sanitized.digitsOnly}%`);
  }

  const { data: patients, error: searchError } = await supabase
    .from("patients")
    .select("id, full_name, phone, phone_last4, national_id, gender")
    .eq("clinic_id", clinic.id as string)
    .or(filters.join(","))
    .order("updated_at", { ascending: false })
    .limit(limit);

  if (searchError) {
    return NextResponse.json(
      { error: "SEARCH_FAILED", message: "تعذّر تنفيذ البحث حالياً." },
      { status: 500 }
    );
  }

  return NextResponse.json(
    {
      patients: patients ?? [],
      limit,
    },
    { status: 200 }
  );
}
