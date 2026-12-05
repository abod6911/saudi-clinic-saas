import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import type { AppRole, ClinicMembershipRow } from "@/types/database";

export interface AuthenticatedContext {
  userId: string;
  email: string;
  isSuperAdmin: boolean;
  memberships: ClinicMembershipRow[];
}

export async function getAuthenticatedContext(): Promise<AuthenticatedContext | null> {
  if (!isSupabaseConfigured()) {
    return null;
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return null;
  }

  const { data: membershipRows } = await supabase
    .from("clinic_memberships")
    .select("id, clinic_id, user_id, role, is_active, created_at, updated_at")
    .eq("user_id", user.id)
    .eq("is_active", true);

  const memberships = (membershipRows ?? []) as ClinicMembershipRow[];
  const isSuperAdmin = memberships.some(
    (m) => m.role === "super_admin" && m.clinic_id === null && m.is_active
  );

  return {
    userId: user.id,
    email: user.email ?? "",
    isSuperAdmin,
    memberships,
  };
}

export function resolveRoleForClinic(
  ctx: AuthenticatedContext,
  clinicId: string
): AppRole | null {
  if (ctx.isSuperAdmin) {
    return "super_admin";
  }
  const membership = ctx.memberships.find(
    (m) => m.clinic_id === clinicId && m.is_active
  );
  return membership ? membership.role : null;
}
