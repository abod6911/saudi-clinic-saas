import type {
  ClinicSpecialty,
  ClinicStatus,
  ModuleKey,
  PlanCode,
  TenantRole,
} from "@/types/database";

export type ModuleIconName =
  | "CalendarCheck"
  | "MonitorPlay"
  | "FileHeart"
  | "Receipt"
  | "BellRing"
  | "Star";

export interface ModuleDefinition {
  readonly key: ModuleKey;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly descriptionAr: string;
  readonly routePrefix: string;
  readonly icon: ModuleIconName;
  readonly allowedRoles: readonly TenantRole[];
  readonly plannedPhaseAr: string;
}

export const MODULE_KEYS = [
  "appointments_whatsapp",
  "live_queue",
  "smart_emr",
  "billing_packages",
  "auto_recall",
  "smart_reviews",
] as const satisfies readonly ModuleKey[];

export const MODULE_REGISTRY: Readonly<Record<ModuleKey, ModuleDefinition>> = {
  appointments_whatsapp: {
    key: "appointments_whatsapp",
    nameAr: "المواعيد وتأكيدات واتساب",
    nameEn: "Appointments & WhatsApp",
    descriptionAr:
      "إدارة حجوزات الأطباء والتأكيدات والتذكيرات التلقائية عبر واتساب لتقليل نسب عدم الحضور.",
    routePrefix: "/modules/appointments_whatsapp",
    icon: "CalendarCheck",
    allowedRoles: ["clinic_owner", "doctor", "receptionist"],
    plannedPhaseAr: "المرحلة الثانية (Phase 2)",
  },
  live_queue: {
    key: "live_queue",
    nameAr: "طابور الانتظار الحي",
    nameEn: "Live Queue",
    descriptionAr:
      "شاشة الانتظار اللحظية وتوجيه المرضى لغرف الكشف والنداء الصوتي المنظّم.",
    routePrefix: "/modules/live_queue",
    icon: "MonitorPlay",
    allowedRoles: ["clinic_owner", "doctor", "receptionist"],
    plannedPhaseAr: "المرحلة الثالثة (Phase 3)",
  },
  smart_emr: {
    key: "smart_emr",
    nameAr: "الملف الطبي الذكي",
    nameEn: "Smart EMR",
    descriptionAr:
      "سجلات طبية تخصصية (أسنان، جلدية وليزر، علاج طبيعي، طب عام) وخطط علاجية مشفّرة.",
    routePrefix: "/modules/smart_emr",
    icon: "FileHeart",
    allowedRoles: ["clinic_owner", "doctor"],
    plannedPhaseAr: "المرحلة الرابعة (Phase 4)",
  },
  billing_packages: {
    key: "billing_packages",
    nameAr: "الفوترة والباقات",
    nameEn: "Billing & Packages",
    descriptionAr:
      "إدارة باقات الجلسات والفواتير الضريبية المهيّأة لمتطلبات هيئة الزكاة والضريبة والجمارك (ZATCA).",
    routePrefix: "/modules/billing_packages",
    icon: "Receipt",
    allowedRoles: ["clinic_owner", "receptionist"],
    plannedPhaseAr: "المرحلة الخامسة (Phase 5)",
  },
  auto_recall: {
    key: "auto_recall",
    nameAr: "الاستدعاء التلقائي والمتابعة",
    nameEn: "Auto Recall",
    descriptionAr:
      "جدولة رسائل المتابعة الدورية واستدعاء المرضى للجلسات التالية تلقائياً لرفع معدل العودة.",
    routePrefix: "/modules/auto_recall",
    icon: "BellRing",
    allowedRoles: ["clinic_owner", "receptionist"],
    plannedPhaseAr: "المرحلة السادسة (Phase 6)",
  },
  smart_reviews: {
    key: "smart_reviews",
    nameAr: "التقييمات الذكية والسمعة",
    nameEn: "Smart Reviews",
    descriptionAr:
      "قياس رضا المرضى بعد الزيارة وتوجيه التقييمات الإيجابية لرفع تقييم العيادة على خرائط Google.",
    routePrefix: "/modules/smart_reviews",
    icon: "Star",
    allowedRoles: ["clinic_owner"],
    plannedPhaseAr: "المرحلة السادسة (Phase 6)",
  },
};

export const MODULE_LIST: readonly ModuleDefinition[] = MODULE_KEYS.map(
  (key) => MODULE_REGISTRY[key]
);

export function isValidModuleKey(value: string): value is ModuleKey {
  return (MODULE_KEYS as readonly string[]).includes(value);
}

export function getModuleDefinition(key: ModuleKey): ModuleDefinition {
  return MODULE_REGISTRY[key];
}

export const SPECIALTY_META: Readonly<
  Record<ClinicSpecialty, { labelAr: string; labelEn: string }>
> = {
  dental: { labelAr: "طب وجراحة الأسنان", labelEn: "Dental" },
  dermatology_laser: {
    labelAr: "الجلدية والليزر والتجميل",
    labelEn: "Dermatology & Laser",
  },
  physiotherapy: { labelAr: "العلاج الطبيعي والتأهيل", labelEn: "Physiotherapy" },
  general: { labelAr: "الطب العام والمجمعات", labelEn: "General Practice" },
};

export const STATUS_META: Readonly<
  Record<ClinicStatus, { labelAr: string; badgeClass: string }>
> = {
  active: {
    labelAr: "نشطة",
    badgeClass: "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200",
  },
  trial: {
    labelAr: "تجريبية",
    badgeClass: "bg-amber-50 text-amber-700 ring-1 ring-amber-200",
  },
  suspended: {
    labelAr: "موقوفة",
    badgeClass: "bg-rose-50 text-rose-700 ring-1 ring-rose-200",
  },
};

export const PLAN_META: Readonly<
  Record<PlanCode, { labelAr: string; accentClass: string }>
> = {
  starter: {
    labelAr: "الباقة الأساسية",
    accentClass: "bg-slate-100 text-slate-800 ring-1 ring-slate-200",
  },
  growth: {
    labelAr: "باقة النمو",
    accentClass: "bg-sky-50 text-sky-800 ring-1 ring-sky-200",
  },
  pro: {
    labelAr: "الباقة الاحترافية",
    accentClass: "bg-teal-50 text-teal-800 ring-1 ring-teal-200",
  },
  custom: {
    labelAr: "باقة مخصصة",
    accentClass: "bg-indigo-50 text-indigo-800 ring-1 ring-indigo-200",
  },
};
