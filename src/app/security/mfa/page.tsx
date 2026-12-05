import { redirect } from "next/navigation";
import { SetupRequiredBanner } from "@/components/common/SetupRequiredBanner";
import { MfaSettingsClient } from "@/components/security/MfaSettingsClient";
import { clampIdleTimeoutMinutes } from "@/lib/security/idle";
import { getAuthenticatedContext } from "@/lib/security/session";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

interface MfaSettingsPageProps {
  searchParams: Promise<{ required?: string; next?: string }>;
}

export default async function MfaSettingsPage({
  searchParams,
}: MfaSettingsPageProps) {
  if (!isSupabaseConfigured()) {
    return <SetupRequiredBanner />;
  }

  const ctx = await getAuthenticatedContext();
  if (!ctx) {
    redirect("/login?next=/security/mfa");
  }

  const params = await searchParams;
  const requiredEnrollment = params.required === "1";
  const rawNext = typeof params.next === "string" ? params.next : "/";
  const safeNext =
    rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "/";

  let ownedClinic: {
    id: string;
    name: string;
    idleTimeoutMinutes: number;
    requireOwnerMfa: boolean;
  } | null = null;

  const ownerMembership = ctx.memberships.find(
    (m) => m.role === "clinic_owner" && typeof m.clinic_id === "string"
  );
  if (ownerMembership && ownerMembership.clinic_id) {
    const ownedClinicId = ownerMembership.clinic_id;
    const supabase = await createSupabaseServerClient();
    const { data: clinicRow } = await supabase
      .from("clinics")
      .select("id, name")
      .eq("id", ownedClinicId)
      .maybeSingle();

    if (clinicRow && typeof clinicRow.name === "string") {
      let idleTimeoutMinutes = 10;
      let requireOwnerMfa = false;
      try {
        const { data: policyRow } = await supabase
          .from("clinic_security_policies")
          .select("idle_timeout_minutes, require_owner_mfa")
          .eq("clinic_id", ownedClinicId)
          .maybeSingle();
        if (policyRow) {
          idleTimeoutMinutes = clampIdleTimeoutMinutes(
            policyRow.idle_timeout_minutes as number | null
          );
          requireOwnerMfa = Boolean(policyRow.require_owner_mfa);
        }
      } catch {
        // Gracefully use defaults if 0008 is not yet applied
      }

      ownedClinic = {
        id: ownedClinicId,
        name: clinicRow.name,
        idleTimeoutMinutes,
        requireOwnerMfa,
      };
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 sm:px-6 lg:px-8">
      <MfaSettingsClient
        userEmail={ctx.email}
        requiredEnrollment={requiredEnrollment}
        nextPath={safeNext}
        ownedClinic={ownedClinic}
      />
    </main>
  );
}
