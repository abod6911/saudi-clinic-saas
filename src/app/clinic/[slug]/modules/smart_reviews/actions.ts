"use server";

import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import {
  ModuleDisabledError,
  requireClinicModule,
} from "@/lib/modules/resolver";
import { isValidGoogleReviewUrl } from "@/lib/reviews/logic";
import { writeAuditLog } from "@/lib/security/audit";
import { canAccessModule } from "@/lib/security/rbac";
import {
  getAuthenticatedContext,
  resolveRoleForClinic,
} from "@/lib/security/session";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  createManualReviewInviteSchema,
  rotateNfcReviewTokenSchema,
  updateComplaintResolutionSchema,
  upsertReviewSettingsSchema,
  type CreateManualReviewInviteInput,
  type RotateNfcReviewTokenInput,
  type UpdateComplaintResolutionInput,
  type UpsertReviewSettingsInput,
} from "@/lib/validation/schemas";
import { sendWhatsAppReviewInvite } from "@/lib/whatsapp/provider";
import type { AppRole } from "@/types/database";

export interface SmartReviewsActionResult<T = undefined> {
  ok: boolean;
  messageAr: string;
  data?: T;
  fieldErrors?: Record<string, string[] | undefined>;
}

async function requireSmartReviewsContext(clinicId: string): Promise<
  | {
      ok: true;
      userId: string;
      role: AppRole;
      clinicSlug: string;
      clinicName: string;
    }
  | { ok: false; result: SmartReviewsActionResult<never> }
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
    (role !== "clinic_owner" && role !== "super_admin") ||
    !canAccessModule(role, "smart_reviews")
  ) {
    return {
      ok: false,
      result: {
        ok: false,
        messageAr:
          "غير مصرح (403): موديول تقييمات جوجل الذكية محصور بمالك العيادة فقط.",
      },
    };
  }

  try {
    await requireClinicModule(clinicId, "smart_reviews");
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

export async function upsertReviewSettingsAction(
  rawInput: UpsertReviewSettingsInput
): Promise<SmartReviewsActionResult> {
  const parsed = upsertReviewSettingsSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "يرجى مراجعة إعدادات التقييمات ورابط خرائط جوجل.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  if (
    parsed.data.googleReviewUrl !== null &&
    !isValidGoogleReviewUrl(parsed.data.googleReviewUrl)
  ) {
    return {
      ok: false,
      messageAr: "رابط تقييم جوجل يجب أن يبدأ بـ https:// ويكون صالحاً.",
    };
  }

  const auth = await requireSmartReviewsContext(parsed.data.clinicId);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("clinic_review_settings").upsert(
    {
      clinic_id: parsed.data.clinicId,
      google_review_url: parsed.data.googleReviewUrl,
      positive_threshold: parsed.data.positiveThreshold,
      auto_send_after_paid_invoice: parsed.data.autoSendAfterPaidInvoice,
      welcome_message_ar: parsed.data.welcomeMessageAr,
      is_active: parsed.data.isActive,
      updated_by: auth.userId,
    },
    { onConflict: "clinic_id" }
  );

  if (error) {
    return {
      ok: false,
      messageAr: `تعذّر حفظ إعدادات التقييمات الذكية: ${error.message}`,
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "reviews.settings_updated",
    entityType: "clinic_review_settings",
    entityId: parsed.data.clinicId,
    metadata: {
      hasGoogleUrl: Boolean(parsed.data.googleReviewUrl),
      positiveThreshold: parsed.data.positiveThreshold,
      autoSendAfterPaidInvoice: parsed.data.autoSendAfterPaidInvoice,
      isActive: parsed.data.isActive,
    },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/smart_reviews`);
  return {
    ok: true,
    messageAr: "تم حفظ إعدادات التقييمات الذكية ورابط NFC / QR بنجاح.",
  };
}

export async function rotateNfcReviewTokenAction(
  rawInput: RotateNfcReviewTokenInput
): Promise<SmartReviewsActionResult<{ nfcQrToken: string }>> {
  const parsed = rotateNfcReviewTokenSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { ok: false, messageAr: "معرّف العيادة غير صالح." };
  }

  const auth = await requireSmartReviewsContext(parsed.data.clinicId);
  if (!auth.ok) return auth.result;

  const newToken = crypto.randomUUID();
  const rotatedAt = new Date().toISOString();
  const supabase = await createSupabaseServerClient();

  const { error } = await supabase.from("clinic_review_settings").upsert(
    {
      clinic_id: parsed.data.clinicId,
      nfc_qr_token: newToken,
      rotated_at: rotatedAt,
      updated_by: auth.userId,
    },
    { onConflict: "clinic_id" }
  );

  if (error) {
    return {
      ok: false,
      messageAr: `تعذّر تدوير رمز NFC/QR: ${error.message}`,
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "reviews.nfc_token_rotated",
    entityType: "clinic_review_settings",
    entityId: parsed.data.clinicId,
    metadata: { rotatedAt },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/smart_reviews`);
  return {
    ok: true,
    messageAr:
      "تم تدوير رابط NFC ورمز QR للاستقبال بنجاح. الرمز السابق لم يعد صالحاً.",
    data: { nfcQrToken: newToken },
  };
}

export async function createManualReviewInviteAction(
  rawInput: CreateManualReviewInviteInput
): Promise<
  SmartReviewsActionResult<{
    inviteId: string;
    inviteToken: string;
    reviewUrl: string;
    mode: "cloud" | "sandbox";
  }>
> {
  const parsed = createManualReviewInviteSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "يرجى اختيار مريض صالح لإرسال دعوة التقييم.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const auth = await requireSmartReviewsContext(parsed.data.clinicId);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();
  const [patientRes, doctorRes] = await Promise.all([
    supabase
      .from("patients")
      .select("id, full_name, phone")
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

  if (!patientRes.data || typeof patientRes.data.phone !== "string") {
    return {
      ok: false,
      messageAr: "لم يتم العثور على ملف المريض أو رقم جواله.",
    };
  }

  const { data: invite, error: insertError } = await supabase
    .from("review_invites")
    .insert({
      clinic_id: parsed.data.clinicId,
      patient_id: parsed.data.patientId,
      doctor_id: parsed.data.doctorId,
      source: "manual_whatsapp",
      whatsapp_status: "pending",
      created_by: auth.userId,
    })
    .select("id, invite_token")
    .single();

  if (insertError || !invite) {
    return {
      ok: false,
      messageAr: `تعذّر إنشاء دعوة التقييم: ${insertError?.message ?? "خطأ غير معروف"}`,
    };
  }

  const dispatch = await sendWhatsAppReviewInvite({
    recipientPhone: patientRes.data.phone,
    clinicName: auth.clinicName,
    doctorName:
      typeof doctorRes.data?.full_name === "string"
        ? doctorRes.data.full_name
        : null,
    reviewToken: invite.invite_token as string,
  });

  await supabase
    .from("review_invites")
    .update({
      whatsapp_status: dispatch.status,
      provider_message_id: dispatch.providerMessageId,
      sent_at: dispatch.status === "failed" ? null : new Date().toISOString(),
    })
    .eq("id", invite.id as string)
    .eq("clinic_id", parsed.data.clinicId);

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "reviews.invite_sent",
    entityType: "review_invite",
    entityId: invite.id as string,
    metadata: {
      source: "manual_whatsapp",
      mode: dispatch.mode,
      status: dispatch.status,
    },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/smart_reviews`);
  return {
    ok: true,
    messageAr:
      dispatch.status === "failed"
        ? `تم إنشاء رابط التقييم لكن فشل إرسال الواتساب: ${dispatch.errorMessage ?? ""}`
        : `تم إرسال دعوة التقييم عبر واتساب (${dispatch.mode === "sandbox" ? "وضع Sandbox التجريبي" : "واتساب مباشر"}) بنجاح.`,
    data: {
      inviteId: invite.id as string,
      inviteToken: invite.invite_token as string,
      reviewUrl: dispatch.reviewUrl,
      mode: dispatch.mode,
    },
  };
}

export async function updateComplaintResolutionAction(
  rawInput: UpdateComplaintResolutionInput
): Promise<SmartReviewsActionResult> {
  const parsed = updateComplaintResolutionSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "يرجى مراجعة حالة الشكوى وملاحظات المدير.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const auth = await requireSmartReviewsContext(parsed.data.clinicId);
  if (!auth.ok) return auth.result;

  const isResolved = parsed.data.resolutionStatus === "resolved";
  const supabase = await createSupabaseServerClient();

  // Strictly update ONLY resolution fields; DB trigger forbids altering rating/comment/routed_to
  const { error } = await supabase
    .from("review_responses")
    .update({
      resolution_status: parsed.data.resolutionStatus,
      manager_notes: parsed.data.managerNotes || null,
      resolved_by: isResolved ? auth.userId : null,
      resolved_at: isResolved ? new Date().toISOString() : null,
    })
    .eq("id", parsed.data.responseId)
    .eq("clinic_id", parsed.data.clinicId)
    .eq("routed_to", "internal_inbox");

  if (error) {
    return {
      ok: false,
      messageAr: `تعذّر تحديث حالة الشكوى: ${error.message}`,
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "reviews.complaint_updated",
    entityType: "review_response",
    entityId: parsed.data.responseId,
    metadata: {
      resolutionStatus: parsed.data.resolutionStatus,
      hasManagerNotes: Boolean(parsed.data.managerNotes),
    },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/smart_reviews`);
  return {
    ok: true,
    messageAr: isResolved
      ? "تم إغلاق الشكوى وتوثيق معالجتها في السجل."
      : "تم تحديث حالة متابعة الشكوى وملاحظات الإدارة.",
  };
}
