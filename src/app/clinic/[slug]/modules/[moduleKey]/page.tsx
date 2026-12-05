import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowRight,
  CheckCircle2,
  Lock,
  ShieldAlert,
  Sliders,
} from "lucide-react";
import { ClinicWorkspaceShell } from "@/components/clinic/ClinicWorkspaceShell";
import { ModuleApiProbeButton } from "@/components/clinic/ModuleApiProbeButton";
import { SetupRequiredBanner } from "@/components/common/SetupRequiredBanner";
import { ModuleIcon } from "@/components/modules/ModuleIcon";
import { loadClinicWorkspaceContext } from "@/lib/clinic/loader";
import { evaluateModuleAccess } from "@/lib/modules/guards";
import { ROLE_LABELS_AR } from "@/lib/security/rbac";
import { isSupabaseConfigured } from "@/lib/supabase/env";

export const dynamic = "force-dynamic";

interface ClinicModulePageProps {
  params: Promise<{ slug: string; moduleKey: string }>;
  searchParams: Promise<{ as?: string }>;
}

export default async function ClinicModulePage({
  params,
  searchParams,
}: ClinicModulePageProps) {
  if (!isSupabaseConfigured()) {
    return <SetupRequiredBanner />;
  }

  const { slug, moduleKey } = await params;
  const { as: previewAs } = await searchParams;
  const workspace = await loadClinicWorkspaceContext(slug, previewAs);

  if (!workspace) {
    notFound();
  }

  const { clinic, effectiveModules, effectiveViewRole, isSuperAdmin } =
    workspace;
  const querySuffix = isSuperAdmin ? `?as=${effectiveViewRole}` : "";

  // Layer 2 (Route Guard): evaluates module key, effective feature flag, and RBAC.
  const guard = evaluateModuleAccess({
    moduleKey,
    effectiveModules,
    role: effectiveViewRole,
  });

  if (!guard.allowed) {
    return (
      <ClinicWorkspaceShell
        workspace={workspace}
        activePath={moduleKey}
        currentRelativePath={`/clinic/${clinic.slug}/modules/${moduleKey}`}
      >
        <section className="rounded-2xl border border-rose-200 bg-white p-8 shadow-xs">
          <div className="mx-auto max-w-lg text-center">
            <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-rose-50 text-rose-600 ring-1 ring-rose-200">
              {guard.reason === "module_disabled" ? (
                <Lock className="h-8 w-8" />
              ) : (
                <ShieldAlert className="h-8 w-8" />
              )}
            </div>

            <p className="ltr-field text-xs font-bold tracking-widest text-rose-600 uppercase">
              HTTP 403 • {guard.reason.toUpperCase()}
            </p>

            <h2 className="mt-2 text-2xl font-bold text-slate-900">
              {guard.messageAr}
            </h2>

            <p className="mt-2.5 text-sm leading-relaxed text-slate-600">
              {guard.reason === "module_disabled"
                ? `الموديول المطلوب (${guard.module?.nameAr ?? moduleKey}) غير مفعّل حالياً لعيادة "${clinic.name}". يمكنك ترقية الباقة أو تفعيل التخصيص الفردي من لوحة مدير المنصة.`
                : guard.reason === "role_forbidden"
                  ? `الدور النشط (${ROLE_LABELS_AR[effectiveViewRole]}) لا يملك صلاحية الوصول إلى "${guard.module?.nameAr ?? moduleKey}" وفق مصفوفة الصلاحيات (RBAC).`
                  : "الرابط المطلوب لا يطابق أي موديول معتمد في السجل المركزي."}
            </p>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Link
                href={`/clinic/${clinic.slug}${querySuffix}`}
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-800"
              >
                <ArrowRight className="h-4 w-4" />
                العودة إلى لوحة العيادة
              </Link>

              {isSuperAdmin && (
                <Link
                  href="/admin"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  <Sliders className="h-4 w-4" />
                  تفعيل الموديول من لوحة الإدارة
                </Link>
              )}
            </div>
          </div>

          <div className="mx-auto mt-8 max-w-xl">
            <ModuleApiProbeButton
              clinicSlug={clinic.slug}
              moduleKey={moduleKey}
            />
          </div>
        </section>
      </ClinicWorkspaceShell>
    );
  }

  const mod = guard.module;

  return (
    <ClinicWorkspaceShell
      workspace={workspace}
      activePath={mod.key}
      currentRelativePath={`/clinic/${clinic.slug}/modules/${mod.key}`}
    >
      <section className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-5">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-teal-700 ring-1 ring-teal-200">
              <ModuleIcon name={mod.icon} className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-bold text-slate-900">
                  {mod.nameAr}
                </h2>
                <span className="ltr-field rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600">
                  {mod.key}
                </span>
              </div>
              <p className="mt-1 text-sm text-slate-600">{mod.descriptionAr}</p>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
            <CheckCircle2 className="h-4 w-4" />
            مفعّل ومصرّح للدور ({ROLE_LABELS_AR[effectiveViewRole]})
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-semibold text-slate-500">
              الطبقة الأولى (UI Gate)
            </p>
            <p className="mt-1 text-sm font-bold text-emerald-700">
              تم التحقق بنجاح
            </p>
            <p className="mt-1 text-xs text-slate-600">
              ظاهر في القائمة الجانبية لأن الموديول مفعّل ومطابق للدور.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-semibold text-slate-500">
              الطبقة الثانية (Route Guard)
            </p>
            <p className="mt-1 text-sm font-bold text-emerald-700">
              تم التحقق بنجاح (HTTP 200)
            </p>
            <p className="mt-1 text-xs text-slate-600">
              تم تمرير فحص الجلسة والعضوية ومصفوفة الصلاحيات على الخادم.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-semibold text-slate-500">
              خارطة البناء التشغيلي
            </p>
            <p className="mt-1 text-sm font-bold text-slate-900">
              {mod.plannedPhaseAr}
            </p>
            <p className="mt-1 text-xs text-slate-600">
              هيكل الموديول جاهز ومحمي بالكامل لاستقبال وحدات الأعمال في المرحلة
              المجدولة.
            </p>
          </div>
        </div>

        <ModuleApiProbeButton clinicSlug={clinic.slug} moduleKey={mod.key} />
      </section>
    </ClinicWorkspaceShell>
  );
}
