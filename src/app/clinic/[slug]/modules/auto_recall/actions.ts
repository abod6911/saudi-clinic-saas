"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  ModuleDisabledError,
  requireClinicModule,
} from "@/lib/modules/resolver";
import {
  computeRecallDueAt,
  DEFAULT_RECALL_RULE_PRESETS,
  renderRecallTemplate,
} from "@/lib/recall/logic";
import { writeAuditLog } from "@/lib/security/audit";
import { canAccessModule } from "@/lib/security/rbac";
import {
  getAuthenticatedContext,
  resolveRoleForClinic,
} from "@/lib/security/session";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  createManualRecallTaskSchema,
  createRecallRuleSchema,
  toggleRecallRuleSchema,
  updateRecallTaskStatusSchema,
  type CreateManualRecallTaskInput,
  type CreateRecallRuleInput,
  type ToggleRecallRuleInput,
  type UpdateRecallTaskStatusInput,
} from "@/lib/validation/schemas";
import type { AppRole } from "@/types/database";

export interface AutoRecallActionResult<T = undefined> {
  ok: boolean;
  messageAr: string;
  data?: T;
  fieldErrors?: Record<string, string[] | undefined>;
}

async function requireAutoRecallContext(
  clinicId: string,
  ownerOnly: boolean = false
): Promise<
  | {
      ok: true;
      userId: string;
      role: AppRole;
      clinicSlug: string;
      clinicName: string;
    }
  | { ok: false; result: AutoRecallActionResult<never> }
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
  if (!role || role === "doctor" || !canAccessModule(role, "auto_recall")) {
    return {
      ok: false,
      result: {
        ok: false,
        messageAr:
          "غير مصرح (403): موديول استدعاء المرضى التلقائي غير متاح لهذا الدور.",
      },
    };
  }

  if (ownerOnly && role !== "clinic_owner" && role !== "super_admin") {
    return {
      ok: false,
      result: {
        ok: false,
        messageAr:
          "غير مصرح (403): إدارة قواعد الاستدعاء التلقائي محصورة بمالك العيادة فقط.",
      },
    };
  }

  try {
    await requireClinicModule(clinicId, "auto_recall");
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

export async function seedDefaultRecallRulesAction(
  clinicId: string
): Promise<AutoRecallActionResult<{ insertedCount: number }>> {
  const parsedId = z.string().uuid().safeParse(clinicId);
  if (!parsedId.success) {
    return { ok: false, messageAr: "معرّف العيادة غير صالح." };
  }

  const auth = await requireAutoRecallContext(parsedId.data, true);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();
  const { data: existing } = await supabase
    .from("clinic_recall_rules")
    .select("recall_type, delay_days")
    .eq("clinic_id", parsedId.data);

  const existingKeys = new Set(
    (existing ?? []).map(
      (row) => `${row.recall_type as string}:${row.delay_days as number}`
    )
  );

  const rowsToInsert = DEFAULT_RECALL_RULE_PRESETS.filter(
    (preset) => !existingKeys.has(`${preset.recallType}:${preset.delayDays}`)
  ).map((preset) => ({
    clinic_id: parsedId.data,
    name_ar: preset.nameAr,
    recall_type: preset.recallType,
    delay_days: preset.delayDays,
    message_template_ar: preset.messageTemplateAr,
    is_active: true,
    created_by: auth.userId,
  }));

  if (rowsToInsert.length === 0) {
    return {
      ok: true,
      messageAr: "جميع القواعد الافتراضية مضافة مسبقاً لهذه العيادة.",
      data: { insertedCount: 0 },
    };
  }

  const { error } = await supabase
    .from("clinic_recall_rules")
    .insert(rowsToInsert);

  if (error) {
    return {
      ok: false,
      messageAr: `تعذّر إضافة القواعد الافتراضية: ${error.message}`,
    };
  }

  await writeAuditLog({
    clinicId: parsedId.data,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "recall.default_rules_seeded",
    entityType: "clinic_recall_rule",
    entityId: null,
    metadata: { insertedCount: rowsToInsert.length },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/auto_recall`);
  return {
    ok: true,
    messageAr: `تمت إضافة ${rowsToInsert.length} قواعد استدعاء افتراضية بنجاح.`,
    data: { insertedCount: rowsToInsert.length },
  };
}

export async function createRecallRuleAction(
  rawInput: CreateRecallRuleInput
): Promise<AutoRecallActionResult<{ id: string }>> {
  const parsed = createRecallRuleSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "يرجى مراجعة بيانات قاعدة الاستدعاء.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const auth = await requireAutoRecallContext(parsed.data.clinicId, true);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("clinic_recall_rules")
    .insert({
      clinic_id: parsed.data.clinicId,
      name_ar: parsed.data.nameAr,
      recall_type: parsed.data.recallType,
      delay_days: parsed.data.delayDays,
      message_template_ar: parsed.data.messageTemplateAr,
      is_active: true,
      created_by: auth.userId,
    })
    .select("id")
    .single();

  if (error || !data) {
    return {
      ok: false,
      messageAr: `تعذّر إنشاء قاعدة الاستدعاء: ${error?.message ?? "خطأ غير معروف"}`,
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "recall.rule_created",
    entityType: "clinic_recall_rule",
    entityId: data.id as string,
    metadata: {
      recallType: parsed.data.recallType,
      delayDays: parsed.data.delayDays,
      isActive: true,
    },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/auto_recall`);
  return {
    ok: true,
    messageAr: `تم حفظ قاعدة الاستدعاء "${parsed.data.nameAr}" بنجاح.`,
    data: { id: data.id as string },
  };
}

export async function toggleRecallRuleAction(
  rawInput: ToggleRecallRuleInput
): Promise<AutoRecallActionResult> {
  const parsed = toggleRecallRuleSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { ok: false, messageAr: "بيانات تحديث القاعدة غير صالحة." };
  }

  const auth = await requireAutoRecallContext(parsed.data.clinicId, true);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("clinic_recall_rules")
    .update({ is_active: parsed.data.isActive })
    .eq("id", parsed.data.ruleId)
    .eq("clinic_id", parsed.data.clinicId);

  if (error) {
    return {
      ok: false,
      messageAr: `تعذّر تحديث حالة القاعدة: ${error.message}`,
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "recall.rule_toggled",
    entityType: "clinic_recall_rule",
    entityId: parsed.data.ruleId,
    metadata: { isActive: parsed.data.isActive },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/auto_recall`);
  return {
    ok: true,
    messageAr: parsed.data.isActive
      ? "تم تفعيل قاعدة الاستدعاء التلقائي."
      : "تم إيقاف قاعدة الاستدعاء مؤقتاً.",
  };
}

export async function createManualRecallTaskAction(
  rawInput: CreateManualRecallTaskInput
): Promise<AutoRecallActionResult<{ id: string }>> {
  const parsed = createManualRecallTaskSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "يرجى مراجعة بيانات مهمة المتابعة.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const auth = await requireAutoRecallContext(parsed.data.clinicId, false);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();
  const [patientRes, doctorRes] = await Promise.all([
    supabase
      .from("patients")
      .select("id, full_name")
      .eq("id", parsed.data.patientId)
      .eq("clinic_id", parsed.data.clinicId)
      .maybeSingle(),
    parsed.data.doctorId
      ? supabase
          .from("doctors")
          .select("id, full_name")
          .eq("id", parsed.data.doctorId)
          .eq("clinic_id", parsed.data.clinicId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  if (!patientRes.data || typeof patientRes.data.full_name !== "string") {
    return {
      ok: false,
      messageAr: "لم يتم العثور على ملف المريض في هذه العيادة.",
    };
  }

  const dueAt = computeRecallDueAt(
    new Date().toISOString(),
    parsed.data.delayDays
  );
  const renderedMessage = renderRecallTemplate(parsed.data.messageBody, {
    patientName: patientRes.data.full_name,
    clinicName: auth.clinicName,
    doctorName:
      typeof doctorRes.data?.full_name === "string"
        ? doctorRes.data.full_name
        : null,
  });

  const { data, error } = await supabase
    .from("recall_tasks")
    .insert({
      clinic_id: parsed.data.clinicId,
      patient_id: parsed.data.patientId,
      doctor_id: parsed.data.doctorId,
      recall_type: parsed.data.recallType,
      due_at: dueAt,
      status: "pending",
      message_body: renderedMessage,
      created_by: auth.userId,
    })
    .select("id")
    .single();

  if (error || !data) {
    return {
      ok: false,
      messageAr: `تعذّر جدولة مهمة الاستدعاء: ${error?.message ?? "خطأ غير معروف"}`,
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "recall.task_created",
    entityType: "recall_task",
    entityId: data.id as string,
    metadata: {
      recallType: parsed.data.recallType,
      delayDays: parsed.data.delayDays,
      dueAt,
    },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/auto_recall`);
  return {
    ok: true,
    messageAr: `تمت جدولة تذكير المتابعة للمريض بعد ${parsed.data.delayDays} يوم بنجاح.`,
    data: { id: data.id as string },
  };
}

export async function updateRecallTaskStatusAction(
  rawInput: UpdateRecallTaskStatusInput
): Promise<AutoRecallActionResult> {
  const parsed = updateRecallTaskStatusSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { ok: false, messageAr: "بيانات تحديث المهمة غير صالحة." };
  }

  const auth = await requireAutoRecallContext(parsed.data.clinicId, false);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("recall_tasks")
    .update({ status: parsed.data.status })
    .eq("id", parsed.data.taskId)
    .eq("clinic_id", parsed.data.clinicId);

  if (error) {
    return {
      ok: false,
      messageAr: `تعذّر تحديث حالة المهمة: ${error.message}`,
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "recall.task_status_updated",
    entityType: "recall_task",
    entityId: parsed.data.taskId,
    metadata: { status: parsed.data.status },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/auto_recall`);
  return {
    ok: true,
    messageAr:
      parsed.data.status === "booked_followup"
        ? "تم توثيق حجز مراجعة للمريض بنجاح."
        : "تم استبعاد مهمة المتابعة.",
  };
}
