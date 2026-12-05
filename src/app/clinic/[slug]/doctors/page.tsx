import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, ShieldOff } from "lucide-react";
import { ClinicWorkspaceShell } from "@/components/clinic/ClinicWorkspaceShell";
import { DoctorsDirectoryClient } from "@/components/clinic/DoctorsDirectoryClient";
import { SetupRequiredBanner } from "@/components/common/SetupRequiredBanner";
import { loadClinicWorkspaceContext } from "@/lib/clinic/loader";
import { ROLE_LABELS_AR } from "@/lib/security/rbac";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { DoctorRow } from "@/types/database";

export const dynamic = "force-dynamic";

interface ClinicDoctorsPageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ as?: string }>;
}

export default async function ClinicDoctorsPage({
  params,
  searchParams,
}: ClinicDoctorsPageProps) {
  if (!isSupabaseConfigured()) {
    return <SetupRequiredBanner />;
  }

  const { slug } = await params;
  const { as: previewAs } = await searchParams;
  const workspace = await loadClinicWorkspaceContext(slug, previewAs);

  if (!workspace) {
    notFound();
  }

  const { clinic, effectiveViewRole, isSuperAdmin } = workspace;
  const querySuffix = isSuperAdmin ? `?as=${effectiveViewRole}` : "";
  const canManageDoctors =
    effectiveViewRole === "clinic_owner" || effectiveViewRole === "super_admin";

  if (!canManageDoctors) {
    return (
      <ClinicWorkspaceShell
        workspace={workspace}
        activePath="doctors"
        currentRelativePath={`/clinic/${clinic.slug}/doctors`}
      >
        <section className="rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-xs">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-50 text-rose-600 ring-1 ring-rose-200">
            <ShieldOff className="h-7 w-7" />
          </div>
          <p className="ltr-field text-xs font-bold tracking-widest text-rose-600 uppercase">
            HTTP 403 • OWNER_ONLY
          </p>
          <h2 className="mt-2 text-xl font-bold text-slate-900">
            إدارة الأطباء محصورة بمالك العيادة فقط
          </h2>
          <p className="mt-2 text-sm text-slate-600">
            دورك النشط ({ROLE_LABELS_AR[effectiveViewRole]}) لا يملك صلاحية إضافة
            أو تعديل قائمة الأطباء.
          </p>
          <Link
            href={`/clinic/${clinic.slug}${querySuffix}`}
            className="mt-6 inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-800"
          >
            <ArrowRight className="h-4 w-4" />
            العودة إلى لوحة العيادة
          </Link>
        </section>
      </ClinicWorkspaceShell>
    );
  }

  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("doctors")
    .select(
      "id, clinic_id, user_id, full_name, specialty, slot_duration_minutes, commission_rate, is_active, created_at, updated_at"
    )
    .eq("clinic_id", clinic.id)
    .order("created_at", { ascending: false });

  const doctors = (data ?? []) as DoctorRow[];

  return (
    <ClinicWorkspaceShell
      workspace={workspace}
      activePath="doctors"
      currentRelativePath={`/clinic/${clinic.slug}/doctors`}
    >
      <DoctorsDirectoryClient clinicId={clinic.id} doctors={doctors} />
    </ClinicWorkspaceShell>
  );
}
