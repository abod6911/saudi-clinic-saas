"use server";

import { revalidatePath } from "next/cache";
import { writeAuditLog } from "@/lib/security/audit";
import {
  getAuthenticatedContext,
  resolveRoleForClinic,
} from "@/lib/security/session";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  createDoctorSchema,
  quickCreatePatientSchema,
  toggleDoctorActiveSchema,
  upsertPatientSchema,
  type CreateDoctorInput,
  type QuickCreatePatientInput,
  type ToggleDoctorActiveInput,
  type UpsertPatientInput,
} from "@/lib/validation/schemas";
import type { AppRole, PatientRow } from "@/types/database";

export interface ClinicActionResult<T = undefined> {
  ok: boolean;
  messageAr: string;
  data?: T;
  fieldErrors?: Record<string, string[] | undefined>;
}

async function requireClinicAccess(
  clinicId: string,
  allowedRoles: readonly AppRole[]
): Promise<
  | { ok: true; userId: string; role: AppRole; clinicSlug: string }
  | { ok: false; result: ClinicActionResult<never> }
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
  if (!role || !allowedRoles.includes(role)) {
    return {
      ok: false,
      result: {
        ok: false,
        messageAr: "غير مصرح لك بتنفيذ هذا الإجراء في هذه العيادة.",
      },
    };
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

export async function upsertPatientAction(
  rawInput: UpsertPatientInput
): Promise<ClinicActionResult<PatientRow>> {
  const parsed = upsertPatientSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "يرجى مراجعة بيانات المريض المدخلة.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const auth = await requireClinicAccess(parsed.data.clinicId, [
    "super_admin",
    "clinic_owner",
    "receptionist",
    "doctor",
  ]);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();

  if (parsed.data.patientId) {
    const { data, error } = await supabase
      .from("patients")
      .update({
        full_name: parsed.data.fullName,
        phone: parsed.data.phone,
        national_id: parsed.data.nationalId,
        gender: parsed.data.gender,
        date_of_birth: parsed.data.dateOfBirth,
        notes: parsed.data.notes,
      })
      .eq("id", parsed.data.patientId)
      .eq("clinic_id", parsed.data.clinicId)
      .select("*")
      .single();

    if (error || !data) {
      const isDuplicate = error?.code === "23505";
      return {
        ok: false,
        messageAr: isDuplicate
          ? "رقم الجوال مسجل لمريض آخر في نفس العيادة."
          : `تعذّر تحديث بيانات المريض: ${error?.message ?? "خطأ غير معروف"}`,
      };
    }

    await writeAuditLog({
      clinicId: parsed.data.clinicId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: "patient.updated",
      entityType: "patient",
      entityId: data.id as string,
      metadata: {
        phoneLast4: data.phone_last4,
      },
    });

    revalidatePath(`/clinic/${auth.clinicSlug}/patients`);
    return {
      ok: true,
      messageAr: "تم تحديث ملف المريض بنجاح.",
      data: data as PatientRow,
    };
  }

  const { data, error } = await supabase
    .from("patients")
    .insert({
      clinic_id: parsed.data.clinicId,
      full_name: parsed.data.fullName,
      phone: parsed.data.phone,
      national_id: parsed.data.nationalId,
      gender: parsed.data.gender,
      date_of_birth: parsed.data.dateOfBirth,
      notes: parsed.data.notes,
      created_by: auth.userId,
    })
    .select("*")
    .single();

  if (error || !data) {
    const isDuplicate = error?.code === "23505";
    return {
      ok: false,
      messageAr: isDuplicate
        ? "يوجد مريض مسجل مسبقاً بهذا الرقم في العيادة."
        : `تعذّر إضافة المريض: ${error?.message ?? "خطأ غير معروف"}`,
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "patient.created",
    entityType: "patient",
    entityId: data.id as string,
    metadata: {
      phoneLast4: data.phone_last4,
    },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/patients`);
  return {
    ok: true,
    messageAr: `تم تسجيل المريض "${parsed.data.fullName}" بنجاح.`,
    data: data as PatientRow,
  };
}

export async function quickCreatePatientAction(
  rawInput: QuickCreatePatientInput
): Promise<ClinicActionResult<PatientRow>> {
  const parsed = quickCreatePatientSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "يرجى إدخال اسم المريض ورقم جوال سعودي صحيح.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  return upsertPatientAction({
    clinicId: parsed.data.clinicId,
    fullName: parsed.data.fullName,
    phone: parsed.data.phone,
    gender: parsed.data.gender,
    nationalId: null,
    dateOfBirth: null,
    notes: "",
  });
}

export async function createDoctorAction(
  rawInput: CreateDoctorInput
): Promise<ClinicActionResult<{ id: string }>> {
  const parsed = createDoctorSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "يرجى مراجعة بيانات الطبيب المدخلة.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const auth = await requireClinicAccess(parsed.data.clinicId, [
    "super_admin",
    "clinic_owner",
  ]);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("doctors")
    .insert({
      clinic_id: parsed.data.clinicId,
      full_name: parsed.data.fullName,
      specialty: parsed.data.specialty,
      slot_duration_minutes: parsed.data.slotDurationMinutes,
      commission_rate: parsed.data.commissionRate,
      is_active: true,
    })
    .select("id")
    .single();

  if (error || !data) {
    return {
      ok: false,
      messageAr: `تعذّر إضافة الطبيب: ${error?.message ?? "خطأ غير معروف"}`,
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "doctor.created",
    entityType: "doctor",
    entityId: data.id as string,
    metadata: {
      specialty: parsed.data.specialty,
      slotDurationMinutes: parsed.data.slotDurationMinutes,
    },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/doctors`);
  revalidatePath(`/clinic/${auth.clinicSlug}/modules/appointments_whatsapp`);

  return {
    ok: true,
    messageAr: `تمت إضافة د. ${parsed.data.fullName} بنجاح.`,
    data: { id: data.id as string },
  };
}

export async function toggleDoctorActiveAction(
  rawInput: ToggleDoctorActiveInput
): Promise<ClinicActionResult> {
  const parsed = toggleDoctorActiveSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { ok: false, messageAr: "بيانات تحديث حالة الطبيب غير صالحة." };
  }

  const auth = await requireClinicAccess(parsed.data.clinicId, [
    "super_admin",
    "clinic_owner",
  ]);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("doctors")
    .update({ is_active: parsed.data.isActive })
    .eq("id", parsed.data.doctorId)
    .eq("clinic_id", parsed.data.clinicId);

  if (error) {
    return {
      ok: false,
      messageAr: `تعذّر تحديث حالة الطبيب: ${error.message}`,
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "doctor.status_changed",
    entityType: "doctor",
    entityId: parsed.data.doctorId,
    metadata: { isActive: parsed.data.isActive },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/doctors`);
  revalidatePath(`/clinic/${auth.clinicSlug}/modules/appointments_whatsapp`);

  return {
    ok: true,
    messageAr: parsed.data.isActive
      ? "تم تفعيل الطبيب في جدول المواعيد."
      : "تم تعطيل الطبيب مؤقتاً من الحجوزات الجديدة.",
  };
}
