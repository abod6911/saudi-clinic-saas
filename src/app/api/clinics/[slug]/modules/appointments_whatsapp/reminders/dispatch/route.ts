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
  sendWhatsAppReminder,
} from "@/lib/whatsapp/provider";
import type { AppointmentStatus, ReminderType } from "@/types/database";

const dispatchBodySchema = z
  .object({
    includeFutureForTesting: z.boolean().default(false),
  })
  .default({ includeFutureForTesting: false });

interface ReminderDispatchRow {
  id: string;
  appointment_id: string;
  reminder_type: ReminderType;
  recipient_phone: string;
  scheduled_for: string;
  appointment:
    | {
        id: string;
        starts_at: string;
        service_label: string;
        confirmation_token: string;
        status: AppointmentStatus;
        doctor: { full_name: string } | { full_name: string }[] | null;
      }
    | Array<{
        id: string;
        starts_at: string;
        service_label: string;
        confirmation_token: string;
        status: AppointmentStatus;
        doctor: { full_name: string } | { full_name: string }[] | null;
      }>
    | null;
}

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
      { error: "CLINIC_NOT_FOUND", message: "العيادة غير موجودة أو غير مصرح بها." },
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

  // Layer 3 enforcement: calls requireClinicModule + RBAC check
  const guard = await enforceClinicModuleGuard({
    clinicId,
    moduleKey: "appointments_whatsapp",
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
    .from("whatsapp_reminders")
    .select(
      "id, appointment_id, reminder_type, recipient_phone, scheduled_for, appointment:appointments(id, starts_at, service_label, confirmation_token, status, doctor:doctors(full_name))"
    )
    .eq("clinic_id", clinicId)
    .eq("status", "pending")
    .order("scheduled_for", { ascending: true })
    .limit(25);

  if (!parsedBody.data.includeFutureForTesting) {
    query = query.lte("scheduled_for", nowIso);
  }

  const { data: pendingRows, error: pendingError } = await query;
  if (pendingError) {
    return NextResponse.json(
      { error: "QUERY_FAILED", message: "تعذّر جلب التذكيرات المستحقة." },
      { status: 500 }
    );
  }

  const reminders = (pendingRows ?? []) as unknown as ReminderDispatchRow[];
  const requestOrigin = new URL(request.url).origin;

  let sentCount = 0;
  let sandboxCount = 0;
  let failedCount = 0;
  let cancelledCount = 0;

  for (const reminder of reminders) {
    const appt = Array.isArray(reminder.appointment)
      ? reminder.appointment[0]
      : reminder.appointment;

    if (!appt || appt.status === "cancelled" || appt.status === "completed") {
      await supabase
        .from("whatsapp_reminders")
        .update({ status: "cancelled" })
        .eq("id", reminder.id)
        .eq("clinic_id", clinicId);
      cancelledCount += 1;
      continue;
    }

    const doc = Array.isArray(appt.doctor) ? appt.doctor[0] : appt.doctor;
    const doctorName = doc?.full_name ?? "الطبيب المناوب";

    const result = await sendWhatsAppReminder({
      recipientPhone: reminder.recipient_phone,
      clinicName: clinic.name as string,
      doctorName,
      serviceLabel: appt.service_label,
      startsAt: appt.starts_at,
      reminderType: reminder.reminder_type,
      confirmationToken: appt.confirmation_token,
      baseUrl: process.env.NEXT_PUBLIC_APP_URL?.trim() || requestOrigin,
    });

    await supabase
      .from("whatsapp_reminders")
      .update({
        status: result.status,
        provider_message_id: result.providerMessageId,
        payload: result.payload,
        sent_at: result.status === "failed" ? null : new Date().toISOString(),
        error_message: result.errorMessage,
      })
      .eq("id", reminder.id)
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
    action: "whatsapp_reminders.dispatched",
    entityType: "whatsapp_reminder",
    entityId: null,
    metadata: {
      mode,
      includeFutureForTesting: parsedBody.data.includeFutureForTesting,
      processed: reminders.length,
      sentCount,
      sandboxCount,
      failedCount,
      cancelledCount,
    },
  });

  return NextResponse.json(
    {
      ok: true,
      mode,
      processed: reminders.length,
      sentCount,
      sandboxCount,
      failedCount,
      cancelledCount,
      messageAr:
        reminders.length === 0
          ? "لا توجد تذكيرات معلّقة مستحقة للإرسال في الوقت الحالي."
          : `تمت معالجة ${reminders.length} تذكير (${mode === "sandbox" ? `Sandbox: ${sandboxCount}` : `مرسل: ${sentCount}`}).`,
    },
    { status: 200 }
  );
}
