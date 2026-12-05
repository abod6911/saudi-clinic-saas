"use server";

import { revalidatePath } from "next/cache";
import { getSaudiDayRange } from "@/lib/appointments/slots";
import {
  triggerAutoRecallForCompletedVisit,
  triggerSmartReviewForPaidInvoice,
} from "@/lib/automation/hooks";
import {
  calculateDailyCashCloseoutSummary,
  calculateInvoiceTotals,
  halalaToSarString,
  sarToHalala,
  type PaymentRecordForCloseout,
} from "@/lib/billing/math";
import {
  encodeZatcaPhase1Qr,
  isValidSaudiVatNumber,
} from "@/lib/billing/zatca";
import {
  ModuleDisabledError,
  requireClinicModule,
} from "@/lib/modules/resolver";
import { writeAuditLog } from "@/lib/security/audit";
import {
  canAccessModule,
  canManageBillingFinancials,
} from "@/lib/security/rbac";
import {
  getAuthenticatedContext,
  resolveRoleForClinic,
} from "@/lib/security/session";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  createServiceCatalogSchema,
  issueClinicInvoiceSchema,
  issueCreditNoteSchema,
  recordInvoicePaymentSchema,
  redeemPackageSessionSchema,
  settleDoctorCommissionsSchema,
  submitDailyCloseoutSchema,
  toggleServiceActiveSchema,
  upsertBillingSettingsSchema,
  type CreateServiceCatalogInput,
  type IssueClinicInvoiceInput,
  type IssueCreditNoteInput,
  type RecordInvoicePaymentInput,
  type RedeemPackageSessionInput,
  type SettleDoctorCommissionsInput,
  type SubmitDailyCloseoutInput,
  type ToggleServiceActiveInput,
  type UpsertBillingSettingsInput,
} from "@/lib/validation/schemas";
import type { AppRole, InvoiceRow } from "@/types/database";

export interface BillingActionResult<T = undefined> {
  ok: boolean;
  messageAr: string;
  data?: T;
  fieldErrors?: Record<string, string[] | undefined>;
}

const SANDBOX_ZATCA_VAT = "300000000000003";

async function requireBillingContext(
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
  | { ok: false; result: BillingActionResult<never> }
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
  if (!role || role === "doctor" || !canAccessModule(role, "billing_packages")) {
    return {
      ok: false,
      result: {
        ok: false,
        messageAr:
          "غير مصرح (403): موديول الفوترة والباقات غير متاح لهذا الدور.",
      },
    };
  }

  if (ownerOnly && !canManageBillingFinancials(role)) {
    return {
      ok: false,
      result: {
        ok: false,
        messageAr:
          "غير مصرح (403): هذا الإجراء المالي محصور بمالك العيادة فقط.",
      },
    };
  }

  try {
    await requireClinicModule(clinicId, "billing_packages");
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

export async function upsertBillingSettingsAction(
  rawInput: UpsertBillingSettingsInput
): Promise<BillingActionResult> {
  const parsed = upsertBillingSettingsSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "يرجى مراجعة بيانات إعدادات الفوترة الضريبية.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const auth = await requireBillingContext(parsed.data.clinicId, true);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("clinic_billing_settings").upsert(
    {
      clinic_id: parsed.data.clinicId,
      legal_name_ar: parsed.data.legalNameAr,
      legal_name_en: parsed.data.legalNameEn,
      vat_number: parsed.data.vatNumber,
      commercial_registration: parsed.data.commercialRegistration,
      address_ar: parsed.data.addressAr,
      default_vat_rate: parsed.data.defaultVatRate,
      invoice_prefix: parsed.data.invoicePrefix,
      updated_by: auth.userId,
    },
    { onConflict: "clinic_id" }
  );

  if (error) {
    return {
      ok: false,
      messageAr: `تعذّر حفظ إعدادات الفوترة: ${error.message}`,
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "billing.settings_updated",
    entityType: "clinic_billing_settings",
    entityId: parsed.data.clinicId,
    metadata: {
      hasVatNumber: Boolean(parsed.data.vatNumber),
      defaultVatRate: parsed.data.defaultVatRate,
      invoicePrefix: parsed.data.invoicePrefix,
    },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/billing_packages`);
  return {
    ok: true,
    messageAr: "تم حفظ إعدادات الفوترة والبيانات الضريبية (ZATCA) بنجاح.",
  };
}

export async function createServiceCatalogAction(
  rawInput: CreateServiceCatalogInput
): Promise<BillingActionResult<{ id: string }>> {
  const parsed = createServiceCatalogSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "يرجى مراجعة بيانات الخدمة أو الباقة.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const auth = await requireBillingContext(parsed.data.clinicId, true);
  if (!auth.ok) return auth.result;

  const unitPriceHalala = sarToHalala(parsed.data.unitPriceSar);
  const supabase = await createSupabaseServerClient();

  const { data, error } = await supabase
    .from("service_catalog")
    .insert({
      clinic_id: parsed.data.clinicId,
      name_ar: parsed.data.nameAr,
      name_en: parsed.data.nameEn,
      category: parsed.data.category,
      unit_price_halala: unitPriceHalala,
      vat_rate: parsed.data.vatRate,
      package_sessions_count:
        parsed.data.category === "package"
          ? parsed.data.packageSessionsCount
          : null,
      package_validity_days:
        parsed.data.category === "package"
          ? parsed.data.packageValidityDays ?? null
          : null,
      is_active: true,
    })
    .select("id")
    .single();

  if (error || !data) {
    return {
      ok: false,
      messageAr: `تعذّر إضافة الخدمة إلى الدليل: ${error?.message ?? "خطأ غير معروف"}`,
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "billing.service_created",
    entityType: "service_catalog",
    entityId: data.id as string,
    metadata: {
      nameAr: parsed.data.nameAr,
      category: parsed.data.category,
      unitPriceHalala,
      vatRate: parsed.data.vatRate,
    },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/billing_packages`);
  return {
    ok: true,
    messageAr: `تمت إضافة "${parsed.data.nameAr}" إلى دليل الخدمات والباقات.`,
    data: { id: data.id as string },
  };
}

export async function toggleServiceActiveAction(
  rawInput: ToggleServiceActiveInput
): Promise<BillingActionResult> {
  const parsed = toggleServiceActiveSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { ok: false, messageAr: "بيانات تحديث الخدمة غير صالحة." };
  }

  const auth = await requireBillingContext(parsed.data.clinicId, true);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("service_catalog")
    .update({ is_active: parsed.data.isActive })
    .eq("id", parsed.data.serviceId)
    .eq("clinic_id", parsed.data.clinicId);

  if (error) {
    return { ok: false, messageAr: `تعذّر تحديث حالة الخدمة: ${error.message}` };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "billing.service_status_changed",
    entityType: "service_catalog",
    entityId: parsed.data.serviceId,
    metadata: { isActive: parsed.data.isActive },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/billing_packages`);
  return {
    ok: true,
    messageAr: parsed.data.isActive
      ? "تم تفعيل الخدمة في شاشة الفوترة."
      : "تم إيقاف الخدمة مؤقتاً.",
  };
}

export async function issueClinicInvoiceAction(
  rawInput: IssueClinicInvoiceInput
): Promise<BillingActionResult<{ invoiceId: string; invoiceNumber: string }>> {
  const parsed = issueClinicInvoiceSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "يرجى مراجعة بنود ومبالغ الفاتورة.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const requiresOwner = parsed.data.discountHalala > 0;
  const auth = await requireBillingContext(parsed.data.clinicId, requiresOwner);
  if (!auth.ok) return auth.result;

  let totals;
  try {
    totals = calculateInvoiceTotals(
      parsed.data.items.map((item) => ({
        quantity: item.quantity,
        unitPriceHalala: item.unitPriceHalala,
      })),
      parsed.data.discountHalala,
      parsed.data.vatRate
    );
  } catch (err) {
    return {
      ok: false,
      messageAr:
        err instanceof Error ? err.message : "خطأ في حساب إجماليات الفاتورة.",
    };
  }

  if (parsed.data.initialPaymentHalala > totals.totalHalala) {
    return {
      ok: false,
      messageAr: "الدفعة الأولية لا يمكن أن تتجاوز إجمالي الفاتورة.",
    };
  }

  if (
    parsed.data.initialPaymentHalala > 0 &&
    !parsed.data.initialPaymentMethod
  ) {
    return {
      ok: false,
      messageAr: "يرجى اختيار وسيلة الدفع للدفعة الأولية.",
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data: settings } = await supabase
    .from("clinic_billing_settings")
    .select("legal_name_ar, vat_number")
    .eq("clinic_id", parsed.data.clinicId)
    .maybeSingle();

  const sellerName =
    (typeof settings?.legal_name_ar === "string" &&
      settings.legal_name_ar.trim()) ||
    auth.clinicName;
  const vatNumber =
    typeof settings?.vat_number === "string" &&
    isValidSaudiVatNumber(settings.vat_number)
      ? settings.vat_number
      : SANDBOX_ZATCA_VAT;

  const zatcaQrBase64 = encodeZatcaPhase1Qr({
    sellerName,
    vatNumber,
    timestampIso: new Date().toISOString(),
    totalWithVatSar: halalaToSarString(totals.totalHalala),
    vatTotalSar: halalaToSarString(totals.vatHalala),
  });

  const rpcItems = parsed.data.items.map((item) => ({
    service_id: item.serviceId ?? null,
    description_ar: item.descriptionAr,
    quantity: item.quantity,
    unit_price_halala: item.unitPriceHalala,
  }));

  const { data, error } = await supabase.rpc("issue_clinic_invoice", {
    target_clinic_id: parsed.data.clinicId,
    target_patient_id: parsed.data.patientId,
    target_doctor_id: parsed.data.doctorId,
    target_appointment_id: parsed.data.appointmentId,
    target_vat_rate: parsed.data.vatRate,
    target_discount_halala: parsed.data.discountHalala,
    target_items: rpcItems,
    target_zatca_qr_base64: zatcaQrBase64,
    target_notes: parsed.data.notes ?? null,
    target_initial_payment_halala: parsed.data.initialPaymentHalala,
    target_initial_payment_method:
      parsed.data.initialPaymentHalala > 0
        ? parsed.data.initialPaymentMethod
        : null,
    target_initial_payment_ref: parsed.data.initialPaymentRef ?? null,
  });

  if (error || !data) {
    return {
      ok: false,
      messageAr: `تعذّر إصدار الفاتورة الضريبية: ${error?.message ?? "خطأ غير معروف"}`,
    };
  }

  const invoice = data as InvoiceRow;

  if (invoice.status === "paid") {
    // Fail-safe Phase 6 cross-module hooks (respect auto_recall & smart_reviews flags; never block billing)
    await Promise.all([
      triggerAutoRecallForCompletedVisit({
        clinicId: parsed.data.clinicId,
        patientId: invoice.patient_id,
        doctorId: invoice.doctor_id,
        appointmentId: invoice.appointment_id,
        invoiceId: invoice.id,
      }),
      triggerSmartReviewForPaidInvoice({
        clinicId: parsed.data.clinicId,
        patientId: invoice.patient_id,
        doctorId: invoice.doctor_id,
        invoiceId: invoice.id,
      }),
    ]);
  }

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/billing_packages`);

  return {
    ok: true,
    messageAr: `تم إصدار الفاتورة الضريبية رقم ${invoice.invoice_number} بنجاح.`,
    data: {
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoice_number,
    },
  };
}

export async function recordInvoicePaymentAction(
  rawInput: RecordInvoicePaymentInput
): Promise<BillingActionResult> {
  const parsed = recordInvoicePaymentSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "يرجى التحقق من مبلغ الدفعة ووسيلة الدفع.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const auth = await requireBillingContext(parsed.data.clinicId, false);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();
  const { data: paymentResult, error } = await supabase.rpc(
    "record_invoice_payment",
    {
      target_clinic_id: parsed.data.clinicId,
      target_invoice_id: parsed.data.invoiceId,
      target_amount_halala: parsed.data.amountHalala,
      target_payment_method: parsed.data.paymentMethod,
      target_reference_no: parsed.data.referenceNo ?? null,
    }
  );

  if (error) {
    return {
      ok: false,
      messageAr: `تعذّر تسجيل الدفعة: ${error.message}`,
    };
  }

  const nextStatus =
    paymentResult &&
    typeof paymentResult === "object" &&
    "status" in paymentResult
      ? (paymentResult as { status?: string }).status
      : undefined;

  if (nextStatus === "paid") {
    const { data: paidInvoice } = await supabase
      .from("invoices")
      .select("id, patient_id, doctor_id, appointment_id")
      .eq("id", parsed.data.invoiceId)
      .eq("clinic_id", parsed.data.clinicId)
      .maybeSingle();

    if (paidInvoice && typeof paidInvoice.patient_id === "string") {
      await Promise.all([
        triggerAutoRecallForCompletedVisit({
          clinicId: parsed.data.clinicId,
          patientId: paidInvoice.patient_id,
          doctorId: (paidInvoice.doctor_id as string | null) ?? null,
          appointmentId: (paidInvoice.appointment_id as string | null) ?? null,
          invoiceId: paidInvoice.id as string,
        }),
        triggerSmartReviewForPaidInvoice({
          clinicId: parsed.data.clinicId,
          patientId: paidInvoice.patient_id,
          doctorId: (paidInvoice.doctor_id as string | null) ?? null,
          invoiceId: paidInvoice.id as string,
        }),
      ]);
    }
  }

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/billing_packages`);
  revalidatePath(
    `/clinic/${auth.clinicSlug}/modules/billing_packages/invoices/${parsed.data.invoiceId}/print`
  );

  return {
    ok: true,
    messageAr: "تم تسجيل الدفعة وتحديث رصيد الفاتورة بنجاح.",
  };
}

export async function issueCreditNoteAction(
  rawInput: IssueCreditNoteInput
): Promise<BillingActionResult<{ creditNoteId: string; invoiceNumber: string }>> {
  const parsed = issueCreditNoteSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "يرجى توضيح سبب إصدار الإشعار الدائن.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  // Strictly clinic_owner or super_admin ONLY
  const auth = await requireBillingContext(parsed.data.clinicId, true);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();
  const [origRes, settingsRes] = await Promise.all([
    supabase
      .from("invoices")
      .select("id, total_halala, vat_halala")
      .eq("id", parsed.data.originalInvoiceId)
      .eq("clinic_id", parsed.data.clinicId)
      .maybeSingle(),
    supabase
      .from("clinic_billing_settings")
      .select("legal_name_ar, vat_number")
      .eq("clinic_id", parsed.data.clinicId)
      .maybeSingle(),
  ]);

  if (!origRes.data) {
    return { ok: false, messageAr: "الفاتورة الأصلية غير موجودة." };
  }

  const sellerName =
    (typeof settingsRes.data?.legal_name_ar === "string" &&
      settingsRes.data.legal_name_ar.trim()) ||
    auth.clinicName;
  const vatNumber =
    typeof settingsRes.data?.vat_number === "string" &&
    isValidSaudiVatNumber(settingsRes.data.vat_number)
      ? settingsRes.data.vat_number
      : SANDBOX_ZATCA_VAT;

  const zatcaQrBase64 = encodeZatcaPhase1Qr({
    sellerName,
    vatNumber,
    timestampIso: new Date().toISOString(),
    totalWithVatSar: halalaToSarString(origRes.data.total_halala as number),
    vatTotalSar: halalaToSarString(origRes.data.vat_halala as number),
  });

  const { data, error } = await supabase.rpc("issue_credit_note", {
    target_clinic_id: parsed.data.clinicId,
    target_original_invoice_id: parsed.data.originalInvoiceId,
    target_zatca_qr_base64: zatcaQrBase64,
    target_reason: parsed.data.reason,
  });

  if (error || !data) {
    return {
      ok: false,
      messageAr: `تعذّر إصدار الإشعار الدائن: ${error?.message ?? "خطأ غير معروف"}`,
    };
  }

  const cn = data as InvoiceRow;
  revalidatePath(`/clinic/${auth.clinicSlug}/modules/billing_packages`);

  return {
    ok: true,
    messageAr: `تم إصدار الإشعار الدائن رقم ${cn.invoice_number} وعكس العمولة المرتبطة تلقائياً.`,
    data: {
      creditNoteId: cn.id,
      invoiceNumber: cn.invoice_number,
    },
  };
}

export async function redeemPackageSessionAction(
  rawInput: RedeemPackageSessionInput
): Promise<BillingActionResult> {
  const parsed = redeemPackageSessionSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { ok: false, messageAr: "بيانات خصم الجلسة غير صالحة." };
  }

  const auth = await requireBillingContext(parsed.data.clinicId, false);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("redeem_package_session", {
    target_clinic_id: parsed.data.clinicId,
    target_patient_package_id: parsed.data.patientPackageId,
    target_doctor_id: parsed.data.doctorId,
    target_appointment_id: null,
    target_notes: parsed.data.notes ?? null,
  });

  if (error) {
    return {
      ok: false,
      messageAr: `تعذّر خصم الجلسة من الباقة: ${error.message}`,
    };
  }

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/billing_packages`);
  return {
    ok: true,
    messageAr: "تم خصم جلسة واحدة من الباقة وتوثيق الاستخدام في السجل.",
  };
}

export async function submitDailyCloseoutAction(
  rawInput: SubmitDailyCloseoutInput
): Promise<BillingActionResult> {
  const parsed = submitDailyCloseoutSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { ok: false, messageAr: "بيانات إقفال الصندوق غير صالحة." };
  }

  const auth = await requireBillingContext(parsed.data.clinicId, false);
  if (!auth.ok) return auth.result;

  const { dayStartIso, dayEndIso } = getSaudiDayRange(parsed.data.closeoutDate);
  const supabase = await createSupabaseServerClient();

  const { data: paymentsData } = await supabase
    .from("invoice_payments")
    .select("amount_halala, payment_method")
    .eq("clinic_id", parsed.data.clinicId)
    .gte("paid_at", dayStartIso)
    .lte("paid_at", dayEndIso);

  const summary = calculateDailyCashCloseoutSummary({
    payments: (paymentsData ?? []) as PaymentRecordForCloseout[],
    countedCashHalala: parsed.data.countedCashHalala,
    countedMadaHalala: parsed.data.countedMadaHalala,
  });

  const { data: created, error } = await supabase
    .from("daily_cash_closeouts")
    .insert({
      clinic_id: parsed.data.clinicId,
      closeout_date: parsed.data.closeoutDate,
      expected_cash_halala: summary.expectedCashHalala,
      expected_mada_halala: summary.expectedMadaHalala,
      expected_card_halala: summary.expectedCardHalala,
      expected_bnpl_halala: summary.expectedBnplHalala,
      expected_transfer_halala: summary.expectedTransferHalala,
      counted_cash_halala: summary.countedCashHalala,
      counted_mada_halala: summary.countedMadaHalala,
      variance_cash_halala: summary.varianceCashHalala,
      variance_mada_halala: summary.varianceMadaHalala,
      notes: parsed.data.notes ?? null,
      closed_by: auth.userId,
    })
    .select("id")
    .single();

  if (error || !created) {
    const isDuplicate = error?.code === "23505";
    return {
      ok: false,
      messageAr: isDuplicate
        ? "تم إقفال صندوق هذا اليوم مسبقاً ولا يمكن تكرار الإقفال."
        : `تعذّر اعتماد إقفال الصندوق: ${error?.message ?? "خطأ غير معروف"}`,
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "billing.daily_closeout_locked",
    entityType: "daily_cash_closeout",
    entityId: created.id as string,
    metadata: {
      closeoutDate: parsed.data.closeoutDate,
      varianceCashHalala: summary.varianceCashHalala,
      varianceMadaHalala: summary.varianceMadaHalala,
    },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/billing_packages`);
  return {
    ok: true,
    messageAr: `تم اعتماد وإقفال صندوق يوم ${parsed.data.closeoutDate} وتوثيقه في سجل التدقيق.`,
  };
}

export async function settleDoctorCommissionsAction(
  rawInput: SettleDoctorCommissionsInput
): Promise<BillingActionResult> {
  const parsed = settleDoctorCommissionsSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { ok: false, messageAr: "معرّف الطبيب غير صالح." };
  }

  // Strictly clinic_owner or super_admin ONLY
  const auth = await requireBillingContext(parsed.data.clinicId, true);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();
  const settledAt = new Date().toISOString();

  const { data: updatedRows, error } = await supabase
    .from("doctor_commission_entries")
    .update({
      status: "settled",
      settled_at: settledAt,
      settled_by: auth.userId,
    })
    .eq("clinic_id", parsed.data.clinicId)
    .eq("doctor_id", parsed.data.doctorId)
    .eq("status", "accrued")
    .select("id, commission_halala");

  if (error) {
    return {
      ok: false,
      messageAr: `تعذّر اعتماد صرف العمولات: ${error.message}`,
    };
  }

  const settledCount = updatedRows?.length ?? 0;
  const totalSettledHalala = (updatedRows ?? []).reduce(
    (sum, row) => sum + ((row.commission_halala as number) ?? 0),
    0
  );

  if (settledCount === 0) {
    return {
      ok: false,
      messageAr: "لا توجد عمولات مستحقة غير مصروفة لهذا الطبيب حالياً.",
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "billing.doctor_commissions_settled",
    entityType: "doctor_commission_entry",
    entityId: parsed.data.doctorId,
    metadata: {
      settledCount,
      totalSettledHalala,
      settledAt,
    },
  });

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/billing_packages`);
  return {
    ok: true,
    messageAr: `تم اعتماد صرف ${settledCount} قيد عمولة بنجاح.`,
  };
}
