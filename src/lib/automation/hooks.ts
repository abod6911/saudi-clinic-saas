import { getClinicEffectiveModules } from "@/lib/modules/resolver";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { sendWhatsAppReviewInvite } from "@/lib/whatsapp/provider";

export interface TriggerAutoRecallInput {
  readonly clinicId: string;
  readonly patientId: string;
  readonly doctorId?: string | null;
  readonly appointmentId?: string | null;
  readonly invoiceId?: string | null;
}

export interface TriggerAutoRecallResult {
  readonly triggered: boolean;
  readonly tasksCreated: number;
}

/**
 * Fail-safe cross-module automation hook for Module 5 (`auto_recall`).
 * - Checks effective feature flags first.
 * - Uses controlled SECURITY DEFINER RPC so doctors/receptionists completing visits
 *   or invoices can enqueue deduplicated recall tasks without weakening table RLS.
 * - NEVER throws: a disabled module or transient failure must never block visit completion or billing.
 */
export async function triggerAutoRecallForCompletedVisit(
  input: TriggerAutoRecallInput
): Promise<TriggerAutoRecallResult> {
  try {
    const effective = await getClinicEffectiveModules(input.clinicId);
    if (!effective.auto_recall) {
      return { triggered: false, tasksCreated: 0 };
    }

    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("enqueue_auto_recall_for_visit", {
      target_clinic_id: input.clinicId,
      target_patient_id: input.patientId,
      target_doctor_id: input.doctorId ?? null,
      target_appointment_id: input.appointmentId ?? null,
      target_invoice_id: input.invoiceId ?? null,
    });

    if (error) {
      return { triggered: false, tasksCreated: 0 };
    }

    const tasksCreated = typeof data === "number" ? data : 0;
    return { triggered: tasksCreated > 0, tasksCreated };
  } catch {
    return { triggered: false, tasksCreated: 0 };
  }
}

export interface TriggerSmartReviewInput {
  readonly clinicId: string;
  readonly patientId: string;
  readonly doctorId?: string | null;
  readonly invoiceId: string;
}

export interface TriggerSmartReviewResult {
  readonly triggered: boolean;
  readonly inviteId: string | null;
}

interface EnqueueSmartReviewRpcPayload {
  created?: boolean;
  invite_id?: string;
  invite_token?: string;
  recipient_phone?: string;
  clinic_name?: string;
  doctor_name?: string;
}

/**
 * Fail-safe cross-module automation hook for Module 6 (`smart_reviews`).
 * - Checks effective feature flags first.
 * - Uses controlled SECURITY DEFINER RPC so receptionists collecting payment can
 *   trigger a deduplicated post-invoice review invite without gaining access to
 *   owner-only `smart_reviews` tables.
 * - NEVER throws: a disabled module or WhatsApp failure must never block invoice payment.
 */
export async function triggerSmartReviewForPaidInvoice(
  input: TriggerSmartReviewInput
): Promise<TriggerSmartReviewResult> {
  try {
    const effective = await getClinicEffectiveModules(input.clinicId);
    if (!effective.smart_reviews) {
      return { triggered: false, inviteId: null };
    }

    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc(
      "enqueue_smart_review_for_invoice",
      {
        target_clinic_id: input.clinicId,
        target_patient_id: input.patientId,
        target_doctor_id: input.doctorId ?? null,
        target_invoice_id: input.invoiceId,
      }
    );

    if (error || !data || typeof data !== "object") {
      return { triggered: false, inviteId: null };
    }

    const payload = data as EnqueueSmartReviewRpcPayload;
    if (
      !payload.created ||
      !payload.invite_id ||
      !payload.invite_token ||
      !payload.recipient_phone ||
      !payload.clinic_name
    ) {
      return { triggered: false, inviteId: null };
    }

    const dispatch = await sendWhatsAppReviewInvite({
      recipientPhone: payload.recipient_phone,
      clinicName: payload.clinic_name,
      doctorName: payload.doctor_name || null,
      reviewToken: payload.invite_token,
    });

    await supabase.rpc("mark_review_invite_dispatched", {
      target_clinic_id: input.clinicId,
      target_invite_id: payload.invite_id,
      target_status: dispatch.status,
      target_provider_message_id: dispatch.providerMessageId,
    });

    return { triggered: true, inviteId: payload.invite_id };
  } catch {
    return { triggered: false, inviteId: null };
  }
}
