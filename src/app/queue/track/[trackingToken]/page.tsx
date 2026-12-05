import { ShieldAlert } from "lucide-react";
import { z } from "zod";
import { SetupRequiredBanner } from "@/components/common/SetupRequiredBanner";
import { PatientQueueTrackerClient } from "@/components/queue/PatientQueueTrackerClient";
import { projectPublicTicketStatus } from "@/lib/queue/logic";
import { createSupabaseAnonServerClient } from "@/lib/supabase/anon";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import type { PublicTicketStatusPayload } from "@/types/database";

export const dynamic = "force-dynamic";

const uuidSchema = z.string().uuid();

interface QueueTrackPageProps {
  params: Promise<{ trackingToken: string }>;
}

export default async function QueueTrackPage({ params }: QueueTrackPageProps) {
  if (!isSupabaseConfigured()) {
    return <SetupRequiredBanner />;
  }

  const { trackingToken } = await params;
  const parsed = uuidSchema.safeParse(trackingToken);

  let ticket: PublicTicketStatusPayload | null = null;
  if (parsed.success) {
    const supabase = createSupabaseAnonServerClient();
    const { data } = await supabase.rpc("get_public_ticket_status", {
      target_tracking_token: parsed.data,
    });
    if (data && typeof data === "object") {
      ticket = projectPublicTicketStatus(data as Record<string, unknown>);
    }
  }

  if (!ticket) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-700 ring-1 ring-amber-200">
            <ShieldAlert className="h-7 w-7" />
          </div>
          <h1 className="text-lg font-bold text-slate-900">
            رابط تتبع التذكرة غير صالح
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-slate-600">
            قد تكون التذكرة منتهية أو أن خدمة طابور الانتظار الحي غير مفعّلة في
            هذه العيادة.
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-b from-slate-50 to-teal-50/40 p-4 sm:p-6">
      <PatientQueueTrackerClient
        trackingToken={trackingToken}
        initialTicket={ticket}
        realtimeEnabled={isSupabaseConfigured()}
      />
    </main>
  );
}
