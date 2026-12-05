import { z } from "zod";
import { MODULE_KEYS } from "@/lib/modules/registry";

export const planCodeSchema = z.enum(["starter", "growth", "pro", "custom"]);

export const clinicSpecialtySchema = z.enum([
  "dental",
  "dermatology_laser",
  "physiotherapy",
  "general",
]);

export const clinicStatusSchema = z.enum(["active", "suspended", "trial"]);

export const tenantRoleSchema = z.enum([
  "clinic_owner",
  "doctor",
  "receptionist",
]);

export const appRoleSchema = z.enum([
  "super_admin",
  "clinic_owner",
  "doctor",
  "receptionist",
]);

export const moduleKeySchema = z.enum(MODULE_KEYS);

export const clinicSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, "المعرّف المختصر يجب أن يكون حرفين على الأقل")
  .max(64, "المعرّف المختصر طويل جداً")
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    "المعرّف المختصر يقبل الأحرف الإنجليزية الصغيرة والأرقام والشرطة (-) فقط"
  );

export const loginSchema = z.object({
  email: z.string().trim().email("يرجى إدخال بريد إلكتروني صحيح"),
  password: z
    .string()
    .min(6, "كلمة المرور يجب أن تكون 6 أحرف على الأقل")
    .max(128, "كلمة المرور طويلة جداً"),
});

export const createClinicSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "اسم العيادة يجب أن يكون حرفين على الأقل")
    .max(120, "اسم العيادة طويل جداً"),
  slug: clinicSlugSchema,
  specialty: clinicSpecialtySchema,
  planCode: planCodeSchema,
  status: clinicStatusSchema.default("active"),
});

export const switchClinicPlanSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  planCode: planCodeSchema,
  resetOverrides: z.boolean().default(false),
});

export const toggleClinicModuleSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  moduleKey: moduleKeySchema,
  isEnabled: z.boolean(),
});

export const clearClinicOverrideSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  moduleKey: moduleKeySchema,
});

export const updateClinicStatusSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  status: clinicStatusSchema,
});

export type LoginInput = z.infer<typeof loginSchema>;
export type CreateClinicInput = z.infer<typeof createClinicSchema>;
export type SwitchClinicPlanInput = z.infer<typeof switchClinicPlanSchema>;
export type ToggleClinicModuleInput = z.infer<typeof toggleClinicModuleSchema>;
export type ClearClinicOverrideInput = z.infer<typeof clearClinicOverrideSchema>;
export type UpdateClinicStatusInput = z.infer<typeof updateClinicStatusSchema>;

/**
 * Normalizes Saudi mobile numbers (05XXXXXXXX, 5XXXXXXXX, 009665XXXXXXXX, +9665XXXXXXXX)
 * or international E.164 numbers into strict E.164 format (+[country][number]).
 */
export function normalizePhoneToE164(raw: string): string {
  const cleaned = raw.replace(/[\s\-()]/g, "").trim();
  if (cleaned.startsWith("00")) {
    return `+${cleaned.slice(2)}`;
  }
  if (cleaned.startsWith("+")) {
    return cleaned;
  }
  // Saudi local mobile: 05XXXXXXXX -> +9665XXXXXXXX
  if (/^05[0-9]{8}$/.test(cleaned)) {
    return `+966${cleaned.slice(1)}`;
  }
  // Saudi mobile without leading zero: 5XXXXXXXX -> +9665XXXXXXXX
  if (/^5[0-9]{8}$/.test(cleaned)) {
    return `+966${cleaned}`;
  }
  // Saudi with 966 prefix without +
  if (/^9665[0-9]{8}$/.test(cleaned)) {
    return `+${cleaned}`;
  }
  return cleaned;
}

export const phoneE164Schema = z
  .string()
  .trim()
  .transform(normalizePhoneToE164)
  .refine(
    (val) => /^\+[1-9][0-9]{7,14}$/.test(val),
    "يرجى إدخال رقم جوال سعودي صحيح (مثال: 05XXXXXXXX أو +9665XXXXXXXX)"
  );

export const patientGenderSchema = z.enum(["male", "female"]);

export const appointmentStatusSchema = z.enum([
  "scheduled",
  "waiting",
  "in_progress",
  "completed",
  "no_show",
  "cancelled",
]);

export const createDoctorSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  fullName: z
    .string()
    .trim()
    .min(2, "اسم الطبيب يجب أن يكون حرفين على الأقل")
    .max(120, "اسم الطبيب طويل جداً"),
  specialty: z
    .string()
    .trim()
    .min(2, "التخصص مطلوب")
    .max(100, "التخصص طويل جداً"),
  slotDurationMinutes: z.coerce
    .number()
    .int()
    .min(10, "مدة الموعد لا تقل عن 10 دقائق")
    .max(180, "مدة الموعد لا تزيد عن 180 دقيقة")
    .default(30),
  commissionRate: z.coerce
    .number()
    .min(0, "النسبة بين 0 و 100")
    .max(100, "النسبة بين 0 و 100")
    .default(0),
});

export const toggleDoctorActiveSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  doctorId: z.string().uuid("معرّف الطبيب غير صالح"),
  isActive: z.boolean(),
});

export const upsertPatientSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  patientId: z.string().uuid().optional(),
  fullName: z
    .string()
    .trim()
    .min(2, "اسم المريض يجب أن يكون حرفين على الأقل")
    .max(120, "اسم المريض طويل جداً"),
  phone: phoneE164Schema,
  nationalId: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null))
    .refine(
      (v) => v === null || /^[0-9]{10}$/.test(v),
      "رقم الهوية / الإقامة يجب أن يتكون من 10 أرقام"
    ),
  gender: patientGenderSchema,
  dateOfBirth: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null))
    .refine(
      (v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v),
      "تاريخ الميلاد يجب أن يكون بصيغة YYYY-MM-DD"
    ),
  notes: z.string().trim().max(500, "الملاحظات الإدارية طويلة جداً").default(""),
});

export const quickCreatePatientSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  fullName: z
    .string()
    .trim()
    .min(2, "اسم المريض يجب أن يكون حرفين على الأقل")
    .max(120),
  phone: phoneE164Schema,
  gender: patientGenderSchema.default("male"),
});

export const createAppointmentSchema = z
  .object({
    clinicId: z.string().uuid("معرّف العيادة غير صالح"),
    patientId: z.string().uuid("يرجى اختيار المريض"),
    doctorId: z.string().uuid("يرجى اختيار الطبيب"),
    startsAt: z.string().datetime({ offset: true, message: "وقت البداية غير صالح" }),
    endsAt: z.string().datetime({ offset: true, message: "وقت النهاية غير صالح" }),
    serviceLabel: z
      .string()
      .trim()
      .min(2, "نوع الخدمة مطلوب")
      .max(120, "وصف الخدمة طويل جداً")
      .default("استشارة طبية"),
  })
  .refine(
    (data) => new Date(data.endsAt).getTime() > new Date(data.startsAt).getTime(),
    {
      message: "وقت نهاية الموعد يجب أن يكون بعد وقت البداية",
      path: ["endsAt"],
    }
  );

export const updateAppointmentStatusSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  appointmentId: z.string().uuid("معرّف الموعد غير صالح"),
  status: appointmentStatusSchema,
  cancellationReason: z.string().trim().max(250).optional(),
});

export const createWaitlistEntrySchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  patientId: z.string().uuid("يرجى اختيار المريض"),
  doctorId: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null))
    .refine(
      (v) =>
        v === null ||
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v),
      "معرّف الطبيب غير صالح"
    ),
  preferredDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "التاريخ المفضل غير صالح"),
  notes: z.string().trim().max(300).default(""),
});

export const convertWaitlistToAppointmentSchema = z
  .object({
    clinicId: z.string().uuid("معرّف العيادة غير صالح"),
    waitlistId: z.string().uuid("معرّف قائمة الانتظار غير صالح"),
    doctorId: z.string().uuid("معرّف الطبيب غير صالح"),
    startsAt: z.string().datetime({ offset: true }),
    endsAt: z.string().datetime({ offset: true }),
    serviceLabel: z.string().trim().min(2).max(120).default("موعد من قائمة الانتظار"),
  })
  .refine(
    (data) => new Date(data.endsAt).getTime() > new Date(data.startsAt).getTime(),
    {
      message: "وقت النهاية يجب أن يكون بعد البداية",
      path: ["endsAt"],
    }
  );

export const dismissWaitlistEntrySchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  waitlistId: z.string().uuid("معرّف قائمة الانتظار غير صالح"),
});

export const publicTokenDecisionSchema = z.object({
  token: z.string().uuid("رابط التأكيد غير صالح"),
  decision: z.enum(["confirm", "cancel"]),
});

export type CreateDoctorInput = z.infer<typeof createDoctorSchema>;
export type ToggleDoctorActiveInput = z.infer<typeof toggleDoctorActiveSchema>;
export type UpsertPatientInput = z.infer<typeof upsertPatientSchema>;
export type QuickCreatePatientInput = z.infer<typeof quickCreatePatientSchema>;
export type CreateAppointmentInput = z.infer<typeof createAppointmentSchema>;
export type UpdateAppointmentStatusInput = z.infer<
  typeof updateAppointmentStatusSchema
>;
export type CreateWaitlistEntryInput = z.infer<typeof createWaitlistEntrySchema>;
export type ConvertWaitlistToAppointmentInput = z.infer<
  typeof convertWaitlistToAppointmentSchema
>;
export type DismissWaitlistEntryInput = z.infer<
  typeof dismissWaitlistEntrySchema
>;
export type PublicTokenDecisionInput = z.infer<typeof publicTokenDecisionSchema>;

export const queuePrioritySchema = z.enum(["normal", "urgent"]);

export const queueTicketStatusSchema = z.enum([
  "waiting",
  "called",
  "in_room",
  "completed",
  "skipped",
  "cancelled",
]);

export const issueQueueTicketSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  doctorId: z.string().uuid("يرجى اختيار الطبيب"),
  patientId: z.string().uuid("يرجى اختيار المريض"),
  queueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "التاريخ غير صالح"),
  appointmentId: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null))
    .refine(
      (v) =>
        v === null ||
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v),
      "معرّف الموعد غير صالح"
    ),
  priority: queuePrioritySchema.default("normal"),
  roomLabel: z
    .string()
    .trim()
    .max(60, "اسم الغرفة طويل جداً")
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
});

export const callNextQueueTicketSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  doctorId: z.string().uuid("يرجى اختيار الطبيب"),
  queueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "التاريخ غير صالح"),
  roomLabel: z
    .string()
    .trim()
    .max(60, "اسم الغرفة طويل جداً")
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  autoCompleteCurrent: z.boolean().default(true),
});

export const updateQueueTicketStatusSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  ticketId: z.string().uuid("معرّف التذكرة غير صالح"),
  status: queueTicketStatusSchema,
  roomLabel: z
    .string()
    .trim()
    .max(60)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
});

export const recallQueueTicketSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  ticketId: z.string().uuid("معرّف التذكرة غير صالح"),
  roomLabel: z
    .string()
    .trim()
    .max(60)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
});

export const rotateQueueBoardTokenSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  displayTitleAr: z
    .string()
    .trim()
    .max(100)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
});

export type IssueQueueTicketInput = z.infer<typeof issueQueueTicketSchema>;
export type CallNextQueueTicketInput = z.infer<typeof callNextQueueTicketSchema>;
export type UpdateQueueTicketStatusInput = z.infer<
  typeof updateQueueTicketStatusSchema
>;
export type RecallQueueTicketInput = z.infer<typeof recallQueueTicketSchema>;
export type RotateQueueBoardTokenInput = z.infer<
  typeof rotateQueueBoardTokenSchema
>;

export const bloodTypeSchema = z.enum([
  "A+",
  "A-",
  "B+",
  "B-",
  "AB+",
  "AB-",
  "O+",
  "O-",
]);

export const emrAttachmentCategorySchema = z.enum([
  "before",
  "after",
  "xray",
  "lab",
  "document",
]);

export const emrPrescriptionItemSchema = z.object({
  drugName: z
    .string()
    .trim()
    .min(2, "اسم الدواء مطلوب")
    .max(120, "اسم الدواء طويل جداً"),
  dosage: z
    .string()
    .trim()
    .min(1, "الجرعة مطلوبة")
    .max(80, "الجرعة طويلة جداً"),
  frequency: z
    .string()
    .trim()
    .min(1, "التكرار مطلوب")
    .max(80, "التكرار طويل جداً"),
  duration: z
    .string()
    .trim()
    .min(1, "المدة مطلوبة")
    .max(80, "المدة طويلة جداً"),
  instructions: z.string().trim().max(240).default(""),
});

export const upsertEmrProfileSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  patientId: z.string().uuid("معرّف المريض غير صالح"),
  bloodType: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null))
    .refine(
      (v) => v === null || bloodTypeSchema.safeParse(v).success,
      "فصيلة الدم غير صالحة"
    ),
  allergies: z.string().trim().max(2000).default(""),
  chronicConditions: z.string().trim().max(2000).default(""),
  medicationsHistory: z.string().trim().max(2000).default(""),
});

export const saveEmrEncounterSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  encounterId: z.string().uuid().optional().nullable(),
  patientId: z.string().uuid("يرجى اختيار المريض"),
  doctorId: z.string().uuid("يرجى اختيار الطبيب"),
  appointmentId: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null))
    .refine(
      (v) =>
        v === null ||
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v),
      "معرّف الموعد غير صالح"
    ),
  parentEncounterId: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null))
    .refine(
      (v) =>
        v === null ||
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v),
      "معرّف الكشف الأصلي غير صالح"
    ),
  specialtyTemplate: clinicSpecialtySchema,
  chiefComplaint: z
    .string()
    .trim()
    .min(2, "الشكوى الرئيسية مطلوبة")
    .max(3000),
  clinicalNotes: z.string().trim().max(8000).default(""),
  diagnosis: z.string().trim().max(3000).default(""),
  treatmentPlan: z.string().trim().max(5000).default(""),
  chartData: z.record(z.unknown()).default({}),
});

export const signEmrEncounterSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  encounterId: z.string().uuid("معرّف الكشف غير صالح"),
});

export const createEmrPrescriptionSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  encounterId: z.string().uuid("يرجى اختيار الكشف المرتبط بالوصفة"),
  patientId: z.string().uuid("معرّف المريض غير صالح"),
  doctorId: z.string().uuid("معرّف الطبيب غير صالح"),
  items: z
    .array(emrPrescriptionItemSchema)
    .min(1, "يرجى إضافة دواء واحد على الأقل")
    .max(20, "الحد الأقصى 20 صنفاً في الوصفة الواحدة"),
  notes: z.string().trim().max(1500).default(""),
});

export const sendPrescriptionWhatsappSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  prescriptionId: z.string().uuid("معرّف الوصفة غير صالح"),
});

export type UpsertEmrProfileInput = z.infer<typeof upsertEmrProfileSchema>;
export type SaveEmrEncounterInput = z.infer<typeof saveEmrEncounterSchema>;
export type SignEmrEncounterInput = z.infer<typeof signEmrEncounterSchema>;
export type CreateEmrPrescriptionInput = z.infer<
  typeof createEmrPrescriptionSchema
>;
export type SendPrescriptionWhatsappInput = z.infer<
  typeof sendPrescriptionWhatsappSchema
>;

export const serviceCategorySchema = z.enum([
  "consultation",
  "procedure",
  "package",
  "lab",
]);

export const paymentMethodSchema = z.enum([
  "cash",
  "mada",
  "card",
  "tabby",
  "tamara",
  "bank_transfer",
]);

export const saudiVatRateSchema = z.union([z.literal(0), z.literal(15)]);

export const upsertBillingSettingsSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  legalNameAr: z
    .string()
    .trim()
    .min(2, "الاسم النظامي للعيادة مطلوب")
    .max(160),
  legalNameEn: z
    .string()
    .trim()
    .max(160)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  vatNumber: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null))
    .refine(
      (v) => v === null || /^[0-9]{15}$/.test(v),
      "الرقم الضريبي يجب أن يتكون من 15 رقماً بالضبط"
    ),
  commercialRegistration: z
    .string()
    .trim()
    .max(60)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  addressAr: z
    .string()
    .trim()
    .max(240)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  defaultVatRate: saudiVatRateSchema.default(15),
  invoicePrefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,10}$/, "بادئة الفاتورة تقبل 2-10 أحرف إنجليزية كبيرة أو أرقام فقط")
    .default("INV"),
});

export const createServiceCatalogSchema = z
  .object({
    clinicId: z.string().uuid("معرّف العيادة غير صالح"),
    nameAr: z.string().trim().min(2, "اسم الخدمة مطلوب").max(140),
    nameEn: z
      .string()
      .trim()
      .max(140)
      .optional()
      .nullable()
      .transform((v) => (v && v.length > 0 ? v : null)),
    category: serviceCategorySchema,
    unitPriceSar: z.coerce
      .number()
      .min(0, "السعر يجب أن يكون 0 أو أكبر")
      .max(500_000, "السعر يتجاوز الحد المسموح"),
    vatRate: saudiVatRateSchema.default(15),
    packageSessionsCount: z.coerce
      .number()
      .int()
      .positive()
      .max(100)
      .optional()
      .nullable(),
    packageValidityDays: z.coerce
      .number()
      .int()
      .positive()
      .max(1095)
      .optional()
      .nullable(),
  })
  .refine(
    (data) =>
      data.category !== "package" ||
      (typeof data.packageSessionsCount === "number" &&
        data.packageSessionsCount > 0),
    {
      message: "يجب تحديد عدد الجلسات عند إضافة باقة علاجية",
      path: ["packageSessionsCount"],
    }
  );

export const toggleServiceActiveSchema = z.object({
  clinicId: z.string().uuid(),
  serviceId: z.string().uuid(),
  isActive: z.boolean(),
});

export const invoiceLineItemInputSchema = z.object({
  serviceId: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  descriptionAr: z.string().trim().min(2, "وصف البند مطلوب").max(180),
  quantity: z.coerce.number().int().min(1).max(100),
  unitPriceHalala: z.coerce.number().int().min(0).max(50_000_000),
});

export const issueClinicInvoiceSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  patientId: z.string().uuid("يرجى اختيار المريض"),
  doctorId: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  appointmentId: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  vatRate: saudiVatRateSchema,
  discountHalala: z.coerce.number().int().min(0).default(0),
  items: z
    .array(invoiceLineItemInputSchema)
    .min(1, "يرجى إضافة بند واحد على الأقل")
    .max(30),
  notes: z.string().trim().max(500).optional().nullable(),
  initialPaymentHalala: z.coerce.number().int().min(0).default(0),
  initialPaymentMethod: paymentMethodSchema.optional().nullable(),
  initialPaymentRef: z.string().trim().max(80).optional().nullable(),
});

export const recordInvoicePaymentSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  invoiceId: z.string().uuid("معرّف الفاتورة غير صالح"),
  amountHalala: z.coerce
    .number()
    .int()
    .positive("مبلغ الدفعة يجب أن يكون أكبر من صفر"),
  paymentMethod: paymentMethodSchema,
  referenceNo: z.string().trim().max(80).optional().nullable(),
});

export const issueCreditNoteSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  originalInvoiceId: z.string().uuid("معرّف الفاتورة الأصلية غير صالح"),
  reason: z.string().trim().min(3, "يرجى توضيح سبب الإشعار الدائن").max(300),
});

export const redeemPackageSessionSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  patientPackageId: z.string().uuid("معرّف الباقة غير صالح"),
  doctorId: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  notes: z.string().trim().max(240).optional().nullable(),
});

export const submitDailyCloseoutSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  closeoutDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "التاريخ غير صالح"),
  countedCashHalala: z.coerce.number().int().min(0),
  countedMadaHalala: z.coerce.number().int().min(0),
  notes: z.string().trim().max(400).optional().nullable(),
});

export const settleDoctorCommissionsSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  doctorId: z.string().uuid("معرّف الطبيب غير صالح"),
});

export type UpsertBillingSettingsInput = z.infer<
  typeof upsertBillingSettingsSchema
>;
export type CreateServiceCatalogInput = z.infer<
  typeof createServiceCatalogSchema
>;
export type ToggleServiceActiveInput = z.infer<
  typeof toggleServiceActiveSchema
>;
export type IssueClinicInvoiceInput = z.infer<typeof issueClinicInvoiceSchema>;
export type RecordInvoicePaymentInput = z.infer<
  typeof recordInvoicePaymentSchema
>;
export type IssueCreditNoteInput = z.infer<typeof issueCreditNoteSchema>;
export type RedeemPackageSessionInput = z.infer<
  typeof redeemPackageSessionSchema
>;
export type SubmitDailyCloseoutInput = z.infer<
  typeof submitDailyCloseoutSchema
>;
export type SettleDoctorCommissionsInput = z.infer<
  typeof settleDoctorCommissionsSchema
>;

export const recallTypeSchema = z.enum([
  "post_visit_checkin",
  "laser_touchup",
  "routine_recall",
  "dental_cleaning",
  "custom",
]);

export const createRecallRuleSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  nameAr: z.string().trim().min(2, "اسم القاعدة مطلوب").max(140),
  recallType: recallTypeSchema,
  delayDays: z.coerce
    .number()
    .int()
    .min(1, "عدد الأيام لا يقل عن 1")
    .max(730, "عدد الأيام لا يزيد عن 730"),
  messageTemplateAr: z
    .string()
    .trim()
    .min(5, "نص الرسالة مطلوب")
    .max(1000, "نص الرسالة طويل جداً"),
});

export const toggleRecallRuleSchema = z.object({
  clinicId: z.string().uuid(),
  ruleId: z.string().uuid(),
  isActive: z.boolean(),
});

export const createManualRecallTaskSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  patientId: z.string().uuid("يرجى اختيار المريض"),
  doctorId: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
  recallType: recallTypeSchema.default("custom"),
  delayDays: z.coerce.number().int().min(0).max(730).default(7),
  messageBody: z.string().trim().min(5, "نص رسالة المتابعة مطلوب").max(1000),
});

export const updateRecallTaskStatusSchema = z.object({
  clinicId: z.string().uuid(),
  taskId: z.string().uuid(),
  status: z.enum(["booked_followup", "dismissed"]),
});

export const safeHttpsUrlSchema = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((v) => (v && v.length > 0 ? v : null))
  .refine((v) => {
    if (v === null) return true;
    try {
      const parsed = new URL(v);
      return parsed.protocol === "https:" && parsed.hostname.includes(".");
    } catch {
      return false;
    }
  }, "يجب إدخال رابط HTTPS صالح لتقييمات خرائط Google");

export const upsertReviewSettingsSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  googleReviewUrl: safeHttpsUrlSchema,
  positiveThreshold: z.coerce.number().int().min(4).max(5).default(4),
  welcomeMessageAr: z
    .string()
    .trim()
    .min(5, "رسالة الترحيب مطلوبة")
    .max(300),
  autoSendAfterPaidInvoice: z.boolean().default(true),
  isActive: z.boolean().default(true),
});

export const rotateNfcReviewTokenSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
});

export const createManualReviewInviteSchema = z.object({
  clinicId: z.string().uuid("معرّف العيادة غير صالح"),
  patientId: z.string().uuid("يرجى اختيار المريض"),
  doctorId: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null)),
});

export const updateComplaintResolutionSchema = z.object({
  clinicId: z.string().uuid(),
  responseId: z.string().uuid(),
  resolutionStatus: z.enum(["open", "in_progress", "resolved"]),
  managerNotes: z.string().trim().max(1500).default(""),
});

export const submitPublicReviewSchema = z.object({
  token: z.string().uuid("رابط التقييم غير صالح"),
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().trim().max(1500).optional().nullable(),
  contactPhone: z.string().trim().max(30).optional().nullable(),
});

export type CreateRecallRuleInput = z.infer<typeof createRecallRuleSchema>;
export type ToggleRecallRuleInput = z.infer<typeof toggleRecallRuleSchema>;
export type CreateManualRecallTaskInput = z.infer<
  typeof createManualRecallTaskSchema
>;
export type UpdateRecallTaskStatusInput = z.infer<
  typeof updateRecallTaskStatusSchema
>;
export type UpsertReviewSettingsInput = z.infer<
  typeof upsertReviewSettingsSchema
>;
export type RotateNfcReviewTokenInput = z.infer<
  typeof rotateNfcReviewTokenSchema
>;
export type CreateManualReviewInviteInput = z.infer<
  typeof createManualReviewInviteSchema
>;
export type UpdateComplaintResolutionInput = z.infer<
  typeof updateComplaintResolutionSchema
>;
export type SubmitPublicReviewInput = z.infer<typeof submitPublicReviewSchema>;
