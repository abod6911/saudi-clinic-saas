import { AlertTriangle, Database, FileCode2, ShieldCheck } from "lucide-react";

export function SetupRequiredBanner() {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-2xl rounded-2xl border border-amber-200 bg-white p-8 shadow-sm">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700 ring-1 ring-amber-200">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              مطلوب استكمال إعداد اتصال Supabase
            </h1>
            <p className="text-sm text-slate-600">
              لم يتم ضبط المتغيرات البيئية اللازمة لربط المنصة بقاعدة البيانات بعد.
            </p>
          </div>
        </div>

        <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-5 text-sm text-slate-700">
          <div className="flex items-start gap-3">
            <FileCode2 className="mt-0.5 h-5 w-5 shrink-0 text-teal-700" />
            <div>
              <p className="font-semibold text-slate-900">
                1. إنشاء ملف البيئة المحلي
              </p>
              <p className="mt-1">
                انسخ الملف{" "}
                <code className="ltr-field rounded bg-slate-200 px-1.5 py-0.5 text-xs font-semibold text-slate-900">
                  .env.example
                </code>{" "}
                إلى{" "}
                <code className="ltr-field rounded bg-slate-200 px-1.5 py-0.5 text-xs font-semibold text-slate-900">
                  .env.local
                </code>{" "}
                وأضف قيم مشروع Supabase الخاص بك.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <Database className="mt-0.5 h-5 w-5 shrink-0 text-teal-700" />
            <div>
              <p className="font-semibold text-slate-900">
                2. تطبيق ملفات الهجرة (Migrations)
              </p>
              <p className="mt-1">
                نفّذ ملفي{" "}
                <code className="ltr-field rounded bg-slate-200 px-1.5 py-0.5 text-xs font-semibold text-slate-900">
                  0001_core_multitenant_modular.sql
                </code>{" "}
                و{" "}
                <code className="ltr-field rounded bg-slate-200 px-1.5 py-0.5 text-xs font-semibold text-slate-900">
                  0002_seed_plans.sql
                </code>{" "}
                لإنشاء الجداول وسياسات العزل RLS والباقات الافتراضية.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-teal-700" />
            <div>
              <p className="font-semibold text-slate-900">
                3. تفعيل أول حساب مدير منصة (Super Admin)
              </p>
              <p className="mt-1">
                أضف سجلاً في جدول{" "}
                <code className="ltr-field rounded bg-slate-200 px-1.5 py-0.5 text-xs font-semibold text-slate-900">
                  clinic_memberships
                </code>{" "}
                بدور{" "}
                <code className="ltr-field rounded bg-slate-200 px-1.5 py-0.5 text-xs font-semibold text-slate-900">
                  super_admin
                </code>{" "}
                مع{" "}
                <code className="ltr-field rounded bg-slate-200 px-1.5 py-0.5 text-xs font-semibold text-slate-900">
                  clinic_id = NULL
                </code>
                .
              </p>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
