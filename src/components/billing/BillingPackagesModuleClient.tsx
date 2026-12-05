"use client";

import { useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Banknote,
  Calculator,
  CheckCircle2,
  Coins,
  CreditCard,
  Loader2,
  Package,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  Save,
  Settings,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import {
  createServiceCatalogAction,
  issueClinicInvoiceAction,
  issueCreditNoteAction,
  recordInvoicePaymentAction,
  redeemPackageSessionAction,
  settleDoctorCommissionsAction,
  submitDailyCloseoutAction,
  toggleServiceActiveAction,
  upsertBillingSettingsAction,
} from "@/app/clinic/[slug]/modules/billing_packages/actions";
import {
  calculateDailyCashCloseoutSummary,
  calculateInvoiceTotals,
  formatSar,
  INVOICE_STATUS_META,
  PAYMENT_METHOD_LABELS_AR,
  PAYMENT_METHODS_LIST,
  sarToHalala,
  SERVICE_CATEGORY_LABELS_AR,
} from "@/lib/billing/math";
import type {
  ClinicBillingSettingsRow,
  DailyCashCloseoutRow,
  DoctorCommissionWithRelations,
  DoctorRow,
  InvoicePaymentRow,
  InvoiceWithRelations,
  PackageRedemptionRow,
  PatientPackageWithRelations,
  PatientRow,
  PaymentMethod,
  ServiceCatalogRow,
  ServiceCategory,
} from "@/types/database";

interface BillingPackagesModuleClientProps {
  clinicId: string;
  clinicName: string;
  clinicSlug: string;
  querySuffix: string;
  todayDate: string;
  isFinancialOwner: boolean;
  settings: ClinicBillingSettingsRow | null;
  services: ServiceCatalogRow[];
  doctors: DoctorRow[];
  recentPatients: PatientRow[];
  invoices: InvoiceWithRelations[];
  todayPayments: InvoicePaymentRow[];
  packages: PatientPackageWithRelations[];
  redemptions: PackageRedemptionRow[];
  commissions: DoctorCommissionWithRelations[];
  closeouts: DailyCashCloseoutRow[];
}

interface DraftInvoiceLine {
  serviceId: string | null;
  descriptionAr: string;
  quantity: number;
  unitPriceSar: string;
}

export function BillingPackagesModuleClient({
  clinicId,
  clinicName,
  clinicSlug,
  querySuffix,
  todayDate,
  isFinancialOwner,
  settings,
  services,
  doctors,
  recentPatients,
  invoices,
  todayPayments,
  packages,
  redemptions,
  commissions,
  closeouts,
}: BillingPackagesModuleClientProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [activeTab, setActiveTab] = useState<
    "invoices" | "packages" | "closeout" | "commissions" | "settings"
  >("invoices");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // --- TAB 1: Invoice Builder State ---
  const [showBuilder, setShowBuilder] = useState(false);
  const [invPatientId, setInvPatientId] = useState(recentPatients[0]?.id ?? "");
  const [invDoctorId, setInvDoctorId] = useState(doctors[0]?.id ?? "");
  const [invVatRate, setInvVatRate] = useState<0 | 15>(
    settings?.default_vat_rate === 0 ? 0 : 15
  );
  const [invDiscountSar, setInvDiscountSar] = useState("0");
  const [invLines, setInvLines] = useState<DraftInvoiceLine[]>([
    { serviceId: null, descriptionAr: "كشف واستشارة طبية", quantity: 1, unitPriceSar: "150.00" },
  ]);
  const [invInitialPaySar, setInvInitialPaySar] = useState("");
  const [invInitialMethod, setInvInitialMethod] =
    useState<PaymentMethod>("mada");
  const [invInitialRef, setInvInitialRef] = useState("");
  const [invNotes, setInvNotes] = useState("");

  // Partial payment modal
  const [payModalInvoice, setPayModalInvoice] =
    useState<InvoiceWithRelations | null>(null);
  const [payAmountSar, setPayAmountSar] = useState("");
  const [payMethod, setPayMethod] = useState<PaymentMethod>("mada");
  const [payRef, setPayRef] = useState("");

  // Credit Note modal (owner-only)
  const [cnModalInvoice, setCnModalInvoice] =
    useState<InvoiceWithRelations | null>(null);
  const [cnReason, setCnReason] = useState("");

  // --- TAB 2: Package Redemption drawer ---
  const [expandedPkgId, setExpandedPkgId] = useState<string | null>(null);

  // --- TAB 3: Daily Cash Closeout ---
  const [countedCashSar, setCountedCashSar] = useState("0");
  const [countedMadaSar, setCountedMadaSar] = useState("0");
  const [closeoutNotes, setCloseoutNotes] = useState("");

  // --- TAB 5: Billing Settings & Service Catalog (Owner Only) ---
  const [legalNameAr, setLegalNameAr] = useState(
    settings?.legal_name_ar ?? clinicName
  );
  const [legalNameEn, setLegalNameEn] = useState(settings?.legal_name_en ?? "");
  const [vatNumber, setVatNumber] = useState(settings?.vat_number ?? "");
  const [commercialReg, setCommercialReg] = useState(
    settings?.commercial_registration ?? ""
  );
  const [addressAr, setAddressAr] = useState(settings?.address_ar ?? "");
  const [defaultVatRate, setDefaultVatRate] = useState<0 | 15>(
    settings?.default_vat_rate === 0 ? 0 : 15
  );
  const [invoicePrefix, setInvoicePrefix] = useState(
    settings?.invoice_prefix ?? "INV"
  );

  const [svcNameAr, setSvcNameAr] = useState("");
  const [svcCategory, setSvcCategory] =
    useState<ServiceCategory>("consultation");
  const [svcPriceSar, setSvcPriceSar] = useState("200");
  const [svcVatRate, setSvcVatRate] = useState<0 | 15>(15);
  const [svcSessions, setSvcSessions] = useState("6");
  const [svcValidityDays, setSvcValidityDays] = useState("180");

  function safeParseHalala(raw: string): number {
    try {
      const trimmed = raw.trim();
      if (!trimmed) return 0;
      const val = sarToHalala(trimmed);
      return Math.max(0, val);
    } catch {
      return 0;
    }
  }

  function addCatalogServiceToLines(svc: ServiceCatalogRow) {
    setInvLines((prev) => [
      ...prev,
      {
        serviceId: svc.id,
        descriptionAr: svc.name_ar,
        quantity: 1,
        unitPriceSar: (svc.unit_price_halala / 100).toFixed(2),
      },
    ]);
  }

  // Live preview invoice totals
  const parsedDraftItems = invLines
    .filter((l) => l.descriptionAr.trim().length >= 2 && l.quantity > 0)
    .map((l) => ({
      serviceId: l.serviceId,
      descriptionAr: l.descriptionAr.trim(),
      quantity: l.quantity,
      unitPriceHalala: safeParseHalala(l.unitPriceSar),
    }));

  const discountHalalaPreview = isFinancialOwner
    ? safeParseHalala(invDiscountSar)
    : 0;

  let liveTotals = {
    subtotalHalala: 0,
    discountHalala: 0,
    taxableHalala: 0,
    vatHalala: 0,
    totalHalala: 0,
  };
  try {
    if (parsedDraftItems.length > 0) {
      liveTotals = calculateInvoiceTotals(
        parsedDraftItems,
        Math.min(
          discountHalalaPreview,
          parsedDraftItems.reduce(
            (s, i) => s + i.quantity * i.unitPriceHalala,
            0
          )
        ),
        invVatRate
      );
    }
  } catch {
    // Keep zero preview while user is editing
  }

  function handleIssueInvoice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!invPatientId || parsedDraftItems.length === 0) {
      setToast({
        type: "error",
        text: "يرجى اختيار المريض وإضافة بند واحد على الأقل.",
      });
      return;
    }

    const initialPaymentHalala =
      invInitialPaySar.trim() === ""
        ? liveTotals.totalHalala
        : safeParseHalala(invInitialPaySar);

    setToast(null);
    setBusyKey("issue-invoice");
    startTransition(async () => {
      const res = await issueClinicInvoiceAction({
        clinicId,
        patientId: invPatientId,
        doctorId: invDoctorId || null,
        appointmentId: null,
        vatRate: invVatRate,
        discountHalala: isFinancialOwner ? safeParseHalala(invDiscountSar) : 0,
        items: parsedDraftItems,
        notes: invNotes || null,
        initialPaymentHalala,
        initialPaymentMethod:
          initialPaymentHalala > 0 ? invInitialMethod : null,
        initialPaymentRef: invInitialRef || null,
      });
      setBusyKey(null);
      setToast({ type: res.ok ? "success" : "error", text: res.messageAr });
      if (res.ok) {
        setShowBuilder(false);
        setInvDiscountSar("0");
        setInvInitialPaySar("");
        setInvInitialRef("");
        setInvNotes("");
        router.refresh();
      }
    });
  }

  function handleRecordPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!payModalInvoice) return;
    const amountHalala = safeParseHalala(payAmountSar);
    if (amountHalala <= 0) {
      setToast({ type: "error", text: "يرجى إدخال مبلغ صحيح أكبر من صفر." });
      return;
    }

    setToast(null);
    setBusyKey("record-payment");
    startTransition(async () => {
      const res = await recordInvoicePaymentAction({
        clinicId,
        invoiceId: payModalInvoice.id,
        amountHalala,
        paymentMethod: payMethod,
        referenceNo: payRef || null,
      });
      setBusyKey(null);
      setToast({ type: res.ok ? "success" : "error", text: res.messageAr });
      if (res.ok) {
        setPayModalInvoice(null);
        setPayAmountSar("");
        setPayRef("");
        router.refresh();
      }
    });
  }

  function handleIssueCreditNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!cnModalInvoice) return;
    setToast(null);
    setBusyKey("issue-cn");
    startTransition(async () => {
      const res = await issueCreditNoteAction({
        clinicId,
        originalInvoiceId: cnModalInvoice.id,
        reason: cnReason,
      });
      setBusyKey(null);
      setToast({ type: res.ok ? "success" : "error", text: res.messageAr });
      if (res.ok) {
        setCnModalInvoice(null);
        setCnReason("");
        router.refresh();
      }
    });
  }

  function handleRedeemSession(pkgId: string) {
    setToast(null);
    setBusyKey(`redeem:${pkgId}`);
    startTransition(async () => {
      const res = await redeemPackageSessionAction({
        clinicId,
        patientPackageId: pkgId,
        doctorId: doctors[0]?.id ?? null,
        notes: "خصم جلسة من شاشة الباقات",
      });
      setBusyKey(null);
      setToast({ type: res.ok ? "success" : "error", text: res.messageAr });
      if (res.ok) router.refresh();
    });
  }

  function handleCloseoutSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setToast(null);
    setBusyKey("submit-closeout");
    startTransition(async () => {
      const res = await submitDailyCloseoutAction({
        clinicId,
        closeoutDate: todayDate,
        countedCashHalala: safeParseHalala(countedCashSar),
        countedMadaHalala: safeParseHalala(countedMadaSar),
        notes: closeoutNotes || null,
      });
      setBusyKey(null);
      setToast({ type: res.ok ? "success" : "error", text: res.messageAr });
      if (res.ok) {
        setCloseoutNotes("");
        router.refresh();
      }
    });
  }

  function handleSettleCommissions(doctorId: string) {
    setToast(null);
    setBusyKey(`settle:${doctorId}`);
    startTransition(async () => {
      const res = await settleDoctorCommissionsAction({ clinicId, doctorId });
      setBusyKey(null);
      setToast({ type: res.ok ? "success" : "error", text: res.messageAr });
      if (res.ok) router.refresh();
    });
  }

  function handleSaveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setToast(null);
    setBusyKey("save-settings");
    startTransition(async () => {
      const res = await upsertBillingSettingsAction({
        clinicId,
        legalNameAr,
        legalNameEn: legalNameEn || null,
        vatNumber: vatNumber || null,
        commercialRegistration: commercialReg || null,
        addressAr: addressAr || null,
        defaultVatRate,
        invoicePrefix,
      });
      setBusyKey(null);
      setToast({ type: res.ok ? "success" : "error", text: res.messageAr });
      if (res.ok) router.refresh();
    });
  }

  function handleCreateService(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setToast(null);
    setBusyKey("create-service");
    startTransition(async () => {
      const res = await createServiceCatalogAction({
        clinicId,
        nameAr: svcNameAr,
        nameEn: null,
        category: svcCategory,
        unitPriceSar: Number(svcPriceSar),
        vatRate: svcVatRate,
        packageSessionsCount:
          svcCategory === "package" ? Number(svcSessions) : null,
        packageValidityDays:
          svcCategory === "package" && svcValidityDays
            ? Number(svcValidityDays)
            : null,
      });
      setBusyKey(null);
      setToast({ type: res.ok ? "success" : "error", text: res.messageAr });
      if (res.ok) {
        setSvcNameAr("");
        router.refresh();
      }
    });
  }

  function handleToggleService(serviceId: string, nextActive: boolean) {
    setToast(null);
    setBusyKey(`svc:${serviceId}`);
    startTransition(async () => {
      const res = await toggleServiceActiveAction({
        clinicId,
        serviceId,
        isActive: nextActive,
      });
      setBusyKey(null);
      setToast({ type: res.ok ? "success" : "error", text: res.messageAr });
      if (res.ok) router.refresh();
    });
  }

  // Live closeout computation for today
  const liveCloseout = calculateDailyCashCloseoutSummary({
    payments: todayPayments,
    countedCashHalala: safeParseHalala(countedCashSar),
    countedMadaHalala: safeParseHalala(countedMadaSar),
  });
  const todayAlreadyClosed = closeouts.some(
    (c) => c.closeout_date === todayDate
  );

  // Doctor commission aggregation (Owner Only)
  const doctorCommissionSummaries = doctors.map((doc) => {
    const entries = commissions.filter((c) => c.doctor_id === doc.id);
    const accruedNetHalala = entries
      .filter((e) => e.status === "accrued")
      .reduce((sum, e) => sum + e.commission_halala, 0);
    const settledNetHalala = entries
      .filter((e) => e.status === "settled")
      .reduce((sum, e) => sum + e.commission_halala, 0);
    const totalRevenueBasisHalala = entries
      .filter((e) => e.entry_type === "earning")
      .reduce((sum, e) => sum + e.basis_halala, 0);
    return {
      doctor: doc,
      accruedCount: entries.filter((e) => e.status === "accrued").length,
      accruedNetHalala,
      settledNetHalala,
      totalRevenueBasisHalala,
    };
  });

  const activeServices = services.filter((s) => s.is_active);
  const activePackagesCount = packages.filter(
    (p) => p.status === "active"
  ).length;

  return (
    <div className="space-y-5">
      {/* Feedback Toast */}
      {toast && (
        <div
          role="status"
          className={`flex items-center justify-between gap-2 rounded-xl border px-4 py-3 text-xs font-semibold ${
            toast.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          <div className="flex items-center gap-2">
            {toast.type === "success" ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            ) : (
              <XCircle className="h-4 w-4 text-rose-600" />
            )}
            <span>{toast.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="opacity-70 hover:opacity-100"
          >
            إغلاق
          </button>
        </div>
      )}

      {/* VAT Settings Notice */}
      {!settings?.vat_number && isFinancialOwner && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
            <span>
              لم يتم تسجيل الرقم الضريبي (15 رقماً) بعد — تُصدر الفواتير حالياً
              برقم تجريبي لـ ZATCA حتى استكمال بيانات المنشأة.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab("settings")}
            className="rounded-lg bg-amber-700 px-3 py-1 font-bold text-white hover:bg-amber-800"
          >
            إكمال بيانات ZATCA
          </button>
        </div>
      )}

      {/* Header & 5 Focused Tabs */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-50 text-teal-700 ring-1 ring-teal-200">
              <Receipt className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                الفوترة الضريبية والباقات (ZATCA Phase 1)
              </h2>
              <p className="text-xs text-slate-500">
                فواتير ضريبية غير قابلة للحذف • رمز QR متوافق مع ZATCA • دفعات
                جزئية • باقات جلسات • إقفال صندوق • عمولات أطباء
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setActiveTab("invoices");
              setShowBuilder((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" />
            {showBuilder ? "إغلاق منشئ الفاتورة" : "إصدار فاتورة جديدة"}
          </button>
        </div>

        <div className="mt-5 flex flex-wrap gap-1.5 border-t border-slate-100 pt-4">
          <button
            type="button"
            onClick={() => setActiveTab("invoices")}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              activeTab === "invoices"
                ? "bg-teal-700 text-white"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            <Receipt className="h-3.5 w-3.5" />
            الفواتير والدفعات ({invoices.length})
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("packages")}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              activeTab === "packages"
                ? "bg-teal-700 text-white"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            <Package className="h-3.5 w-3.5" />
            باقات الجلسات ({activePackagesCount} نشطة)
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("closeout")}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              activeTab === "closeout"
                ? "bg-teal-700 text-white"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200"
            }`}
          >
            <Calculator className="h-3.5 w-3.5" />
            إقفال الصندوق اليومي
          </button>

          {isFinancialOwner && (
            <>
              <button
                type="button"
                onClick={() => setActiveTab("commissions")}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                  activeTab === "commissions"
                    ? "bg-teal-700 text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                <Coins className="h-3.5 w-3.5" />
                عمولات الأطباء
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("settings")}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                  activeTab === "settings"
                    ? "bg-teal-700 text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                <Settings className="h-3.5 w-3.5" />
                إعدادات الفوترة والخدمات
              </button>
            </>
          )}
        </div>
      </section>

      {/* TAB 1: INVOICES & PARTIAL PAYMENTS */}
      {activeTab === "invoices" && (
        <div className="space-y-5">
          {/* 3-Click Invoice Builder */}
          {showBuilder && (
            <section className="rounded-2xl border border-teal-200 bg-white p-6 shadow-xs">
              <h3 className="text-base font-bold text-slate-900">
                إنشاء فاتورة ضريبية مبسطة (ZATCA Phase 1)
              </h3>

              <form onSubmit={handleIssueInvoice} className="mt-4 space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      المريض *
                    </label>
                    <select
                      value={invPatientId}
                      onChange={(e) => setInvPatientId(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                    >
                      {recentPatients.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.full_name} ({p.phone_last4})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      الطبيب (لحساب العمولة)
                    </label>
                    <select
                      value={invDoctorId}
                      onChange={(e) => setInvDoctorId(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                    >
                      <option value="">بدون طبيب محدد</option>
                      {doctors.map((d) => (
                        <option key={d.id} value={d.id}>
                          د. {d.full_name} ({d.commission_rate}%)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      ضريبة القيمة المضافة (VAT)
                    </label>
                    <select
                      value={invVatRate}
                      onChange={(e) =>
                        setInvVatRate(Number(e.target.value) as 0 | 15)
                      }
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold"
                    >
                      <option value={15}>15% (ضريبة قياسية)</option>
                      <option value={0}>0% (إعفاء طبي للمواطن السعودي)</option>
                    </select>
                  </div>
                </div>

                {/* Quick Pick from Service Catalog */}
                {activeServices.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <span className="text-[11px] font-bold text-slate-500">
                      إضافة سريعة من دليل الخدمات:
                    </span>
                    {activeServices.map((svc) => (
                      <button
                        key={svc.id}
                        type="button"
                        onClick={() => addCatalogServiceToLines(svc)}
                        className="rounded-lg border border-teal-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-teal-900 hover:bg-teal-50"
                      >
                        + {svc.name_ar} ({formatSar(svc.unit_price_halala)})
                        {svc.category === "package" &&
                          ` [${svc.package_sessions_count} جلسات]`}
                      </button>
                    ))}
                  </div>
                )}

                {/* Line Items */}
                <div className="space-y-2">
                  {invLines.map((line, idx) => (
                    <div
                      key={idx}
                      className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-12"
                    >
                      <input
                        type="text"
                        required
                        value={line.descriptionAr}
                        onChange={(e) =>
                          setInvLines((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? { ...row, descriptionAr: e.target.value }
                                : row
                            )
                          )
                        }
                        placeholder="وصف الخدمة أو الباقة"
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs sm:col-span-6"
                      />
                      <input
                        type="number"
                        min={1}
                        max={100}
                        dir="ltr"
                        value={line.quantity}
                        onChange={(e) =>
                          setInvLines((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? { ...row, quantity: Number(e.target.value) }
                                : row
                            )
                          )
                        }
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-left text-xs sm:col-span-2"
                      />
                      <input
                        type="text"
                        dir="ltr"
                        value={line.unitPriceSar}
                        onChange={(e) =>
                          setInvLines((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? { ...row, unitPriceSar: e.target.value }
                                : row
                            )
                          )
                        }
                        placeholder="0.00 SAR"
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-left font-mono text-xs sm:col-span-3"
                      />
                      <div className="flex items-center justify-end sm:col-span-1">
                        {invLines.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setInvLines((prev) =>
                                prev.filter((_, i) => i !== idx)
                              )
                            }
                            className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setInvLines((prev) => [
                        ...prev,
                        {
                          serviceId: null,
                          descriptionAr: "",
                          quantity: 1,
                          unitPriceSar: "100.00",
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1 text-xs font-bold text-teal-700 hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    إضافة بند آخر
                  </button>
                </div>

                {/* Discount (Owner Only) & Initial Payment */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                  {isFinancialOwner && (
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        خصم (ر.س — للمالك فقط)
                      </label>
                      <input
                        type="text"
                        dir="ltr"
                        value={invDiscountSar}
                        onChange={(e) => setInvDiscountSar(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-left font-mono text-xs"
                      />
                    </div>
                  )}

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      الدفعة الأولية (اتركه فارغاً لكامل المبلغ)
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={invInitialPaySar}
                      onChange={(e) => setInvInitialPaySar(e.target.value)}
                      placeholder={(liveTotals.totalHalala / 100).toFixed(2)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-left font-mono text-xs"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      وسيلة الدفع
                    </label>
                    <select
                      value={invInitialMethod}
                      onChange={(e) =>
                        setInvInitialMethod(e.target.value as PaymentMethod)
                      }
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                    >
                      {PAYMENT_METHODS_LIST.map((m) => (
                        <option key={m} value={m}>
                          {PAYMENT_METHOD_LABELS_AR[m]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      رقم المرجع (اختياري)
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={invInitialRef}
                      onChange={(e) => setInvInitialRef(e.target.value)}
                      placeholder="POS / Tabby Ref"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-left text-xs"
                    />
                  </div>
                </div>

                {/* Live Totals Bar */}
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-teal-200 bg-teal-50/60 p-4 text-xs">
                  <div className="flex flex-wrap items-center gap-4">
                    <span>
                      قبل الضريبة:{" "}
                      <strong className="ltr-field font-mono">
                        {formatSar(liveTotals.subtotalHalala)}
                      </strong>
                    </span>
                    <span>
                      الضريبة ({invVatRate}%):{" "}
                      <strong className="ltr-field font-mono">
                        {formatSar(liveTotals.vatHalala)}
                      </strong>
                    </span>
                    <span className="text-sm font-black text-teal-950">
                      الإجمالي:{" "}
                      <span className="ltr-field font-mono">
                        {formatSar(liveTotals.totalHalala)}
                      </span>
                    </span>
                  </div>

                  <button
                    type="submit"
                    disabled={isPending && busyKey === "issue-invoice"}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-5 py-2.5 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    {isPending && busyKey === "issue-invoice" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Receipt className="h-4 w-4" />
                    )}
                    اعتماد وإصدار فاتورة ZATCA
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* Invoices Table */}
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
            {invoices.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                لا توجد فواتير صادرة بعد. اضغط «إصدار فاتورة جديدة» أعلاه.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-start text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <tr>
                      <th className="px-4 py-3 text-start">رقم الفاتورة</th>
                      <th className="px-4 py-3 text-start">المريض</th>
                      <th className="px-4 py-3 text-start">الحالة</th>
                      <th className="px-4 py-3 text-end">الإجمالي</th>
                      <th className="px-4 py-3 text-end">المدفوع / المتبقي</th>
                      <th className="px-4 py-3 text-end">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {invoices.map((inv) => {
                      const remaining = Math.max(
                        0,
                        inv.total_halala - inv.paid_halala
                      );
                      const statusMeta = INVOICE_STATUS_META[inv.status];
                      const canPay =
                        inv.invoice_type === "tax_invoice" &&
                        (inv.status === "issued" ||
                          inv.status === "partially_paid");
                      const canRefund =
                        isFinancialOwner &&
                        inv.invoice_type === "tax_invoice" &&
                        inv.status !== "refunded";

                      return (
                        <tr key={inv.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3">
                            <span className="ltr-field font-mono font-bold text-slate-900">
                              {inv.invoice_number}
                            </span>
                            {inv.invoice_type === "credit_note" && (
                              <span className="ms-1.5 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800">
                                إشعار دائن
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-bold text-slate-900">
                              {inv.patient.full_name}
                            </p>
                            {inv.doctor && (
                              <p className="text-[11px] text-slate-500">
                                د. {inv.doctor.full_name}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-bold ${statusMeta.badgeClass}`}
                            >
                              {statusMeta.labelAr}
                            </span>
                          </td>
                          <td className="ltr-field px-4 py-3 text-end font-mono font-bold text-slate-900">
                            {formatSar(inv.total_halala)}
                          </td>
                          <td className="ltr-field px-4 py-3 text-end font-mono">
                            <span className="text-emerald-700">
                              {formatSar(inv.paid_halala)}
                            </span>
                            {remaining > 0 &&
                              inv.invoice_type === "tax_invoice" && (
                                <p className="font-bold text-amber-700">
                                  متبقي: {formatSar(remaining)}
                                </p>
                              )}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center justify-end gap-1.5">
                              {canPay && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPayModalInvoice(inv);
                                    setPayAmountSar((remaining / 100).toFixed(2));
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-2.5 py-1.5 font-bold text-white hover:bg-teal-800"
                                >
                                  <CreditCard className="h-3 w-3" />
                                  دفعة
                                </button>
                              )}

                              {canRefund && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCnModalInvoice(inv);
                                    setCnReason("");
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 font-bold text-rose-800 hover:bg-rose-100"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  مرتجع
                                </button>
                              )}

                              <Link
                                href={`/clinic/${clinicSlug}/modules/billing_packages/invoices/${inv.id}/print${querySuffix}`}
                                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 font-bold text-white hover:bg-slate-800"
                              >
                                <Printer className="h-3 w-3" />
                                طباعة ZATCA
                              </Link>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: SESSION PACKAGES */}
      {activeTab === "packages" && (
        <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {packages.length === 0 ? (
            <div className="col-span-full rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
              لا توجد باقات جلسات نشطة للمرضى بعد. أضف خدمة من نوع «باقة جلسات»
              في دليل الخدمات وأصدر بها فاتورة لتُنشأ تلقائياً هنا.
            </div>
          ) : (
            packages.map((pkg) => {
              const remaining = pkg.total_sessions - pkg.used_sessions;
              const pct = Math.min(
                100,
                Math.round((pkg.used_sessions / pkg.total_sessions) * 100)
              );
              const pkgRedemptions = redemptions.filter(
                (r) => r.patient_package_id === pkg.id
              );

              return (
                <article
                  key={pkg.id}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        {pkg.package_name_ar}
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-600">
                        {pkg.patient.full_name} (
                        <span className="ltr-field font-mono">
                          {pkg.patient.phone_last4}
                        </span>
                        )
                      </p>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        pkg.status === "active"
                          ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200"
                          : "bg-slate-100 text-slate-600 ring-1 ring-slate-200"
                      }`}
                    >
                      {pkg.status === "active"
                        ? `متبقي ${remaining}`
                        : pkg.status === "completed"
                          ? "مكتملة"
                          : "منتهية"}
                    </span>
                  </div>

                  {/* Progress Bar */}
                  <div className="mt-4">
                    <div className="mb-1 flex justify-between text-xs font-semibold text-slate-700">
                      <span>
                        {pkg.used_sessions} / {pkg.total_sessions} جلسات مستخدمة
                      </span>
                      <span>{pct}%</span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-teal-600 transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    {pkg.expires_at && (
                      <p className="mt-1.5 text-[11px] text-slate-500">
                        تنتهي الصلاحية:{" "}
                        <span className="ltr-field font-mono">
                          {new Date(pkg.expires_at).toLocaleDateString("en-GB")}
                        </span>
                      </p>
                    )}
                  </div>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedPkgId(
                          expandedPkgId === pkg.id ? null : pkg.id
                        )
                      }
                      className="text-xs font-semibold text-slate-600 hover:underline"
                    >
                      سجل الجلسات ({pkgRedemptions.length})
                    </button>

                    {pkg.status === "active" && remaining > 0 && (
                      <button
                        type="button"
                        disabled={isPending && busyKey === `redeem:${pkg.id}`}
                        onClick={() => handleRedeemSession(pkg.id)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                      >
                        {isPending && busyKey === `redeem:${pkg.id}` ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                        خصم جلسة الآن
                      </button>
                    )}
                  </div>

                  {expandedPkgId === pkg.id && (
                    <div className="mt-3 rounded-xl bg-slate-50 p-3 text-[11px]">
                      {pkgRedemptions.length === 0 ? (
                        <p className="text-slate-500">
                          لم يتم خصم أي جلسة بعد.
                        </p>
                      ) : (
                        <ul className="space-y-1">
                          {pkgRedemptions.map((r, i) => (
                            <li key={r.id} className="flex justify-between">
                              <span>جلسة #{pkgRedemptions.length - i}</span>
                              <span className="ltr-field font-mono text-slate-500">
                                {new Date(r.redeemed_at).toLocaleString(
                                  "en-GB"
                                )}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </article>
              );
            })
          )}
        </section>
      )}

      {/* TAB 3: DAILY CASH REGISTER CLOSEOUT */}
      {activeTab === "closeout" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7">
            <h3 className="text-base font-bold text-slate-900">
              إقفال الصندوق اليومي —{" "}
              <span className="ltr-field font-mono">{todayDate}</span>
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              مقارنة متحصلات اليوم المسجلة في النظام مع الجرد الفعلي للكاش
              وأجهزة مدى.
            </p>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] text-slate-500">كاش متوقع</p>
                <p className="ltr-field mt-1 font-mono text-sm font-black text-slate-900">
                  {formatSar(liveCloseout.expectedCashHalala)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] text-slate-500">مدى متوقع</p>
                <p className="ltr-field mt-1 font-mono text-sm font-black text-slate-900">
                  {formatSar(liveCloseout.expectedMadaHalala)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] text-slate-500">بطاقات</p>
                <p className="ltr-field mt-1 font-mono text-sm font-bold text-slate-800">
                  {formatSar(liveCloseout.expectedCardHalala)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] text-slate-500">تابي / تمارا</p>
                <p className="ltr-field mt-1 font-mono text-sm font-bold text-slate-800">
                  {formatSar(liveCloseout.expectedBnplHalala)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] text-slate-500">تحويل بنكي</p>
                <p className="ltr-field mt-1 font-mono text-sm font-bold text-slate-800">
                  {formatSar(liveCloseout.expectedTransferHalala)}
                </p>
              </div>
            </div>

            {todayAlreadyClosed ? (
              <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs font-bold text-emerald-900">
                تم اعتماد وإقفال صندوق يوم {todayDate} مسبقاً (سجل غير قابل
                للتعديل).
              </div>
            ) : (
              <form onSubmit={handleCloseoutSubmit} className="mt-5 space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      إجمالي الكاش المعدود فعلياً (ر.س) *
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={countedCashSar}
                      onChange={(e) => setCountedCashSar(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-left font-mono text-sm"
                    />
                    <p
                      className={`mt-1 text-[11px] font-bold ${
                        liveCloseout.cashVarianceState === "match"
                          ? "text-emerald-700"
                          : liveCloseout.cashVarianceState === "shortage"
                            ? "text-rose-700"
                            : "text-amber-700"
                      }`}
                    >
                      الفرق:{" "}
                      <span className="ltr-field font-mono">
                        {formatSar(liveCloseout.varianceCashHalala)}
                      </span>{" "}
                      (
                      {liveCloseout.cashVarianceState === "match"
                        ? "مطابق"
                        : liveCloseout.cashVarianceState === "shortage"
                          ? "عجز"
                          : "زيادة"}
                      )
                    </p>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      إجمالي موازنة جهاز مدى (ر.س) *
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={countedMadaSar}
                      onChange={(e) => setCountedMadaSar(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-left font-mono text-sm"
                    />
                    <p
                      className={`mt-1 text-[11px] font-bold ${
                        liveCloseout.madaVarianceState === "match"
                          ? "text-emerald-700"
                          : liveCloseout.madaVarianceState === "shortage"
                            ? "text-rose-700"
                            : "text-amber-700"
                      }`}
                    >
                      الفرق:{" "}
                      <span className="ltr-field font-mono">
                        {formatSar(liveCloseout.varianceMadaHalala)}
                      </span>{" "}
                      (
                      {liveCloseout.madaVarianceState === "match"
                        ? "مطابق"
                        : liveCloseout.madaVarianceState === "shortage"
                          ? "عجز"
                          : "زيادة"}
                      )
                    </p>
                  </div>
                </div>

                <input
                  type="text"
                  value={closeoutNotes}
                  onChange={(e) => setCloseoutNotes(e.target.value)}
                  placeholder="ملاحظات الإقفال اليومي (اختياري)..."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />

                <button
                  type="submit"
                  disabled={isPending && busyKey === "submit-closeout"}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-5 py-2.5 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  {isPending && busyKey === "submit-closeout" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Banknote className="h-4 w-4" />
                  )}
                  اعتماد وإقفال صندوق اليوم
                </button>
              </form>
            )}
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-5">
            <h3 className="mb-3 text-sm font-bold text-slate-900">
              سجل الإقفالات السابقة ({closeouts.length})
            </h3>
            {closeouts.length === 0 ? (
              <p className="text-xs text-slate-500">لا توجد إقفالات سابقة.</p>
            ) : (
              <div className="space-y-2.5">
                {closeouts.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-xl border border-slate-200 p-3 text-xs"
                  >
                    <div className="flex justify-between font-bold text-slate-900">
                      <span className="ltr-field font-mono">
                        {c.closeout_date}
                      </span>
                      <span className="ltr-field font-mono text-teal-800">
                        كاش: {formatSar(c.counted_cash_halala)}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-600">
                      فرق كاش:{" "}
                      <span className="ltr-field font-mono font-bold">
                        {formatSar(c.variance_cash_halala)}
                      </span>{" "}
                      • فرق مدى:{" "}
                      <span className="ltr-field font-mono font-bold">
                        {formatSar(c.variance_mada_halala)}
                      </span>
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 4: DOCTOR COMMISSIONS (OWNER ONLY) */}
      {activeTab === "commissions" && isFinancialOwner && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {doctorCommissionSummaries.map((row) => (
              <div
                key={row.doctor.id}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      د. {row.doctor.full_name}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {row.doctor.specialty} • نسبة العمولة:{" "}
                      <strong className="ltr-field font-mono">
                        {row.doctor.commission_rate}%
                      </strong>
                    </p>
                  </div>
                  {row.accruedCount > 0 && (
                    <button
                      type="button"
                      disabled={
                        isPending && busyKey === `settle:${row.doctor.id}`
                      }
                      onClick={() => handleSettleCommissions(row.doctor.id)}
                      className="rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
                    >
                      اعتماد صرف العمولات
                    </button>
                  )}
                </div>

                <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3 text-center text-xs">
                  <div>
                    <p className="text-[10px] text-slate-500">إيراد صافي</p>
                    <p className="ltr-field mt-0.5 font-mono font-bold text-slate-900">
                      {formatSar(row.totalRevenueBasisHalala)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] text-slate-500">مستحق للصرف</p>
                    <p className="ltr-field mt-0.5 font-mono font-black text-amber-700">
                      {formatSar(row.accruedNetHalala)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] text-slate-500">تم صرفه</p>
                    <p className="ltr-field mt-0.5 font-mono font-bold text-emerald-700">
                      {formatSar(row.settledNetHalala)}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
            <div className="border-b border-slate-100 px-5 py-3.5 text-sm font-bold text-slate-900">
              دفتر قيود عمولات الأطباء ({commissions.length})
            </div>
            {commissions.length === 0 ? (
              <p className="p-8 text-center text-xs text-slate-500">
                لا توجد قيود عمولات مسجلة بعد.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-start text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5 text-start">الطبيب</th>
                      <th className="px-4 py-2.5 text-start">الفاتورة</th>
                      <th className="px-4 py-2.5 text-start">النوع</th>
                      <th className="px-4 py-2.5 text-end">وعاء العمولة</th>
                      <th className="px-4 py-2.5 text-end">مبلغ العمولة</th>
                      <th className="px-4 py-2.5 text-start">الحالة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {commissions.map((entry) => (
                      <tr key={entry.id}>
                        <td className="px-4 py-2.5 font-bold">
                          د. {entry.doctor.full_name}
                        </td>
                        <td className="ltr-field px-4 py-2.5 font-mono">
                          {entry.invoice.invoice_number}
                        </td>
                        <td className="px-4 py-2.5">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              entry.entry_type === "earning"
                                ? "bg-emerald-50 text-emerald-800"
                                : "bg-rose-50 text-rose-800"
                            }`}
                          >
                            {entry.entry_type === "earning"
                              ? "استحقاق"
                              : "عكس مرتجع"}
                          </span>
                        </td>
                        <td className="ltr-field px-4 py-2.5 text-end font-mono">
                          {formatSar(entry.basis_halala)}
                        </td>
                        <td
                          className={`ltr-field px-4 py-2.5 text-end font-mono font-bold ${
                            entry.commission_halala < 0
                              ? "text-rose-700"
                              : "text-emerald-800"
                          }`}
                        >
                          {formatSar(entry.commission_halala)}
                        </td>
                        <td className="px-4 py-2.5">
                          {entry.status === "settled" ? "تم الصرف" : "مستحق"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 5: BILLING SETTINGS & SERVICE CATALOG (OWNER ONLY) */}
      {activeTab === "settings" && isFinancialOwner && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-5">
            <h3 className="text-base font-bold text-slate-900">
              بيانات المنشأة الضريبية (ZATCA)
            </h3>
            <form onSubmit={handleSaveSettings} className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  الاسم النظامي بالعربية *
                </label>
                <input
                  type="text"
                  required
                  value={legalNameAr}
                  onChange={(e) => setLegalNameAr(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  الاسم بالإنجليزية
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={legalNameEn}
                  onChange={(e) => setLegalNameEn(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-left text-xs"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  الرقم الضريبي (15 رقماً)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={vatNumber}
                  onChange={(e) => setVatNumber(e.target.value)}
                  placeholder="300000000000003"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-left font-mono text-xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    السجل التجاري
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={commercialReg}
                    onChange={(e) => setCommercialReg(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-left font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    بادئة الفواتير
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={invoicePrefix}
                    onChange={(e) =>
                      setInvoicePrefix(e.target.value.toUpperCase())
                    }
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-left font-mono text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  العنوان الوطني
                </label>
                <input
                  type="text"
                  value={addressAr}
                  onChange={(e) => setAddressAr(e.target.value)}
                  placeholder="الرياض - حي العليا - طريق الملك فهد"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  نسبة الضريبة الافتراضية
                </label>
                <select
                  value={defaultVatRate}
                  onChange={(e) =>
                    setDefaultVatRate(Number(e.target.value) as 0 | 15)
                  }
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value={15}>15%</option>
                  <option value={0}>0% (إعفاء مواطن)</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={isPending && busyKey === "save-settings"}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                <Save className="h-4 w-4" />
                حفظ إعدادات ZATCA
              </button>
            </form>
          </section>

          <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7">
            <h3 className="text-base font-bold text-slate-900">
              دليل الخدمات وباقات الجلسات ({services.length})
            </h3>

            <form
              onSubmit={handleCreateService}
              className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2"
            >
              <input
                type="text"
                required
                value={svcNameAr}
                onChange={(e) => setSvcNameAr(e.target.value)}
                placeholder="اسم الخدمة أو الباقة (مثال: باقة 6 جلسات ليزر)"
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs sm:col-span-2"
              />
              <select
                value={svcCategory}
                onChange={(e) =>
                  setSvcCategory(e.target.value as ServiceCategory)
                }
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                {(
                  Object.keys(SERVICE_CATEGORY_LABELS_AR) as ServiceCategory[]
                ).map((cat) => (
                  <option key={cat} value={cat}>
                    {SERVICE_CATEGORY_LABELS_AR[cat]}
                  </option>
                ))}
              </select>
              <input
                type="number"
                step="0.01"
                min={0}
                dir="ltr"
                value={svcPriceSar}
                onChange={(e) => setSvcPriceSar(e.target.value)}
                placeholder="السعر (ر.س)"
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-left font-mono text-xs"
              />
              <select
                value={svcVatRate}
                onChange={(e) =>
                  setSvcVatRate(Number(e.target.value) as 0 | 15)
                }
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                <option value={15}>ضريبة 15%</option>
                <option value={0}>ضريبة 0%</option>
              </select>

              {svcCategory === "package" && (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min={1}
                    dir="ltr"
                    value={svcSessions}
                    onChange={(e) => setSvcSessions(e.target.value)}
                    placeholder="عدد الجلسات"
                    className="rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-left text-xs"
                  />
                  <input
                    type="number"
                    min={1}
                    dir="ltr"
                    value={svcValidityDays}
                    onChange={(e) => setSvcValidityDays(e.target.value)}
                    placeholder="الصلاحية (يوم)"
                    className="rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-left text-xs"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={isPending && busyKey === "create-service"}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 sm:col-span-2"
              >
                <Plus className="h-4 w-4" />
                إضافة للدليل
              </button>
            </form>

            <div className="divide-y divide-slate-100">
              {services.map((svc) => (
                <div
                  key={svc.id}
                  className="flex items-center justify-between gap-3 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-bold text-slate-900">{svc.name_ar}</p>
                    <p className="text-[11px] text-slate-500">
                      {SERVICE_CATEGORY_LABELS_AR[svc.category]} •{" "}
                      <span className="ltr-field font-mono font-bold text-teal-800">
                        {formatSar(svc.unit_price_halala)}
                      </span>
                      {svc.category === "package" &&
                        ` • ${svc.package_sessions_count} جلسات`}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => handleToggleService(svc.id, !svc.is_active)}
                    className={`rounded-lg px-3 py-1 text-[11px] font-bold ${
                      svc.is_active
                        ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200"
                        : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {svc.is_active ? "نشط" : "موقوف"}
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* PARTIAL PAYMENT MODAL */}
      {payModalInvoice && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">
                إضافة دفعة للفاتورة{" "}
                <span className="ltr-field font-mono">
                  {payModalInvoice.invoice_number}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setPayModalInvoice(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleRecordPayment} className="space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  المبلغ (ر.س) *
                </label>
                <input
                  type="text"
                  dir="ltr"
                  required
                  value={payAmountSar}
                  onChange={(e) => setPayAmountSar(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-left font-mono text-sm"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  وسيلة الدفع *
                </label>
                <select
                  value={payMethod}
                  onChange={(e) =>
                    setPayMethod(e.target.value as PaymentMethod)
                  }
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  {PAYMENT_METHODS_LIST.map((m) => (
                    <option key={m} value={m}>
                      {PAYMENT_METHOD_LABELS_AR[m]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  رقم المرجع (اختياري)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-left text-xs"
                />
              </div>

              <button
                type="submit"
                disabled={isPending && busyKey === "record-payment"}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-teal-800"
              >
                {isPending && busyKey === "record-payment" && (
                  <Loader2 className="h-4 w-4 animate-spin" />
                )}
                اعتماد الدفعة
              </button>
            </form>
          </div>
        </div>
      )}

      {/* CREDIT NOTE (REFUND) MODAL — OWNER ONLY */}
      {cnModalInvoice && isFinancialOwner && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl border border-rose-200 bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-rose-900">
                إصدار إشعار دائن (مرتجع) للفاتورة{" "}
                <span className="ltr-field font-mono">
                  {cnModalInvoice.invoice_number}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setCnModalInvoice(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mb-3 text-xs text-slate-600">
              سيتم إصدار إشعار دائن مرتبط بالفاتورة الأصلية برمز ZATCA QR وعكس
              عمولة الطبيب تلقائياً (لا تُحذف الفاتورة الأصلية أبداً).
            </p>

            <form onSubmit={handleIssueCreditNote} className="space-y-3.5">
              <textarea
                rows={3}
                required
                value={cnReason}
                onChange={(e) => setCnReason(e.target.value)}
                placeholder="سبب الإلغاء / المرتجع (إلزامي للتدقيق)..."
                className="w-full rounded-xl border border-rose-300 px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={isPending && busyKey === "issue-cn"}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-rose-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-rose-800"
              >
                {isPending && busyKey === "issue-cn" && (
                  <Loader2 className="h-4 w-4 animate-spin" />
                )}
                اعتماد إصدار الإشعار الدائن
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
