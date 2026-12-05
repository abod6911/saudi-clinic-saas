import { NextResponse } from "next/server";
import { enforceClinicModuleGuard } from "@/lib/modules/guards";
import {
  getAuthenticatedContext,
  resolveRoleForClinic,
} from "@/lib/security/session";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { clinicSlugSchema } from "@/lib/validation/schemas";

export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string; moduleKey: string }> }
) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      {
        error: "SUPABASE_NOT_CONFIGURED",
        message: "إعدادات Supabase غير مكتملة.",
      },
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

  const { slug, moduleKey } = await context.params;
  const parsedSlug = clinicSlugSchema.safeParse(slug);
  if (!parsedSlug.success) {
    return NextResponse.json(
      { error: "INVALID_SLUG", message: "معرّف العيادة غير صالح." },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  const { data: clinic, error: clinicError } = await supabase
    .from("clinics")
    .select("id, name, slug, status")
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

  // Layer 3 Server/API Enforcement: calls requireClinicModule + RBAC matrix check.
  const guardResult = await enforceClinicModuleGuard({
    clinicId: clinic.id as string,
    moduleKey,
    role,
  });

  if (!guardResult.allowed) {
    return NextResponse.json(
      {
        error: guardResult.reason.toUpperCase(),
        message: guardResult.messageAr,
        clinicSlug: clinic.slug,
        moduleKey,
      },
      { status: 403 }
    );
  }

  return NextResponse.json(
    {
      status: "enabled",
      clinic: {
        id: clinic.id,
        name: clinic.name,
        slug: clinic.slug,
        status: clinic.status,
      },
      role,
      module: {
        key: guardResult.module.key,
        nameAr: guardResult.module.nameAr,
        nameEn: guardResult.module.nameEn,
        plannedPhaseAr: guardResult.module.plannedPhaseAr,
      },
    },
    { status: 200 }
  );
}
