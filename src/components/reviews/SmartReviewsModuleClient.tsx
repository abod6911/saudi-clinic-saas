"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Lock,
  MessageSquareWarning,
  Printer,
  QrCode,
  RefreshCw,
  Send,
  Star,
} from "lucide-react";
import {
  createManualReviewInviteAction,
  rotateNfcReviewTokenAction,
  updateComplaintResolutionAction,
  upsertReviewSettingsAction,
} from "@/app/clinic/[slug]/modules/smart_reviews/actions";
import { LocalQrCanvas } from "@/components/queue/LocalQrCanvas";
import {
  buildPublicReviewUrl,
  COMPLAINT_STATUS_META,
  computeReviewMetrics,
  REVIEW_SOURCE_LABELS_AR,
} from "@/lib/reviews/logic";
import type {
  ClinicReviewSettingsRow,
  DoctorRow,
  PatientRow,
  ReviewInviteWithRelations,
  ReviewResponseWithRelations,
} from "@/types/database";

interface SmartReviewsModuleClientProps {
  clinicId: string;
  clinicName: string;
  isWhatsAppCloudMode: boolean;
  settings: ClinicReviewSettingsRow | null;
  invites: ReviewInviteWithRelations[];
  responses: ReviewResponseWithRelations[];
  doctors: DoctorRow[];
  recentPatients: PatientRow[];
}

type ReviewsTab = "inbox" | "nfc_settings" | "invites";
type ComplaintFilter = "all" | "open" | "resolved";

function formatShortDateAr(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("ar-SA", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function SmartReviewsModuleClient({
  clinicId,
  clinicName,
  isWhatsAppCloudMode,
  settings,
  invites,
  responses,
  doctors,
  recentPatients,
}: SmartReviewsModuleClientProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [activeTab, setActiveTab] = useState<ReviewsTab>("inbox");
  const [complaintFilter, setComplaintFilter] = useState<ComplaintFilter>("all");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Settings form state
  const [googleReviewUrl, setGoogleReviewUrl] = useState<string>(
    settings?.google_review_url ?? ""
  );
  const [positiveThreshold, setPositiveThreshold] = useState<4 | 5>(
    settings?.positive_threshold === 5 ? 5 : 4
  );
  const [autoSendAfterPaidInvoice, setAutoSendAfterPaidInvoice] =
    useState<boolean>(settings?.auto_send_after_paid_invoice ?? true);
  const [welcomeMessageAr, setWelcomeMessageAr] = useState<string>(
    settings?.welcome_message_ar ?? "رأيك يهمنا! كيف كانت تجربتك معنا اليوم؟"
  );
  const [isActive, setIsActive] = useState<boolean>(settings?.is_active ?? true);

  // Manual invite form state
  const [invitePatientId, setInvitePatientId] = useState<string>(
    recentPatients[0]?.id ?? ""
  );
  const [inviteDoctorId, setInviteDoctorId] = useState<string>("");

  // Per-complaint editable resolution drafts
  const [draftStatuses, setDraftStatuses] = useState<
    Record<string, "open" | "in_progress" | "resolved">
  >({});
  const [draftNotes, setDraftNotes] = useState<Record<string, string>>({});

  const metrics = useMemo(() => computeReviewMetrics(responses), [responses]);

  const internalComplaints = useMemo(
    () =>
      responses.filter((r) => {
        if (r.routed_to !== "internal_inbox") return false;
        if (complaintFilter === "open") {
          return (
            r.resolution_status === "open" ||
            r.resolution_status === "in_progress"
          );
        }
        if (complaintFilter === "resolved") {
          return r.resolution_status === "resolved";
        }
        return true;
      }),
    [responses, complaintFilter]
  );

  const googleRoutedResponses = useMemo(
    () => responses.filter((r) => r.routed_to === "google_maps"),
    [responses]
  );

  const standUrl = settings?.nfc_qr_token
    ? buildPublicReviewUrl(settings.nfc_qr_token)
    : "";

  async function handleCopy(text: string, id: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      setFeedback({ type: "error", text: "تعذّر نسخ الرابط تلقائياً." });
    }
  }

  function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    startTransition(async () => {
      const res = await upsertReviewSettingsAction({
        clinicId,
        googleReviewUrl: googleReviewUrl.trim() ? googleReviewUrl.trim() : null,
        positiveThreshold,
        autoSendAfterPaidInvoice,
        welcomeMessageAr,
        isActive,
      });
      setFeedback({
        type: res.ok ? "success" : "error",
        text: res.messageAr,
      });
      if (res.ok) router.refresh();
    });
  }

  function handleRotateToken() {
    if (
      !window.confirm(
        "هل أنت متأكد من تدوير رابط NFC/QR؟ سيتوقف الرمز القديم فوراً وستحتاج لطباعة البطاقة الجديدة."
      )
    ) {
      return;
    }
    setFeedback(null);
    startTransition(async () => {
      const res = await rotateNfcReviewTokenAction({ clinicId });
      setFeedback({
        type: res.ok ? "success" : "error",
        text: res.messageAr,
      });
      if (res.ok) router.refresh();
    });
  }

  function handleSendManualInvite(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    startTransition(async () => {
      const res = await createManualReviewInviteAction({
        clinicId,
        patientId: invitePatientId,
        doctorId: inviteDoctorId || null,
      });
      setFeedback({
        type: res.ok ? "success" : "error",
        text: res.messageAr,
      });
      if (res.ok) router.refresh();
    });
  }

  function handleSaveComplaint(response: ReviewResponseWithRelations) {
    setFeedback(null);
    const currentStatus =
      draftStatuses[response.id] ??
      (response.resolution_status === "resolved" ||
      response.resolution_status === "in_progress"
        ? response.resolution_status
        : "open");
    const currentNotes =
      draftNotes[response.id] ?? response.manager_notes ?? "";

    startTransition(async () => {
      const res = await updateComplaintResolutionAction({
        clinicId,
        responseId: response.id,
        resolutionStatus: currentStatus,
        managerNotes: currentNotes,
      });
      setFeedback({
        type: res.ok ? "success" : "error",
        text: res.messageAr,
      });
      if (res.ok) router.refresh();
    });
  }

  return (
    <div className="space-y-6">
      {/* Header & KPIs */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs print:hidden">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-amber-50 text-amber-600 ring-1 ring-amber-200">
              <Star className="h-6 w-6 fill-amber-500 text-amber-500" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-bold text-slate-900">
                  تقييمات جوجل الذكية (Smart Reviews &amp; NFC/QR)
                </h2>
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                  <Lock className="h-3 w-3" />
                  حصري لمالك العيادة
                </span>
              </div>
              <p className="mt-1 text-sm text-slate-600">
                توجيه تلقائي لتقييمات المرضى ({positiveThreshold}–5 نجوم نحو خرائط جوجل، و 1–{positiveThreshold - 1} نجوم نحو صندوق شكاوى المدير المحصّن ضد الحذف).
              </p>
            </div>
          </div>

              <span
                className={`rounded-full border px-3 py-1 text-xs font-medium ${
                  isWhatsAppCloudMode
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "border-slate-200 bg-slate-50 text-slate-600"
                }`}
              >
                {isWhatsAppCloudMode ? "واتساب مباشر متصل" : "وضع التجربة الداخلي"}
              </span>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
            <p className="text-xs font-semibold text-amber-800">متوسط التقييم</p>
            <p className="mt-1 text-2xl font-extrabold text-amber-900">
              {metrics.averageRating.toFixed(1)}{" "}
              <span className="text-sm font-medium text-amber-700">/ 5</span>
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-semibold text-slate-600">إجمالي التقييمات</p>
            <p className="mt-1 text-2xl font-extrabold text-slate-900">
              {metrics.totalResponses}
            </p>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
            <p className="text-xs font-semibold text-emerald-800">
              التحويل إلى خرائط جوجل
            </p>
            <p className="mt-1 text-2xl font-extrabold text-emerald-900">
              {metrics.googleMapsSharePercent}%{" "}
              <span className="text-xs font-semibold text-emerald-700">
                ({metrics.googleMapsCount})
              </span>
            </p>
          </div>
          <div
            className={`rounded-xl border p-4 ${
              metrics.openComplaintsCount > 0
                ? "border-rose-200 bg-rose-50/80"
                : "border-teal-200 bg-teal-50/60"
            }`}
          >
            <p
              className={`text-xs font-semibold ${
                metrics.openComplaintsCount > 0
                  ? "text-rose-800"
                  : "text-teal-800"
              }`}
            >
              شكاوى مفتوحة للإدارة
            </p>
            <p
              className={`mt-1 text-2xl font-extrabold ${
                metrics.openComplaintsCount > 0
                  ? "text-rose-900"
                  : "text-teal-900"
              }`}
            >
              {metrics.openComplaintsCount}
            </p>
          </div>
        </div>
      </section>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm font-medium print:hidden ${
            feedback.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3 print:hidden">
        <button
          type="button"
          onClick={() => setActiveTab("inbox")}
          className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold transition ${
            activeTab === "inbox"
              ? "bg-teal-700 text-white"
              : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
          }`}
        >
          <MessageSquareWarning className="h-4 w-4" />
          صندوق الشكاوى والتقييمات ({responses.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("nfc_settings")}
          className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold transition ${
            activeTab === "nfc_settings"
              ? "bg-teal-700 text-white"
              : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
          }`}
        >
          <QrCode className="h-4 w-4" />
          ستاند الاستقبال NFC / QR والإعدادات
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("invites")}
          className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold transition ${
            activeTab === "invites"
              ? "bg-teal-700 text-white"
              : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
          }`}
        >
          <Send className="h-4 w-4" />
          دعوات الواتساب ({invites.length})
        </button>
      </div>

      {/* Tab 1: Immutable Manager Complaint Inbox */}
      {activeTab === "inbox" && (
        <div className="space-y-6">
          <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  صندوق شكاوى الإدارة الداخلي (تقييمات 1 – {positiveThreshold - 1} نجوم)
                </h3>
                <p className="mt-0.5 flex items-center gap-1.5 text-xs text-amber-700">
                  <Lock className="h-3.5 w-3.5 shrink-0" />
                  التقييم الأصلي وتعليق المريض محصّنان بقفل قاعدة بيانات (لا يمكن حذفهما أو تعديلهما).
                </p>
              </div>

              <div className="flex gap-1.5">
                {(
                  [
                    { key: "all", label: "الكل" },
                    { key: "open", label: "مفتوحة / قيد المعالجة" },
                    { key: "resolved", label: "تمت المعالجة" },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setComplaintFilter(f.key)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      complaintFilter === f.key
                        ? "bg-slate-900 text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {internalComplaints.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
                <p className="text-sm font-semibold text-slate-700">
                  لا توجد شكاوى داخلية في هذا القسم حالياً.
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  أي تقييم أقل من {positiveThreshold} نجوم سيظهر هنا فوراً لمعالجته مباشرة مع المريض.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {internalComplaints.map((item) => {
                  const statusMeta =
                    COMPLAINT_STATUS_META[item.resolution_status];
                  const selectedStatus =
                    draftStatuses[item.id] ??
                    (item.resolution_status === "resolved" ||
                    item.resolution_status === "in_progress"
                      ? item.resolution_status
                      : "open");
                  const notesValue =
                    draftNotes[item.id] !== undefined
                      ? draftNotes[item.id]
                      : (item.manager_notes ?? "");

                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-rose-200/80 bg-rose-50/30 p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-bold text-rose-800">
                              <AlertTriangle className="h-3.5 w-3.5" />
                              {item.rating} / 5 نجوم
                            </span>
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${statusMeta.badgeClass}`}
                            >
                              {statusMeta.labelAr}
                            </span>
                            <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-medium text-slate-600 ring-1 ring-slate-200">
                              {REVIEW_SOURCE_LABELS_AR[item.source]}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600">
                            {item.patient
                              ? `المريض: ${item.patient.full_name} (${item.patient.phone})`
                              : "زائر عبر ستاند الاستقبال NFC/QR"}
                            {item.doctor ? ` • د. ${item.doctor.full_name}` : ""}
                            {" • "}
                            {formatShortDateAr(item.created_at)}
                          </p>
                          {item.contact_phone_optional && (
                            <p className="text-xs font-semibold text-teal-800">
                              رقم التواصل المضاف من المريض:{" "}
                              <span className="ltr-field font-mono">
                                {item.contact_phone_optional}
                              </span>
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3">
                        <p className="text-[11px] font-semibold text-slate-400">
                          ملاحظة المريض (غير قابلة للتعديل):
                        </p>
                        <p className="mt-1 text-sm leading-relaxed text-slate-800">
                          {item.comment || "لم يكتب المريض تعليقاً إضافياً."}
                        </p>
                      </div>

                      <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
                        <div>
                          <label className="mb-1 block text-xs font-semibold text-slate-700">
                            حالة المعالجة
                          </label>
                          <select
                            value={selectedStatus}
                            onChange={(e) =>
                              setDraftStatuses((prev) => ({
                                ...prev,
                                [item.id]: e.target.value as
                                  | "open"
                                  | "in_progress"
                                  | "resolved",
                              }))
                            }
                            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 focus:border-teal-600 focus:outline-none"
                          >
                            <option value="open">شكوى مفتوحة</option>
                            <option value="in_progress">قيد المعالجة</option>
                            <option value="resolved">تمت المعالجة والإغلاق</option>
                          </select>
                        </div>

                        <div className="md:col-span-2">
                          <label className="mb-1 block text-xs font-semibold text-slate-700">
                            ملاحظات مدير العيادة وإجراء المعالجة
                          </label>
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={notesValue}
                              placeholder="مثال: تم التواصل مع المريض والاعتذار وتحديد موعد مراجعة..."
                              onChange={(e) =>
                                setDraftNotes((prev) => ({
                                  ...prev,
                                  [item.id]: e.target.value,
                                }))
                              }
                              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                            />
                            <button
                              type="button"
                              disabled={isPending}
                              onClick={() => handleSaveComplaint(item)}
                              className="shrink-0 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                            >
                              حفظ
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Positive Google Maps Routed Reviews */}
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <h3 className="text-base font-bold text-slate-900">
              التقييمات الإيجابية المحوّلة إلى خرائط جوجل ({googleRoutedResponses.length})
            </h3>
            {googleRoutedResponses.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">
                لم يتم تسجيل تقييمات محوّلة لخرائط جوجل بعد.
              </p>
            ) : (
              <div className="mt-4 divide-y divide-slate-100">
                {googleRoutedResponses.slice(0, 15).map((r) => (
                  <div
                    key={r.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-800 ring-1 ring-emerald-200">
                        <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" />
                        {r.rating} / 5
                      </span>
                      <span className="font-semibold text-slate-800">
                        {r.patient?.full_name ?? "زائر ستاند الاستقبال"}
                      </span>
                      <span className="text-xs text-slate-500">
                        {REVIEW_SOURCE_LABELS_AR[r.source]}
                      </span>
                    </div>
                    <span className="text-xs text-slate-500">
                      {formatShortDateAr(r.created_at)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Tab 2: NFC / QR Reception Stand & Google Settings */}
      {activeTab === "nfc_settings" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs print:hidden">
            <h3 className="text-base font-bold text-slate-900">
              إعدادات رابط خرائط جوجل وقواعد التوجيه
            </h3>
            <form onSubmit={handleSaveSettings} className="mt-4 space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  رابط التقييم المباشر في خرائط جوجل (HTTPS فقط)
                </label>
                <input
                  type="url"
                  placeholder="https://g.page/r/your-clinic-id/review"
                  value={googleReviewUrl}
                  onChange={(e) => setGoogleReviewUrl(e.target.value)}
                  className="ltr-field w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  في حال تركه فارغاً، تُحفظ جميع التقييمات داخلياً لحين إضافة الرابط.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    عتبة التحويل لخرائط جوجل
                  </label>
                  <select
                    value={positiveThreshold}
                    onChange={(e) =>
                      setPositiveThreshold(Number(e.target.value) === 5 ? 5 : 4)
                    }
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  >
                    <option value={4}>4 و 5 نجوم → خرائط جوجل (موصى به)</option>
                    <option value={5}>5 نجوم فقط → خرائط جوجل</option>
                  </select>
                </div>

                <div className="flex flex-col justify-center gap-2 pt-4">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={autoSendAfterPaidInvoice}
                      onChange={(e) =>
                        setAutoSendAfterPaidInvoice(e.target.checked)
                      }
                      className="h-4 w-4 rounded border-slate-300 text-teal-700"
                    />
                    إرسال دعوة واتساب تلقائياً بعد سداد الفاتورة
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={isActive}
                      onChange={(e) => setIsActive(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-teal-700"
                    />
                    تفعيل رابط ستاند الاستقبال NFC / QR
                  </label>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  رسالة الترحيب في صفحة التقييم العامة
                </label>
                <input
                  type="text"
                  required
                  minLength={4}
                  maxLength={300}
                  value={welcomeMessageAr}
                  onChange={(e) => setWelcomeMessageAr(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={isPending}
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-800 disabled:opacity-50"
              >
                حفظ إعدادات التقييمات الذكية
              </button>
            </form>
          </section>

          {/* Reception NFC / QR Counter Stand Card (Print-Ready) */}
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs print:border-0 print:shadow-none">
            <div className="flex items-center justify-between gap-2 print:hidden">
              <h3 className="text-base font-bold text-slate-900">
                بطاقة ستاند الاستقبال (NFC &amp; QR)
              </h3>
              {standUrl && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    طباعة
                  </button>
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={handleRotateToken}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    تدوير الرابط
                  </button>
                </div>
              )}
            </div>

            {!standUrl ? (
              <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
                <p className="text-sm font-semibold text-slate-700">
                  احفظ الإعدادات أولاً لتوليد رمز QR ورابط بطاقة NFC الخاص بالاستقبال.
                </p>
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                <div className="mx-auto max-w-sm rounded-xl border border-teal-700/30 bg-white p-6 text-center shadow-[0_1px_3px_rgba(15,23,42,0.06)]">
                  <p className="text-xs font-semibold text-teal-700">{clinicName}</p>
                  <div className="mt-2 flex items-center justify-center gap-1.5">
                    <Star className="h-4 w-4 fill-amber-400 text-amber-500" strokeWidth={1.75} />
                    <h4 className="text-lg font-semibold text-slate-900">
                      رأيك يصنع الفرق
                    </h4>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    امسح الكود بكاميرا الجوال أو قرّب جوالك من بطاقة NFC لتقييم زيارتك في ثوانٍ
                  </p>
                  <div className="mt-4 inline-flex rounded-xl border border-slate-200 bg-white p-3">
                    <LocalQrCanvas value={standUrl} size={184} />
                  </div>
                  <p className="mt-3 text-[11px] font-medium text-slate-400">
                    بطاقة تقييم الاستقبال المباشر
                  </p>
                </div>

                <div className="space-y-2 print:hidden">
                  <label className="block text-xs font-semibold text-slate-600">
                    رابط البرمجة لبطاقة NFC (انسخه داخل شريحة NTAG215):
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={standUrl}
                      className="ltr-field w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopy(standUrl, "stand")}
                      className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      {copiedId === "stand" ? (
                        <Check className="h-4 w-4 text-emerald-600" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                      نسخ
                    </button>
                    <a
                      href={standUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      معاينة
                    </a>
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Tab 3: Manual & Automatic WhatsApp Invites */}
      {activeTab === "invites" && (
        <div className="space-y-6">
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <h3 className="text-base font-bold text-slate-900">
              إرسال دعوة تقييم يدوية عبر واتساب
            </h3>
            <form
              onSubmit={handleSendManualInvite}
              className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3"
            >
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  المريض *
                </label>
                <select
                  required
                  value={invitePatientId}
                  onChange={(e) => setInvitePatientId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                >
                  <option value="">اختر المريض...</option>
                  {recentPatients.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name} ({p.phone})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  الطبيب المعالج (اختياري)
                </label>
                <select
                  value={inviteDoctorId}
                  onChange={(e) => setInviteDoctorId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                >
                  <option value="">بدون تحديد طبيب</option>
                  {doctors.map((d) => (
                    <option key={d.id} value={d.id}>
                      د. {d.full_name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={isPending || !invitePatientId}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-800 disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                  إرسال دعوة التقييم الآن
                </button>
              </div>
            </form>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <h3 className="text-base font-bold text-slate-900">
              سجل دعوات التقييم المرسلة ({invites.length})
            </h3>
            {invites.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">
                لا توجد دعوات تقييم مرسلة بعد.
              </p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="pb-2.5 font-semibold">المريض</th>
                      <th className="pb-2.5 font-semibold">المصدر</th>
                      <th className="pb-2.5 font-semibold">حالة الإرسال</th>
                      <th className="pb-2.5 font-semibold">الاستجابة</th>
                      <th className="pb-2.5 font-semibold">الرابط</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {invites.map((inv) => {
                      const inviteUrl = buildPublicReviewUrl(inv.invite_token);
                      return (
                        <tr key={inv.id} className="hover:bg-slate-50/70">
                          <td className="py-3 font-semibold text-slate-900">
                            {inv.patient?.full_name ?? "—"}
                            {inv.doctor ? (
                              <span className="block text-[11px] font-normal text-slate-500">
                                د. {inv.doctor.full_name}
                              </span>
                            ) : null}
                          </td>
                          <td className="py-3 text-slate-600">
                            {REVIEW_SOURCE_LABELS_AR[inv.source]}
                          </td>
                          <td className="py-3">
                            <span
                              className={`rounded-full px-2.5 py-0.5 font-semibold ${
                                inv.whatsapp_status === "sent"
                                  ? "bg-emerald-50 text-emerald-700"
                                  : inv.whatsapp_status === "sandbox_logged"
                                    ? "bg-indigo-50 text-indigo-700"
                                    : inv.whatsapp_status === "failed"
                                      ? "bg-rose-50 text-rose-700"
                                      : "bg-amber-50 text-amber-700"
                              }`}
                            >
                              {inv.whatsapp_status}
                            </span>
                          </td>
                          <td className="py-3">
                            {inv.responded_at ? (
                              <span className="font-semibold text-emerald-700">
                                تم التقييم
                              </span>
                            ) : (
                              <span className="text-slate-400">بانتظار الرد</span>
                            )}
                          </td>
                          <td className="py-3">
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void handleCopy(inviteUrl, inv.id)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                              >
                                {copiedId === inv.id ? (
                                  <Check className="h-3 w-3 text-emerald-600" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                                نسخ
                              </button>
                              <a
                                href={inviteUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-teal-700 hover:underline"
                              >
                                فتح
                              </a>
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
    </div>
  );
}
