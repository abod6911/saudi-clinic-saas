import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  evaluateMfaRequirement,
  isPrivilegedMfaEnforcedFromEnv,
  type AssuranceLevel,
} from "@/lib/security/mfa";
import { getSupabasePublicEnv } from "@/lib/supabase/env";

const PROTECTED_PAGE_PREFIXES = ["/admin", "/clinic", "/security", "/login/mfa"];
const PROTECTED_API_PREFIXES = ["/api/admin", "/api/clinics"];
const MFA_ENFORCED_PAGE_PREFIXES = ["/admin", "/clinic"];
const MFA_ENFORCED_API_PREFIXES = ["/api/admin", "/api/clinics"];

function matchesPrefix(pathname: string, prefixes: readonly string[]): boolean {
  return prefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export async function updateSessionAndGuard(
  request: NextRequest
): Promise<NextResponse> {
  const pathname = request.nextUrl.pathname;
  const isProtectedPage = matchesPrefix(pathname, PROTECTED_PAGE_PREFIXES);
  const isProtectedApi = matchesPrefix(pathname, PROTECTED_API_PREFIXES);

  const env = getSupabasePublicEnv();
  if (!env) {
    if (isProtectedApi) {
      return NextResponse.json(
        {
          error: "SUPABASE_NOT_CONFIGURED",
          message:
            "إعدادات Supabase غير مكتملة. يرجى ضبط المتغيرات البيئية في .env.local.",
        },
        { status: 503 }
      );
    }
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(env.url, env.anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  // Always verify user via getUser() rather than trusting unverified session cookies.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user && isProtectedApi) {
    return NextResponse.json(
      {
        error: "UNAUTHORIZED",
        message: "يجب تسجيل الدخول للوصول إلى هذه الخدمة.",
      },
      {
        status: 401,
        headers: { "Cache-Control": "no-store, private" },
      }
    );
  }

  if (!user && isProtectedPage) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Enforce MFA AAL2 step-up & optional privileged MFA enrollment on /admin, /clinic, and their APIs
  const needsMfaCheck =
    Boolean(user) &&
    (matchesPrefix(pathname, MFA_ENFORCED_PAGE_PREFIXES) ||
      matchesPrefix(pathname, MFA_ENFORCED_API_PREFIXES));

  if (user && needsMfaCheck) {
    const { data: aalData } =
      await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    const currentLevel = (aalData?.currentLevel ?? null) as AssuranceLevel;
    const nextLevel = (aalData?.nextLevel ?? null) as AssuranceLevel;
    const hasVerifiedTotpFactor = nextLevel === "aal2";
    const enforcePrivilegedMfa = isPrivilegedMfaEnforcedFromEnv();

    let isPrivilegedRole = user.app_metadata?.role === "super_admin";
    if (enforcePrivilegedMfa && !isPrivilegedRole && !hasVerifiedTotpFactor) {
      const { data: ownerRows } = await supabase
        .from("clinic_memberships")
        .select("id")
        .eq("user_id", user.id)
        .eq("role", "clinic_owner")
        .eq("is_active", true)
        .limit(1);
      isPrivilegedRole = Boolean(ownerRows && ownerRows.length > 0);
    }

    const decision = evaluateMfaRequirement({
      currentLevel,
      nextLevel,
      hasVerifiedTotpFactor,
      isPrivilegedRole,
      enforcePrivilegedMfa,
    });

    if (decision.action === "require_challenge") {
      if (isProtectedApi) {
        return NextResponse.json(
          {
            error: "MFA_REQUIRED",
            message: "يلزم إكمال التحقق الثنائي (AAL2) أولاً.",
          },
          { status: 403, headers: { "Cache-Control": "no-store, private" } }
        );
      }
      const mfaUrl = request.nextUrl.clone();
      mfaUrl.pathname = "/login/mfa";
      mfaUrl.search = "";
      mfaUrl.searchParams.set("next", pathname);
      return NextResponse.redirect(mfaUrl);
    }

    if (decision.action === "require_enrollment") {
      if (isProtectedApi) {
        return NextResponse.json(
          {
            error: "MFA_ENROLLMENT_REQUIRED",
            message: "يلزم تفعيل المصادقة الثنائية (2FA) لحسابك أولاً.",
          },
          { status: 403, headers: { "Cache-Control": "no-store, private" } }
        );
      }
      const enrollUrl = request.nextUrl.clone();
      enrollUrl.pathname = "/security/mfa";
      enrollUrl.search = "";
      enrollUrl.searchParams.set("required", "1");
      enrollUrl.searchParams.set("next", pathname);
      return NextResponse.redirect(enrollUrl);
    }
  }

  // If an authenticated user visits /login, redirect to root router (or /login/mfa if AAL2 pending).
  if (user && pathname === "/login") {
    const { data: aalData } =
      await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aalData?.nextLevel === "aal2" && aalData.currentLevel !== "aal2") {
      const mfaUrl = request.nextUrl.clone();
      mfaUrl.pathname = "/login/mfa";
      return NextResponse.redirect(mfaUrl);
    }

    const homeUrl = request.nextUrl.clone();
    homeUrl.pathname = "/";
    homeUrl.search = "";
    return NextResponse.redirect(homeUrl);
  }

  if (isProtectedApi) {
    response.headers.set(
      "Cache-Control",
      "no-store, no-cache, must-revalidate, private"
    );
  }

  return response;
}
