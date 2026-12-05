import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabasePublicEnv } from "@/lib/supabase/env";

const PROTECTED_PAGE_PREFIXES = ["/admin", "/clinic"];
const PROTECTED_API_PREFIXES = ["/api/admin", "/api/clinics"];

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
      { status: 401 }
    );
  }

  if (!user && isProtectedPage) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(loginUrl);
  }

  // If an authenticated user visits /login, redirect to root router which sends them to their home.
  if (user && pathname === "/login") {
    const homeUrl = request.nextUrl.clone();
    homeUrl.pathname = "/";
    homeUrl.search = "";
    return NextResponse.redirect(homeUrl);
  }

  return response;
}
