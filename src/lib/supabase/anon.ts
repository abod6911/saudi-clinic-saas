import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { requireSupabasePublicEnv } from "@/lib/supabase/env";

/**
 * Stateless public anon Supabase client for unauthenticated zero-PII RPCs
 * (such as `/confirm/[token]` calling `get_appointment_confirmation_preview`
 * and `respond_to_appointment_token`). Never uses service_role.
 */
export function createSupabaseAnonServerClient(): SupabaseClient {
  const { url, anonKey } = requireSupabasePublicEnv();
  return createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
