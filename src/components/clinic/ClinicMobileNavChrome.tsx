"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Building2,
  History,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  MoreHorizontal,
  Stethoscope,
  Users,
  X,
} from "lucide-react";
import { ModuleIcon } from "@/components/modules/ModuleIcon";
import { IdleSessionLock } from "@/components/security/IdleSessionLock";
import { ROLE_LABELS_AR } from "@/lib/security/rbac";
import type { ModuleDefinition } from "@/lib/modules/registry";
import type { AppRole } from "@/types/database";

interface ClinicMobileNavChromeProps {
  clinicId: string;
  clinicName: string;
  clinicSlug: string;
  specialtyLabelAr: string;
  planNameAr: string;
  activePath: string;
  querySuffix: string;
  effectiveViewRole: AppRole;
  userEmail: string;
  idleTimeoutMinutes: number;
  showDoctorsLink: boolean;
  showAuditLink: boolean;
  visibleModules: ModuleDefinition[];
}

export function ClinicMobileNavChrome({
  clinicId,
  clinicName,
  clinicSlug,
  specialtyLabelAr,
  planNameAr,
  activePath,
  querySuffix,
  effectiveViewRole,
  userEmail,
  idleTimeoutMinutes,
  showDoctorsLink,
  showAuditLink,
  visibleModules,
}: ClinicMobileNavChromeProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    if (!drawerOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setDrawerOpen(false);
    }
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [drawerOpen]);

  const primaryMod =
    visibleModules.find((m) => m.key === "appointments_whatsapp") ??
    visibleModules[0] ??
    null;
  const secondaryMod =
    visibleModules.find(
      (m) => m.key === "live_queue" && m.key !== primaryMod?.key
    ) ??
    visibleModules.find((m) => m.key !== primaryMod?.key) ??
    null;

  return (
    <>
      {/* Mobile Sticky Top Header (< 1024px) */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-slate-200 bg-white/95 px-3 backdrop-blur lg:hidden print:hidden">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="فتح القائمة"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          >
            <Menu className="h-5 w-5" strokeWidth={1.75} />
          </button>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-900">
              {clinicName}
            </p>
            <p className="truncate text-[11px] text-slate-500">
              {ROLE_LABELS_AR[effectiveViewRole]}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <IdleSessionLock
            userEmail={userEmail}
            clinicId={clinicId}
            clinicName={clinicName}
            idleTimeoutMinutes={idleTimeoutMinutes}
            variant="icon"
          />
        </div>
      </header>

      {/* RTL Mobile Slide-Over Navigation Drawer */}
      {drawerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="قائمة التنقل"
          className="fixed inset-0 z-50 flex justify-start bg-slate-950/45 lg:hidden"
          onClick={() => setDrawerOpen(false)}
        >
          <div
            className="flex h-full w-72 max-w-[85vw] flex-col border-l border-slate-200 bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-teal-700 text-white">
                  <Building2 className="h-4 w-4" strokeWidth={1.75} />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900">
                    {clinicName}
                  </p>
                  <p className="truncate text-[11px] text-slate-500">
                    {specialtyLabelAr} • {planNameAr}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="إغلاق القائمة"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" strokeWidth={1.75} />
              </button>
            </div>

            <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
              <div>
                <p className="mb-1.5 px-3 text-[11px] font-semibold text-slate-400">
                  التشغيل اليومي
                </p>
                <ul className="space-y-1">
                  <li>
                    <Link
                      href={`/clinic/${clinicSlug}${querySuffix}`}
                      onClick={() => setDrawerOpen(false)}
                      className={`flex min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium ${
                        activePath === "overview"
                          ? "bg-teal-50 font-semibold text-teal-800"
                          : "text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      <LayoutDashboard className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                      <span>لوحة اليوم</span>
                    </Link>
                  </li>
                  <li>
                    <Link
                      href={`/clinic/${clinicSlug}/patients${querySuffix}`}
                      onClick={() => setDrawerOpen(false)}
                      className={`flex min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium ${
                        activePath === "patients"
                          ? "bg-teal-50 font-semibold text-teal-800"
                          : "text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      <Users className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                      <span>سجل المرضى</span>
                    </Link>
                  </li>
                  {showDoctorsLink && (
                    <li>
                      <Link
                        href={`/clinic/${clinicSlug}/doctors${querySuffix}`}
                        onClick={() => setDrawerOpen(false)}
                        className={`flex min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium ${
                          activePath === "doctors"
                            ? "bg-teal-50 font-semibold text-teal-800"
                            : "text-slate-700 hover:bg-slate-50"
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
                  الأقسام المفعّلة
                </p>
                <ul className="space-y-1">
                  {visibleModules.map((mod) => (
                    <li key={mod.key}>
                      <Link
                        href={`/clinic/${clinicSlug}${mod.routePrefix}${querySuffix}`}
                        onClick={() => setDrawerOpen(false)}
                        className={`flex min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium ${
                          activePath === mod.key
                            ? "bg-teal-50 font-semibold text-teal-800"
                            : "text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        <ModuleIcon name={mod.icon} className="h-4 w-4 shrink-0" />
                        <span className="truncate">{mod.nameAr}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                <p className="mb-1.5 px-3 text-[11px] font-semibold text-slate-400">
                  الإدارة والأمان
                </p>
                <ul className="space-y-1">
                  {showAuditLink && (
                    <li>
                      <Link
                        href={`/clinic/${clinicSlug}/audit${querySuffix}`}
                        onClick={() => setDrawerOpen(false)}
                        className={`flex min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium ${
                          activePath === "audit"
                            ? "bg-teal-50 font-semibold text-teal-800"
                            : "text-slate-700 hover:bg-slate-50"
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
                      onClick={() => setDrawerOpen(false)}
                      className="flex min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <KeyRound className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                      <span>الحماية و 2FA</span>
                    </Link>
                  </li>
                </ul>
              </div>
            </nav>

            <div className="border-t border-slate-100 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <p className="ltr-field mb-2 truncate px-1 text-[11px] text-slate-500">
                {userEmail}
              </p>
              <form action="/auth/signout" method="post">
                <button
                  type="submit"
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <LogOut className="h-4 w-4" strokeWidth={1.75} />
                  <span>تسجيل الخروج</span>
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Fixed Mobile Bottom Navigation Bar (< 768px, iPhone safe-area aware) */}
      <nav
        aria-label="التنقل السريع"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden print:hidden"
      >
        <div className="grid grid-cols-5">
          <Link
            href={`/clinic/${clinicSlug}${querySuffix}`}
            className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
              activePath === "overview" ? "text-teal-700 font-semibold" : "text-slate-500"
            }`}
          >
            <LayoutDashboard className="h-5 w-5" strokeWidth={1.75} />
            <span>الرئيسية</span>
          </Link>

          {primaryMod ? (
            <Link
              href={`/clinic/${clinicSlug}${primaryMod.routePrefix}${querySuffix}`}
              className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                activePath === primaryMod.key ? "text-teal-700 font-semibold" : "text-slate-500"
              }`}
            >
              <ModuleIcon name={primaryMod.icon} className="h-5 w-5" />
              <span className="max-w-[64px] truncate">
                {primaryMod.key === "appointments_whatsapp"
                  ? "المواعيد"
                  : primaryMod.nameAr}
              </span>
            </Link>
          ) : (
            <span />
          )}

          {secondaryMod ? (
            <Link
              href={`/clinic/${clinicSlug}${secondaryMod.routePrefix}${querySuffix}`}
              className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                activePath === secondaryMod.key ? "text-teal-700 font-semibold" : "text-slate-500"
              }`}
            >
              <ModuleIcon name={secondaryMod.icon} className="h-5 w-5" />
              <span className="max-w-[64px] truncate">
                {secondaryMod.key === "live_queue"
                  ? "الطابور"
                  : secondaryMod.nameAr}
              </span>
            </Link>
          ) : (
            <span />
          )}

          <Link
            href={`/clinic/${clinicSlug}/patients${querySuffix}`}
            className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
              activePath === "patients" ? "text-teal-700 font-semibold" : "text-slate-500"
            }`}
          >
            <Users className="h-5 w-5" strokeWidth={1.75} />
            <span>المرضى</span>
          </Link>

          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-slate-500"
          >
            <MoreHorizontal className="h-5 w-5" strokeWidth={1.75} />
            <span>المزيد</span>
          </button>
        </div>
      </nav>
    </>
  );
}
