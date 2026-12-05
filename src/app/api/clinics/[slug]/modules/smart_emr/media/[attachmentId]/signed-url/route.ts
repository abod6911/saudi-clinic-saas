import { NextResponse } from "next/server";
import { z } from "zod";
import {
  EMR_MEDIA_BUCKET,
  SIGNED_URL_TTL_SECONDS,
} from "@/lib/emr/media";
import { enforceClinicModuleGuard } from "@/lib/modules/guards";
import { writeAuditLog } from "@/lib/security/audit";
import {
  getAuthenticatedContext,
  resolveRoleForClinic,
} from "@/lib/security/session";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { clinicSlugSchema } from "@/lib/validation/schemas";

const uuidSchema = z.string().uuid();

export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string; attachmentId: string }> }
) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "SUPABASE_NOT_CONFIGURED", message: "إعدادات Supabase غير مكتملة." },
      { status: 503, headers: { "Cache-Control": "no-store, private" } }
    );
  }

  const ctx = await getAuthenticatedContext();
  if (!ctx) {
    return NextResponse.json(
      { error: "UNAUTHORIZED", message: "يجب تسجيل الدخول أولاً." },
      { status: 401, headers: { "Cache-Control": "no-store, private" } }
    );
  }

  const { slug, attachmentId } = await context.params;
  const parsedSlug = clinicSlugSchema.safeParse(slug);
  const parsedAttachment = uuidSchema.safeParse(attachmentId);
  if (!parsedSlug.success || !parsedAttachment.success) {
    return NextResponse.json(
      { error: "INVALID_PARAMS", message: "معاملات الطلب غير صالحة." },
      { status: 400, headers: { "Cache-Control": "no-store, private" } }
    );
  }

  const supabase = await createSupabaseServerClient();
  const { data: clinic } = await supabase
    .from("clinics")
    .select("id, slug")
    .eq("slug", parsedSlug.data)
    .maybeSingle();

  if (!clinic) {
    return NextResponse.json(
      { error: "CLINIC_NOT_FOUND", message: "العيادة غير موجودة أو غير مصرح بها." },
      { status: 404, headers: { "Cache-Control": "no-store, private" } }
    );
  }

  const clinicId = clinic.id as string;
  const role = resolveRoleForClinic(ctx, clinicId);
  if (!role || role === "receptionist") {
    return NextResponse.json(
      {
        error: "FORBIDDEN",
        message: "غير مصرح: عرض المرفقات الطبية محصور بالأطباء ومالك العيادة فقط.",
      },
      { status: 403, headers: { "Cache-Control": "no-store, private" } }
    );
  }

  const guard = await enforceClinicModuleGuard({
    clinicId,
    moduleKey: "smart_emr",
    role,
  });

  if (!guard.allowed) {
    return NextResponse.json(
      { error: guard.reason.toUpperCase(), message: guard.messageAr },
      { status: 403, headers: { "Cache-Control": "no-store, private" } }
    );
  }

  const { data: attachment } = await supabase
    .from("emr_attachments")
    .select(
      "id, clinic_id, patient_id, storage_path, mime_type, original_filename, category, label"
    )
    .eq("id", parsedAttachment.data)
    .eq("clinic_id", clinicId)
    .maybeSingle();

  if (!attachment || typeof attachment.storage_path !== "string") {
    return NextResponse.json(
      { error: "ATTACHMENT_NOT_FOUND", message: "المرفق الطبي غير موجود." },
      { status: 404, headers: { "Cache-Control": "no-store, private" } }
    );
  }

  const { data: signedData, error: signError } = await supabase.storage
    .from(EMR_MEDIA_BUCKET)
    .createSignedUrl(attachment.storage_path, SIGNED_URL_TTL_SECONDS);

  if (signError || !signedData?.signedUrl) {
    return NextResponse.json(
      {
        error: "SIGNED_URL_FAILED",
        message: "تعذّر توليد رابط العرض المؤقت للملف.",
      },
      { status: 500, headers: { "Cache-Control": "no-store, private" } }
    );
  }

  await writeAuditLog({
    clinicId,
    actorUserId: ctx.userId,
    actorRole: role,
    action: "emr.media_viewed",
    entityType: "emr_attachment",
    entityId: attachment.id as string,
    metadata: {
      patientId: attachment.patient_id,
      expiresInSeconds: SIGNED_URL_TTL_SECONDS,
    },
  });

  return NextResponse.json(
    {
      signedUrl: signedData.signedUrl,
      expiresInSeconds: SIGNED_URL_TTL_SECONDS,
      mimeType: attachment.mime_type,
      originalFilename: attachment.original_filename,
      category: attachment.category,
      label: attachment.label,
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store, private, max-age=0",
      },
    }
  );
}
