import { MonitorOff } from "lucide-react";
import { z } from "zod";
import { SetupRequiredBanner } from "@/components/common/SetupRequiredBanner";
import { QueueTvDisplayClient } from "@/components/queue/QueueTvDisplayClient";
import { projectPublicQueueBoard } from "@/lib/queue/logic";
import { createSupabaseAnonServerClient } from "@/lib/supabase/anon";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import type { PublicQueueBoardPayload } from "@/types/database";

export const dynamic = "force-dynamic";

const uuidSchema = z.string().uuid();

interface QueueTvPageProps {
  params: Promise<{ boardToken: string }>;
}

export default async function QueueTvPage({ params }: QueueTvPageProps) {
  if (!isSupabaseConfigured()) {
    return <SetupRequiredBanner />;
  }

  const { boardToken } = await params;
  const parsed = uuidSchema.safeParse(boardToken);

  let board: PublicQueueBoardPayload | null = null;
  if (parsed.success) {
    const supabase = createSupabaseAnonServerClient();
    const { data } = await supabase.rpc("get_public_queue_board", {
      target_board_token: parsed.data,
    });
    if (data && typeof data === "object") {
      board = projectPublicQueueBoard(data as Record<string, unknown>);
    }
  }

  if (!board) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 p-6 text-white">
        <div className="max-w-md rounded-3xl border border-slate-800 bg-slate-900 p-8 text-center">
          <MonitorOff className="mx-auto h-12 w-12 text-amber-400" />
          <h1 className="mt-4 text-xl font-bold">
            رابط شاشة الانتظار غير صالح أو غير مفعّل
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-slate-400">
            تحقق من تفعيل موديول طابور الانتظار الحي للعيادة ومن استخدام أحدث
            رابط شاشة من لوحة التحكم.
          </p>
        </div>
      </main>
    );
  }

  return (
    <QueueTvDisplayClient
      boardToken={boardToken}
      initialBoard={board}
      realtimeEnabled={isSupabaseConfigured()}
    />
  );
}
