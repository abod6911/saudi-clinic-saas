"use server";

import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import {
  ModuleDisabledError,
  requireClinicModule,
} from "@/lib/modules/resolver";
import { canTransitionQueueStatus } from "@/lib/queue/logic";
import {
  buildQueueTrackingUrl,
  generateLocalQrDataUrl,
} from "@/lib/queue/qr";
import { broadcastQueueRefresh } from "@/lib/queue/realtime";
import { writeAuditLog } from "@/lib/security/audit";
import { canAccessModule } from "@/lib/security/rbac";
import {
  getAuthenticatedContext,
  resolveRoleForClinic,
} from "@/lib/security/session";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  callNextQueueTicketSchema,
  issueQueueTicketSchema,
  recallQueueTicketSchema,
  rotateQueueBoardTokenSchema,
  updateQueueTicketStatusSchema,
  type CallNextQueueTicketInput,
  type IssueQueueTicketInput,
  type RecallQueueTicketInput,
  type RotateQueueBoardTokenInput,
  type UpdateQueueTicketStatusInput,
} from "@/lib/validation/schemas";
import type {
  AppRole,
  EffectiveModuleMap,
  QueueTicketRow,
  QueueTicketStatus,
} from "@/types/database";

export interface QueueActionResult<T = undefined> {
  ok: boolean;
  messageAr: string;
  data?: T;
  fieldErrors?: Record<string, string[] | undefined>;
}

async function requireLiveQueueContext(
  clinicId: string,
  allowedRoles: readonly AppRole[] = [
    "super_admin",
    "clinic_owner",
    "doctor",
    "receptionist",
  ]
): Promise<
  | {
      ok: true;
      userId: string;
      role: AppRole;
      clinicSlug: string;
      effectiveModules: EffectiveModuleMap;
      boardToken: string | null;
    }
  | { ok: false; result: QueueActionResult<never> }
> {
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      result: { ok: false, messageAr: "إعدادات Supabase غير مكتملة." },
    };
  }

  const ctx = await getAuthenticatedContext();
  if (!ctx) {
    return {
      ok: false,
      result: { ok: false, messageAr: "يرجى تسجيل الدخول أولاً." },
    };
  }

  const role = resolveRoleForClinic(ctx, clinicId);
  if (
    !role ||
    !allowedRoles.includes(role) ||
    !canAccessModule(role, "live_queue")
  ) {
    return {
      ok: false,
      result: {
        ok: false,
        messageAr: "غير مصرح لك بتنفيذ هذا الإجراء في موديول طابور الانتظار.",
      },
    };
  }

  let effectiveModules: EffectiveModuleMap;
  try {
    effectiveModules = await requireClinicModule(clinicId, "live_queue");
  } catch (err) {
    if (err instanceof ModuleDisabledError) {
      return {
        ok: false,
        result: { ok: false, messageAr: "الموديول غير مفعّل في باقتك الحالية" },
      };
    }
    throw err;
  }

  const supabase = await createSupabaseServerClient();
  const [clinicRes, boardRes] = await Promise.all([
    supabase.from("clinics").select("slug").eq("id", clinicId).maybeSingle(),
    supabase
      .from("clinic_queue_boards")
      .select("board_token")
      .eq("clinic_id", clinicId)
      .maybeSingle(),
  ]);

  if (!clinicRes.data || typeof clinicRes.data.slug !== "string") {
    return {
      ok: false,
      result: { ok: false, messageAr: "العيادة غير موجودة." },
    };
  }

  return {
    ok: true,
    userId: ctx.userId,
    role,
    clinicSlug: clinicRes.data.slug,
    effectiveModules,
    boardToken:
      typeof boardRes.data?.board_token === "string"
        ? boardRes.data.board_token
        : null,
  };
}

async function fetchLatestBoardToken(clinicId: string): Promise<string | null> {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("clinic_queue_boards")
    .select("board_token")
    .eq("clinic_id", clinicId)
    .maybeSingle();
  return typeof data?.board_token === "string" ? data.board_token : null;
}

export async function issueQueueTicketAction(
  rawInput: IssueQueueTicketInput
): Promise<
  QueueActionResult<{
    ticket: QueueTicketRow;
    trackingUrl: string;
    qrDataUrl: string;
  }>
> {
  const parsed = issueQueueTicketSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "يرجى مراجعة بيانات إصدار التذكرة.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const auth = await requireLiveQueueContext(parsed.data.clinicId);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("issue_queue_ticket", {
    target_clinic_id: parsed.data.clinicId,
    target_doctor_id: parsed.data.doctorId,
    target_patient_id: parsed.data.patientId,
    target_queue_date: parsed.data.queueDate,
    target_appointment_id: parsed.data.appointmentId,
    target_priority: parsed.data.priority,
    target_room_label: parsed.data.roomLabel,
  });

  if (error || !data) {
    const isDuplicateAppt = error?.code === "23505";
    return {
      ok: false,
      messageAr: isDuplicateAppt
        ? "تم إصدار تذكرة انتظار نشطة لهذا الموعد بالفعل."
        : `تعذّر إصدار التذكرة: ${error?.message ?? "خطأ غير معروف"}`,
    };
  }

  const ticket = data as QueueTicketRow;
  const trackingUrl = buildQueueTrackingUrl(ticket.public_tracking_token);
  const qrDataUrl = await generateLocalQrDataUrl(trackingUrl);

  const boardToken =
    auth.boardToken ?? (await fetchLatestBoardToken(parsed.data.clinicId));
  await broadcastQueueRefresh(boardToken);

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/live_queue`);
  revalidatePath(`/clinic/${auth.clinicSlug}/modules/appointments_whatsapp`);

  return {
    ok: true,
    messageAr: `تم إصدار التذكرة ${ticket.ticket_code} بنجاح.`,
    data: {
      ticket,
      trackingUrl,
      qrDataUrl,
    },
  };
}

export async function callNextQueueTicketAction(
  rawInput: CallNextQueueTicketInput
): Promise<
  QueueActionResult<{
    ticket: QueueTicketRow | null;
    completedPreviousId: string | null;
  }>
> {
  const parsed = callNextQueueTicketSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      messageAr: "يرجى اختيار الطبيب قبل النداء على المريض التالي.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  const auth = await requireLiveQueueContext(parsed.data.clinicId);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("call_next_queue_ticket", {
    target_clinic_id: parsed.data.clinicId,
    target_doctor_id: parsed.data.doctorId,
    target_queue_date: parsed.data.queueDate,
    target_room_label: parsed.data.roomLabel,
    auto_complete_current: parsed.data.autoCompleteCurrent,
  });

  if (error || !data) {
    return {
      ok: false,
      messageAr: `تعذّر النداء على المريض التالي: ${error?.message ?? "خطأ غير معروف"}`,
    };
  }

  const payload = data as {
    ok?: boolean;
    ticket?: QueueTicketRow | null;
    completed_previous_id?: string | null;
    message_ar?: string;
  };

  await broadcastQueueRefresh(auth.boardToken);
  revalidatePath(`/clinic/${auth.clinicSlug}/modules/live_queue`);
  revalidatePath(`/clinic/${auth.clinicSlug}/modules/appointments_whatsapp`);

  return {
    ok: Boolean(payload.ok),
    messageAr: payload.message_ar ?? "تم تحديث الطابور.",
    data: {
      ticket: payload.ticket ?? null,
      completedPreviousId: payload.completed_previous_id ?? null,
    },
  };
}

export async function updateQueueTicketStatusAction(
  rawInput: UpdateQueueTicketStatusInput
): Promise<QueueActionResult> {
  const parsed = updateQueueTicketStatusSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { ok: false, messageAr: "بيانات تحديث التذكرة غير صالحة." };
  }

  const auth = await requireLiveQueueContext(parsed.data.clinicId);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();
  const { data: current, error: fetchError } = await supabase
    .from("queue_tickets")
    .select("id, ticket_code, status, appointment_id, room_label")
    .eq("id", parsed.data.ticketId)
    .eq("clinic_id", parsed.data.clinicId)
    .maybeSingle();

  if (fetchError || !current) {
    return { ok: false, messageAr: "التذكرة غير موجودة." };
  }

  const prevStatus = current.status as QueueTicketStatus;
  const nextStatus = parsed.data.status;

  if (!canTransitionQueueStatus(prevStatus, nextStatus)) {
    return {
      ok: false,
      messageAr: "لا يمكن الانتقال إلى هذه الحالة من الوضع الحالي للتذكرة.",
    };
  }

  const nowIso = new Date().toISOString();
  const updateFields: Record<string, unknown> = {
    status: nextStatus,
  };

  if (parsed.data.roomLabel) {
    updateFields.room_label = parsed.data.roomLabel;
  }
  if (nextStatus === "called") {
    updateFields.called_at = nowIso;
  } else if (nextStatus === "in_room") {
    updateFields.started_at = nowIso;
  } else if (nextStatus === "completed") {
    updateFields.completed_at = nowIso;
  }

  const { error: updateError } = await supabase
    .from("queue_tickets")
    .update(updateFields)
    .eq("id", parsed.data.ticketId)
    .eq("clinic_id", parsed.data.clinicId);

  if (updateError) {
    return {
      ok: false,
      messageAr: `تعذّر تحديث التذكرة: ${updateError.message}`,
    };
  }

  // Optional sync with appointments_whatsapp when enabled
  if (
    typeof current.appointment_id === "string" &&
    auth.effectiveModules.appointments_whatsapp
  ) {
    if (nextStatus === "in_room" || nextStatus === "called") {
      await supabase
        .from("appointments")
        .update({ status: "in_progress" })
        .eq("id", current.appointment_id)
        .eq("clinic_id", parsed.data.clinicId)
        .in("status", ["scheduled", "waiting"]);
    } else if (nextStatus === "completed") {
      await supabase
        .from("appointments")
        .update({ status: "completed" })
        .eq("id", current.appointment_id)
        .eq("clinic_id", parsed.data.clinicId)
        .in("status", ["waiting", "in_progress"]);
    }
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "queue.ticket_status_changed",
    entityType: "queue_ticket",
    entityId: parsed.data.ticketId,
    metadata: {
      ticketCode: current.ticket_code,
      previousStatus: prevStatus,
      nextStatus,
      roomLabel: parsed.data.roomLabel ?? current.room_label,
    },
  });

  await broadcastQueueRefresh(auth.boardToken);
  revalidatePath(`/clinic/${auth.clinicSlug}/modules/live_queue`);
  revalidatePath(`/clinic/${auth.clinicSlug}/modules/appointments_whatsapp`);

  return {
    ok: true,
    messageAr: `تم تحديث حالة التذكرة ${current.ticket_code as string} بنجاح.`,
  };
}

export async function recallQueueTicketAction(
  rawInput: RecallQueueTicketInput
): Promise<QueueActionResult> {
  const parsed = recallQueueTicketSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { ok: false, messageAr: "بيانات إعادة النداء غير صالحة." };
  }

  const auth = await requireLiveQueueContext(parsed.data.clinicId);
  if (!auth.ok) return auth.result;

  const supabase = await createSupabaseServerClient();
  const { data: current } = await supabase
    .from("queue_tickets")
    .select("id, ticket_code, status, room_label")
    .eq("id", parsed.data.ticketId)
    .eq("clinic_id", parsed.data.clinicId)
    .maybeSingle();

  if (!current || (current.status !== "called" && current.status !== "in_room")) {
    return {
      ok: false,
      messageAr: "إعادة النداء متاحة للتذاكر قيد النداء فقط.",
    };
  }

  const { error } = await supabase
    .from("queue_tickets")
    .update({
      called_at: new Date().toISOString(),
      room_label: parsed.data.roomLabel ?? current.room_label,
    })
    .eq("id", parsed.data.ticketId)
    .eq("clinic_id", parsed.data.clinicId);

  if (error) {
    return { ok: false, messageAr: `تعذّر إعادة النداء: ${error.message}` };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "queue.ticket_recalled",
    entityType: "queue_ticket",
    entityId: parsed.data.ticketId,
    metadata: {
      ticketCode: current.ticket_code,
      roomLabel: parsed.data.roomLabel ?? current.room_label,
    },
  });

  await broadcastQueueRefresh(auth.boardToken);
  revalidatePath(`/clinic/${auth.clinicSlug}/modules/live_queue`);

  return {
    ok: true,
    messageAr: `تمت إعادة النداء على التذكرة ${current.ticket_code as string} على شاشة الانتظار.`,
  };
}

export async function rotateQueueBoardTokenAction(
  rawInput: RotateQueueBoardTokenInput
): Promise<QueueActionResult<{ boardToken: string }>> {
  const parsed = rotateQueueBoardTokenSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { ok: false, messageAr: "بيانات تدوير الرابط غير صالحة." };
  }

  // Strictly clinic_owner or super_admin only!
  const auth = await requireLiveQueueContext(parsed.data.clinicId, [
    "super_admin",
    "clinic_owner",
  ]);
  if (!auth.ok) return auth.result;

  const nextToken = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  const supabase = await createSupabaseServerClient();

  const { error } = await supabase.from("clinic_queue_boards").upsert(
    {
      clinic_id: parsed.data.clinicId,
      board_token: nextToken,
      is_active: true,
      display_title_ar: parsed.data.displayTitleAr ?? "شاشة الانتظار الذكية",
      rotated_at: nowIso,
    },
    { onConflict: "clinic_id" }
  );

  if (error) {
    return {
      ok: false,
      messageAr: `تعذّر تدوير رابط شاشة الانتظار: ${error.message}`,
    };
  }

  await writeAuditLog({
    clinicId: parsed.data.clinicId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: "queue.board_token_rotated",
    entityType: "clinic_queue_board",
    entityId: parsed.data.clinicId,
    metadata: {
      rotatedAt: nowIso,
    },
  });

  // Notify previous TV screen to refresh (which will cleanly show inactive token)
  if (auth.boardToken) {
    await broadcastQueueRefresh(auth.boardToken);
  }

  revalidatePath(`/clinic/${auth.clinicSlug}/modules/live_queue`);

  return {
    ok: true,
    messageAr:
      "تم تدوير رابط شاشة الانتظار وإبطال الرابط القديم بنجاح وتوثيق العملية.",
    data: { boardToken: nextToken },
  };
}
