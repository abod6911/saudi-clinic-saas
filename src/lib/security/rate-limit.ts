import { NextResponse } from "next/server";

export interface RateLimitPolicy {
  readonly id: string;
  readonly limit: number;
  readonly windowSeconds: number;
}

export interface RateLimitResult {
  readonly allowed: boolean;
  readonly limit: number;
  readonly remaining: number;
  readonly retryAfterSeconds: number;
}

export const RATE_LIMIT_POLICIES = {
  publicQueueBoard: {
    id: "public_queue_board",
    limit: 60,
    windowSeconds: 60,
  },
  publicQueueTrack: {
    id: "public_queue_track",
    limit: 60,
    windowSeconds: 60,
  },
  publicReviewGet: {
    id: "public_review_get",
    limit: 30,
    windowSeconds: 60,
  },
  publicReviewPost: {
    id: "public_review_post",
    limit: 15,
    windowSeconds: 60,
  },
  publicConfirmAction: {
    id: "public_confirm_action",
    limit: 15,
    windowSeconds: 60,
  },
  loginAttempt: {
    id: "login_attempt",
    limit: 10,
    windowSeconds: 60,
  },
} as const satisfies Record<string, RateLimitPolicy>;

export function extractClientIpFromHeaders(
  headers: Pick<Headers, "get">
): string {
  const cfIp = headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp.slice(0, 64);

  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 64);

  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }

  return "unknown";
}

export class InMemorySlidingWindowLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly maxKeys: number;

  constructor(maxKeys: number = 10_000) {
    this.maxKeys = maxKeys;
  }

  check(
    policy: RateLimitPolicy,
    identifier: string,
    nowMs: number = Date.now()
  ): RateLimitResult {
    const windowMs = policy.windowSeconds * 1000;
    const cutoffMs = nowMs - windowMs;
    const key = `${policy.id}:${identifier}`;

    const existing = this.buckets.get(key) ?? [];
    const recent = existing.filter((ts) => ts > cutoffMs);

    if (recent.length >= policy.limit) {
      const oldestInWindow = recent[0] ?? nowMs;
      const retryAfterMs = Math.max(1000, oldestInWindow + windowMs - nowMs);
      this.buckets.set(key, recent);
      return {
        allowed: false,
        limit: policy.limit,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    recent.push(nowMs);
    this.buckets.set(key, recent);

    if (this.buckets.size > this.maxKeys) {
      this.prune(cutoffMs);
    }

    return {
      allowed: true,
      limit: policy.limit,
      remaining: Math.max(0, policy.limit - recent.length),
      retryAfterSeconds: 0,
    };
  }

  clear(): void {
    this.buckets.clear();
  }

  private prune(cutoffMs: number): void {
    for (const [k, timestamps] of this.buckets.entries()) {
      const kept = timestamps.filter((ts) => ts > cutoffMs);
      if (kept.length === 0) {
        this.buckets.delete(k);
      } else {
        this.buckets.set(k, kept);
      }
    }
  }
}

const defaultMemoryLimiter = new InMemorySlidingWindowLimiter();

async function checkUpstashRateLimit(
  policy: RateLimitPolicy,
  identifier: string,
  restUrl: string,
  restToken: string
): Promise<RateLimitResult | null> {
  const bucketKey = `rl:${policy.id}:${identifier}`;
  const cleanUrl = restUrl.replace(/\/+$/, "");

  try {
    const response = await fetch(`${cleanUrl}/pipeline`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${restToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([
        ["INCR", bucketKey],
        ["EXPIRE", bucketKey, policy.windowSeconds, "NX"],
        ["TTL", bucketKey],
      ]),
      cache: "no-store",
    });

    if (!response.ok) return null;

    const results = (await response.json()) as Array<{
      result?: number | string | null;
    }>;

    const count = Number(results[0]?.result ?? 0);
    const ttl = Number(results[2]?.result ?? policy.windowSeconds);
    const retryAfterSeconds =
      Number.isFinite(ttl) && ttl > 0 ? Math.ceil(ttl) : policy.windowSeconds;

    if (!Number.isFinite(count) || count <= 0) return null;

    if (count > policy.limit) {
      return {
        allowed: false,
        limit: policy.limit,
        remaining: 0,
        retryAfterSeconds,
      };
    }

    return {
      allowed: true,
      limit: policy.limit,
      remaining: Math.max(0, policy.limit - count),
      retryAfterSeconds: 0,
    };
  } catch {
    return null;
  }
}

/**
 * Checks a rate-limit policy for the given identifier (typically client IP).
 * Uses Upstash Redis REST when `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`
 * are configured for multi-instance deployments, with safe in-memory fallback.
 */
export async function checkRateLimit(
  policy: RateLimitPolicy,
  identifier: string
): Promise<RateLimitResult> {
  const upstashUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();

  if (upstashUrl && upstashToken) {
    const remote = await checkUpstashRateLimit(
      policy,
      identifier,
      upstashUrl,
      upstashToken
    );
    if (remote) return remote;
  }

  return defaultMemoryLimiter.check(policy, identifier);
}

export function buildRateLimitedJsonResponse(
  result: RateLimitResult,
  messageAr: string = "تم تجاوز الحد المسموح للطلبات مؤقتاً. يرجى المحاولة بعد قليل."
): NextResponse {
  return NextResponse.json(
    {
      ok: false,
      error: "RATE_LIMITED",
      messageAr,
      message_ar: messageAr,
      retryAfterSeconds: result.retryAfterSeconds,
    },
    {
      status: 429,
      headers: {
        "Retry-After": String(Math.max(1, result.retryAfterSeconds)),
        "X-RateLimit-Limit": String(result.limit),
        "X-RateLimit-Remaining": "0",
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    }
  );
}
