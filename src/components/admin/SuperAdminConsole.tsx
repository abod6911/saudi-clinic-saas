"use client";

import { useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  Building2,
  CheckCircle2,
  ExternalLink,
  History,
  KeyRound,
  Layers,
  Loader2,
  LogOut,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sliders,
  XCircle,
} from "lucide-react";
import {
  clearClinicOverrideAction,
  createClinicAction,
  switchClinicPlanAction,
  toggleClinicModuleAction,
  updateClinicStatusAction,
} from "@/app/admin/actions";
import { ModuleIcon } from "@/components/modules/ModuleIcon";
import { IdleSessionLock } from "@/components/security/IdleSessionLock";
import {
  MODULE_LIST,
  MODULE_REGISTRY,
  PLAN_META,
  SPECIALTY_META,
  STATUS_META,
} from "@/lib/modules/registry";
import { resolveModuleStates } from "@/lib/modules/pure-resolver";
import { ROLE_LABELS_AR } from "@/lib/security/rbac";
import { createClinicSchema } from "@/lib/validation/schemas";
import type {
  AuditLogRow,
  ClinicSpecialty,
  ClinicStatus,
  ClinicWithPlan,
  ModuleKey,
  PlanCode,
  PlanRow,
} from "@/types/database";

interface SuperAdminConsoleProps {
  adminEmail: string;
  plans: PlanRow[];
  clinics: ClinicWithPlan[];
  auditLogs: AuditLogRow[];
}

const ACTION_LABELS_AR: Readonly<Record<string, string>> = {
  "clinic.created": "إنشاء عيادة جديدة",
  "clinic.plan_changed": "تغيير باقة العيادة",
  "clinic.module_override_updated": "تعديل تخصيص موديول",
  "clinic.module_override_cleared": "استعادة افتراضي الباقة",
  "clinic.status_changed": "تحديث حالة العيادة",
};

function slugifySuggestion(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 64);
}

export function SuperAdminConsole({
  adminEmail,
  plans,
  clinics,
  auditLogs,
}: SuperAdminConsoleProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [selectedClinicId, setSelectedClinicId] = useState<string>(
    clinics[0]?.id ?? ""
  );
  const [activeTab, setActiveTab] = useState<"configurator" | "audit">(
    "configurator"
  );
  const [resetOverridesOnPlanSwitch, setResetOverridesOnPlanSwitch] =
    useState(false);

  // Create clinic form state
  const [showCreateForm, setShowCreateForm] = useState(clinics.length === 0);
  const [clinicName, setClinicName] = useState("");
  const [clinicSlug, setClinicSlug] = useState("");
  const [clinicSpecialty, setClinicSpecialty] =
    useState<ClinicSpecialty>("dental");
  const [clinicPlanCode, setClinicPlanCode] = useState<PlanCode>("starter");
  const [clinicStatus, setClinicStatus] = useState<ClinicStatus>("active");
  const [formFieldErrors, setFormFieldErrors] = useState<
    Record<string, string[] | undefined>
  >({});

  // Feedback toast state
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const selectedClinic =
    clinics.find((c) => c.id === selectedClinicId) ?? clinics[0] ?? null;

  const clinicMap = new Map(clinics.map((c) => [c.id, c]));

  const totalOverrides = clinics.reduce(
    (sum, c) => sum + c.overrides.length,
    0
  );
  const activeClinicsCount = clinics.filter((c) => c.status === "active").length;

  function showToast(type: "success" | "error", text: string) {
    setFeedback({ type, text });
  }

  function handleCreateClinic(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFeedback(null);
    setFormFieldErrors({});

    const parsed = createClinicSchema.safeParse({
      name: clinicName,
      slug: clinicSlug,
      specialty: clinicSpecialty,
      planCode: clinicPlanCode,
      status: clinicStatus,
    });

    if (!parsed.success) {
      setFormFieldErrors(parsed.error.flatten().fieldErrors);
      return;
    }

    setBusyKey("create-clinic");
    startTransition(async () => {
      const res = await createClinicAction(parsed.data);
      setBusyKey(null);
      if (!res.ok) {
        if (res.fieldErrors) setFormFieldErrors(res.fieldErrors);
        showToast("error", res.messageAr);
        return;
      }
      showToast("success", res.messageAr);
      setClinicName("");
      setClinicSlug("");
      setShowCreateForm(false);
      if (res.data?.id) {
        setSelectedClinicId(res.data.id);
      }
      router.refresh();
    });
  }

  function handlePlanSwitch(clinicId: string, planCode: PlanCode) {
    setFeedback(null);
    setBusyKey(`plan:${planCode}`);
    startTransition(async () => {
      const res = await switchClinicPlanAction({
        clinicId,
        planCode,
        resetOverrides: resetOverridesOnPlanSwitch,
      });
      setBusyKey(null);
      showToast(res.ok ? "success" : "error", res.messageAr);
      if (res.ok) router.refresh();
    });
  }

  function handleToggleModule(
    clinicId: string,
    moduleKey: ModuleKey,
    nextEnabled: boolean
  ) {
    setFeedback(null);
    setBusyKey(`module:${moduleKey}`);
    startTransition(async () => {
      const res = await toggleClinicModuleAction({
        clinicId,
        moduleKey,
        isEnabled: nextEnabled,
      });
      setBusyKey(null);
      showToast(res.ok ? "success" : "error", res.messageAr);
      if (res.ok) router.refresh();
    });
  }

  function handleClearOverride(clinicId: string, moduleKey: ModuleKey) {
    setFeedback(null);
    setBusyKey(`clear:${moduleKey}`);
    startTransition(async () => {
      const res = await clearClinicOverrideAction({ clinicId, moduleKey });
      setBusyKey(null);
      showToast(res.ok ? "success" : "error", res.messageAr);
      if (res.ok) router.refresh();
    });
  }

  function handleStatusChange(clinicId: string, status: ClinicStatus) {
    setFeedback(null);
    setBusyKey(`status:${status}`);
    startTransition(async () => {
      const res = await updateClinicStatusAction({ clinicId, status });
      setBusyKey(null);
      showToast(res.ok ? "success" : "error", res.messageAr);
      if (res.ok) router.refresh();
    });
  }

  const resolvedStates = selectedClinic
    ? resolveModuleStates(
        selectedClinic.plan.default_modules,
        selectedClinic.overrides
      )
    : [];

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-700 text-white shadow-sm">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-slate-900 sm:text-lg">
                لوحة تحكم مدير المنصة (Super Admin)
              </h1>
              <p className="text-xs text-slate-500">
                إدارة العيادات • محرك الباقات والموديولات المعياري • سجل التدقيق
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span className="ltr-field hidden rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-700 sm:inline-block">
              {adminEmail}
            </span>
            <Link
              href="/security/mfa"
              className="inline-flex items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50/70 px-3 py-2 text-xs font-semibold text-teal-900 transition hover:bg-teal-100"
            >
              <KeyRound className="h-3.5 w-3.5" />
              الأمان و 2FA
            </Link>
            <IdleSessionLock
              userEmail={adminEmail}
              clinicId={null}
              idleTimeoutMinutes={10}
              variant="header"
            />
            <form action="/auth/signout" method="post">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                <LogOut className="h-4 w-4" />
                تسجيل الخروج
              </button>
            </form>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        {/* Feedback Toast */}
        {feedback && (
          <div
            role="status"
            className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-medium ${
              feedback.type === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-rose-200 bg-rose-50 text-rose-900"
            }`}
          >
            <div className="flex items-center gap-2.5">
              {feedback.type === "success" ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              ) : (
                <XCircle className="h-4 w-4 shrink-0 text-rose-600" />
              )}
              <span>{feedback.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-xs font-semibold opacity-70 hover:opacity-100"
            >
              إغلاق
            </button>
          </div>
        )}

        {/* KPI Summary Cards */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">
                إجمالي العيادات المسجلة
              </span>
              <Building2 className="h-5 w-5 text-teal-700" />
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900">
              {clinics.length}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {activeClinicsCount} عيادة نشطة حالياً
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">
                الباقات التجارية المعتمدة
              </span>
              <Layers className="h-5 w-5 text-sky-700" />
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900">
              {plans.length}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Starter • Growth • Pro • Custom
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">
                التخصيصات الفردية النشطة
              </span>
              <Sliders className="h-5 w-5 text-indigo-700" />
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900">
              {totalOverrides}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              تجاوزات مباشرة على مستوى الموديول
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">
                أحداث سجل التدقيق
              </span>
              <Activity className="h-5 w-5 text-emerald-700" />
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900">
              {auditLogs.length}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              سجل غير قابل للتعديل أو الحذف
            </p>
          </div>
        </section>

        {/* Action Bar + Tab Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-xs">
            <button
              type="button"
              onClick={() => setActiveTab("configurator")}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition ${
                activeTab === "configurator"
                  ? "bg-teal-700 text-white"
                  : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              <Sliders className="h-4 w-4" />
              العيادات وتكوين الباقات
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("audit")}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition ${
                activeTab === "audit"
                  ? "bg-teal-700 text-white"
                  : "text-slate-600 hover:bg-slate-50"
              }`}
            >
              <History className="h-4 w-4" />
              سجل التدقيق ({auditLogs.length})
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowCreateForm((prev) => !prev)}
            className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" />
            {showCreateForm ? "إخفاء نموذج الإنشاء" : "إضافة عيادة جديدة"}
          </button>
        </div>

        {/* Create Clinic Panel */}
        {showCreateForm && (
          <section className="rounded-2xl border border-teal-200 bg-white p-6 shadow-xs">
            <div className="mb-5 border-b border-slate-100 pb-4">
              <h2 className="text-lg font-bold text-slate-900">
                إنشاء عيادة جديدة (Tenant Provisioning)
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                تُعزل بيانات كل عيادة تلقائياً عبر PostgreSQL RLS وتبدأ بإعدادات
                الباقة المختارة مع إمكانية التخصيص الفردي فوراً.
              </p>
            </div>

            <form
              onSubmit={handleCreateClinic}
              className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3"
              noValidate
            >
              <div>
                <label
                  htmlFor="clinic-name"
                  className="mb-1.5 block text-xs font-semibold text-slate-700"
                >
                  اسم العيادة (بالعربية أو الإنجليزية)
                </label>
                <input
                  id="clinic-name"
                  type="text"
                  value={clinicName}
                  onChange={(e) => {
                    const value = e.target.value;
                    setClinicName(value);
                    if (!clinicSlug) {
                      const suggested = slugifySuggestion(value);
                      if (suggested) setClinicSlug(suggested);
                    }
                  }}
                  placeholder="مثال: عيادات ابتسامة الرياض"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20 focus:outline-none"
                />
                {formFieldErrors.name?.[0] && (
                  <p className="mt-1 text-xs text-rose-600">
                    {formFieldErrors.name[0]}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="clinic-slug"
                  className="mb-1.5 block text-xs font-semibold text-slate-700"
                >
                  المعرّف المختصر للرابط (Slug)
                </label>
                <input
                  id="clinic-slug"
                  type="text"
                  dir="ltr"
                  value={clinicSlug}
                  onChange={(e) => setClinicSlug(e.target.value.toLowerCase())}
                  placeholder="riyadh-smile-dental"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-left text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20 focus:outline-none"
                />
                {formFieldErrors.slug?.[0] && (
                  <p className="mt-1 text-xs text-rose-600">
                    {formFieldErrors.slug[0]}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="clinic-specialty"
                  className="mb-1.5 block text-xs font-semibold text-slate-700"
                >
                  التخصص الطبي
                </label>
                <select
                  id="clinic-specialty"
                  value={clinicSpecialty}
                  onChange={(e) =>
                    setClinicSpecialty(e.target.value as ClinicSpecialty)
                  }
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20 focus:outline-none"
                >
                  {(
                    Object.keys(SPECIALTY_META) as Array<
                      keyof typeof SPECIALTY_META
                    >
                  ).map((spec) => (
                    <option key={spec} value={spec}>
                      {SPECIALTY_META[spec].labelAr}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="clinic-plan"
                  className="mb-1.5 block text-xs font-semibold text-slate-700"
                >
                  الباقة الابتدائية
                </label>
                <select
                  id="clinic-plan"
                  value={clinicPlanCode}
                  onChange={(e) =>
                    setClinicPlanCode(e.target.value as PlanCode)
                  }
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20 focus:outline-none"
                >
                  {plans.map((p) => (
                    <option key={p.id} value={p.code}>
                      {p.name_ar} ({p.name_en}) —{" "}
                      {p.monthly_price_sar > 0
                        ? `${p.monthly_price_sar} ر.س/شهر`
                        : "تسعير مخصص"}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="clinic-status"
                  className="mb-1.5 block text-xs font-semibold text-slate-700"
                >
                  الحالة الأولية
                </label>
                <select
                  id="clinic-status"
                  value={clinicStatus}
                  onChange={(e) =>
                    setClinicStatus(e.target.value as ClinicStatus)
                  }
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20 focus:outline-none"
                >
                  <option value="active">نشطة (Active)</option>
                  <option value="trial">تجريبية (Trial)</option>
                  <option value="suspended">موقوفة (Suspended)</option>
                </select>
              </div>

              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={isPending && busyKey === "create-clinic"}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-800 disabled:opacity-60"
                >
                  {isPending && busyKey === "create-clinic" ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      جارٍ الإنشاء...
                    </>
                  ) : (
                    <>
                      <Plus className="h-4 w-4" />
                      اعتماد وإنشاء العيادة
                    </>
                  )}
                </button>
              </div>
            </form>
          </section>
        )}

        {activeTab === "configurator" ? (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Clinic Directory Column */}
            <aside className="space-y-3 lg:col-span-4">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                <h2 className="mb-3 text-sm font-bold text-slate-900">
                  دليل العيادات ({clinics.length})
                </h2>

                {clinics.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-500">
                    لا توجد عيادات مسجلة بعد. استخدم نموذج «إضافة عيادة جديدة»
                    أعلاه لبدء التشغيل.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {clinics.map((clinic) => {
                      const isSelected = selectedClinic?.id === clinic.id;
                      const enabledCount = resolveModuleStates(
                        clinic.plan.default_modules,
                        clinic.overrides
                      ).filter((s) => s.effectiveEnabled).length;

                      return (
                        <li key={clinic.id}>
                          <button
                            type="button"
                            onClick={() => setSelectedClinicId(clinic.id)}
                            className={`w-full rounded-xl border p-3.5 text-start transition ${
                              isSelected
                                ? "border-teal-600 bg-teal-50/60 ring-1 ring-teal-600/30"
                                : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="truncate text-sm font-bold text-slate-900">
                                  {clinic.name}
                                </p>
                                <p className="ltr-field mt-0.5 truncate text-xs text-slate-500">
                                  /clinic/{clinic.slug}
                                </p>
                              </div>
                              <span
                                className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                  STATUS_META[clinic.status].badgeClass
                                }`}
                              >
                                {STATUS_META[clinic.status].labelAr}
                              </span>
                            </div>

                            <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px]">
                              <span
                                className={`rounded-md px-2 py-0.5 font-semibold ${
                                  PLAN_META[clinic.plan.code].accentClass
                                }`}
                              >
                                {clinic.plan.name_ar}
                              </span>
                              <span className="rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                                {enabledCount} / 6 موديولات
                              </span>
                              {clinic.overrides.length > 0 && (
                                <span className="rounded-md bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700">
                                  {clinic.overrides.length} تخصيص
                                </span>
                              )}
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </aside>

            {/* Live Package & 6-Module Configurator Column */}
            <section className="space-y-5 lg:col-span-8">
              {!selectedClinic ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 shadow-xs">
                  اختر عيادة من الدليل لتكوين باقتها والموديولات المفعّلة لها.
                </div>
              ) : (
                <>
                  {/* Selected Clinic Header & Preview Launcher */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <div className="flex flex-wrap items-center gap-2.5">
                          <h2 className="text-xl font-bold text-slate-900">
                            {selectedClinic.name}
                          </h2>
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                              STATUS_META[selectedClinic.status].badgeClass
                            }`}
                          >
                            {STATUS_META[selectedClinic.status].labelAr}
                          </span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-slate-600">
                          <span>
                            التخصص:{" "}
                            <strong className="text-slate-900">
                              {SPECIALTY_META[selectedClinic.specialty].labelAr}
                            </strong>
                          </span>
                          <span>•</span>
                          <span className="ltr-field font-mono text-slate-700">
                            {selectedClinic.slug}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        <select
                          aria-label="تحديث حالة العيادة"
                          value={selectedClinic.status}
                          disabled={isPending}
                          onChange={(e) =>
                            handleStatusChange(
                              selectedClinic.id,
                              e.target.value as ClinicStatus
                            )
                          }
                          className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 focus:border-teal-600 focus:outline-none"
                        >
                          <option value="active">الحالة: نشطة</option>
                          <option value="trial">الحالة: تجريبية</option>
                          <option value="suspended">الحالة: موقوفة</option>
                        </select>

                        <Link
                          href={`/admin/preview/${selectedClinic.slug}`}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          معاينة مساحة العيادة (Role Preview)
                        </Link>
                      </div>
                    </div>

                    {/* Package Preset Selector */}
                    <div className="mt-6 border-t border-slate-100 pt-5">
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-bold text-slate-900">
                            الباقة الأساسية للعيادة (Preset Package)
                          </h3>
                          <p className="text-xs text-slate-500">
                            تغيير الباقة يُحفظ فوراً في جدول{" "}
                            <code className="ltr-field">clinics</code> ويوثّق في{" "}
                            <code className="ltr-field">audit_logs</code>.
                          </p>
                        </div>
                        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                          <input
                            type="checkbox"
                            checked={resetOverridesOnPlanSwitch}
                            onChange={(e) =>
                              setResetOverridesOnPlanSwitch(e.target.checked)
                            }
                            className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                          />
                          مسح التخصيصات الفردية عند التبديل
                        </label>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        {plans.map((plan) => {
                          const isCurrent = selectedClinic.plan_id === plan.id;
                          const isBusy =
                            isPending && busyKey === `plan:${plan.code}`;
                          const enabledDefaults = Object.values(
                            plan.default_modules
                          ).filter(Boolean).length;

                          return (
                            <button
                              key={plan.id}
                              type="button"
                              disabled={isPending || isCurrent}
                              onClick={() =>
                                handlePlanSwitch(selectedClinic.id, plan.code)
                              }
                              className={`flex flex-col items-start rounded-xl border p-3.5 text-start transition ${
                                isCurrent
                                  ? "border-teal-600 bg-teal-50/70 ring-1 ring-teal-600"
                                  : "border-slate-200 bg-white hover:border-teal-400 hover:bg-slate-50"
                              } disabled:cursor-default`}
                            >
                              <div className="flex w-full items-center justify-between">
                                <span className="text-sm font-bold text-slate-900">
                                  {plan.name_ar}
                                </span>
                                {isBusy ? (
                                  <Loader2 className="h-4 w-4 animate-spin text-teal-700" />
                                ) : isCurrent ? (
                                  <CheckCircle2 className="h-4 w-4 text-teal-700" />
                                ) : null}
                              </div>
                              <span className="ltr-field mt-0.5 text-[11px] font-medium text-slate-500">
                                {plan.name_en}
                              </span>
                              <div className="mt-2.5 flex w-full items-center justify-between text-xs">
                                <span className="font-bold text-teal-800">
                                  {plan.monthly_price_sar > 0
                                    ? `${plan.monthly_price_sar} ر.س`
                                    : "مخصص"}
                                </span>
                                <span className="text-[11px] text-slate-500">
                                  {enabledDefaults} موديول افتراضي
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* 6 Granular Feature Override Toggles */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
                    <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-base font-bold text-slate-900">
                          مصفوفة الموديولات الستة (Live Feature Overrides)
                        </h3>
                        <p className="mt-0.5 text-xs text-slate-600">
                          قاعدة الحسم الحتمية:{" "}
                          <code className="ltr-field rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-800">
                            COALESCE(override, plan_default, false)
                          </code>
                          . كل تبديل ينعكس فوراً في الواجهة والراوتر والـ API.
                        </p>
                      </div>
                    </div>

                    <div className="divide-y divide-slate-100">
                      {resolvedStates.map((state) => {
                        const mod = MODULE_REGISTRY[state.key];
                        const isToggling =
                          isPending && busyKey === `module:${state.key}`;
                        const isClearing =
                          isPending && busyKey === `clear:${state.key}`;

                        return (
                          <div
                            key={state.key}
                            className="flex flex-col justify-between gap-4 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center"
                          >
                            <div className="flex items-start gap-3.5">
                              <div
                                className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                                  state.effectiveEnabled
                                    ? "bg-teal-50 text-teal-700 ring-1 ring-teal-200"
                                    : "bg-slate-100 text-slate-400"
                                }`}
                              >
                                <ModuleIcon
                                  name={mod.icon}
                                  className="h-5 w-5"
                                />
                              </div>

                              <div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <h4 className="text-sm font-bold text-slate-900">
                                    {mod.nameAr}
                                  </h4>
                                  <span className="ltr-field rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600">
                                    {mod.key}
                                  </span>
                                  {state.source === "override" ? (
                                    <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 ring-1 ring-indigo-200">
                                      تخصيص فردي
                                    </span>
                                  ) : (
                                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                                      من الباقة
                                    </span>
                                  )}
                                </div>

                                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                                  {mod.descriptionAr}
                                </p>

                                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                  <span className="text-[11px] text-slate-400">
                                    الأدوار المصرّحة:
                                  </span>
                                  {mod.allowedRoles.map((r) => (
                                    <span
                                      key={r}
                                      className="rounded bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200"
                                    >
                                      {ROLE_LABELS_AR[r]}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-2.5 self-end sm:self-center">
                              {state.source === "override" && (
                                <button
                                  type="button"
                                  disabled={isPending}
                                  onClick={() =>
                                    handleClearOverride(
                                      selectedClinic.id,
                                      state.key
                                    )
                                  }
                                  title="استعادة القيمة الافتراضية للباقة"
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
                                >
                                  {isClearing ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <RotateCcw className="h-3.5 w-3.5" />
                                  )}
                                  افتراضي
                                </button>
                              )}

                              <button
                                type="button"
                                role="switch"
                                aria-checked={state.effectiveEnabled}
                                aria-label={`تبديل موديول ${mod.nameAr}`}
                                disabled={isPending}
                                onClick={() =>
                                  handleToggleModule(
                                    selectedClinic.id,
                                    state.key,
                                    !state.effectiveEnabled
                                  )
                                }
                                className={`inline-flex min-w-[96px] items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition disabled:opacity-60 ${
                                  state.effectiveEnabled
                                    ? "bg-teal-700 text-white hover:bg-teal-800"
                                    : "border border-slate-300 bg-slate-100 text-slate-700 hover:bg-slate-200"
                                }`}
                              >
                                {isToggling ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : state.effectiveEnabled ? (
                                  "مفعّل • ON"
                                ) : (
                                  "معطّل • OFF"
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </section>
          </div>
        ) : (
          /* Immutable Audit Log Viewer */
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
            <div className="border-b border-slate-100 px-6 py-4">
              <h2 className="text-base font-bold text-slate-900">
                سجل التدقيق غير القابل للتعديل (Immutable Audit Logs)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                يُوثَّق كل إنشاء عيادة وتغيير باقة وتبديل موديول تلقائياً —
                التحديث والحذف محظوران على مستوى صلاحيات PostgreSQL والـ RLS
                والـ Trigger.
              </p>
            </div>

            {auditLogs.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                لا توجد سجلات تدقيق بعد. قم بإنشاء عيادة أو تعديل موديول لرؤية
                الأحداث هنا.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-start text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <tr>
                      <th className="px-4 py-3 text-start">الوقت</th>
                      <th className="px-4 py-3 text-start">الإجراء</th>
                      <th className="px-4 py-3 text-start">العيادة</th>
                      <th className="px-4 py-3 text-start">الدور المنفّذ</th>
                      <th className="px-4 py-3 text-start">التفاصيل</th>
                      <th className="px-4 py-3 text-start">IP</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {auditLogs.map((log) => {
                      const clinic = log.clinic_id
                        ? clinicMap.get(log.clinic_id)
                        : null;
                      return (
                        <tr key={log.id} className="hover:bg-slate-50/70">
                          <td className="ltr-field whitespace-nowrap px-4 py-3 font-mono text-slate-600">
                            {new Date(log.created_at).toLocaleString("en-GB", {
                              year: "numeric",
                              month: "2-digit",
                              day: "2-digit",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </td>
                          <td className="px-4 py-3">
                            <span className="inline-block rounded-lg bg-teal-50 px-2 py-0.5 font-semibold text-teal-800 ring-1 ring-teal-200">
                              {ACTION_LABELS_AR[log.action] ?? log.action}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-medium text-slate-800">
                            {clinic ? clinic.name : "المنصة"}
                          </td>
                          <td className="px-4 py-3 text-slate-700">
                            {log.actor_role === "system"
                              ? "النظام"
                              : ROLE_LABELS_AR[log.actor_role]}
                          </td>
                          <td className="ltr-field max-w-xs truncate px-4 py-3 font-mono text-[11px] text-slate-600">
                            {JSON.stringify(log.metadata)}
                          </td>
                          <td className="ltr-field whitespace-nowrap px-4 py-3 font-mono text-slate-500">
                            {log.ip_address ?? "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* Reference Matrix Footer */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <h3 className="text-xs font-bold text-slate-700">
            مرجع الموديولات الستة المعتمدة في المنصة ({MODULE_LIST.length})
          </h3>
          <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            {MODULE_LIST.map((m) => (
              <div
                key={m.key}
                className="rounded-xl border border-slate-200 bg-slate-50/80 p-3"
              >
                <div className="flex items-center gap-2 text-teal-700">
                  <ModuleIcon name={m.icon} className="h-4 w-4" />
                  <span className="truncate text-xs font-bold text-slate-900">
                    {m.nameAr}
                  </span>
                </div>
                <p className="ltr-field mt-1 truncate font-mono text-[10px] text-slate-500">
                  {m.key}
                </p>
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
