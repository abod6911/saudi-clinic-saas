"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  BellRing,
  CalendarPlus,
  CheckCircle2,
  Clock,
  Plus,
  Send,
  Settings2,
  Sparkles,
  XCircle,
} from "lucide-react";
import {
  createManualRecallTaskAction,
  createRecallRuleAction,
  seedDefaultRecallRulesAction,
  toggleRecallRuleAction,
  updateRecallTaskStatusAction,
} from "@/app/clinic/[slug]/modules/auto_recall/actions";
import {
  DEFAULT_RECALL_RULE_PRESETS,
  isRecallTaskDue,
  RECALL_STATUS_META,
  RECALL_TYPE_LABELS_AR,
} from "@/lib/recall/logic";
import type {
  ClinicRecallRuleRow,
  DoctorRow,
  PatientRow,
  RecallTaskWithRelations,
  RecallType,
} from "@/types/database";

interface AutoRecallModuleClientProps {
  clinicId: string;
  clinicSlug: string;
  clinicName: string;
  querySuffix: string;
  isOwner: boolean;
  isWhatsAppCloudMode: boolean;
  rules: ClinicRecallRuleRow[];
  tasks: RecallTaskWithRelations[];
  doctors: DoctorRow[];
  recentPatients: PatientRow[];
}

type RecallTab = "queue" | "manual" | "rules";
type TaskFilter =
  | "all"
  | "due"
  | "upcoming"
  | "sent"
  | "booked_followup"
  | "dismissed";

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

export function AutoRecallModuleClient({
  clinicId,
  clinicSlug,
  clinicName,
  querySuffix,
  isOwner,
  isWhatsAppCloudMode,
  rules,
  tasks,
  doctors,
  recentPatients,
}: AutoRecallModuleClientProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [activeTab, setActiveTab] = useState<RecallTab>("queue");
  const [taskFilter, setTaskFilter] = useState<TaskFilter>("all");
  const [isDispatching, setIsDispatching] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Manual recall form state
  const [manualPatientId, setManualPatientId] = useState<string>(
    recentPatients[0]?.id ?? ""
  );
  const [manualDoctorId, setManualDoctorId] = useState<string>("");
  const [manualType, setManualType] = useState<RecallType>("post_visit_checkin");
  const [manualDelayDays, setManualDelayDays] = useState<number>(3);
  const [manualMessage, setManualMessage] = useState<string>(
    DEFAULT_RECALL_RULE_PRESETS[0]?.messageTemplateAr ?? ""
  );

  // New rule form state (owner-only)
  const [ruleNameAr, setRuleNameAr] = useState<string>("");
  const [ruleType, setRuleType] = useState<RecallType>("post_visit_checkin");
  const [ruleDelayDays, setRuleDelayDays] = useState<number>(14);
  const [ruleTemplateAr, setRuleTemplateAr] = useState<string>(
    "مرحباً {{patient_name}}، حان موعد متابعتك الدورية في {{clinic_name}} مع {{doctor_name}}. يسعدنا حجز موعدك القادم."
  );

  const metrics = useMemo(() => {
    const now = new Date();
    let dueCount = 0;
    let upcomingCount = 0;
    let sentCount = 0;
    let bookedCount = 0;

    for (const t of tasks) {
      if (t.status === "pending") {
        if (isRecallTaskDue(t.due_at, now)) dueCount += 1;
        else upcomingCount += 1;
      } else if (t.status === "sent" || t.status === "sandbox_logged") {
        sentCount += 1;
      } else if (t.status === "booked_followup") {
        bookedCount += 1;
      }
    }

    return { dueCount, upcomingCount, sentCount, bookedCount };
  }, [tasks]);

  const filteredTasks = useMemo(() => {
    const now = new Date();
    return tasks.filter((t) => {
      if (taskFilter === "all") return true;
      if (taskFilter === "due") {
        return t.status === "pending" && isRecallTaskDue(t.due_at, now);
      }
      if (taskFilter === "upcoming") {
        return t.status === "pending" && !isRecallTaskDue(t.due_at, now);
      }
      if (taskFilter === "sent") {
        return t.status === "sent" || t.status === "sandbox_logged";
      }
      return t.status === taskFilter;
    });
  }, [tasks, taskFilter]);

  async function handleDispatch(includeFutureForTesting: boolean) {
    setFeedback(null);
    setIsDispatching(true);
    try {
      const response = await fetch(
        `/api/clinics/${encodeURIComponent(clinicSlug)}/modules/auto_recall/dispatch`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ includeFutureForTesting }),
        }
      );
      const data = (await response.json()) as {
        ok?: boolean;
        messageAr?: string;
        message?: string;
      };
      if (!response.ok || !data.ok) {
        setFeedback({
          type: "error",
          text: data.message ?? "تعذّر إرسال رسائل الاستدعاء التلقائي.",
        });
      } else {
        setFeedback({
          type: "success",
          text: data.messageAr ?? "تم إرسال رسائل الاستدعاء بنجاح.",
        });
        router.refresh();
      }
    } catch {
      setFeedback({
        type: "error",
        text: "حدث خطأ في الاتصال بالخادم أثناء إرسال التذكيرات.",
      });
    } finally {
      setIsDispatching(false);
    }
  }

  function handleUpdateTaskStatus(
    taskId: string,
    status: "booked_followup" | "dismissed"
  ) {
    setFeedback(null);
    startTransition(async () => {
      const res = await updateRecallTaskStatusAction({
        clinicId,
        taskId,
        status,
      });
      setFeedback({
        type: res.ok ? "success" : "error",
        text: res.messageAr,
      });
      if (res.ok) router.refresh();
    });
  }

  function handleSeedDefaults() {
    setFeedback(null);
    startTransition(async () => {
      const res = await seedDefaultRecallRulesAction(clinicId);
      setFeedback({
        type: res.ok ? "success" : "error",
        text: res.messageAr,
      });
      if (res.ok) router.refresh();
    });
  }

  function handleToggleRule(ruleId: string, nextActive: boolean) {
    setFeedback(null);
    startTransition(async () => {
      const res = await toggleRecallRuleAction({
        clinicId,
        ruleId,
        isActive: nextActive,
      });
      setFeedback({
        type: res.ok ? "success" : "error",
        text: res.messageAr,
      });
      if (res.ok) router.refresh();
    });
  }

  function handleCreateRule(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    startTransition(async () => {
      const res = await createRecallRuleAction({
        clinicId,
        nameAr: ruleNameAr,
        recallType: ruleType,
        delayDays: ruleDelayDays,
        messageTemplateAr: ruleTemplateAr,
      });
      setFeedback({
        type: res.ok ? "success" : "error",
        text: res.messageAr,
      });
      if (res.ok) {
        setRuleNameAr("");
        router.refresh();
      }
    });
  }

  function handleCreateManualTask(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    startTransition(async () => {
      const res = await createManualRecallTaskAction({
        clinicId,
        patientId: manualPatientId,
        doctorId: manualDoctorId || null,
        recallType: manualType,
        delayDays: manualDelayDays,
        messageBody: manualMessage,
      });
      setFeedback({
        type: res.ok ? "success" : "error",
        text: res.messageAr,
      });
      if (res.ok) {
        setActiveTab("queue");
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-6">
      {/* Header & Dispatch Actions */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-teal-700 ring-1 ring-teal-200">
              <BellRing className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-bold text-slate-900">
                  استدعاء المرضى التلقائي (Auto Recall)
                </h2>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${
                    isWhatsAppCloudMode
                      ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                      : "bg-indigo-50 text-indigo-700 ring-indigo-200"
                  }`}
                >
                  {isWhatsAppCloudMode
                    ? "WhatsApp Cloud API متصل"
                    : "وضع Sandbox التجريبي"}
                </span>
              </div>
              <p className="mt-1 text-sm text-slate-600">
                جدولة وإرسال رسائل المتابعة الدورية (اطمئنان بعد 3 أيام، رتوش الليزر 14 يوماً، التنظيف 3 أشهر، المتابعة 6 أشهر) تلقائياً لمرضى {clinicName}.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isDispatching || isPending}
              onClick={() => void handleDispatch(false)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-800 disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
              {isDispatching ? "جارٍ الإرسال..." : "إرسال التذكيرات المستحقة الآن"}
            </button>

            <button
              type="button"
              disabled={isDispatching || isPending}
              onClick={() => void handleDispatch(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4 text-indigo-600" />
              تجربة إرسال المهام القادمة
            </button>
          </div>
        </div>

        {/* KPI Cards */}
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
            <p className="text-xs font-semibold text-amber-800">مستحقة للإرسال الآن</p>
            <p className="mt-1 text-2xl font-extrabold text-amber-900">
              {metrics.dueCount}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-semibold text-slate-600">مجدولة قادمة</p>
            <p className="mt-1 text-2xl font-extrabold text-slate-900">
              {metrics.upcomingCount}
            </p>
          </div>
          <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-4">
            <p className="text-xs font-semibold text-sky-800">رسائل تم إرسالها</p>
            <p className="mt-1 text-2xl font-extrabold text-sky-900">
              {metrics.sentCount}
            </p>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
            <p className="text-xs font-semibold text-emerald-800">مراجعات تم حجزها</p>
            <p className="mt-1 text-2xl font-extrabold text-emerald-900">
              {metrics.bookedCount}
            </p>
          </div>
        </div>
      </section>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm font-medium ${
            feedback.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        <button
          type="button"
          onClick={() => setActiveTab("queue")}
          className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold transition ${
            activeTab === "queue"
              ? "bg-teal-700 text-white"
              : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
          }`}
        >
          <Clock className="h-4 w-4" />
          طابور الاستدعاء ({tasks.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("manual")}
          className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold transition ${
            activeTab === "manual"
              ? "bg-teal-700 text-white"
              : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
          }`}
        >
          <Plus className="h-4 w-4" />
          جدولة استدعاء يدوي
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("rules")}
          className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold transition ${
            activeTab === "rules"
              ? "bg-teal-700 text-white"
              : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
          }`}
        >
          <Settings2 className="h-4 w-4" />
          قواعد الاستدعاء التلقائي ({rules.length})
        </button>
      </div>

      {/* Tab 1: Recall Queue */}
      {activeTab === "queue" && (
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-base font-bold text-slate-900">
              قائمة مهام المتابعة والاستدعاء
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { key: "all", label: "الكل" },
                  { key: "due", label: "مستحق الآن" },
                  { key: "upcoming", label: "قادم" },
                  { key: "sent", label: "مرسل" },
                  { key: "booked_followup", label: "تم الحجز" },
                  { key: "dismissed", label: "مستبعد" },
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setTaskFilter(item.key)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    taskFilter === item.key
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {filteredTasks.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
              <p className="text-sm font-semibold text-slate-700">
                لا توجد مهام استدعاء مطابقة للفلتر الحالي.
              </p>
              <p className="mt-1 text-xs text-slate-500">
                تُنشأ مهام الاستدعاء تلقائياً عند إتمام المواعيد أو سداد الفواتير، أو يمكنك جدولتها يدوياً.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredTasks.map((task) => {
                const statusMeta = RECALL_STATUS_META[task.status];
                const isDueNow =
                  task.status === "pending" && isRecallTaskDue(task.due_at);
                const canMutate =
                  task.status !== "booked_followup" &&
                  task.status !== "dismissed";

                return (
                  <div
                    key={task.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 transition hover:border-teal-200"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-900">
                            {task.patient.full_name}
                          </span>
                          <span className="ltr-field rounded bg-white px-2 py-0.5 font-mono text-xs text-slate-600 ring-1 ring-slate-200">
                            {task.patient.phone}
                          </span>
                          <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-xs font-semibold text-teal-800 ring-1 ring-teal-200">
                            {RECALL_TYPE_LABELS_AR[task.recall_type]}
                          </span>
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${statusMeta.badgeClass}`}
                          >
                            {statusMeta.labelAr}
                          </span>
                          {isDueNow && (
                            <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-bold text-rose-800">
                              مستحق الآن
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500">
                          موعد الاستحقاق: {formatShortDateAr(task.due_at)}
                          {task.doctor ? ` • د. ${task.doctor.full_name}` : ""}
                          {task.sent_at
                            ? ` • أُرسل في: ${formatShortDateAr(task.sent_at)}`
                            : ""}
                        </p>
                      </div>

                      {canMutate && (
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/clinic/${clinicSlug}/modules/appointments_whatsapp${querySuffix}${querySuffix ? "&" : "?"}bookPatientId=${task.patient_id}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100"
                          >
                            <CalendarPlus className="h-3.5 w-3.5" />
                            حجز موعد
                          </Link>
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() =>
                              handleUpdateTaskStatus(task.id, "booked_followup")
                            }
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            تأكيد حجز مراجعة
                          </button>
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() =>
                              handleUpdateTaskStatus(task.id, "dismissed")
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            تجاهل
                          </button>
                        </div>
                      )}
                    </div>

                    <p className="mt-3 rounded-lg border border-slate-200/80 bg-white px-3 py-2 text-xs leading-relaxed text-slate-700">
                      {task.message_body}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Tab 2: Manual Quick Recall */}
      {activeTab === "manual" && (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <h3 className="text-base font-bold text-slate-900">
            جدولة رسالة متابعة يدوية لمريض
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            يمكنك استخدام المتغيرات{" "}
            <code className="ltr-field rounded bg-slate-100 px-1 py-0.5 text-[11px]">
              {"{{patient_name}}"}
            </code>{" "}
            و{" "}
            <code className="ltr-field rounded bg-slate-100 px-1 py-0.5 text-[11px]">
              {"{{clinic_name}}"}
            </code>{" "}
            و{" "}
            <code className="ltr-field rounded bg-slate-100 px-1 py-0.5 text-[11px]">
              {"{{doctor_name}}"}
            </code>
            .
          </p>

          <form onSubmit={handleCreateManualTask} className="mt-5 space-y-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  المريض *
                </label>
                <select
                  required
                  value={manualPatientId}
                  onChange={(e) => setManualPatientId(e.target.value)}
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
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  الطبيب (اختياري)
                </label>
                <select
                  value={manualDoctorId}
                  onChange={(e) => setManualDoctorId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                >
                  <option value="">بدون طبيب محدد</option>
                  {doctors.map((d) => (
                    <option key={d.id} value={d.id}>
                      د. {d.full_name} — {d.specialty}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  نوع المتابعة
                </label>
                <select
                  value={manualType}
                  onChange={(e) => setManualType(e.target.value as RecallType)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                >
                  {(Object.keys(RECALL_TYPE_LABELS_AR) as RecallType[]).map(
                    (key) => (
                      <option key={key} value={key}>
                        {RECALL_TYPE_LABELS_AR[key]}
                      </option>
                    )
                  )}
                </select>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  الإرسال بعد (عدد الأيام)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={730}
                    required
                    value={manualDelayDays}
                    onChange={(e) =>
                      setManualDelayDays(Math.max(1, Number(e.target.value) || 1))
                    }
                    className="ltr-field w-28 rounded-xl border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                  {[3, 14, 90, 180].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setManualDelayDays(d)}
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                        manualDelayDays === d
                          ? "bg-teal-700 text-white"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      }`}
                    >
                      {d} يوم
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                نص رسالة الواتساب *
              </label>
              <textarea
                rows={4}
                required
                minLength={5}
                maxLength={1000}
                value={manualMessage}
                onChange={(e) => setManualMessage(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={isPending || !manualPatientId}
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-800 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              حفظ وجدولة مهمة المتابعة
            </button>
          </form>
        </section>
      )}

      {/* Tab 3: Recall Rules Configurator */}
      {activeTab === "rules" && (
        <section className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                قواعد الاستدعاء التلقائي بعد إتمام الزيارات
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                عند إتمام أي موعد أو سداد فاتورة، يولّد النظام تلقائياً مهام متابعة وفق القواعد المفعّلة أدناه.
              </p>
            </div>

            {isOwner && (
              <button
                type="button"
                disabled={isPending}
                onClick={handleSeedDefaults}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
              >
                <Sparkles className="h-4 w-4 text-amber-300" />
                إضافة القواعد الافتراضية (3 / 14 / 90 / 180 يوم)
              </button>
            )}
          </div>

          {rules.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-600">
              لا توجد قواعد استدعاء مضافة بعد. اضغط على زر إضافة القواعد الافتراضية للبدء فوراً.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {rules.map((rule) => (
                <div
                  key={rule.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-bold text-slate-900">{rule.name_ar}</p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {RECALL_TYPE_LABELS_AR[rule.recall_type]} • بعد{" "}
                        <strong className="text-slate-800">
                          {rule.delay_days}
                        </strong>{" "}
                        يوم
                      </p>
                    </div>
                    {isOwner ? (
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => handleToggleRule(rule.id, !rule.is_active)}
                        className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                          rule.is_active
                            ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-200"
                            : "bg-slate-200 text-slate-600 hover:bg-slate-300"
                        }`}
                      >
                        {rule.is_active ? "مفعّلة" : "متوقفة"}
                      </button>
                    ) : (
                      <span
                        className={`rounded-full px-3 py-1 text-xs font-semibold ${
                          rule.is_active
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-slate-200 text-slate-600"
                        }`}
                      >
                        {rule.is_active ? "مفعّلة" : "متوقفة"}
                      </span>
                    )}
                  </div>
                  <p className="mt-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs leading-relaxed text-slate-700">
                    {rule.message_template_ar}
                  </p>
                </div>
              ))}
            </div>
          )}

          {isOwner ? (
            <form
              onSubmit={handleCreateRule}
              className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/60 p-5"
            >
              <h4 className="text-sm font-bold text-slate-900">
                إنشاء قاعدة استدعاء مخصصة جديدة
              </h4>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    اسم القاعدة *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    placeholder="مثال: متابعة تقويم الأسنان (30 يوماً)"
                    value={ruleNameAr}
                    onChange={(e) => setRuleNameAr(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    النوع
                  </label>
                  <select
                    value={ruleType}
                    onChange={(e) => setRuleType(e.target.value as RecallType)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  >
                    {(Object.keys(RECALL_TYPE_LABELS_AR) as RecallType[]).map(
                      (key) => (
                        <option key={key} value={key}>
                          {RECALL_TYPE_LABELS_AR[key]}
                        </option>
                      )
                    )}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    التأخير بالأيام (1 – 730)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={730}
                    required
                    value={ruleDelayDays}
                    onChange={(e) =>
                      setRuleDelayDays(Math.max(1, Number(e.target.value) || 1))
                    }
                    className="ltr-field w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  قالب الرسالة (يدعم {"{{patient_name}}"} و {"{{clinic_name}}"} و{" "}
                  {"{{doctor_name}}"})
                </label>
                <textarea
                  rows={3}
                  required
                  minLength={5}
                  maxLength={1000}
                  value={ruleTemplateAr}
                  onChange={(e) => setRuleTemplateAr(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={isPending}
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-teal-800 disabled:opacity-50"
              >
                <Plus className="h-4 w-4" />
                حفظ القاعدة التلقائية
              </button>
            </form>
          ) : (
            <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
              ملاحظة: إضافة أو تعديل قواعد الاستدعاء التلقائي متاح لمالك العيادة فقط.
            </p>
          )}
        </section>
      )}
    </div>
  );
}
