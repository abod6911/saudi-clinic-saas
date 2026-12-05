import { notFound } from "next/navigation";
import { ClinicWorkspaceShell } from "@/components/clinic/ClinicWorkspaceShell";
import { PatientsDirectoryClient } from "@/components/clinic/PatientsDirectoryClient";
import { SetupRequiredBanner } from "@/components/common/SetupRequiredBanner";
import { loadClinicWorkspaceContext } from "@/lib/clinic/loader";
import { canAccessModule } from "@/lib/security/rbac";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { PatientRow } from "@/types/database";

export const dynamic = "force-dynamic";

interface ClinicPatientsPageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ as?: string; highlight?: string }>;
}

export default async function ClinicPatientsPage({
  params,
  searchParams,
}: ClinicPatientsPageProps) {
  if (!isSupabaseConfigured()) {
    return <SetupRequiredBanner />;
  }

  const { slug } = await params;
  const { as: previewAs, highlight } = await searchParams;
  const workspace = await loadClinicWorkspaceContext(slug, previewAs);

  if (!workspace) {
    notFound();
  }

  const { clinic, effectiveModules, effectiveViewRole, isSuperAdmin } =
    workspace;
  const querySuffix = isSuperAdmin ? `?as=${effectiveViewRole}` : "";
  const canQuickBook =
    effectiveModules.appointments_whatsapp &&
    canAccessModule(effectiveViewRole, "appointments_whatsapp");

  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("patients")
    .select(
      "id, clinic_id, full_name, phone, phone_last4, national_id, gender, date_of_birth, notes, created_by, created_at, updated_at"
    )
    .eq("clinic_id", clinic.id)
    .order("created_at", { ascending: false })
    .limit(50);

  const patients = (data ?? []) as PatientRow[];

  return (
    <ClinicWorkspaceShell
      workspace={workspace}
      activePath="patients"
      currentRelativePath={`/clinic/${clinic.slug}/patients`}
    >
      <PatientsDirectoryClient
        clinicId={clinic.id}
        clinicSlug={clinic.slug}
        querySuffix={querySuffix}
        canQuickBook={canQuickBook}
        patients={patients}
        highlightedPatientId={highlight}
      />
    </ClinicWorkspaceShell>
  );
}
