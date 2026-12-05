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
  Stethoscope,
  Users,
} from "lucide-react";
import { ClinicMobileNavChrome } from "@/components/clinic/ClinicMobileNavChrome";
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
    <div className="min-h-screen bg-[#F8FAFC]">
      {/* Restrained Super Admin Role Preview Strip */}
      {isSuperAdmin && (
        <div className="border-b border-slate-200 bg-slate-900 text-slate-100 print:hidden">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-2 sm:px-6">
            <div className="flex items-center gap-2 text-xs">
              <Eye className="h-3.5 w-3.5 text-teal-400" strokeWidth={1.75} />
              <span className="text-slate-300">معاينة بصلاحية:</span>
              <span className="rounded-md bg-slate-800 px-2 py-0.5 font-semibold text-white">
                {ROLE_LABELS_AR[effectiveViewRole]}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg bg-slate-800 p-0.5">
                {TENANT_ROLES.map((roleOption) => {
                  const isActive = effectiveViewRole === roleOption;
                  return (
                    <Link
                      key={roleOption}
                      href={`${currentRelativePath}?as=${roleOption}`}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        isActive
                          ? "bg-white text-slate-900 font-semibold"
                          : "text-slate-300 hover:text-white"
                      }`}
                    >
                      {ROLE_LABELS_AR[roleOption]}
                    </Link>
                  );
                })}
              </div>

              <Link
                href="/admin"
                className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-teal-600"
              >
                <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                لوحة المنصة
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Top Header, Slide-Over Drawer & Fixed Bottom Navigation */}
      <ClinicMobileNavChrome
        clinicId={clinic.id}
        clinicName={clinic.name}
        clinicSlug={clinic.slug}
        specialtyLabelAr={SPECIALTY_META[clinic.specialty].labelAr}
        planNameAr={clinic.plan.name_ar}
        activePath={activePath}
        querySuffix={querySuffix}
        effectiveViewRole={effectiveViewRole}
        userEmail={userEmail}
        idleTimeoutMinutes={idleTimeoutMinutes}
        showDoctorsLink={showDoctorsLink}
        showAuditLink={showAuditLink}
        visibleModules={visibleModules}
      />

      <div className="flex min-h-[calc(100vh-3.5rem)]">
        {/* Clean Light Clinical Desktop Sidebar (>= 1024px) */}
        <aside className="hidden w-64 shrink-0 border-l border-slate-200 bg-white lg:flex lg:flex-col print:hidden">
          <div className="border-b border-slate-100 p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-teal-700 text-white">
                <Building2 className="h-5 w-5" strokeWidth={1.75} />
              </div>
              <div className="min-w-0">
                <h1 className="truncate text-sm font-semibold text-slate-900">
                  {clinic.name}
                </h1>
                <p className="truncate text-xs text-slate-500">
                  {SPECIALTY_META[clinic.specialty].labelAr}
                </p>
              </div>
            </div>

            <div className="mt-3 flex items-center gap-1.5 text-[11px]">
              <span
                className={`rounded-md px-2 py-0.5 font-medium ${
                  PLAN_META[clinic.plan.code].accentClass
                }`}
              >
                {clinic.plan.name_ar}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 font-medium ${
                  STATUS_META[clinic.status].badgeClass
                }`}
              >
                {STATUS_META[clinic.status].labelAr}
              </span>
            </div>
          </div>

          <nav
            aria-label="القائمة الرئيسية للعيادة"
            className="flex-1 space-y-5 overflow-y-auto px-3 py-4"
          >
            <div>
              <p className="mb-1.5 px-3 text-[11px] font-semibold text-slate-400">
                التشغيل اليومي
              </p>
              <ul className="space-y-0.5">
                <li>
                  <Link
                    href={`/clinic/${clinic.slug}${querySuffix}`}
                    className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                      activePath === "overview"
                        ? "bg-teal-50 font-semibold text-teal-800"
                        : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                    }`}
                  >
                    <LayoutDashboard className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                    <span>لوحة اليوم</span>
                  </Link>
                </li>
                <li>
                  <Link
                    href={`/clinic/${clinic.slug}/patients${querySuffix}`}
                    className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                      activePath === "patients"
                        ? "bg-teal-50 font-semibold text-teal-800"
                        : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                    }`}
                  >
                    <Users className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                    <span>سجل المرضى</span>
                  </Link>
                </li>
                {showDoctorsLink && (
                  <li>
                    <Link
                      href={`/clinic/${clinic.slug}/doctors${querySuffix}`}
                      className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                        activePath === "doctors"
                          ? "bg-teal-50 font-semibold text-teal-800"
                          : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                      }`}
                    >
                      <Stethoscope className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                      <span>الأطباء</span>
                    </Link>
                  </li>
                )}
              </ul>
            </div>

            <div>
              <p className="mb-1.5 px-3 text-[11px] font-semibold text-slate-400">
                الأقسام المفعّلة ({visibleModules.length})
              </p>
              {visibleModules.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-3 text-center text-xs text-slate-500">
                  لا توجد أقسام مفعّلة لهذا الدور حالياً.
                </p>
              ) : (
                <ul className="space-y-0.5">
                  {visibleModules.map((mod) => {
                    const isCurrent = activePath === mod.key;
                    return (
                      <li key={mod.key}>
                        <Link
                          href={`/clinic/${clinic.slug}${mod.routePrefix}${querySuffix}`}
                          className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                            isCurrent
                              ? "bg-teal-50 font-semibold text-teal-800"
                              : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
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
            </div>

            <div>
              <p className="mb-1.5 px-3 text-[11px] font-semibold text-slate-400">
                الإدارة والأمان
              </p>
              <ul className="space-y-0.5">
                {showAuditLink && (
                  <li>
                    <Link
                      href={`/clinic/${clinic.slug}/audit${querySuffix}`}
                      className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                        activePath === "audit"
                          ? "bg-teal-50 font-semibold text-teal-800"
                          : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                      }`}
                    >
                      <History className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                      <span>سجل التدقيق</span>
                    </Link>
                  </li>
                )}
                <li>
                  <Link
                    href="/security/mfa"
                    className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
                  >
                    <KeyRound className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                    <span>الحماية و 2FA</span>
                  </Link>
                </li>
              </ul>
            </div>
          </nav>

          {/* Clean User Footer */}
          <div className="border-t border-slate-100 p-3 space-y-2">
            <div className="px-1">
              <p className="text-xs font-semibold text-slate-800">
                {ROLE_LABELS_AR[effectiveViewRole]}
              </p>
              <p className="ltr-field truncate text-[11px] text-slate-500">
                {userEmail}
              </p>
            </div>
            <form action="/auth/signout" method="post">
              <button
                type="submit"
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100"
              >
                <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>تسجيل الخروج</span>
              </button>
            </form>
          </div>
        </aside>

        {/* Main Content Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Desktop Sticky Header */}
          <header className="sticky top-0 z-20 hidden h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-6 backdrop-blur lg:flex print:hidden">
            <div className="w-full max-w-md">
              <CommandSearch
                clinicSlug={clinic.slug}
                querySuffix={querySuffix}
                canQuickBook={canQuickBook}
              />
            </div>

            <div className="flex shrink-0 items-center gap-2.5">
              <span className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700">
                {ROLE_LABELS_AR[effectiveViewRole]}
              </span>
              <IdleSessionLock
                userEmail={userEmail}
                clinicId={clinic.id}
                clinicName={clinic.name}
                idleTimeoutMinutes={idleTimeoutMinutes}
                variant="header"
              />
            </div>
          </header>

          {/* Mobile Search Strip */}
          <div className="border-b border-slate-200 bg-white px-4 py-2.5 lg:hidden print:hidden">
            <CommandSearch
              clinicSlug={clinic.slug}
              querySuffix={querySuffix}
              canQuickBook={canQuickBook}
            />
          </div>

          <main className="mx-auto w-full max-w-7xl flex-1 space-y-6 px-4 py-5 pb-24 sm:px-6 md:pb-8">
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
