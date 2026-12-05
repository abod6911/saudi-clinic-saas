import { NextResponse } from "next/server";
import { z } from "zod";
import {
  buildEmrStoragePath,
  EMR_MEDIA_BUCKET,
  validateEmrUploadMeta,
} from "@/lib/emr/media";
import { enforceClinicModuleGuard } from "@/lib/modules/guards";
import { writeAuditLog } from "@/lib/security/audit";
import {
  getAuthenticatedContext,
  resolveRoleForClinic,
} from "@/lib/security/session";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  clinicSlugSchema,
  emrAttachmentCategorySchema,
} from "@/lib/validation/schemas";

const uuidSchema = z.string().uuid();

export async function POST(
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

  const supabase = await createSupabaseServerClient();
  const { data: clinic } = await supabase
    .from("clinics")
    .select("id, slug")
    .eq("slug", parsedSlug.data)
    .maybeSingle();

  if (!clinic) {
    return NextResponse.json(
      { error: "CLINIC_NOT_FOUND", message: "العيادة غير موجودة أو غير مصرح بها." },
      { status: 404 }
    );
  }

  const clinicId = clinic.id as string;
  const role = resolveRoleForClinic(ctx, clinicId);
  if (!role || role === "receptionist") {
    return NextResponse.json(
      {
        error: "FORBIDDEN",
        message: "غير مصرح: رفع الملفات الطبية محصور بالأطباء ومالك العيادة فقط.",
      },
      { status: 403 }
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
      { status: 403 }
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "INVALID_FORM_DATA", message: "صيغة رفع الملف غير صالحة." },
      { status: 400 }
    );
  }

  const fileField = formData.get("file");
  const patientIdRaw = String(formData.get("patientId") ?? "").trim();
  const encounterIdRaw = String(formData.get("encounterId") ?? "").trim();
  const categoryRaw = String(formData.get("category") ?? "").trim();
  const labelRaw = String(formData.get("label") ?? "").trim().slice(0, 120);

  if (!(fileField instanceof File)) {
    return NextResponse.json(
      { error: "FILE_REQUIRED", message: "يرجى اختيار ملف للرفع." },
      { status: 400 }
    );
  }

  const parsedPatient = uuidSchema.safeParse(patientIdRaw);
  if (!parsedPatient.success) {
    return NextResponse.json(
      { error: "INVALID_PATIENT_ID", message: "معرّف المريض غير صالح." },
      { status: 400 }
    );
  }

  let parsedEncounterId: string | null = null;
  if (encounterIdRaw.length > 0) {
    const encCheck = uuidSchema.safeParse(encounterIdRaw);
    if (!encCheck.success) {
      return NextResponse.json(
        { error: "INVALID_ENCOUNTER_ID", message: "معرّف الكشف غير صالح." },
        { status: 400 }
      );
    }
    parsedEncounterId = encCheck.data;
  }

  const parsedCategory = emrAttachmentCategorySchema.safeParse(categoryRaw);
  if (!parsedCategory.success) {
    return NextResponse.json(
      { error: "INVALID_CATEGORY", message: "تصنيف الملف غير صالح." },
      { status: 400 }
    );
  }

  const uploadCheck = validateEmrUploadMeta({
    filename: fileField.name,
    mimeType: fileField.type,
    sizeBytes: fileField.size,
  });

  if (!uploadCheck.ok) {
    return NextResponse.json(
      { error: uploadCheck.code, message: uploadCheck.messageAr },
      { status: 400 }
    );
  }

  const storagePath = buildEmrStoragePath({
    clinicId,
    patientId: parsedPatient.data,
    encounterId: parsedEncounterId,
    mimeType: uploadCheck.mimeType,
  });

  const arrayBuffer = await fileField.arrayBuffer();
  const fileBuffer = Buffer.from(arrayBuffer);

  const { error: storageError } = await supabase.storage
    .from(EMR_MEDIA_BUCKET)
    .upload(storagePath, fileBuffer, {
      contentType: uploadCheck.mimeType,
      upsert: false,
    });

  if (storageError) {
    return NextResponse.json(
      {
        error: "STORAGE_UPLOAD_FAILED",
        message: `تعذّر رفع الملف إلى المخزن الخاص: ${storageError.message}`,
      },
      { status: 500 }
    );
  }

  const { data: inserted, error: dbError } = await supabase
    .from("emr_attachments")
    .insert({
      clinic_id: clinicId,
      patient_id: parsedPatient.data,
      encounter_id: parsedEncounterId,
      category: parsedCategory.data,
      storage_path: storagePath,
      original_filename: uploadCheck.sanitizedFilename,
      mime_type: uploadCheck.mimeType,
      file_size_bytes: fileField.size,
      label: labelRaw || null,
      uploaded_by: ctx.userId,
    })
    .select("*")
    .single();

  if (dbError || !inserted) {
    // Clean up orphaned blob if DB insert failed
    await supabase.storage.from(EMR_MEDIA_BUCKET).remove([storagePath]);
    return NextResponse.json(
      {
        error: "DB_INSERT_FAILED",
        message: `تعذّر توثيق المرفق الطبي: ${dbError?.message ?? "خطأ غير معروف"}`,
      },
      { status: 500 }
    );
  }

  await writeAuditLog({
    clinicId,
    actorUserId: ctx.userId,
    actorRole: role,
    action: "emr.media_uploaded",
    entityType: "emr_attachment",
    entityId: inserted.id as string,
    metadata: {
      patientId: parsedPatient.data,
      category: parsedCategory.data,
      mimeType: uploadCheck.mimeType,
      sizeBytes: fileField.size,
    },
  });

  return NextResponse.json(
    {
      ok: true,
      messageAr: "تم رفع الملف الطبي إلى المخزن الخاص المشفّر بنجاح.",
      attachment: inserted,
    },
    { status: 201 }
  );
}
