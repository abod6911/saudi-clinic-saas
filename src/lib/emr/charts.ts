import type { ClinicSpecialty, EmrEncounterStatus } from "@/types/database";

// ============================================================================
// 1. FDI 32-Tooth Adult Dental Chart
// ============================================================================

export const FDI_UPPER_RIGHT = [
  "18",
  "17",
  "16",
  "15",
  "14",
  "13",
  "12",
  "11",
] as const;
export const FDI_UPPER_LEFT = [
  "21",
  "22",
  "23",
  "24",
  "25",
  "26",
  "27",
  "28",
] as const;
export const FDI_LOWER_RIGHT = [
  "48",
  "47",
  "46",
  "45",
  "44",
  "43",
  "42",
  "41",
] as const;
export const FDI_LOWER_LEFT = [
  "31",
  "32",
  "33",
  "34",
  "35",
  "36",
  "37",
  "38",
] as const;

export const ALL_FDI_TEETH = [
  ...FDI_UPPER_RIGHT,
  ...FDI_UPPER_LEFT,
  ...FDI_LOWER_RIGHT,
  ...FDI_LOWER_LEFT,
] as const;

export type FdiToothNumber = (typeof ALL_FDI_TEETH)[number];

export const DENTAL_CONDITIONS = [
  "healthy",
  "caries",
  "filling",
  "crown",
  "root_canal",
  "missing",
  "implant",
  "extraction_planned",
] as const;

export type DentalCondition = (typeof DENTAL_CONDITIONS)[number];

export interface DentalConditionMeta {
  readonly key: DentalCondition;
  readonly labelAr: string;
  readonly labelEn: string;
  readonly fillClass: string;
  readonly badgeClass: string;
}

export const DENTAL_CONDITION_META: Readonly<
  Record<DentalCondition, DentalConditionMeta>
> = {
  healthy: {
    key: "healthy",
    labelAr: "سليم",
    labelEn: "Healthy",
    fillClass: "bg-white border-slate-300 text-slate-800 hover:border-teal-500",
    badgeClass: "bg-slate-100 text-slate-700 ring-1 ring-slate-200",
  },
  caries: {
    key: "caries",
    labelAr: "تسوس",
    labelEn: "Caries",
    fillClass: "bg-rose-100 border-rose-500 text-rose-900",
    badgeClass: "bg-rose-50 text-rose-800 ring-1 ring-rose-300",
  },
  filling: {
    key: "filling",
    labelAr: "حشوة",
    labelEn: "Filling",
    fillClass: "bg-sky-100 border-sky-500 text-sky-900",
    badgeClass: "bg-sky-50 text-sky-800 ring-1 ring-sky-300",
  },
  crown: {
    key: "crown",
    labelAr: "تلبيسة / تاج",
    labelEn: "Crown",
    fillClass: "bg-amber-100 border-amber-500 text-amber-950",
    badgeClass: "bg-amber-50 text-amber-800 ring-1 ring-amber-300",
  },
  root_canal: {
    key: "root_canal",
    labelAr: "علاج عصب",
    labelEn: "Root Canal",
    fillClass: "bg-purple-100 border-purple-500 text-purple-950",
    badgeClass: "bg-purple-50 text-purple-800 ring-1 ring-purple-300",
  },
  missing: {
    key: "missing",
    labelAr: "مفقود",
    labelEn: "Missing",
    fillClass: "bg-slate-200 border-slate-400 text-slate-500 line-through",
    badgeClass: "bg-slate-200 text-slate-700 ring-1 ring-slate-300",
  },
  implant: {
    key: "implant",
    labelAr: "زراعة",
    labelEn: "Implant",
    fillClass: "bg-teal-100 border-teal-600 text-teal-950",
    badgeClass: "bg-teal-50 text-teal-800 ring-1 ring-teal-300",
  },
  extraction_planned: {
    key: "extraction_planned",
    labelAr: "مقرر للخلع",
    labelEn: "Extraction Planned",
    fillClass: "bg-orange-100 border-orange-500 text-orange-950",
    badgeClass: "bg-orange-50 text-orange-800 ring-1 ring-orange-300",
  },
};

export interface ToothChartEntry {
  condition: DentalCondition;
  note?: string;
}

export type DentalChartState = Partial<Record<FdiToothNumber, ToothChartEntry>>;

export function isValidFdiTooth(code: string): code is FdiToothNumber {
  return (ALL_FDI_TEETH as readonly string[]).includes(code);
}

export function isValidDentalCondition(value: string): value is DentalCondition {
  return (DENTAL_CONDITIONS as readonly string[]).includes(value);
}

export function validateDentalChartData(
  raw: unknown
): { ok: true; teeth: DentalChartState } | { ok: false; error: string } {
  if (raw === null || raw === undefined) {
    return { ok: true, teeth: {} };
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Invalid dental chart object" };
  }

  const record = raw as Record<string, unknown>;
  const source =
    record.teeth && typeof record.teeth === "object" && !Array.isArray(record.teeth)
      ? (record.teeth as Record<string, unknown>)
      : record;

  const teeth: DentalChartState = {};
  for (const [key, val] of Object.entries(source)) {
    if (key === "type") continue;
    if (!isValidFdiTooth(key)) {
      return { ok: false, error: `Invalid FDI tooth number: ${key}` };
    }
    if (!val || typeof val !== "object" || Array.isArray(val)) {
      return { ok: false, error: `Invalid tooth entry for ${key}` };
    }
    const entry = val as Record<string, unknown>;
    if (
      typeof entry.condition !== "string" ||
      !isValidDentalCondition(entry.condition)
    ) {
      return { ok: false, error: `Invalid condition for tooth ${key}` };
    }
    const note =
      typeof entry.note === "string" ? entry.note.trim().slice(0, 240) : "";
    if (entry.condition !== "healthy" || note.length > 0) {
      teeth[key] = note ? { condition: entry.condition, note } : { condition: entry.condition };
    }
  }

  return { ok: true, teeth };
}

// ============================================================================
// 2. Dermatology & Laser Anatomical Zone Map (12 Clinical Zones)
// ============================================================================

export const DERMATOLOGY_ZONES = [
  "forehead",
  "glabella",
  "cheeks",
  "nose",
  "lips",
  "chin",
  "jawline",
  "neck",
  "underarms",
  "arms",
  "legs",
  "back",
] as const;

export type DermatologyZoneKey = (typeof DERMATOLOGY_ZONES)[number];

export const DERMATOLOGY_ZONE_META: Readonly<
  Record<DermatologyZoneKey, { labelAr: string; labelEn: string; group: "face" | "body" }>
> = {
  forehead: { labelAr: "الجبهة", labelEn: "Forehead", group: "face" },
  glabella: { labelAr: "بين الحاجبين", labelEn: "Glabella", group: "face" },
  cheeks: { labelAr: "الخدين", labelEn: "Cheeks", group: "face" },
  nose: { labelAr: "الأنف", labelEn: "Nose", group: "face" },
  lips: { labelAr: "الشفاه", labelEn: "Lips", group: "face" },
  chin: { labelAr: "الذقن", labelEn: "Chin", group: "face" },
  jawline: { labelAr: "خط الفك (تكساس)", labelEn: "Jawline", group: "face" },
  neck: { labelAr: "الرقبة", labelEn: "Neck", group: "body" },
  underarms: { labelAr: "الإبطين", labelEn: "Underarms", group: "body" },
  arms: { labelAr: "الذراعين", labelEn: "Arms", group: "body" },
  legs: { labelAr: "الساقين", labelEn: "Legs", group: "body" },
  back: { labelAr: "الظهر", labelEn: "Back", group: "body" },
};

export const DERMATOLOGY_TREATMENT_PRESETS = [
  "Laser Hair Removal",
  "Fractional Laser",
  "Botox",
  "Dermal Filler",
  "Chemical Peel",
  "PRP",
  "Acne Care",
] as const;

export type DermatologyTreatmentPreset =
  (typeof DERMATOLOGY_TREATMENT_PRESETS)[number];

export interface DermatologyZoneEntry {
  treatment: DermatologyTreatmentPreset;
  energyFluence?: string;
  units?: string;
  sessionNumber?: number;
  notes?: string;
}

export type DermatologyChartState = Partial<
  Record<DermatologyZoneKey, DermatologyZoneEntry>
>;

export function isValidDermatologyZone(
  key: string
): key is DermatologyZoneKey {
  return (DERMATOLOGY_ZONES as readonly string[]).includes(key);
}

export function isValidDermatologyTreatment(
  value: string
): value is DermatologyTreatmentPreset {
  return (DERMATOLOGY_TREATMENT_PRESETS as readonly string[]).includes(value);
}

export function validateDermatologyChartData(
  raw: unknown
): { ok: true; zones: DermatologyChartState } | { ok: false; error: string } {
  if (raw === null || raw === undefined) {
    return { ok: true, zones: {} };
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Invalid dermatology chart object" };
  }

  const record = raw as Record<string, unknown>;
  const source =
    record.zones && typeof record.zones === "object" && !Array.isArray(record.zones)
      ? (record.zones as Record<string, unknown>)
      : record;

  const zones: DermatologyChartState = {};
  for (const [key, val] of Object.entries(source)) {
    if (key === "type") continue;
    if (!isValidDermatologyZone(key)) {
      return { ok: false, error: `Invalid dermatology zone key: ${key}` };
    }
    if (!val || typeof val !== "object" || Array.isArray(val)) {
      return { ok: false, error: `Invalid zone payload for ${key}` };
    }
    const entry = val as Record<string, unknown>;
    if (
      typeof entry.treatment !== "string" ||
      !isValidDermatologyTreatment(entry.treatment)
    ) {
      return { ok: false, error: `Invalid treatment preset for zone ${key}` };
    }

    const parsed: DermatologyZoneEntry = {
      treatment: entry.treatment,
    };
    if (typeof entry.energyFluence === "string" && entry.energyFluence.trim()) {
      parsed.energyFluence = entry.energyFluence.trim().slice(0, 40);
    }
    if (typeof entry.units === "string" && entry.units.trim()) {
      parsed.units = entry.units.trim().slice(0, 40);
    }
    if (
      typeof entry.sessionNumber === "number" &&
      Number.isInteger(entry.sessionNumber) &&
      entry.sessionNumber >= 1 &&
      entry.sessionNumber <= 100
    ) {
      parsed.sessionNumber = entry.sessionNumber;
    }
    if (typeof entry.notes === "string" && entry.notes.trim()) {
      parsed.notes = entry.notes.trim().slice(0, 240);
    }
    zones[key] = parsed;
  }

  return { ok: true, zones };
}

// ============================================================================
// 3. Fast Manual Clinical Documentation Presets (Non-AI, Doctor-Authored Templates)
// ============================================================================

export interface ClinicalQuickPreset {
  readonly id: string;
  readonly labelAr: string;
  readonly chiefComplaint: string;
  readonly diagnosis: string;
  readonly treatmentPlan: string;
  readonly clinicalNotes: string;
}

export const CLINICAL_PRESETS_BY_SPECIALTY: Readonly<
  Record<ClinicSpecialty, readonly ClinicalQuickPreset[]>
> = {
  dental: [
    {
      id: "dental-scaling",
      labelAr: "تنظيف وتلميع وإزالة الجير",
      chiefComplaint: "تراكم جير وتصبغات سنية — فحص دوري",
      diagnosis: "Mild supragingival calculus & gingivitis",
      treatmentPlan:
        "Full-mouth ultrasonic scaling and polishing + oral hygiene instructions. Follow-up in 6 months.",
      clinicalNotes:
        "Gingiva mildly erythematous. Scaling & polishing completed smoothly without complications.",
    },
    {
      id: "dental-composite",
      labelAr: "حشوة تجميلية (Composite)",
      chiefComplaint: "حساسية وألم مع الحلويات والبارد",
      diagnosis: "Class II dental caries",
      treatmentPlan:
        "Local anesthesia, caries excavation, etch & bond, composite restoration and occlusal adjustment.",
      clinicalNotes:
        "Procedure tolerated well. Occlusion verified with articulating paper.",
    },
    {
      id: "dental-rct",
      labelAr: "جلسة علاج عصب",
      chiefComplaint: "ألم نابض مستمر يزداد ليلاً",
      diagnosis: "Irreversible pulpitis",
      treatmentPlan:
        "Root canal therapy (access, working length, shaping, irrigation, obturation) followed by crown evaluation.",
      clinicalNotes:
        "Rubber dam isolation used. Canals instrumented and irrigated with NaOCl.",
    },
  ],
  dermatology_laser: [
    {
      id: "derm-laser-hair",
      labelAr: "جلسة ليزر إزالة شعر",
      chiefComplaint: "جلسة ليزر إزالة شعر مجدولة",
      diagnosis: "Unwanted terminal hair — routine laser session",
      treatmentPlan:
        "Continue scheduled laser hair removal sessions every 4–6 weeks. Avoid direct sun exposure and apply soothing cream.",
      clinicalNotes:
        "Skin type assessed. Cooling applied throughout session. Mild expected perifollicular erythema.",
    },
    {
      id: "derm-botox",
      labelAr: "جلسة حقن بوتوكس تعبيري",
      chiefComplaint: "خطوط تعبيرية في الجبهة وبين الحاجبين",
      diagnosis: "Dynamic rhytids (forehead / glabella)",
      treatmentPlan:
        "Botulinum toxin injection per anatomical map. Avoid lying flat or strenuous exercise for 4 hours. Review in 14 days.",
      clinicalNotes:
        "Informed consent verified. Aseptic prep done. Symmetry checked post-procedure.",
    },
    {
      id: "derm-acne",
      labelAr: "متابعة علاج حب الشباب",
      chiefComplaint: "حبوب والتهابات متكررة في الوجه",
      diagnosis: "Acne vulgaris — mild to moderate",
      treatmentPlan:
        "Gentle cleanser, topical regimen as prescribed, non-comedogenic sunscreen SPF 50+. Follow-up in 4 weeks.",
      clinicalNotes:
        "Skin barrier intact. Discussed adherence and sun protection.",
    },
  ],
  physiotherapy: [
    {
      id: "physio-lbp",
      labelAr: "جلسة تأهيل أسفل الظهر",
      chiefComplaint: "ألم وتيبس في أسفل الظهر مع الجلوس الطويل",
      diagnosis: "Mechanical low back pain",
      treatmentPlan:
        "Manual therapy, therapeutic ultrasound, core stabilization exercises, and ergonomic home program.",
      clinicalNotes:
        "Improved lumbar ROM post-session. Patient demonstrated correct home exercise form.",
    },
  ],
  general: [
    {
      id: "general-checkup",
      labelAr: "كشف عام ومتابعة دورية",
      chiefComplaint: "فحص عام ومتابعة مؤشرات صحية",
      diagnosis: "Routine general clinical consultation",
      treatmentPlan:
        "Clinical examination completed. Lifestyle guidance and follow-up labs as discussed.",
      clinicalNotes:
        "Patient stable, alert, and oriented. Vital signs reviewed.",
    },
  ],
};

/**
 * Pure domain rule enforcing immutable signed encounters (addendum-only amendments).
 */
export function canMutateEncounter(status: EmrEncounterStatus): boolean {
  return status === "draft";
}
