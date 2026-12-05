import { NextResponse } from "next/server";
import { z } from "zod";
import { projectPublicQueueBoard } from "@/lib/queue/logic";
import { createSupabaseAnonServerClient } from "@/lib/supabase/anon";
import { isSupabaseConfigured } from "@/lib/supabase/env";

const uuidSchema = z.string().uuid();

export async function GET(
  _request: Request,
  context: { params: Promise<{ boardToken: string }> }
) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "NOT_CONFIGURED" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  const { boardToken } = await context.params;
  const parsed = uuidSchema.safeParse(boardToken);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "INVALID_TOKEN" },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const supabase = createSupabaseAnonServerClient();
  const { data, error } = await supabase.rpc("get_public_queue_board", {
    target_board_token: parsed.data,
  });

  if (error || !data || typeof data !== "object") {
    return NextResponse.json(
      { error: "BOARD_INACTIVE_OR_NOT_FOUND" },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }

  const projected = projectPublicQueueBoard(data as Record<string, unknown>);
  return NextResponse.json(projected, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}
