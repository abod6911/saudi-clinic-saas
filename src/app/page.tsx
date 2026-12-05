import { redirect } from "next/navigation";
import { Building2, LogOut, ShieldAlert } from "lucide-react";
import { SetupRequiredBanner } from "@/components/common/SetupRequiredBanner";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { getAuthenticatedContext } from "@/lib/security/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  if (!isSupabaseConfigured()) {
    return <SetupRequiredBanner />;
  }

  const ctx = await getAuthenticatedContext();
  if (!ctx) {
    redirect("/login");
  }

  if (ctx.isSuperAdmin) {
    redirect("/admin");
  }

  const firstClinicMembership = ctx.memberships.find(
    (m) => m.clinic_id !== null && m.is_active
  );

  if (firstClinicMembership?.clinic_id) {
    const supabase = await createSupabaseServerClient();
    const { data: clinic } = await supabase
      .from("clinics")
      .select("slug")
      .eq("id", firstClinicMembership.clinic_id)
      .maybeSingle();

    if (clinic && typeof clinic.slug === "string") {
      redirect(`/clinic/${clinic.slug}`);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-700 ring-1 ring-amber-200">
          <ShieldAlert className="h-7 w-7" />
        </div>
        <h1 className="text-xl font-bold text-slate-900">
          لا توجد عضوية عيادة نشطة لحسابك
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          تم تسجيل الدخول بنجاح بالبريد{" "}
          <span className="ltr-field font-semibold text-slate-900">
            {ctx.email}
          </span>
          ، ولكن لم يتم ربط حسابك بأي عيادة أو صلاحية إدارة منصة حتى الآن.
        </p>
        <div className="mt-6 flex items-center justify-center gap-3">
          <div className="inline-flex items-center gap-2 rounded-lg bg-slate-100 px-3 py-2 text-xs font-medium text-slate-700">
            <Building2 className="h-4 w-4 text-slate-500" />
            تواصل مع مدير المنصة لتفعيل العضوية
          </div>
          <form action="/auth/signout" method="post">
            <button
              type="submit"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
            >
              <LogOut className="h-4 w-4" />
              تسجيل الخروج
            </button>
          </form>
        </div>
      </div>
    </main>
  );
}
