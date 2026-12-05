import crypto from "node:crypto";
import type { ReminderType } from "@/types/database";

export interface WhatsAppReminderMessageInput {
  readonly recipientPhone: string;
  readonly clinicName: string;
  readonly doctorName: string;
  readonly serviceLabel: string;
  readonly startsAt: string;
  readonly reminderType: ReminderType;
  readonly confirmationToken: string;
  readonly baseUrl?: string;
}

export interface WhatsAppDispatchResult {
  readonly mode: "cloud" | "sandbox";
  readonly status: "sent" | "sandbox_logged" | "failed";
  readonly providerMessageId: string | null;
  readonly formattedMessage: string;
  readonly confirmationUrl: string;
  readonly errorMessage: string | null;
  readonly payload: Record<string, unknown>;
}

const REMINDER_HEADER_AR: Readonly<Record<ReminderType, string>> = {
  t_minus_24h: "تذكير بموعدك غداً",
  t_minus_2h: "تذكير عاجل: موعدك بعد ساعتين",
  manual_confirmation: "تأكيد حجز موعدك",
};

export function resolveAppBaseUrl(overrideBaseUrl?: string): string {
  const raw =
    overrideBaseUrl?.trim() ||
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}

export function buildConfirmationUrl(
  confirmationToken: string,
  baseUrl?: string
): string {
  return `${resolveAppBaseUrl(baseUrl)}/confirm/${encodeURIComponent(confirmationToken)}`;
}

export function formatSaudiDateTimeAr(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return new Intl.DateTimeFormat("ar-SA", {
    timeZone: "Asia/Riyadh",
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function formatArabicReminderMessage(params: {
  clinicName: string;
  doctorName: string;
  serviceLabel: string;
  startsAt: string;
  reminderType: ReminderType;
  confirmationUrl: string;
}): string {
  const header = REMINDER_HEADER_AR[params.reminderType];
  const formattedTime = formatSaudiDateTimeAr(params.startsAt);

  return [
    `مرحباً بك في ${params.clinicName}`,
    `${header}:`,
    `• الطبيب: د. ${params.doctorName}`,
    `• الخدمة: ${params.serviceLabel}`,
    `• الموعد: ${formattedTime}`,
    ``,
    `لتأكيد الحضور أو إلغاء الموعد بضغطة زر:`,
    params.confirmationUrl,
  ].join("\n");
}

export function isWhatsAppCloudConfigured(): boolean {
  const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  return Boolean(token && phoneId);
}

/**
 * Dispatches a WhatsApp reminder via Meta WhatsApp Cloud API when configured,
 * or safely runs in Sandbox Mode (formatting & logging realistic Arabic payloads
 * without external API charges during development).
 */
export async function sendWhatsAppReminder(
  input: WhatsAppReminderMessageInput
): Promise<WhatsAppDispatchResult> {
  const confirmationUrl = buildConfirmationUrl(
    input.confirmationToken,
    input.baseUrl
  );
  const formattedMessage = formatArabicReminderMessage({
    clinicName: input.clinicName,
    doctorName: input.doctorName,
    serviceLabel: input.serviceLabel,
    startsAt: input.startsAt,
    reminderType: input.reminderType,
    confirmationUrl,
  });

  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();

  if (!accessToken || !phoneNumberId) {
    const sandboxId = `sandbox_${crypto.randomUUID()}`;
    return {
      mode: "sandbox",
      status: "sandbox_logged",
      providerMessageId: sandboxId,
      formattedMessage,
      confirmationUrl,
      errorMessage: null,
      payload: {
        mode: "sandbox",
        to: input.recipientPhone,
        reminderType: input.reminderType,
        confirmationUrl,
        body: formattedMessage,
      },
    };
  }

  const normalizedMetaPhone = input.recipientPhone.replace(/^\+/, "");
  const requestBody = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: normalizedMetaPhone,
    type: "text",
    text: {
      preview_url: false,
      body: formattedMessage,
    },
  };

  try {
    const response = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
      }
    );

    const json = (await response.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string };
    };

    if (!response.ok) {
      return {
        mode: "cloud",
        status: "failed",
        providerMessageId: null,
        formattedMessage,
        confirmationUrl,
        errorMessage:
          json.error?.message ?? `Meta Cloud API HTTP ${response.status}`,
        payload: {
          mode: "cloud",
          httpStatus: response.status,
          to: input.recipientPhone,
          confirmationUrl,
          body: formattedMessage,
        },
      };
    }

    const messageId = json.messages?.[0]?.id ?? null;
    return {
      mode: "cloud",
      status: "sent",
      providerMessageId: messageId,
      formattedMessage,
      confirmationUrl,
      errorMessage: null,
      payload: {
        mode: "cloud",
        to: input.recipientPhone,
        confirmationUrl,
        body: formattedMessage,
        providerMessageId: messageId,
      },
    };
  } catch (err) {
    return {
      mode: "cloud",
      status: "failed",
      providerMessageId: null,
      formattedMessage,
      confirmationUrl,
      errorMessage: err instanceof Error ? err.message : "Network error",
      payload: {
        mode: "cloud",
        to: input.recipientPhone,
        confirmationUrl,
        body: formattedMessage,
      },
    };
  }
}

export interface WhatsAppPrescriptionSummaryInput {
  readonly recipientPhone: string;
  readonly clinicName: string;
  readonly doctorName: string;
  readonly prescriptionNumber: string;
  readonly items: ReadonlyArray<{
    drugName: string;
    dosage: string;
    frequency: string;
    duration: string;
    instructions?: string;
  }>;
}

export function formatArabicPrescriptionSummary(
  input: WhatsAppPrescriptionSummaryInput
): string {
  const lines = [
    `مرحباً بك في ${input.clinicName}`,
    `ملخص الوصفة الطبية رقم: ${input.prescriptionNumber}`,
    `الطبيب المعالج: د. ${input.doctorName}`,
    ``,
    ...input.items.map(
      (item, idx) =>
        `${idx + 1}. ${item.drugName} — ${item.dosage} | ${item.frequency} | لمدة ${item.duration}${
          item.instructions ? ` (${item.instructions})` : ""
        }`
    ),
    ``,
    `مع تمنياتنا لكم بدوام الصحة والعافية.`,
  ];
  return lines.join("\n");
}

/**
 * Sends a structured prescription summary via Meta WhatsApp Cloud API or safe Sandbox Mode.
 */
export async function sendWhatsAppPrescriptionSummary(
  input: WhatsAppPrescriptionSummaryInput
): Promise<Omit<WhatsAppDispatchResult, "confirmationUrl">> {
  const formattedMessage = formatArabicPrescriptionSummary(input);
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();

  if (!accessToken || !phoneNumberId) {
    const sandboxId = `sandbox_rx_${crypto.randomUUID()}`;
    return {
      mode: "sandbox",
      status: "sandbox_logged",
      providerMessageId: sandboxId,
      formattedMessage,
      errorMessage: null,
      payload: {
        mode: "sandbox",
        to: input.recipientPhone,
        prescriptionNumber: input.prescriptionNumber,
        body: formattedMessage,
      },
    };
  }

  const normalizedMetaPhone = input.recipientPhone.replace(/^\+/, "");
  try {
    const response = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: normalizedMetaPhone,
          type: "text",
          text: {
            preview_url: false,
            body: formattedMessage,
          },
        }),
      }
    );

    const json = (await response.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string };
    };

    if (!response.ok) {
      return {
        mode: "cloud",
        status: "failed",
        providerMessageId: null,
        formattedMessage,
        errorMessage:
          json.error?.message ?? `Meta Cloud API HTTP ${response.status}`,
        payload: {
          mode: "cloud",
          httpStatus: response.status,
          prescriptionNumber: input.prescriptionNumber,
        },
      };
    }

    return {
      mode: "cloud",
      status: "sent",
      providerMessageId: json.messages?.[0]?.id ?? null,
      formattedMessage,
      errorMessage: null,
      payload: {
        mode: "cloud",
        prescriptionNumber: input.prescriptionNumber,
        providerMessageId: json.messages?.[0]?.id ?? null,
      },
    };
  } catch (err) {
    return {
      mode: "cloud",
      status: "failed",
      providerMessageId: null,
      formattedMessage,
      errorMessage: err instanceof Error ? err.message : "Network error",
      payload: {
        mode: "cloud",
        prescriptionNumber: input.prescriptionNumber,
      },
    };
  }
}

export interface WhatsAppRecallMessageInput {
  readonly recipientPhone: string;
  readonly clinicName: string;
  readonly messageBody: string;
  readonly bookingUrl?: string;
}

export function formatArabicRecallMessage(
  input: WhatsAppRecallMessageInput
): string {
  const lines = [input.messageBody.trim()];
  if (input.bookingUrl?.trim()) {
    lines.push("", `لحجز موعدك القادم في ${input.clinicName}:`, input.bookingUrl.trim());
  }
  return lines.join("\n");
}

/**
 * Dispatches an automated patient recall message via Meta WhatsApp Cloud API
 * or safe Sandbox Mode when cloud credentials are not configured.
 */
export async function sendWhatsAppRecallMessage(
  input: WhatsAppRecallMessageInput
): Promise<Omit<WhatsAppDispatchResult, "confirmationUrl">> {
  const formattedMessage = formatArabicRecallMessage(input);
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();

  if (!accessToken || !phoneNumberId) {
    const sandboxId = `sandbox_recall_${crypto.randomUUID()}`;
    return {
      mode: "sandbox",
      status: "sandbox_logged",
      providerMessageId: sandboxId,
      formattedMessage,
      errorMessage: null,
      payload: {
        mode: "sandbox",
        type: "auto_recall",
        to: input.recipientPhone,
        clinicName: input.clinicName,
        body: formattedMessage,
      },
    };
  }

  const normalizedMetaPhone = input.recipientPhone.replace(/^\+/, "");
  try {
    const response = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: normalizedMetaPhone,
          type: "text",
          text: {
            preview_url: false,
            body: formattedMessage,
          },
        }),
      }
    );

    const json = (await response.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string };
    };

    if (!response.ok) {
      return {
        mode: "cloud",
        status: "failed",
        providerMessageId: null,
        formattedMessage,
        errorMessage:
          json.error?.message ?? `Meta Cloud API HTTP ${response.status}`,
        payload: {
          mode: "cloud",
          type: "auto_recall",
          httpStatus: response.status,
          to: input.recipientPhone,
        },
      };
    }

    const messageId = json.messages?.[0]?.id ?? null;
    return {
      mode: "cloud",
      status: "sent",
      providerMessageId: messageId,
      formattedMessage,
      errorMessage: null,
      payload: {
        mode: "cloud",
        type: "auto_recall",
        to: input.recipientPhone,
        providerMessageId: messageId,
      },
    };
  } catch (err) {
    return {
      mode: "cloud",
      status: "failed",
      providerMessageId: null,
      formattedMessage,
      errorMessage: err instanceof Error ? err.message : "Network error",
      payload: {
        mode: "cloud",
        type: "auto_recall",
        to: input.recipientPhone,
      },
    };
  }
}

export interface WhatsAppReviewInviteInput {
  readonly recipientPhone: string;
  readonly clinicName: string;
  readonly doctorName?: string | null;
  readonly reviewToken: string;
  readonly baseUrl?: string;
}

export interface WhatsAppReviewInviteDispatchResult
  extends Omit<WhatsAppDispatchResult, "confirmationUrl"> {
  readonly reviewUrl: string;
}

export function buildWhatsAppReviewUrl(
  reviewToken: string,
  baseUrl?: string
): string {
  return `${resolveAppBaseUrl(baseUrl)}/review/${encodeURIComponent(reviewToken)}`;
}

export function formatArabicReviewInviteMessage(params: {
  clinicName: string;
  doctorName?: string | null;
  reviewUrl: string;
}): string {
  const doctorLine = params.doctorName?.trim()
    ? `مع د. ${params.doctorName.trim().replace(/^د\.\s*/, "")} `
    : "";

  return [
    `شكراً لزيارتك ${params.clinicName}!`,
    `رأيك يهمنا جداً للارتقاء بخدمتنا. كيف كانت تجربتك ${doctorLine}اليوم؟`,
    ``,
    `قيّم زيارتك في أقل من 15 ثانية عبر الرابط الآمن:`,
    params.reviewUrl,
  ].join("\n");
}

/**
 * Dispatches a post-visit smart review invite via Meta WhatsApp Cloud API
 * or safe Sandbox Mode when cloud credentials are not configured.
 */
export async function sendWhatsAppReviewInvite(
  input: WhatsAppReviewInviteInput
): Promise<WhatsAppReviewInviteDispatchResult> {
  const reviewUrl = buildWhatsAppReviewUrl(input.reviewToken, input.baseUrl);
  const formattedMessage = formatArabicReviewInviteMessage({
    clinicName: input.clinicName,
    doctorName: input.doctorName,
    reviewUrl,
  });

  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();

  if (!accessToken || !phoneNumberId) {
    const sandboxId = `sandbox_review_${crypto.randomUUID()}`;
    return {
      mode: "sandbox",
      status: "sandbox_logged",
      providerMessageId: sandboxId,
      formattedMessage,
      reviewUrl,
      errorMessage: null,
      payload: {
        mode: "sandbox",
        type: "smart_review_invite",
        to: input.recipientPhone,
        clinicName: input.clinicName,
        reviewUrl,
        body: formattedMessage,
      },
    };
  }

  const normalizedMetaPhone = input.recipientPhone.replace(/^\+/, "");
  try {
    const response = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: normalizedMetaPhone,
          type: "text",
          text: {
            preview_url: false,
            body: formattedMessage,
          },
        }),
      }
    );

    const json = (await response.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string };
    };

    if (!response.ok) {
      return {
        mode: "cloud",
        status: "failed",
        providerMessageId: null,
        formattedMessage,
        reviewUrl,
        errorMessage:
          json.error?.message ?? `Meta Cloud API HTTP ${response.status}`,
        payload: {
          mode: "cloud",
          type: "smart_review_invite",
          httpStatus: response.status,
          to: input.recipientPhone,
          reviewUrl,
        },
      };
    }

    const messageId = json.messages?.[0]?.id ?? null;
    return {
      mode: "cloud",
      status: "sent",
      providerMessageId: messageId,
      formattedMessage,
      reviewUrl,
      errorMessage: null,
      payload: {
        mode: "cloud",
        type: "smart_review_invite",
        to: input.recipientPhone,
        reviewUrl,
        providerMessageId: messageId,
      },
    };
  } catch (err) {
    return {
      mode: "cloud",
      status: "failed",
      providerMessageId: null,
      formattedMessage,
      reviewUrl,
      errorMessage: err instanceof Error ? err.message : "Network error",
      payload: {
        mode: "cloud",
        type: "smart_review_invite",
        to: input.recipientPhone,
        reviewUrl,
      },
    };
  }
}
