import Link from "next/link";
import type { ReactNode } from "react";
import {
  ArrowRight,
  Building2,
  Eye,
  History,
  KeyRound,
  LayoutDashboard,
  LogOut,
  ShieldCheck,
  Stethoscope,
  Users,
} from "lucide-react";
import { CommandSearch } from "@/components/clinic/CommandSearch";
import { ModuleIcon } from "@/components/modules/ModuleIcon";
import { IdleSessionLock } from "@/components/security/IdleSessionLock";
import {
  PLAN_META,
  SPECIALTY_META,
  STATUS_META,
} from "@/lib/modules/registry";
import {
  canAccessModule,
  canViewAuditLogs,
  ROLE_LABELS_AR,
  TENANT_ROLES,
} from "@/lib/security/rbac";
import type { ClinicWorkspaceContext } from "@/lib/clinic/loader";

interface ClinicWorkspaceShellProps {
  workspace: ClinicWorkspaceContext;
  activePath: "overview" | "audit" | string;
  currentRelativePath: string;
  children: ReactNode;
}

export function ClinicWorkspaceShell({
  workspace,
  activePath,
  currentRelativePath,
  children,
}: ClinicWorkspaceShellProps) {
  const {
    clinic,
    effectiveModules,
    effectiveViewRole,
    isSuperAdmin,
    visibleModules,
    userEmail,
    idleTimeoutMinutes,
  } = workspace;

  const querySuffix = isSuperAdmin ? `?as=${effectiveViewRole}` : "";
  const showAuditLink = canViewAuditLogs(effectiveViewRole);
  const showDoctorsLink =
    effectiveViewRole === "clinic_owner" || effectiveViewRole === "super_admin";
  const canQuickBook =
    effectiveModules.appointments_whatsapp &&
    canAccessModule(effectiveViewRole, "appointments_whatsapp");

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Super Admin Preview & Role Simulator Banner */}
      {isSuperAdmin && (
        <div className="border-b border-indigo-200 bg-indigo-950 text-white">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6 lg:px-8">
            <div className="flex items-center gap-2 text-xs font-medium">
              <Eye className="h-4 w-4 text-indigo-300" />
              <span>وضع معاينة مدير المنصة (Super Admin Preview):</span>
              <span className="rounded bg-indigo-800 px-2 py-0.5 font-semibold text-indigo-100">
                {ROLE_LABELS_AR[effectiveViewRole]}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-indigo-200">
                محاكاة الدور:
              </span>
              <div className="inline-flex rounded-lg bg-indigo-900/90 p-0.5">
                {TENANT_ROLES.map((roleOption) => {
                  const isActive = effectiveViewRole === roleOption;
                  return (
                    <Link
                      key={roleOption}
                      href={`${currentRelativePath}?as=${roleOption}`}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                        isActive
                          ? "bg-white text-indigo-950"
                          : "text-indigo-200 hover:text-white"
                      }`}
                    >
                      {ROLE_LABELS_AR[roleOption]}
                    </Link>
                  );
                })}
              </div>

              <Link
                href="/admin"
                className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1 text-[11px] font-semibold text-white transition hover:bg-teal-500"
              >
                <ArrowRight className="h-3.5 w-3.5" />
                العودة للوحة الإدارة
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Workspace Layout */}
      <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6 lg:flex-row lg:px-8">
        {/* Dynamic RTL Sidebar */}
        <aside className="w-full shrink-0 lg:w-72">
          <div className="sticky top-6 space-y-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-teal-700 text-white">
                  <Building2 className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h1 className="truncate text-base font-bold text-slate-900">
                    {clinic.name}
                  </h1>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {SPECIALTY_META[clinic.specialty].labelAr}
                  </p>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3.5 text-[11px]">
                <span
                  className={`rounded-md px-2 py-0.5 font-semibold ${
                    PLAN_META[clinic.plan.code].accentClass
                  }`}
                >
                  {clinic.plan.name_ar}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 font-semibold ${
                    STATUS_META[clinic.status].badgeClass
                  }`}
                >
                  {STATUS_META[clinic.status].labelAr}
                </span>
              </div>
            </div>

            {/* Navigation: ONLY Enabled & Role-Permitted Modules */}
            <nav
              aria-label="القائمة الرئيسية للعيادة"
              className="rounded-2xl border border-slate-200 bg-white p-3 shadow-xs"
            >
              <p className="mb-2 px-3 text-[11px] font-bold text-slate-400">
                المساحة التشغيلية
              </p>
              <ul className="space-y-1">
                <li>
                  <Link
                    href={`/clinic/${clinic.slug}${querySuffix}`}
                    className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${
                      activePath === "overview"
                        ? "bg-teal-700 text-white"
                        : "text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    <LayoutDashboard className="h-4 w-4 shrink-0" />
                    <span>نظرة عامة</span>
                  </Link>
                </li>
                <li>
                  <Link
                    href={`/clinic/${clinic.slug}/patients${querySuffix}`}
                    className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                      activePath === "patients"
                        ? "bg-teal-700 font-semibold text-white"
                        : "text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    <Users className="h-4 w-4 shrink-0" />
                    <span>سجل المرضى</span>
                  </Link>
                </li>
                {showDoctorsLink && (
                  <li>
                    <Link
                      href={`/clinic/${clinic.slug}/doctors${querySuffix}`}
                      className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                        activePath === "doctors"
                          ? "bg-teal-700 font-semibold text-white"
                          : "text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <Stethoscope className="h-4 w-4 shrink-0" />
                      <span>إدارة الأطباء</span>
                    </Link>
                  </li>
                )}
              </ul>

              <p className="mt-4 mb-2 px-3 text-[11px] font-bold text-slate-400">
                الموديولات المفعّلة لدورك ({visibleModules.length})
              </p>

              {visibleModules.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-3 py-4 text-center text-xs text-slate-500">
                  لا توجد موديولات مفعّلة ومصرّح بها لهذا الدور حالياً.
                </p>
              ) : (
                <ul className="space-y-1">
                  {visibleModules.map((mod) => {
                    const isCurrent = activePath === mod.key;
                    return (
                      <li key={mod.key}>
                        <Link
                          href={`/clinic/${clinic.slug}${mod.routePrefix}${querySuffix}`}
                          className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                            isCurrent
                              ? "bg-teal-700 font-semibold text-white"
                              : "text-slate-700 hover:bg-slate-100"
                          }`}
                        >
                          <ModuleIcon
                            name={mod.icon}
                            className="h-4 w-4 shrink-0"
                          />
                          <span className="truncate">{mod.nameAr}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}

              {showAuditLink && (
                <>
                  <p className="mt-4 mb-2 px-3 text-[11px] font-bold text-slate-400">
                    الحوكمة والأمان
                  </p>
                  <ul className="space-y-1">
                    <li>
                      <Link
                        href={`/clinic/${clinic.slug}/audit${querySuffix}`}
                        className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                          activePath === "audit"
                            ? "bg-teal-700 font-semibold text-white"
                            : "text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        <History className="h-4 w-4 shrink-0" />
                        <span>سجل تدقيق العيادة</span>
                      </Link>
                    </li>
                  </ul>
                </>
              )}
            </nav>

            {/* User Session Card */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <ShieldCheck className="h-4 w-4 text-teal-700" />
                <span>الدور النشط: {ROLE_LABELS_AR[effectiveViewRole]}</span>
              </div>
              <p className="ltr-field mt-1 truncate text-[11px] text-slate-500">
                {userEmail}
              </p>
              <div className="mt-3 space-y-2">
                <Link
                  href="/security/mfa"
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50/70 px-3 py-2 text-xs font-semibold text-teal-900 transition hover:bg-teal-100"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  التحقق الثنائي (2FA)
                </Link>
                <IdleSessionLock
                  userEmail={userEmail}
                  clinicId={clinic.id}
                  idleTimeoutMinutes={idleTimeoutMinutes}
                  variant="sidebar"
                />
                <form action="/auth/signout" method="post">
                  <button
                    type="submit"
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    تسجيل الخروج
                  </button>
                </form>
              </div>
            </div>
          </div>
        </aside>

        {/* Main Workspace Content */}
        <main className="min-w-0 flex-1 space-y-5">
          {/* Clinic Instant Command Search Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CommandSearch
              clinicSlug={clinic.slug}
              querySuffix={querySuffix}
              canQuickBook={canQuickBook}
            />
          </div>
          {children}
        </main>
      </div>
    </div>
  );
}
