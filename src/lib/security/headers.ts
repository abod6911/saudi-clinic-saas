export interface SecurityHeaderEntry {
  readonly key: string;
  readonly value: string;
}

function extractOriginsForSupabase(supabaseUrl: string | null | undefined): {
  httpsOrigin: string | null;
  wssOrigin: string | null;
} {
  if (!supabaseUrl) return { httpsOrigin: null, wssOrigin: null };
  try {
    const parsed = new URL(supabaseUrl.trim());
    const httpsOrigin = `${parsed.protocol}//${parsed.host}`;
    const wsProtocol = parsed.protocol === "https:" ? "wss:" : "ws:";
    const wssOrigin = `${wsProtocol}//${parsed.host}`;
    return { httpsOrigin, wssOrigin };
  } catch {
    return { httpsOrigin: null, wssOrigin: null };
  }
}

/**
 * Builds a strict Content-Security-Policy compatible with Next.js App Router,
 * Tailwind CSS, Supabase HTTPS/WSS Realtime, and local `<canvas>` QR rendering.
 * Never allows `unsafe-eval` in production.
 */
export function buildContentSecurityPolicy(options?: {
  isProduction?: boolean;
  supabaseUrl?: string | null;
}): string {
  const isProduction = options?.isProduction ?? process.env.NODE_ENV === "production";
  const { httpsOrigin, wssOrigin } = extractOriginsForSupabase(
    options?.supabaseUrl ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  );

  const scriptSrc = [
    "'self'",
    "'unsafe-inline'",
    ...(isProduction ? [] : ["'unsafe-eval'"]),
  ];

  const connectSrc = [
    "'self'",
    "https://*.supabase.co",
    "wss://*.supabase.co",
    ...(httpsOrigin ? [httpsOrigin] : []),
    ...(wssOrigin ? [wssOrigin] : []),
  ];

  const imgSrc = [
    "'self'",
    "data:",
    "blob:",
    "https://*.supabase.co",
    ...(httpsOrigin ? [httpsOrigin] : []),
  ];

  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    `script-src ${scriptSrc.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src ${imgSrc.join(" ")}`,
    "font-src 'self' data:",
    `connect-src ${connectSrc.join(" ")}`,
    "worker-src 'self' blob:",
    ...(isProduction ? ["upgrade-insecure-requests"] : []),
  ];

  return directives.join("; ");
}

export function getSecurityHeaders(options?: {
  isProduction?: boolean;
  supabaseUrl?: string | null;
}): SecurityHeaderEntry[] {
  const isProduction = options?.isProduction ?? process.env.NODE_ENV === "production";

  const headers: SecurityHeaderEntry[] = [
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "no-referrer" },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=()",
    },
    { key: "X-DNS-Prefetch-Control", value: "off" },
    {
      key: "Content-Security-Policy",
      value: buildContentSecurityPolicy({
        isProduction,
        supabaseUrl: options?.supabaseUrl,
      }),
    },
  ];

  if (isProduction) {
    headers.push({
      key: "Strict-Transport-Security",
      value: "max-age=63072000; includeSubDomains; preload",
    });
  }

  return headers;
}
