import { headers } from "next/headers";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { AuditActorRole } from "@/types/database";

export interface WriteAuditLogInput {
  clinicId: string | null;
  actorUserId: string;
  actorRole: AuditActorRole;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata?: Record<string, unknown>;
}

export async function extractRequestIp(): Promise<string | null> {
  try {
    const hdrs = await headers();
    const forwarded = hdrs.get("x-forwarded-for");
    if (forwarded) {
      const first = forwarded.split(",")[0]?.trim();
      if (first) return first;
    }
    const realIp = hdrs.get("x-real-ip")?.trim();
    return realIp || null;
  } catch {
    return null;
  }
}

/**
 * Appends an immutable audit entry to public.audit_logs using the authenticated SSR client.
 * Governed by strict INSERT-only RLS policy `audit_logs_insert_controlled`.
 */
export async function writeAuditLog(input: WriteAuditLogInput): Promise<void> {
  const supabase = await createSupabaseServerClient();
  const ipAddress = await extractRequestIp();

  const { error } = await supabase.from("audit_logs").insert({
    clinic_id: input.clinicId,
    actor_user_id: input.actorUserId,
    actor_role: input.actorRole,
    action: input.action,
    entity_type: input.entityType,
    entity_id: input.entityId,
    metadata: input.metadata ?? {},
    ip_address: ipAddress,
  });

  if (error) {
    throw new Error(`Failed to persist audit log (${input.action}): ${error.message}`);
  }
}
