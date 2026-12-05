import { ShieldAlert } from "lucide-react";
import { z } from "zod";
import { PublicConfirmationCard } from "@/components/appointments/PublicConfirmationCard";
import { SetupRequiredBanner } from "@/components/common/SetupRequiredBanner";
import { createSupabaseAnonServerClient } from "@/lib/supabase/anon";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import type { PublicAppointmentPreview } from "@/types/database";

export const dynamic = "force-dynamic";

const uuidSchema = z.string().uuid();

interface ConfirmTokenPageProps {
  params: Promise<{ token: string }>;
}

export default async function ConfirmTokenPage({
  params,
}: ConfirmTokenPageProps) {
  if (!isSupabaseConfigured()) {
    return <SetupRequiredBanner />;
  }

  const { token } = await params;
  const parsed = uuidSchema.safeParse(token);

  let preview: PublicAppointmentPreview | null = null;
  if (parsed.success) {
    const supabase = createSupabaseAnonServerClient();
    const { data } = await supabase.rpc(
      "get_appointment_confirmation_preview",
      {
        target_token: parsed.data,
      }
    );

    const rows = (data ?? []) as PublicAppointmentPreview[];
    preview = rows[0] ?? null;
  }

  if (!preview) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-700 ring-1 ring-amber-200">
            <ShieldAlert className="h-7 w-7" />
          </div>
          <h1 className="text-lg font-bold text-slate-900">
            رابط تأكيد الموعد غير صالح
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-slate-600">
            قد يكون الرابط منتهي الصلاحية أو غير صحيح. يرجى التواصل مع العيادة
            للتحقق من موعدك.
          </p>
        </div>
      </main>
    );
  }

  const startDate = new Date(preview.starts_at);
  const formattedDateAr = new Intl.DateTimeFormat("ar-SA", {
    timeZone: "Asia/Riyadh",
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(startDate);
  const formattedTimeAr = new Intl.DateTimeFormat("ar-SA", {
    timeZone: "Asia/Riyadh",
    hour: "2-digit",
    minute: "2-digit",
  }).format(startDate);

  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-b from-slate-50 to-teal-50/40 p-4 sm:p-6">
      <PublicConfirmationCard
        token={token}
        preview={preview}
        formattedDateAr={formattedDateAr}
        formattedTimeAr={formattedTimeAr}
      />
    </main>
  );
}
