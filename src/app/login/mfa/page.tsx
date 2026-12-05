import { redirect } from "next/navigation";
import { SetupRequiredBanner } from "@/components/common/SetupRequiredBanner";
import { MfaChallengeClient } from "@/components/security/MfaChallengeClient";
import { getAuthenticatedContext } from "@/lib/security/session";
import { isSupabaseConfigured } from "@/lib/supabase/env";

export const dynamic = "force-dynamic";

interface MfaChallengePageProps {
  searchParams: Promise<{ next?: string }>;
}

export default async function MfaChallengePage({
  searchParams,
}: MfaChallengePageProps) {
  if (!isSupabaseConfigured()) {
    return <SetupRequiredBanner />;
  }

  const ctx = await getAuthenticatedContext();
  if (!ctx) {
    redirect("/login");
  }

  const params = await searchParams;
  const rawNext = typeof params.next === "string" ? params.next : "/";
  const safeNext =
    rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "/";

  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-b from-slate-50 to-teal-50/40 p-6">
      <MfaChallengeClient userEmail={ctx.email} nextPath={safeNext} />
    </main>
  );
}
