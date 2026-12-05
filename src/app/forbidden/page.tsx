import Link from "next/link";
import { ArrowRight, ShieldOff } from "lucide-react";

export default function ForbiddenPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <div className="w-full max-w-lg rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-rose-50 text-rose-600 ring-1 ring-rose-200">
          <ShieldOff className="h-8 w-8" />
        </div>
        <p className="ltr-field text-xs font-bold tracking-widest text-rose-600 uppercase">
          HTTP 403 • FORBIDDEN
        </p>
        <h1 className="mt-2 text-2xl font-bold text-slate-900">
          غير مصرح لك بالوصول إلى هذه الصفحة
        </h1>
        <p className="mt-2.5 text-sm leading-relaxed text-slate-600">
          لا يملك حسابك الصلاحيات المطلوبة لعرض هذا المورد أو تنفيذ هذا الإجراء.
          تم تطبيق قيود العزل وصلاحيات الأدوار (RBAC) لحماية بيانات المنصة والعيادات.
        </p>

        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-800"
          >
            <ArrowRight className="h-4 w-4" />
            العودة إلى المساحة المصرح بها
          </Link>
          <form action="/auth/signout" method="post">
            <button
              type="submit"
              className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
            >
              تبديل الحساب
            </button>
          </form>
        </div>
      </div>
    </main>
  );
}
