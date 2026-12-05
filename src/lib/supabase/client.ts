"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabasePublicEnv } from "@/lib/supabase/env";

let browserClient: SupabaseClient | null = null;

/**
 * Browser-safe Supabase client using ONLY public anon key.
 * All queries are governed by PostgreSQL Row Level Security (RLS).
 */
export function createSupabaseBrowserClient(): SupabaseClient {
  if (!browserClient) {
    const { url, anonKey } = requireSupabasePublicEnv();
    browserClient = createBrowserClient(url, anonKey);
  }
  return browserClient;
}
