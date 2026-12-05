import { getSupabasePublicEnv } from "@/lib/supabase/env";

export const QUEUE_REFRESH_EVENT = "queue_updated";
export const QUEUE_FALLBACK_POLL_MS = 15_000;

export function getQueueBroadcastChannelName(boardToken: string): string {
  return `queue_refresh:${boardToken}`;
}

/**
 * Server-side Zero-PII Supabase Realtime Broadcast emitter.
 * Sends ONLY `{ type: 'queue_updated', ts }` on `queue_refresh:<boardToken>`
 * so TV screens and patient QR trackers immediately re-fetch their Zero-PII public RPCs.
 * Never includes any patient or clinic PII in the broadcast payload.
 */
export async function broadcastQueueRefresh(
  boardToken: string | null | undefined
): Promise<void> {
  if (!boardToken) {
    return;
  }

  const env = getSupabasePublicEnv();
  if (!env) {
    return;
  }

  const endpoint = `${env.url.replace(/\/+$/, "")}/realtime/v1/api/broadcast`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);

  try {
    await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: env.anonKey,
        Authorization: `Bearer ${env.anonKey}`,
      },
      body: JSON.stringify({
        messages: [
          {
            topic: getQueueBroadcastChannelName(boardToken),
            event: QUEUE_REFRESH_EVENT,
            payload: {
              type: QUEUE_REFRESH_EVENT,
              ts: new Date().toISOString(),
            },
          },
        ],
      }),
      signal: controller.signal,
    });
  } catch {
    // Best-effort broadcast: clients retain a resilient 15-second fallback poll.
  } finally {
    clearTimeout(timeout);
  }
}
