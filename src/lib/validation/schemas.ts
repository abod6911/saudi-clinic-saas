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
