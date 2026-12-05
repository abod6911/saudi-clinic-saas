import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  CheckCircle2,
  Lock,
  ShieldCheck,
  Users,
} from "lucide-react";
import { ClinicWorkspaceShell } from "@/components/clinic/ClinicWorkspaceShell";
import { SetupRequiredBanner } from "@/components/common/SetupRequiredBanner";
import { FeatureGate } from "@/components/modules/FeatureGate";
import { ModuleIcon } from "@/components/modules/ModuleIcon";
import { loadClinicWorkspaceContext } from "@/lib/clinic/loader";
import { MODULE_LIST } from "@/lib/modules/registry";
import { canAccessModule, ROLE_LABELS_AR } from "@/lib/security/rbac";
import { isSupabaseConfigured } from "@/lib/supabase/env";

export const dynamic = "force-dynamic";

interface ClinicHomePageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ as?: string }>;
}

export default async function ClinicHomePage({
  params,
  searchParams,
}: ClinicHomePageProps) {
  if (!isSupabaseConfigured()) {
    return <SetupRequiredBanner />;
  }

  const { slug } = await params;
  const { as: previewAs } = await searchParams;
  const workspace = await loadClinicWorkspaceContext(slug, previewAs);

  if (!workspace) {
    notFound();
  }

  const {
    clinic,
    effectiveModules,
    effectiveViewRole,
    visibleModules,
    isSuperAdmin,
  } = workspace;
  const querySuffix = isSuperAdmin ? `?as=${effectiveViewRole}` : "";

  const gatedModules = MODULE_LIST.filter(
    (mod) =>
      !effectiveModules[mod.key] || !canAccessModule(effectiveViewRole, mod.key)
  );

  return (
    <ClinicWorkspaceShell
      workspace={workspace}
      activePath="overview"
      currentRelativePath={`/clinic/${clinic.slug}`}
    >
      <div className="space-y-6">
        {/* Welcome & Plan Summary */}
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold text-teal-700">
                بيئة عمل العيادة المعزولة (Tenant Workspace)
              </p>
              <h2 className="mt-1 text-2xl font-bold text-slate-900">
                مرحباً بك في {clinic.name}
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                تُعرض أدناه الموديولات المفعّلة في باقتك الحالية والمصرّح بها
                لدور{" "}
                <strong className="text-slate-900">
                  {ROLE_LABELS_AR[effectiveViewRole]}
                </strong>
                .
              </p>
            </div>

            <div className="grid grid-cols-3 gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-center">
              <div>
                <p className="text-[11px] text-slate-500">الأطباء</p>
                <p className="text-base font-bold text-slate-900">
                  {clinic.plan.limits.max_doctors}
                </p>
              </div>
              <div className="border-x border-slate-200 px-3">
                <p className="text-[11px] text-slate-500">الموظفون</p>
                <p className="text-base font-bold text-slate-900">
                  {clinic.plan.limits.max_staff}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">التذكيرات/شهر</p>
                <p className="text-base font-bold text-slate-900">
                  {clinic.plan.limits.max_monthly_reminders}
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Active Modules Grid (Layer 1 FeatureGate) */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900">
              الموديولات المتاحة لك الآن ({visibleModules.length})
            </h3>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="h-4 w-4" />
              حماية ثلاثية الطبقات مفعّلة
            </span>
          </div>

          {visibleModules.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">
              لا توجد موديولات مفعّلة متاحة لهذا الدور حالياً.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {MODULE_LIST.map((mod) => (
                <FeatureGate
                  key={mod.key}
                  module={mod.key}
                  effectiveModules={effectiveModules}
                  role={effectiveViewRole}
                >
                  <Link
                    href={`/clinic/${clinic.slug}${mod.routePrefix}${querySuffix}`}
                    className="group flex h-full flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-xs transition hover:border-teal-500 hover:shadow-sm"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-50 text-teal-700 ring-1 ring-teal-200 transition group-hover:bg-teal-700 group-hover:text-white">
                          <ModuleIcon name={mod.icon} className="h-5 w-5" />
                        </div>
                        <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                          مفعّل
                        </span>
                      </div>

                      <h4 className="mt-4 text-base font-bold text-slate-900">
                        {mod.nameAr}
                      </h4>
                      <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                        {mod.descriptionAr}
                      </p>
                    </div>

                    <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs font-semibold text-teal-700">
                      <span>الدخول إلى الموديول</span>
                      <ArrowLeft className="h-4 w-4 transition group-hover:-translate-x-1" />
                    </div>
                  </Link>
                </FeatureGate>
              ))}
            </div>
          )}
        </section>

        {/* Gated / Locked Modules Diagnostics (Proves Direct URL 403 Guard) */}
        {gatedModules.length > 0 && (
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <div className="mb-4 flex items-center gap-2">
              <Lock className="h-4 w-4 text-slate-500" />
              <h3 className="text-sm font-bold text-slate-900">
                الموديولات غير المتاحة حالياً ({gatedModules.length})
              </h3>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {gatedModules.map((mod) => {
                const isEnabledInPlan = effectiveModules[mod.key] === true;
                const reasonText = !isEnabledInPlan
                  ? "غير مفعّل في الباقة الحالية"
                  : `غير مصرّح لدور ${ROLE_LABELS_AR[effectiveViewRole]}`;

                return (
                  <div
                    key={mod.key}
                    className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5"
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-200/70 text-slate-500">
                        <ModuleIcon name={mod.icon} className="h-4 w-4" />
                      </div>
                      <div>
                        <p className="text-xs font-bold text-slate-800">
                          {mod.nameAr}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {reasonText}
                        </p>
                      </div>
                    </div>

                    <Link
                      href={`/clinic/${clinic.slug}${mod.routePrefix}${querySuffix}`}
                      className="shrink-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-100"
                    >
                      اختبار قفل 403
                    </Link>
                  </div>
                );
              })}
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-slate-100 pt-3 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-teal-700" strokeWidth={1.75} />
                الأقسام غير المفعّلة أو خارج صلاحية الدور محمية تلقائياً.
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5 text-teal-700" strokeWidth={1.75} />
                بيانات كل عيادة معزولة بالكامل عن العيادات الأخرى.
              </span>
            </div>
          </section>
        )}
      </div>
    </ClinicWorkspaceShell>
  );
}
