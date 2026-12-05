import { NextResponse } from "next/server";
import { z } from "zod";
import { projectPublicTicketStatus } from "@/lib/queue/logic";
import {
  buildRateLimitedJsonResponse,
  checkRateLimit,
  extractClientIpFromHeaders,
  RATE_LIMIT_POLICIES,
} from "@/lib/security/rate-limit";
import { createSupabaseAnonServerClient } from "@/lib/supabase/anon";
import { isSupabaseConfigured } from "@/lib/supabase/env";

const uuidSchema = z.string().uuid();

export async function GET(
  request: Request,
  context: { params: Promise<{ trackingToken: string }> }
) {
  const ip = extractClientIpFromHeaders(request.headers);
  const rl = await checkRateLimit(RATE_LIMIT_POLICIES.publicQueueTrack, ip);
  if (!rl.allowed) {
    return buildRateLimitedJsonResponse(rl);
  }

  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "NOT_CONFIGURED" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  const { trackingToken } = await context.params;
  const parsed = uuidSchema.safeParse(trackingToken);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "INVALID_TOKEN" },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const supabase = createSupabaseAnonServerClient();
  const { data, error } = await supabase.rpc("get_public_ticket_status", {
    target_tracking_token: parsed.data,
  });

  if (error || !data || typeof data !== "object") {
    return NextResponse.json(
      { error: "TICKET_NOT_FOUND_OR_DISABLED" },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }

  const projected = projectPublicTicketStatus(data as Record<string, unknown>);
  return NextResponse.json(projected, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}
