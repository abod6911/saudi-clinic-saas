import type { RecallTaskStatus, RecallType } from "@/types/database";

export interface RecallRulePreset {
  readonly nameAr: string;
  readonly recallType: RecallType;
  readonly delayDays: number;
  readonly messageTemplateAr: string;
}

export const DEFAULT_RECALL_RULE_PRESETS: readonly RecallRulePreset[] = [
  {
    nameAr: "اطمئنان بعد الزيارة (3 أيام)",
    recallType: "post_visit_checkin",
    delayDays: 3,
    messageTemplateAr:
      "أهلاً {{patient_name}}، نتمنى لك تمام الصحة والعافية بعد زيارتك في {{clinic_name}} مع {{doctor_name}}. هل كل شيء على ما يرام؟ نسعد بخدمتك دائماً.",
  },
  {
    nameAr: "رتوش الليزر (14 يوماً)",
    recallType: "laser_touchup",
    delayDays: 14,
    messageTemplateAr:
      "مرحباً {{patient_name}}، حان موعد جلسة رتوش الليزر في {{clinic_name}}. تواصل معنا لحجز الوقت الأنسب لك بكل سهولة.",
  },
  {
    nameAr: "تنظيف الأسنان الدوري (3 أشهر)",
    recallType: "dental_cleaning",
    delayDays: 90,
    messageTemplateAr:
      "مرحباً {{patient_name}}، مرت 3 أشهر على زيارتك في {{clinic_name}}! ننصح بحجز جلسة تنظيف الأسنان الدورية للحفاظ على ابتسامة صحية.",
  },
  {
    nameAr: "متابعة دورية شاملة (6 أشهر)",
    recallType: "routine_recall",
    delayDays: 180,
    messageTemplateAr:
      "أهلاً {{patient_name}}، اشتقنا لك في {{clinic_name}}! حان موعد المتابعة الدورية نصف السنوية مع {{doctor_name}} للاطمئنان على صحتك.",
  },
] as const;

export const RECALL_TYPE_LABELS_AR: Readonly<Record<RecallType, string>> = {
  post_visit_checkin: "اطمئنان بعد الزيارة",
  laser_touchup: "رتوش الليزر",
  dental_cleaning: "تنظيف الأسنان الدوري",
  routine_recall: "متابعة دورية",
  custom: "متابعة مخصصة",
};

export const RECALL_STATUS_META: Readonly<
  Record<RecallTaskStatus, { labelAr: string; badgeClass: string }>
> = {
  pending: {
    labelAr: "بانتظار الإرسال",
    badgeClass: "bg-amber-50 text-amber-800 ring-amber-200",
  },
  sent: {
    labelAr: "تم الإرسال (واتساب)",
    badgeClass: "bg-sky-50 text-sky-800 ring-sky-200",
  },
  sandbox_logged: {
    labelAr: "تم الإرسال (تجريبي)",
    badgeClass: "bg-indigo-50 text-indigo-800 ring-indigo-200",
  },
  booked_followup: {
    labelAr: "تم حجز المراجعة",
    badgeClass: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  },
  dismissed: {
    labelAr: "تم التجاهل",
    badgeClass: "bg-slate-100 text-slate-600 ring-slate-200",
  },
  failed: {
    labelAr: "فشل الإرسال",
    badgeClass: "bg-rose-50 text-rose-800 ring-rose-200",
  },
};

const MS_PER_DAY = 86_400_000;

/**
 * Deterministic UTC day addition for recall due timestamps.
 */
export function computeRecallDueAt(
  baseDateIso: string,
  delayDays: number
): string {
  const baseDate = new Date(baseDateIso);
  if (Number.isNaN(baseDate.getTime())) {
    throw new Error("Invalid baseDateIso for recall due date calculation");
  }
  const normalizedDays = Math.trunc(delayDays);
  if (
    !Number.isFinite(normalizedDays) ||
    normalizedDays < 1 ||
    normalizedDays > 730
  ) {
    throw new Error("delayDays must be an integer between 1 and 730");
  }
  return new Date(baseDate.getTime() + normalizedDays * MS_PER_DAY).toISOString();
}

export interface RecallTemplateVars {
  readonly patientName: string;
  readonly clinicName: string;
  readonly doctorName?: string | null;
}

/**
 * Safely interpolates Arabic recall message templates using literal replacements
 * so special `$` characters in names cannot trigger regex backreferences.
 */
export function renderRecallTemplate(
  template: string,
  vars: RecallTemplateVars
): string {
  const safePatient = vars.patientName.trim() || "عميلنا العزيز";
  const safeClinic = vars.clinicName.trim() || "العيادة";
  const safeDoctor = vars.doctorName?.trim()
    ? `د. ${vars.doctorName.trim().replace(/^د\.\s*/, "")}`
    : "الفريق الطبي";

  return template
    .replaceAll("{{patient_name}}", safePatient)
    .replaceAll("{{clinic_name}}", safeClinic)
    .replaceAll("{{doctor_name}}", safeDoctor)
    .trim();
}

export function isRecallTaskDue(
  dueAtIso: string,
  now: Date = new Date()
): boolean {
  const dueMs = new Date(dueAtIso).getTime();
  if (Number.isNaN(dueMs)) return false;
  return dueMs <= now.getTime();
}
