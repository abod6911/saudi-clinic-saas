"use server";

import { revalidatePath } from "next/cache";
import {
  computeReminderSchedule,
  getSaudiDateString,
  hasSlotOverlap,
  type ExistingSlotWindow,
} from "@/lib/appointments/slots";
import { canTransitionAppointmentStatus } from "@/lib/appointments/status";
import { triggerAutoRecallForCompletedVisit } from "@/lib/automation/hooks";
import {
  ModuleDisabledError,
  requireClinicModule,
} from "@/lib/modules/resolver";
import { writeAuditLog } from "@/lib/security/audit";
import { canAccessModule } from "@/lib/security/rbac";
import {
  getAuthenticatedContext,
  resolveRoleForClinic,
} from "@/lib/security/session";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  convertWaitlistToAppointmentSchema,
  createAppointmentSchema,
  createWaitlistEntrySchema,
  dismissWaitlistEntrySchema,
  updateAppointmentStatusSchema,
  type ConvertWaitlistToAppointmentInput,
  type CreateAppointmentInput,
  type CreateWaitlistEntryInput,
  type DismissWaitlistEntryInput,
  type UpdateAppointmentStatusInput,
} from "@/lib/validation/schemas";
import type {
  AppointmentStatus,
  AppRole,
  WaitlistWithRelations,
} from "@/types/database";

export interface AppointmentsActionResult<T = undefined> {
  ok: boolean;
  messageAr: string;
  data?: T;
  fieldErrors?: Record<string, string[] | undefined>;
}

async function requireAppointmentsModuleContext(clinicId: string): Promise<
  | { ok: true; userId: string; role: AppRole; clinicSlug: string }
  | { ok: false; result: AppointmentsActionResult<never> }
> {
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      result: { ok: false, messageAr: "إعدادات Supabase غير مكتملة." },
    };
  }

  const ctx = await getAuthenticatedContext();
  if (!ctx) {
    return {
      ok: false,
      result: { ok: false, messageAr: "يرجى تسجيل الدخول أولاً." },
    };
  }

  const role = resolveRoleForClinic(ctx, clinicId);
  if (!role || !canAccessModule(role, "appointments_whatsapp")) {
    return {
      ok: false,
      result: {
        ok: false,
        messageAr: "غير مصرح لك باستخدام موديول المواعيد في هذه العيادة.",
      },
    };
  }

  try {
    await requireClinicModule(clinicId, "appointments_whatsapp");
  } catch (err) {
    if (err instanceof ModuleDisabledError) {
      return {
        ok: false,
        result: { ok: false, messageAr: "الموديول غير مفعّل في باقتك الحالية" },
      };
    }
    throw err;
  }

  const supabase = await createSupabaseServerClient();
  const { data: clinic } = await supabase
    .from("clinics")
    .select("slug")
    .eq("id", clinicId)
    .maybeSingle();

  if (!clinic || typeof clinic.slug !== "string") {
    return {
      ok: false,
      result: { ok: false, messageAr: "العيادة غير موجودة." },
    };
  }

  return { ok: true, userId: ctx.userId, role, clinicSlug: clinic.slug };
}

async function queueAutomatedReminders(params: {
  clinicId: string;
  appointmentId: string;
  recipientPhone: string;
  startsAt: string;
}): Promise<number> {
  const schedule = computeReminderSchedule(params.startsAt);
  if (schedule.length === 0) {
    return 0;
  }

  const supabase = await createSupabaseServerClient();
  const rows = schedule.map((item) => ({
    clinic_id: params.clinicId,
    appointment_id: params.appointmentId,
    reminder_type: item.reminderType,
    recipient_phone: params.recipientPhone,
    scheduled_for: item.scheduledFor,
    status: "pending" as const,
    payload: {},
  }));

  const { error } = await supabase.from("whatsapp_reminders").insert(rows);
  if (error) {
    throw new Error(`Failed to queue WhatsApp reminders: ${error.message}`);
  }
  return rows.length;
}

export async function createAppointmentAction(
  rawInput: CreateAppointmentInput
): Promise<
  AppointmentsActionResult<{
    appointmentId: string;
    confirmationToken: string;
    remindersQueued: number;
  }>
> {
  const parsed = createAppointmentSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "يرجى مراجعة بيانات الموعد المختارة.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const auth = await requireAppointmentsModuleContext(parsed.data.clinicId);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();

  // Check active overlapping slots for this doctor (defense-in-depth alongside DB exclusion constraint)
  const { data: existingRows } = await supabase
    .from("appointments")
    .select("id, starts_at, ends_at, status")
    .eq("clinic_id", parsed.data.clinicId)
    .eq("doctor_id", parsed.data.doctorId)
    .in("status", ["scheduled", "waiting", "in_progress"])
    .lt("starts_at", parsed.data.endsAt)
    .gt("ends_at", parsed.data.startsAt);

  if (
    hasSlotOverlap(
      parsed.data.startsAt,
      parsed.data.endsAt,
      (existingRows ?? []) as ExistingSlotWindow[]
    )
  ) {
    return {
      ok: false,
      messageAr:
        "هذا الوقت محجوز مسبقاً لنفس الطبيب. يرجى اختيار وقت متاح آخر.",
    };
  }

  const { data: patient } = await supabase
    .from("patients")
    .select("id, phone")
    .eq("id", parsed.data.patientId)
    .eq("clinic_id", parsed.data.clinicId)
    .maybeSingle();

  if (!patient || typeof patient.phone !== "string") {
    return {
      ok: false,
      messageAr: "لم يتم العثور على ملف المريض في هذه العيادة.",
    };
  }

  const { data: created, error: insertError } = await supabase
    .from("appointments")
    .insert({
      clinic_id: parsed.data.clinicId,
      patient_id: parsed.data.patientId,
      doctor_id: parsed.data.doctorId,
      starts_at: parsed.data.startsAt,
      ends_at: parsed.data.endsAt,
      status: "scheduled",
      service_label: parsed.data.serviceLabel,
      created_by: auth.userId,
    })
    .select("id, confirmation_token")
    .single();

  if (insertError || !created) {
    const isOverlapError = insertError?.code === "23P01";
    return {
      ok: false,
      messageAr: isOverlapError
        ? "تعارض في المواعيد: تم حجز هذا الوقت للتو لنفس الطبيب."
        : `تعذّر إنشاء الموعد: ${insertError?.message ?? "خطأ غير معروف"}`,
    };
  }

  const remindersQueued = await queueAutomatedReminders({
    clinicId: parsed.data.clinicId,
    appointmentId: created.id as string,
    recipientPhone: patient.phone,
    startsAt: parsed.data.startsAt,
  });

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "appointment.created",
    entityType: "appointment",
    entityId: created.id as string,
    metadata: {
      doctorId: parsed.data.doctorId,
      startsAt: parsed.data.startsAt,
      endsAt: parsed.data.endsAt,
      remindersQueued,
    },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/appointments_whatsapp`);

  return {
    ok: true,
    messageAr: `تم حجز الموعد وجدولة ${remindersQueued} تذكير واتساب تلقائياً.`,
    data: {
      appointmentId: created.id as string,
      confirmationToken: created.confirmation_token as string,
      remindersQueued,
    },
  };
}

interface RawWaitlistJoinRow {
  id: string;
  clinic_id: string;
  patient_id: string;
  doctor_id: string | null;
  preferred_date: string;
  notes: string;
  status: WaitlistWithRelations["status"];
  created_at: string;
  updated_at: string;
  patient:
    | WaitlistWithRelations["patient"]
    | WaitlistWithRelations["patient"][]
    | null;
  doctor:
    | WaitlistWithRelations["doctor"]
    | WaitlistWithRelations["doctor"][]
    | null;
}

export async function updateAppointmentStatusAction(
  rawInput: UpdateAppointmentStatusInput
): Promise<
  AppointmentsActionResult<{
    appointmentId: string;
    status: AppointmentStatus;
    freedSlot?: {
      doctorId: string;
      startsAt: string;
      endsAt: string;
      serviceLabel: string;
    };
    waitlistCandidates?: WaitlistWithRelations[];
  }>
> {
  const parsed = updateAppointmentStatusSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "بيانات تحديث حالة الموعد غير صالحة.",
    };
  }

  const auth = await requireAppointmentsModuleContext(parsed.data.clinicId);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();

  const { data: current, error: fetchError } = await supabase
    .from("appointments")
    .select(
      "id, clinic_id, patient_id, doctor_id, starts_at, ends_at, status, service_label"
    )
    .eq("id", parsed.data.appointmentId)
    .eq("clinic_id", parsed.data.clinicId)
    .maybeSingle();

  if (fetchError || !current) {
    return { ok: false, messageAr: "الموعد غير موجود." };
  }

  const previousStatus = current.status as AppointmentStatus;
  const nextStatus = parsed.data.status;

  if (!canTransitionAppointmentStatus(previousStatus, nextStatus)) {
    return {
      ok: false,
      messageAr: "لا يمكن الانتقال إلى هذه الحالة من الحالة الحالية للموعد.",
    };
  }

  const updatePayload: {
    status: AppointmentStatus;
    cancellation_reason?: string | null;
  } = { status: nextStatus };

  if (nextStatus === "cancelled") {
    updatePayload.cancellation_reason =
      parsed.data.cancellationReason || "إلغاء من قبل موظف العيادة";
  }

  const { error: updateError } = await supabase
    .from("appointments")
    .update(updatePayload)
    .eq("id", parsed.data.appointmentId)
    .eq("clinic_id", parsed.data.clinicId);

  if (updateError) {
    return {
      ok: false,
      messageAr: `تعذّر تحديث حالة الموعد: ${updateError.message}`,
    };
  }

  let waitlistCandidates: WaitlistWithRelations[] | undefined;

  if (nextStatus === "cancelled") {
    await supabase
      .from("whatsapp_reminders")
      .update({ status: "cancelled" })
      .eq("appointment_id", parsed.data.appointmentId)
      .eq("clinic_id", parsed.data.clinicId)
      .eq("status", "pending");

    const apptDate = getSaudiDateString(new Date(current.starts_at as string));
    const { data: candidateRows } = await supabase
      .from("appointment_waitlist")
      .select(
        "id, clinic_id, patient_id, doctor_id, preferred_date, notes, status, created_at, updated_at, patient:patients(id, full_name, phone, phone_last4), doctor:doctors(id, full_name, specialty)"
      )
      .eq("clinic_id", parsed.data.clinicId)
      .eq("status", "waiting")
      .eq("preferred_date", apptDate)
      .or(`doctor_id.eq.${current.doctor_id as string},doctor_id.is.null`)
      .order("created_at", { ascending: true })
      .limit(5);

    const typedRows = (candidateRows ?? []) as unknown as RawWaitlistJoinRow[];
    waitlistCandidates = typedRows
      .map((row) => {
        const pat = Array.isArray(row.patient) ? row.patient[0] : row.patient;
        const doc = Array.isArray(row.doctor) ? row.doctor[0] : row.doctor;
        if (!pat) return null;
        return {
          id: row.id,
          clinic_id: row.clinic_id,
          patient_id: row.patient_id,
          doctor_id: row.doctor_id,
          preferred_date: row.preferred_date,
          notes: row.notes,
          status: row.status,
          created_at: row.created_at,
          updated_at: row.updated_at,
          patient: pat,
          doctor: doc ?? null,
        };
      })
      .filter((item): item is WaitlistWithRelations => item !== null);
  }

  if (nextStatus === "completed") {
    // Fail-safe Phase 6 cross-module hook (respects auto_recall feature flag; never blocks completion)
    await triggerAutoRecallForCompletedVisit({
      clinicId: parsed.data.clinicId,
      patientId: current.patient_id as string,
      doctorId: current.doctor_id as string,
      appointmentId: parsed.data.appointmentId,
    });
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action:
      nextStatus === "cancelled"
        ? "appointment.cancelled"
        : "appointment.status_changed",
    entityType: "appointment",
    entityId: parsed.data.appointmentId,
    metadata: {
      previousStatus,
      nextStatus,
      cancellationReason: updatePayload.cancellation_reason ?? null,
    },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/appointments_whatsapp`);

  return {
    ok: true,
    messageAr:
      nextStatus === "cancelled"
        ? "تم إلغاء الموعد وإلغاء التذكيرات المعلّقة."
        : "تم تحديث حالة الموعد وتوثيق التغيير.",
    data: {
      appointmentId: parsed.data.appointmentId,
      status: nextStatus,
      freedSlot:
        nextStatus === "cancelled"
          ? {
              doctorId: current.doctor_id as string,
              startsAt: current.starts_at as string,
              endsAt: current.ends_at as string,
              serviceLabel: current.service_label as string,
            }
          : undefined,
      waitlistCandidates,
    },
  };
}

export async function createWaitlistEntryAction(
  rawInput: CreateWaitlistEntryInput
): Promise<AppointmentsActionResult<{ id: string }>> {
  const parsed = createWaitlistEntrySchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "يرجى مراجعة بيانات قائمة الانتظار.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const auth = await requireAppointmentsModuleContext(parsed.data.clinicId);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("appointment_waitlist")
    .insert({
      clinic_id: parsed.data.clinicId,
      patient_id: parsed.data.patientId,
      doctor_id: parsed.data.doctorId,
      preferred_date: parsed.data.preferredDate,
      notes: parsed.data.notes,
      status: "waiting",
    })
    .select("id")
    .single();

  if (error || !data) {
    return {
      ok: false,
      messageAr: `تعذّر الإضافة إلى قائمة الانتظار: ${error?.message ?? "خطأ غير معروف"}`,
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "waitlist.created",
    entityType: "appointment_waitlist",
    entityId: data.id as string,
    metadata: {
      preferredDate: parsed.data.preferredDate,
      doctorId: parsed.data.doctorId,
    },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/appointments_whatsapp`);

  return {
    ok: true,
    messageAr: "تمت إضافة المريض إلى قائمة الانتظار بنجاح.",
    data: { id: data.id as string },
  };
}

export async function dismissWaitlistEntryAction(
  rawInput: DismissWaitlistEntryInput
): Promise<AppointmentsActionResult> {
  const parsed = dismissWaitlistEntrySchema.safeParse(rawInput);
  if (!parsed.success) {
    return { ok: false, messageAr: "بيانات غير صالحة." };
  }

  const auth = await requireAppointmentsModuleContext(parsed.data.clinicId);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("appointment_waitlist")
    .update({ status: "dismissed" })
    .eq("id", parsed.data.waitlistId)
    .eq("clinic_id", parsed.data.clinicId);

  if (error) {
    return { ok: false, messageAr: `تعذّر تحديث السجل: ${error.message}` };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "waitlist.dismissed",
    entityType: "appointment_waitlist",
    entityId: parsed.data.waitlistId,
    metadata: {},
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/appointments_whatsapp`);
  return { ok: true, messageAr: "تم استبعاد السجل من قائمة الانتظار." };
}

export async function convertWaitlistToAppointmentAction(
  rawInput: ConvertWaitlistToAppointmentInput
): Promise<AppointmentsActionResult<{ appointmentId: string }>> {
  const parsed = convertWaitlistToAppointmentSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "بيانات تحويل قائمة الانتظار غير صالحة.",
    };
  }

  const auth = await requireAppointmentsModuleContext(parsed.data.clinicId);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();

  const { data: entry, error: entryError } = await supabase
    .from("appointment_waitlist")
    .select("id, patient_id, status, patient:patients(id, phone)")
    .eq("id", parsed.data.waitlistId)
    .eq("clinic_id", parsed.data.clinicId)
    .maybeSingle();

  if (entryError || !entry || entry.status !== "waiting") {
    return {
      ok: false,
      messageAr: "سجل قائمة الانتظار لم يعد متاحاً للتحويل.",
    };
  }

  const { data: existingRows } = await supabase
    .from("appointments")
    .select("id, starts_at, ends_at, status")
    .eq("clinic_id", parsed.data.clinicId)
    .eq("doctor_id", parsed.data.doctorId)
    .in("status", ["scheduled", "waiting", "in_progress"])
    .lt("starts_at", parsed.data.endsAt)
    .gt("ends_at", parsed.data.startsAt);

  if (
    hasSlotOverlap(
      parsed.data.startsAt,
      parsed.data.endsAt,
      (existingRows ?? []) as ExistingSlotWindow[]
    )
  ) {
    return {
      ok: false,
      messageAr: "هذا الوقت تم حجزه بالفعل. يرجى اختيار موعد آخر.",
    };
  }

  const { data: created, error: insertError } = await supabase
    .from("appointments")
    .insert({
      clinic_id: parsed.data.clinicId,
      patient_id: entry.patient_id as string,
      doctor_id: parsed.data.doctorId,
      starts_at: parsed.data.startsAt,
      ends_at: parsed.data.endsAt,
      status: "scheduled",
      service_label: parsed.data.serviceLabel,
      created_by: auth.userId,
    })
    .select("id")
    .single();

  if (insertError || !created) {
    return {
      ok: false,
      messageAr:
        insertError?.code === "23P01"
          ? "الوقت محجوز مسبقاً لنفس الطبيب."
          : `تعذّر إنشاء الموعد من قائمة الانتظار: ${insertError?.message ?? ""}`,
    };
  }

  await supabase
    .from("appointment_waitlist")
    .update({ status: "converted" })
    .eq("id", parsed.data.waitlistId)
    .eq("clinic_id", parsed.data.clinicId);

  const rawPatient = entry.patient as
    | { phone: string }
    | { phone: string }[]
    | null;
  const patientPhone = Array.isArray(rawPatient)
    ? rawPatient[0]?.phone
    : rawPatient?.phone;

  if (patientPhone) {
    await queueAutomatedReminders({
      clinicId: parsed.data.clinicId,
      appointmentId: created.id as string,
      recipientPhone: patientPhone,
      startsAt: parsed.data.startsAt,
    });
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "waitlist.converted",
    entityType: "appointment_waitlist",
    entityId: parsed.data.waitlistId,
    metadata: {
      appointmentId: created.id,
      doctorId: parsed.data.doctorId,
      startsAt: parsed.data.startsAt,
    },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/appointments_whatsapp`);

  return {
    ok: true,
    messageAr:
      "تمت تعبئة الموعد من قائمة الانتظار بنجاح وجدولة تذكيرات واتساب.",
    data: { appointmentId: created.id as string },
  };
}
