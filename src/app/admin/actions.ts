"use server";

import { revalidatePath } from "next/cache";
import { writeAuditLog } from "@/lib/security/audit";
import { canAccessAdminPanel } from "@/lib/security/rbac";
import { getAuthenticatedContext } from "@/lib/security/session";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  clearClinicOverrideSchema,
  createClinicSchema,
  switchClinicPlanSchema,
  toggleClinicModuleSchema,
  updateClinicStatusSchema,
  type ClearClinicOverrideInput,
  type CreateClinicInput,
  type SwitchClinicPlanInput,
  type ToggleClinicModuleInput,
  type UpdateClinicStatusInput,
} from "@/lib/validation/schemas";

export interface ActionResult<T = undefined> {
  ok: boolean;
  messageAr: string;
  data?: T;
  fieldErrors?: Record<string, string[] | undefined>;
}

async function requireSuperAdminContext(): Promise<
  | { ok: true; userId: string }
  | { ok: false; result: ActionResult<never> }
> {
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      result: {
        ok: false,
        messageAr: "إعدادات Supabase غير مكتملة.",
      },
    };
  }

  const ctx = await getAuthenticatedContext();
  if (!ctx) {
    return {
      ok: false,
      result: {
        ok: false,
        messageAr: "انتهت الجلسة. يرجى تسجيل الدخول مرة أخرى.",
      },
    };
  }

  if (!canAccessAdminPanel(ctx.isSuperAdmin ? "super_admin" : null)) {
    return {
      ok: false,
      result: {
        ok: false,
        messageAr: "غير مصرح: هذا الإجراء محصور بمدير المنصة فقط.",
      },
    };
  }

  return { ok: true, userId: ctx.userId };
}

export async function createClinicAction(
  rawInput: CreateClinicInput
): Promise<ActionResult<{ id: string; slug: string }>> {
  const auth = await requireSuperAdminContext();
  if (!auth.ok) return auth.result;

  const parsed = createClinicSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "يرجى مراجعة حقول النموذج المدخلة.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const supabase = await createSupabaseServerClient();

  const { data: plan, error: planError } = await supabase
    .from("plans")
    .select("id, code")
    .eq("code", parsed.data.planCode)
    .maybeSingle();

  if (planError || !plan) {
    return {
      ok: false,
      messageAr: "تعذّر العثور على الباقة المختارة. تأكد من تطبيق seed الباقات.",
    };
  }

  const { data: created, error: createError } = await supabase
    .from("clinics")
    .insert({
      name: parsed.data.name,
      slug: parsed.data.slug,
      specialty: parsed.data.specialty,
      plan_id: plan.id,
      status: parsed.data.status,
      settings: {},
    })
    .select("id, slug, name")
    .single();

  if (createError || !created) {
    const isUniqueViolation = createError?.code === "23505";
    return {
      ok: false,
      messageAr: isUniqueViolation
        ? "المعرّف المختصر (Slug) مستخدم بالفعل لعيادة أخرى."
        : `تعذّر إنشاء العيادة: ${createError?.message ?? "خطأ غير معروف"}`,
    };
  }

  await writeAuditLog({
    clinicId: created.id as string,
    actorUserId: auth.userId,
    actorRole: "super_admin",
    action: "clinic.created",
    entityType: "clinic",
    entityId: created.id as string,
    metadata: {
      name: parsed.data.name,
      slug: parsed.data.slug,
      specialty: parsed.data.specialty,
      planCode: parsed.data.planCode,
      status: parsed.data.status,
    },
  });

  revalidatePath("/admin");
  revalidatePath(`/clinic/${created.slug as string}`, "layout");

  return {
    ok: true,
    messageAr: `تم إنشاء عيادة "${parsed.data.name}" وتوثيق العملية في سجل التدقيق.`,
    data: { id: created.id as string, slug: created.slug as string },
  };
}

export async function switchClinicPlanAction(
  rawInput: SwitchClinicPlanInput
): Promise<ActionResult> {
  const auth = await requireSuperAdminContext();
  if (!auth.ok) return auth.result;

  const parsed = switchClinicPlanSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "بيانات تغيير الباقة غير صالحة.",
    };
  }

  const supabase = await createSupabaseServerClient();

  const { data: currentClinic, error: clinicError } = await supabase
    .from("clinics")
    .select("id, slug, name, plan_id, plan:plans(code)")
    .eq("id", parsed.data.clinicId)
    .maybeSingle();

  if (clinicError || !currentClinic) {
    return {
      ok: false,
      messageAr: "العيادة غير موجودة.",
    };
  }

  const { data: targetPlan, error: planError } = await supabase
    .from("plans")
    .select("id, code, name_ar")
    .eq("code", parsed.data.planCode)
    .maybeSingle();

  if (planError || !targetPlan) {
    return {
      ok: false,
      messageAr: "الباقة المطلوبة غير موجودة.",
    };
  }

  const { error: updateError } = await supabase
    .from("clinics")
    .update({ plan_id: targetPlan.id })
    .eq("id", parsed.data.clinicId);

  if (updateError) {
    return {
      ok: false,
      messageAr: `تعذّر تحديث الباقة: ${updateError.message}`,
    };
  }

  if (parsed.data.resetOverrides) {
    const { error: clearError } = await supabase
      .from("clinic_feature_overrides")
      .delete()
      .eq("clinic_id", parsed.data.clinicId);

    if (clearError) {
      return {
        ok: false,
        messageAr: `تم تحديث الباقة ولكن تعذّر مسح التخصيصات الفردية: ${clearError.message}`,
      };
    }
  }

  const rawPlan = currentClinic.plan as
    | { code: string }
    | { code: string }[]
    | null;
  const previousPlanCode = Array.isArray(rawPlan)
    ? (rawPlan[0]?.code ?? null)
    : (rawPlan?.code ?? null);

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: "super_admin",
    action: "clinic.plan_changed",
    entityType: "clinic",
    entityId: parsed.data.clinicId,
    metadata: {
      clinicSlug: currentClinic.slug,
      previousPlanCode,
      newPlanCode: parsed.data.planCode,
      resetOverrides: parsed.data.resetOverrides,
    },
  });

  revalidatePath("/admin");
  revalidatePath(`/clinic/${currentClinic.slug as string}`, "layout");

  return {
    ok: true,
    messageAr: `تم تحويل العيادة إلى "${targetPlan.name_ar as string}" وتوثيق التغيير في سجل التدقيق.`,
  };
}

export async function toggleClinicModuleAction(
  rawInput: ToggleClinicModuleInput
): Promise<ActionResult> {
  const auth = await requireSuperAdminContext();
  if (!auth.ok) return auth.result;

  const parsed = toggleClinicModuleSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "بيانات تبديل الموديول غير صالحة.",
    };
  }

  const supabase = await createSupabaseServerClient();

  const { data: clinic, error: clinicError } = await supabase
    .from("clinics")
    .select("id, slug")
    .eq("id", parsed.data.clinicId)
    .maybeSingle();

  if (clinicError || !clinic) {
    return {
      ok: false,
      messageAr: "العيادة غير موجودة.",
    };
  }

  const { error: upsertError } = await supabase
    .from("clinic_feature_overrides")
    .upsert(
      {
        clinic_id: parsed.data.clinicId,
        module_key: parsed.data.moduleKey,
        is_enabled: parsed.data.isEnabled,
        updated_by: auth.userId,
      },
      { onConflict: "clinic_id,module_key" }
    );

  if (upsertError) {
    return {
      ok: false,
      messageAr: `تعذّر حفظ حالة الموديول: ${upsertError.message}`,
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: "super_admin",
    action: "clinic.module_override_updated",
    entityType: "clinic_feature_override",
    entityId: `${parsed.data.clinicId}:${parsed.data.moduleKey}`,
    metadata: {
      clinicSlug: clinic.slug,
      moduleKey: parsed.data.moduleKey,
      isEnabled: parsed.data.isEnabled,
    },
  });

  revalidatePath("/admin");
  revalidatePath(`/clinic/${clinic.slug as string}`, "layout");
  revalidatePath(
    `/clinic/${clinic.slug as string}/modules/${parsed.data.moduleKey}`
  );

  return {
    ok: true,
    messageAr: parsed.data.isEnabled
      ? "تم تفعيل الموديول وحفظ التخصيص في قاعدة البيانات."
      : "تم تعطيل الموديول وحفظ التخصيص في قاعدة البيانات.",
  };
}

export async function clearClinicOverrideAction(
  rawInput: ClearClinicOverrideInput
): Promise<ActionResult> {
  const auth = await requireSuperAdminContext();
  if (!auth.ok) return auth.result;

  const parsed = clearClinicOverrideSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "بيانات إلغاء التخصيص غير صالحة.",
    };
  }

  const supabase = await createSupabaseServerClient();

  const { data: clinic, error: clinicError } = await supabase
    .from("clinics")
    .select("id, slug")
    .eq("id", parsed.data.clinicId)
    .maybeSingle();

  if (clinicError || !clinic) {
    return {
      ok: false,
      messageAr: "العيادة غير موجودة.",
    };
  }

  const { error: deleteError } = await supabase
    .from("clinic_feature_overrides")
    .delete()
    .eq("clinic_id", parsed.data.clinicId)
    .eq("module_key", parsed.data.moduleKey);

  if (deleteError) {
    return {
      ok: false,
      messageAr: `تعذّر استعادة الإعداد الافتراضي للباقة: ${deleteError.message}`,
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: "super_admin",
    action: "clinic.module_override_cleared",
    entityType: "clinic_feature_override",
    entityId: `${parsed.data.clinicId}:${parsed.data.moduleKey}`,
    metadata: {
      clinicSlug: clinic.slug,
      moduleKey: parsed.data.moduleKey,
    },
  });

  revalidatePath("/admin");
  revalidatePath(`/clinic/${clinic.slug as string}`, "layout");
  revalidatePath(
    `/clinic/${clinic.slug as string}/modules/${parsed.data.moduleKey}`
  );

  return {
    ok: true,
    messageAr: "تمت استعادة الإعداد الافتراضي للباقة لهذا الموديول.",
  };
}

export async function updateClinicStatusAction(
  rawInput: UpdateClinicStatusInput
): Promise<ActionResult> {
  const auth = await requireSuperAdminContext();
  if (!auth.ok) return auth.result;

  const parsed = updateClinicStatusSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "حالة العيادة غير صالحة.",
    };
  }

  const supabase = await createSupabaseServerClient();

  const { data: clinic, error: clinicError } = await supabase
    .from("clinics")
    .select("id, slug, status")
    .eq("id", parsed.data.clinicId)
    .maybeSingle();

  if (clinicError || !clinic) {
    return {
      ok: false,
      messageAr: "العيادة غير موجودة.",
    };
  }

  const { error: updateError } = await supabase
    .from("clinics")
    .update({ status: parsed.data.status })
    .eq("id", parsed.data.clinicId);

  if (updateError) {
    return {
      ok: false,
      messageAr: `تعذّر تحديث حالة العيادة: ${updateError.message}`,
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: "super_admin",
    action: "clinic.status_changed",
    entityType: "clinic",
    entityId: parsed.data.clinicId,
    metadata: {
      clinicSlug: clinic.slug,
      previousStatus: clinic.status,
      newStatus: parsed.data.status,
    },
  });

  revalidatePath("/admin");
  revalidatePath(`/clinic/${clinic.slug as string}`, "layout");

  return {
    ok: true,
    messageAr: "تم تحديث حالة العيادة وتوثيق التعديل في سجل التدقيق.",
  };
}
