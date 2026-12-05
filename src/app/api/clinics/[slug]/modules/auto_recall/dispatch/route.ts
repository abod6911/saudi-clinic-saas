import { NextResponse } from "next/server";
import { z } from "zod";
import { enforceClinicModuleGuard } from "@/lib/modules/guards";
import { writeAuditLog } from "@/lib/security/audit";
import {
  getAuthenticatedContext,
  resolveRoleForClinic,
} from "@/lib/security/session";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { clinicSlugSchema } from "@/lib/validation/schemas";
import {
  isWhatsAppCloudConfigured,
  sendWhatsAppRecallMessage,
} from "@/lib/whatsapp/provider";

const dispatchBodySchema = z
  .object({
    includeFutureForTesting: z.boolean().default(false),
  })
  .default({ includeFutureForTesting: false });

interface RecallDispatchRow {
  id: string;
  message_body: string;
  due_at: string;
  patient:
    | { id: string; full_name: string; phone: string }
    | Array<{ id: string; full_name: string; phone: string }>
    | null;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> }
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

  const { slug } = await context.params;
  const parsedSlug = clinicSlugSchema.safeParse(slug);
  if (!parsedSlug.success) {
    return NextResponse.json(
      { error: "INVALID_SLUG", message: "معرّف العيادة غير صالح." },
      { status: 400 }
    );
  }

  let rawBody: unknown = {};
  try {
    const text = await request.text();
    if (text.trim().length > 0) {
      rawBody = JSON.parse(text);
    }
  } catch {
    return NextResponse.json(
      { error: "INVALID_JSON", message: "صيغة الطلب غير صالحة." },
      { status: 400 }
    );
  }

  const parsedBody = dispatchBodySchema.safeParse(rawBody);
  if (!parsedBody.success) {
    return NextResponse.json(
      { error: "INVALID_PAYLOAD", message: "معاملات الإرسال غير صالحة." },
      { status: 400 }
    );
  }

  const supabase = await createSupabaseServerClient();
  const { data: clinic, error: clinicError } = await supabase
    .from("clinics")
    .select("id, name, slug")
    .eq("slug", parsedSlug.data)
    .maybeSingle();

  if (clinicError || !clinic) {
    return NextResponse.json(
      {
        error: "CLINIC_NOT_FOUND",
        message: "العيادة غير موجودة أو غير مصرح بها.",
      },
      { status: 404 }
    );
  }

  const clinicId = clinic.id as string;
  const role = resolveRoleForClinic(ctx, clinicId);
  if (!role) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "غير مصرح لك بالوصول إلى هذه العيادة." },
      { status: 403 }
    );
  }

  // Layer 3 enforcement: auto_recall flag + RBAC (denies doctor & disabled module with 403)
  const guard = await enforceClinicModuleGuard({
    clinicId,
    moduleKey: "auto_recall",
    role,
  });

  if (!guard.allowed) {
    return NextResponse.json(
      { error: guard.reason.toUpperCase(), message: guard.messageAr },
      { status: 403 }
    );
  }

  const nowIso = new Date().toISOString();
  let query = supabase
    .from("recall_tasks")
    .select("id, message_body, due_at, patient:patients(id, full_name, phone)")
    .eq("clinic_id", clinicId)
    .eq("status", "pending")
    .order("due_at", { ascending: true })
    .limit(30);

  if (!parsedBody.data.includeFutureForTesting) {
    query = query.lte("due_at", nowIso);
  }

  const { data: pendingRows, error: pendingError } = await query;
  if (pendingError) {
    return NextResponse.json(
      { error: "QUERY_FAILED", message: "تعذّر جلب مهام الاستدعاء المستحقة." },
      { status: 500 }
    );
  }

  const tasks = (pendingRows ?? []) as unknown as RecallDispatchRow[];
  let sentCount = 0;
  let sandboxCount = 0;
  let failedCount = 0;

  for (const task of tasks) {
    const patient = Array.isArray(task.patient) ? task.patient[0] : task.patient;
    if (!patient?.phone) {
      await supabase
        .from("recall_tasks")
        .update({
          status: "failed",
          error_message: "رقم جوال المريض غير متوفر",
        })
        .eq("id", task.id)
        .eq("clinic_id", clinicId);
      failedCount += 1;
      continue;
    }

    const result = await sendWhatsAppRecallMessage({
      recipientPhone: patient.phone,
      clinicName: clinic.name as string,
      messageBody: task.message_body,
    });

    await supabase
      .from("recall_tasks")
      .update({
        status: result.status,
        provider_message_id: result.providerMessageId,
        sent_at: result.status === "failed" ? null : new Date().toISOString(),
        error_message: result.errorMessage,
      })
      .eq("id", task.id)
      .eq("clinic_id", clinicId);

    if (result.status === "sent") sentCount += 1;
    else if (result.status === "sandbox_logged") sandboxCount += 1;
    else failedCount += 1;
  }

  const mode = isWhatsAppCloudConfigured() ? "cloud" : "sandbox";

  await writeAuditLog({
    clinicId,
    actorUserId: ctx.userId,
    actorRole: role,
    action: "recall.tasks_dispatched",
    entityType: "recall_task",
    entityId: null,
    metadata: {
      mode,
      includeFutureForTesting: parsedBody.data.includeFutureForTesting,
      processed: tasks.length,
      sentCount,
      sandboxCount,
      failedCount,
    },
  });

  return NextResponse.json(
    {
      ok: true,
      mode,
      processed: tasks.length,
      sentCount,
      sandboxCount,
      failedCount,
      messageAr:
        tasks.length === 0
          ? "لا توجد مهام استدعاء مستحقة للإرسال في الوقت الحالي."
          : `تمت معالجة ${tasks.length} رسالة متابعة (${mode === "sandbox" ? `Sandbox: ${sandboxCount}` : `مرسل: ${sentCount}`}).`,
    },
    { status: 200 }
  );
}
