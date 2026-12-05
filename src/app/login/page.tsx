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
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-b from-slate-50 to-teal-50/40 p-6">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-teal-700 text-white shadow-sm">
            <Building2 className="h-7 w-7" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            منصة عيادتي السحابية
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            بوابة الدخول الموحّدة لإدارة العيادات الطبية والباقات المعيارية
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-7 shadow-sm">
          <LoginForm nextPath={safeNext} />

          <div className="mt-6 flex items-center justify-center gap-2 border-t border-slate-100 pt-5 text-xs text-slate-500">
            <ShieldCheck className="h-4 w-4 text-teal-700" />
            <span>
              جلسات محمية عبر Supabase SSR وعزل صفوف PostgreSQL RLS
            </span>
          </div>
        </div>
      </div>
    </main>
  );
}
