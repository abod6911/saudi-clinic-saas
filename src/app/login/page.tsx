import { Building2, ShieldCheck } from "lucide-react";
import { LoginForm } from "@/components/auth/LoginForm";
import { SetupRequiredBanner } from "@/components/common/SetupRequiredBanner";
import { isSupabaseConfigured } from "@/lib/supabase/env";

export const dynamic = "force-dynamic";

interface LoginPageProps {
  searchParams: Promise<{ next?: string }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  if (!isSupabaseConfigured()) {
    return <SetupRequiredBanner />;
  }

  const params = await searchParams;
  const rawNext = typeof params.next === "string" ? params.next : "/";
  const safeNext =
    rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "/";

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#F8FAFC] p-4 sm:p-6">
      <div className="w-full max-w-md">
        <div className="mb-7 text-center">
          <div className="mx-auto mb-3.5 flex h-12 w-12 items-center justify-center rounded-xl bg-teal-700 text-white shadow-[0_1px_2px_rgba(15,23,42,0.08)]">
            <Building2 className="h-6 w-6" strokeWidth={1.75} />
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
            منصة عيادتي السحابية
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            تسجيل الدخول إلى لوحة إدارة العيادة
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-7">
          <LoginForm nextPath={safeNext} />

          <div className="mt-6 flex items-center justify-center gap-2 border-t border-slate-100 pt-4 text-xs text-slate-500">
            <ShieldCheck className="h-4 w-4 text-teal-700" strokeWidth={1.75} />
            <span>اتصال آمن ومشفّر لبيانات العيادة والمرضى</span>
          </div>
        </div>
      </div>
    </main>
  );
}
