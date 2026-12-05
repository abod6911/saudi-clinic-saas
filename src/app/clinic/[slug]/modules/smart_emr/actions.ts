"use server";

import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import {
  canMutateEncounter,
  validateDentalChartData,
  validateDermatologyChartData,
} from "@/lib/emr/charts";
import {
  ModuleDisabledError,
  requireClinicModule,
} from "@/lib/modules/resolver";
import { writeAuditLog } from "@/lib/security/audit";
import {
  EmrEncryptionConfigError,
  encryptClinicalText,
  encryptNullableClinicalText,
} from "@/lib/security/crypto";
import { canAccessModule } from "@/lib/security/rbac";
import {
  getAuthenticatedContext,
  resolveRoleForClinic,
} from "@/lib/security/session";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  createEmrPrescriptionSchema,
  saveEmrEncounterSchema,
  sendPrescriptionWhatsappSchema,
  signEmrEncounterSchema,
  upsertEmrProfileSchema,
  type CreateEmrPrescriptionInput,
  type SaveEmrEncounterInput,
  type SendPrescriptionWhatsappInput,
  type SignEmrEncounterInput,
  type UpsertEmrProfileInput,
} from "@/lib/validation/schemas";
import { sendWhatsAppPrescriptionSummary } from "@/lib/whatsapp/provider";
import type {
  AppRole,
  EmrEncounterStatus,
  EmrPrescriptionItem,
} from "@/types/database";

export interface EmrActionResult<T = undefined> {
  ok: boolean;
  messageAr: string;
  data?: T;
  fieldErrors?: Record<string, string[] | undefined>;
}

const CLINICAL_ROLES: readonly AppRole[] = [
  "super_admin",
  "clinic_owner",
  "doctor",
];

async function requireSmartEmrContext(clinicId: string): Promise<
  | {
      ok: true;
      userId: string;
      role: AppRole;
      clinicSlug: string;
      clinicName: string;
    }
  | { ok: false; result: EmrActionResult<never> }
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
  if (
    !role ||
    role === "receptionist" ||
    !CLINICAL_ROLES.includes(role) ||
    !canAccessModule(role, "smart_emr")
  ) {
    return {
      ok: false,
      result: {
        ok: false,
        messageAr:
          "غير مصرح (403): الوصول إلى الملف الطبي الذكي محصور بالأطباء ومالك العيادة فقط.",
      },
    };
  }

  try {
    await requireClinicModule(clinicId, "smart_emr");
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
    .select("slug, name")
    .eq("id", clinicId)
    .maybeSingle();

  if (!clinic || typeof clinic.slug !== "string") {
    return {
      ok: false,
      result: { ok: false, messageAr: "العيادة غير موجودة." },
    };
  }

  return {
    ok: true,
    userId: ctx.userId,
    role,
    clinicSlug: clinic.slug,
    clinicName: (clinic.name as string) ?? "",
  };
}

export async function upsertEmrProfileAction(
  rawInput: UpsertEmrProfileInput
): Promise<EmrActionResult> {
  const parsed = upsertEmrProfileSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "يرجى مراجعة بيانات الملف الطبي الأساسي.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const auth = await requireSmartEmrContext(parsed.data.clinicId);
  if (!auth.ok) return auth.result;

  let allergiesEnc: string | null;
  let chronicEnc: string | null;
  let medsEnc: string | null;

  try {
    allergiesEnc = encryptNullableClinicalText(parsed.data.allergies);
    chronicEnc = encryptNullableClinicalText(parsed.data.chronicConditions);
    medsEnc = encryptNullableClinicalText(parsed.data.medicationsHistory);
  } catch (err) {
    if (err instanceof EmrEncryptionConfigError) {
      return {
        ok: false,
        messageAr:
          "مفتاح تشفير الملفات الطبية (EMR_ENCRYPTION_KEY) غير مضبوط في الخادم.",
      };
    }
    throw err;
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("emr_patient_profiles").upsert(
    {
      clinic_id: parsed.data.clinicId,
      patient_id: parsed.data.patientId,
      blood_type: parsed.data.bloodType,
      allergies_encrypted: allergiesEnc,
      chronic_conditions_encrypted: chronicEnc,
      medications_history_encrypted: medsEnc,
      updated_by: auth.userId,
    },
    { onConflict: "clinic_id,patient_id" }
  );

  if (error) {
    return {
      ok: false,
      messageAr: `تعذّر حفظ التنبيهات والتاريخ الطبي: ${error.message}`,
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "emr.profile_updated",
    entityType: "emr_patient_profile",
    entityId: parsed.data.patientId,
    metadata: {
      hasAllergies: Boolean(allergiesEnc),
      bloodType: parsed.data.bloodType,
    },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/smart_emr`);
  return {
    ok: true,
    messageAr: "تم حفظ وتشـفير الملف الطبي والتنبيهات بنجاح.",
  };
}

export async function saveEmrEncounterAction(
  rawInput: SaveEmrEncounterInput
): Promise<EmrActionResult<{ encounterId: string }>> {
  const parsed = saveEmrEncounterSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "يرجى استكمال الحقول المطلوبة في الكشف الطبي.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const auth = await requireSmartEmrContext(parsed.data.clinicId);
  if (!auth.ok) return auth.result;

  // Validate specialty chart_data strictly
  let normalizedChartData: Record<string, unknown> = {};
  if (parsed.data.specialtyTemplate === "dental") {
    const check = validateDentalChartData(parsed.data.chartData);
    if (!check.ok) {
      return {
        ok: false,
        messageAr: `بيانات مخطط الأسنان غير صالحة: ${check.error}`,
      };
    }
    normalizedChartData = { type: "dental", teeth: check.teeth };
  } else if (parsed.data.specialtyTemplate === "dermatology_laser") {
    const check = validateDermatologyChartData(parsed.data.chartData);
    if (!check.ok) {
      return {
        ok: false,
        messageAr: `بيانات مخطط الجلدية والليزر غير صالحة: ${check.error}`,
      };
    }
    normalizedChartData = { type: "dermatology_laser", zones: check.zones };
  } else {
    normalizedChartData = { type: parsed.data.specialtyTemplate };
  }

  let chiefEnc: string;
  let notesEnc: string;
  let diagEnc: string;
  let planEnc: string;

  try {
    chiefEnc = encryptClinicalText(parsed.data.chiefComplaint);
    notesEnc = encryptClinicalText(parsed.data.clinicalNotes);
    diagEnc = encryptClinicalText(parsed.data.diagnosis);
    planEnc = encryptClinicalText(parsed.data.treatmentPlan);
  } catch (err) {
    if (err instanceof EmrEncryptionConfigError) {
      return {
        ok: false,
        messageAr:
          "مفتاح تشفير الملفات الطبية (EMR_ENCRYPTION_KEY) غير مضبوط في الخادم.",
      };
    }
    throw err;
  }

  const supabase = await createSupabaseServerClient();

  if (parsed.data.encounterId) {
    const { data: existing } = await supabase
      .from("emr_encounters")
      .select("id, status")
      .eq("id", parsed.data.encounterId)
      .eq("clinic_id", parsed.data.clinicId)
      .maybeSingle();

    if (!existing) {
      return { ok: false, messageAr: "الكشف الطبي غير موجود." };
    }

    if (!canMutateEncounter(existing.status as EmrEncounterStatus)) {
      return {
        ok: false,
        messageAr:
          "لا يمكن تعديل كشف طبي معتمد ومقفول. يرجى إنشاء ملحق طبي (Addendum) مرتبط به.",
      };
    }

    const { error } = await supabase
      .from("emr_encounters")
      .update({
        doctor_id: parsed.data.doctorId,
        specialty_template: parsed.data.specialtyTemplate,
        chief_complaint_encrypted: chiefEnc,
        clinical_notes_encrypted: notesEnc,
        diagnosis_encrypted: diagEnc,
        treatment_plan_encrypted: planEnc,
        chart_data: normalizedChartData,
      })
      .eq("id", parsed.data.encounterId)
      .eq("clinic_id", parsed.data.clinicId);

    if (error) {
      return {
        ok: false,
        messageAr: `تعذّر تحديث مسودة الكشف: ${error.message}`,
      };
    }

    await writeAuditLog({
      clinicId: parsed.data.clinicId,
      actorUserId: auth.userId,
      actorRole: auth.role,
      action: "emr.encounter_updated",
      entityType: "emr_encounter",
      entityId: parsed.data.encounterId,
      metadata: {
        specialtyTemplate: parsed.data.specialtyTemplate,
      },
    });

    revalidatePath(`/clinic/${auth.clinicSlug}/modules/smart_emr`);
    return {
      ok: true,
      messageAr: "تم حفظ وتشفير مسودة الكشف الطبي بنجاح.",
      data: { encounterId: parsed.data.encounterId },
    };
  }

  const { data: created, error: insertError } = await supabase
    .from("emr_encounters")
    .insert({
      clinic_id: parsed.data.clinicId,
      patient_id: parsed.data.patientId,
      doctor_id: parsed.data.doctorId,
      appointment_id: parsed.data.appointmentId,
      parent_encounter_id: parsed.data.parentEncounterId,
      specialty_template: parsed.data.specialtyTemplate,
      status: "draft",
      chief_complaint_encrypted: chiefEnc,
      clinical_notes_encrypted: notesEnc,
      diagnosis_encrypted: diagEnc,
      treatment_plan_encrypted: planEnc,
      chart_data: normalizedChartData,
      created_by: auth.userId,
    })
    .select("id")
    .single();

  if (insertError || !created) {
    return {
      ok: false,
      messageAr: `تعذّر إنشاء الكشف الطبي: ${insertError?.message ?? "خطأ غير معروف"}`,
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: parsed.data.parentEncounterId
      ? "emr.addendum_created"
      : "emr.encounter_created",
    entityType: "emr_encounter",
    entityId: created.id as string,
    metadata: {
      patientId: parsed.data.patientId,
      doctorId: parsed.data.doctorId,
      specialtyTemplate: parsed.data.specialtyTemplate,
      parentEncounterId: parsed.data.parentEncounterId,
    },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/smart_emr`);
  return {
    ok: true,
    messageAr: parsed.data.parentEncounterId
      ? "تم إنشاء الملحق الطبي (Addendum) وتشفيره بنجاح."
      : "تم حفظ مسودة الكشف الطبي وتشفيرها بنجاح.",
    data: { encounterId: created.id as string },
  };
}

export async function signEmrEncounterAction(
  rawInput: SignEmrEncounterInput
): Promise<EmrActionResult> {
  const parsed = signEmrEncounterSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { ok: false, messageAr: "معرّف الكشف الطبي غير صالح." };
  }

  const auth = await requireSmartEmrContext(parsed.data.clinicId);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();
  const { data: current } = await supabase
    .from("emr_encounters")
    .select("id, status")
    .eq("id", parsed.data.encounterId)
    .eq("clinic_id", parsed.data.clinicId)
    .maybeSingle();

  if (!current) {
    return { ok: false, messageAr: "الكشف الطبي غير موجود." };
  }

  if (!canMutateEncounter(current.status as EmrEncounterStatus)) {
    return {
      ok: false,
      messageAr: "هذا الكشف معتمد ومقفول مسبقاً.",
    };
  }

  const signedAt = new Date().toISOString();
  const { error } = await supabase
    .from("emr_encounters")
    .update({
      status: "signed",
      signed_at: signedAt,
      signed_by: auth.userId,
    })
    .eq("id", parsed.data.encounterId)
    .eq("clinic_id", parsed.data.clinicId);

  if (error) {
    return {
      ok: false,
      messageAr: `تعذّر اعتماد الكشف الطبي: ${error.message}`,
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "emr.encounter_signed",
    entityType: "emr_encounter",
    entityId: parsed.data.encounterId,
    metadata: { signedAt },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/smart_emr`);
  return {
    ok: true,
    messageAr:
      "تم اعتماد وتقفيل الكشف الطبي نهائياً (غير قابل للتعديل؛ التعديلات اللاحقة عبر ملحق طبي فقط).",
  };
}

export async function createEmrPrescriptionAction(
  rawInput: CreateEmrPrescriptionInput
): Promise<EmrActionResult<{ prescriptionId: string; prescriptionNumber: string }>> {
  const parsed = createEmrPrescriptionSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "يرجى مراجعة بيانات الأدوية في الوصفة الطبية.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const auth = await requireSmartEmrContext(parsed.data.clinicId);
  if (!auth.ok) return auth.result;

  let notesEnc: string | null;
  try {
    notesEnc = encryptNullableClinicalText(parsed.data.notes);
  } catch (err) {
    if (err instanceof EmrEncryptionConfigError) {
      return {
        ok: false,
        messageAr:
          "مفتاح تشفير الملفات الطبية (EMR_ENCRYPTION_KEY) غير مضبوط في الخادم.",
      };
    }
    throw err;
  }

  const year = new Date().getUTCFullYear();
  const randomCode = crypto.randomBytes(3).toString("hex").toUpperCase();
  const prescriptionNumber = `RX-${year}-${randomCode}`;

  const supabase = await createSupabaseServerClient();
  const { data: created, error } = await supabase
    .from("emr_prescriptions")
    .insert({
      clinic_id: parsed.data.clinicId,
      encounter_id: parsed.data.encounterId,
      patient_id: parsed.data.patientId,
      doctor_id: parsed.data.doctorId,
      prescription_number: prescriptionNumber,
      items: parsed.data.items,
      notes_encrypted: notesEnc,
      created_by: auth.userId,
    })
    .select("id, prescription_number")
    .single();

  if (error || !created) {
    return {
      ok: false,
      messageAr: `تعذّر إصدار الوصفة الطبية: ${error?.message ?? "خطأ غير معروف"}`,
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "emr.prescription_issued",
    entityType: "emr_prescription",
    entityId: created.id as string,
    metadata: {
      prescriptionNumber,
      encounterId: parsed.data.encounterId,
      itemCount: parsed.data.items.length,
    },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/smart_emr`);
  return {
    ok: true,
    messageAr: `تم إصدار الوصفة الطبية رقم ${prescriptionNumber} بنجاح.`,
    data: {
      prescriptionId: created.id as string,
      prescriptionNumber,
    },
  };
}

export async function sendPrescriptionWhatsappAction(
  rawInput: SendPrescriptionWhatsappInput
): Promise<
  EmrActionResult<{ mode: "cloud" | "sandbox"; previewMessage: string }>
> {
  const parsed = sendPrescriptionWhatsappSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { ok: false, messageAr: "معرّف الوصفة غير صالح." };
  }

  const auth = await requireSmartEmrContext(parsed.data.clinicId);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();
  const { data: rx, error } = await supabase
    .from("emr_prescriptions")
    .select(
      "id, prescription_number, items, patient:patients(phone), doctor:doctors(full_name)"
    )
    .eq("id", parsed.data.prescriptionId)
    .eq("clinic_id", parsed.data.clinicId)
    .maybeSingle();

  if (error || !rx) {
    return { ok: false, messageAr: "الوصفة الطبية غير موجودة." };
  }

  const rawPatient = rx.patient as
    | { phone: string }
    | { phone: string }[]
    | null;
  const rawDoctor = rx.doctor as
    | { full_name: string }
    | { full_name: string }[]
    | null;

  const recipientPhone = Array.isArray(rawPatient)
    ? rawPatient[0]?.phone
    : rawPatient?.phone;
  const doctorName =
    (Array.isArray(rawDoctor)
      ? rawDoctor[0]?.full_name
      : rawDoctor?.full_name) ?? "الطبيب المعالج";

  if (!recipientPhone) {
    return { ok: false, messageAr: "لا يوجد رقم جوال مسجل لهذا المريض." };
  }

  const dispatch = await sendWhatsAppPrescriptionSummary({
    recipientPhone,
    clinicName: auth.clinicName,
    doctorName,
    prescriptionNumber: rx.prescription_number as string,
    items: (rx.items ?? []) as EmrPrescriptionItem[],
  });

  if (dispatch.status === "failed") {
    return {
      ok: false,
      messageAr: `تعذّر إرسال ملخص الوصفة: ${dispatch.errorMessage ?? "خطأ في مزود واتساب"}`,
    };
  }

  await supabase
    .from("emr_prescriptions")
    .update({ sent_via_whatsapp_at: new Date().toISOString() })
    .eq("id", parsed.data.prescriptionId)
    .eq("clinic_id", parsed.data.clinicId);

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "emr.prescription_sent_whatsapp",
    entityType: "emr_prescription",
    entityId: parsed.data.prescriptionId,
    metadata: {
      mode: dispatch.mode,
      status: dispatch.status,
      prescriptionNumber: rx.prescription_number,
    },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/smart_emr`);
  revalidatePath(
    `/clinic/${auth.clinicSlug}/modules/smart_emr/prescriptions/${parsed.data.prescriptionId}/print`
  );

  return {
    ok: true,
    messageAr:
      dispatch.mode === "sandbox"
        ? "تم تجهيز وإرسال ملخص الوصفة عبر وضع التجربة (Sandbox Mode) وتوثيق العملية."
        : "تم إرسال ملخص الوصفة الطبية إلى واتساب المريض بنجاح.",
    data: {
      mode: dispatch.mode,
      previewMessage: dispatch.formattedMessage,
    },
  };
}
