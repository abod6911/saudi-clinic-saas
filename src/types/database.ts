export type PlanCode = "starter" | "growth" | "pro" | "custom";

export type ClinicSpecialty =
  | "dental"
  | "dermatology_laser"
  | "physiotherapy"
  | "general";

export type ClinicStatus = "active" | "suspended" | "trial";

export type TenantRole = "clinic_owner" | "doctor" | "receptionist";

export type AppRole = "super_admin" | TenantRole;

export type AuditActorRole = AppRole | "system";

export type ModuleKey =
  | "appointments_whatsapp"
  | "live_queue"
  | "smart_emr"
  | "billing_packages"
  | "auto_recall"
  | "smart_reviews";

export type EffectiveModuleMap = Record<ModuleKey, boolean>;

export interface PlanLimits {
  max_doctors: number;
  max_staff: number;
  max_monthly_reminders: number;
}

export interface PlanRow {
  id: string;
  code: PlanCode;
  name_ar: string;
  name_en: string;
  monthly_price_sar: number;
  default_modules: Record<string, boolean>;
  limits: PlanLimits;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ClinicRow {
  id: string;
  name: string;
  slug: string;
  specialty: ClinicSpecialty;
  plan_id: string;
  status: ClinicStatus;
  settings: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface ClinicFeatureOverrideRow {
  id: string;
  clinic_id: string;
  module_key: ModuleKey;
  is_enabled: boolean;
  updated_by: string | null;
  updated_at: string;
}

export interface ClinicMembershipRow {
  id: string;
  clinic_id: string | null;
  user_id: string;
  role: AppRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface AuditLogRow {
  id: string;
  clinic_id: string | null;
  actor_user_id: string | null;
  actor_role: AuditActorRole;
  action: string;
  entity_type: string;
  entity_id: string | null;
  metadata: Record<string, unknown>;
  ip_address: string | null;
  created_at: string;
}

export interface ClinicWithPlan extends ClinicRow {
  plan: PlanRow;
  overrides: ClinicFeatureOverrideRow[];
}

export type PatientGender = "male" | "female";

export type AppointmentStatus =
  | "scheduled"
  | "waiting"
  | "in_progress"
  | "completed"
  | "no_show"
  | "cancelled";

export type WaitlistStatus = "waiting" | "converted" | "dismissed";

export type ReminderType =
  | "t_minus_24h"
  | "t_minus_2h"
  | "manual_confirmation";

export type ReminderStatus =
  | "pending"
  | "sent"
  | "sandbox_logged"
  | "failed"
  | "cancelled";

export interface DoctorRow {
  id: string;
  clinic_id: string;
  user_id: string | null;
  full_name: string;
  specialty: string;
  slot_duration_minutes: number;
  commission_rate: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface PatientRow {
  id: string;
  clinic_id: string;
  full_name: string;
  phone: string;
  phone_last4: string;
  national_id: string | null;
  gender: PatientGender;
  date_of_birth: string | null;
  notes: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface AppointmentRow {
  id: string;
  clinic_id: string;
  patient_id: string;
  doctor_id: string;
  starts_at: string;
  ends_at: string;
  status: AppointmentStatus;
  service_label: string;
  confirmation_token: string;
  confirmed_at: string | null;
  cancellation_reason: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface AppointmentWithRelations extends AppointmentRow {
  patient: Pick<PatientRow, "id" | "full_name" | "phone" | "phone_last4">;
  doctor: Pick<
    DoctorRow,
    "id" | "full_name" | "specialty" | "slot_duration_minutes"
  >;
}

export interface WaitlistRow {
  id: string;
  clinic_id: string;
  patient_id: string;
  doctor_id: string | null;
  preferred_date: string;
  notes: string;
  status: WaitlistStatus;
  created_at: string;
  updated_at: string;
}

export interface WaitlistWithRelations extends WaitlistRow {
  patient: Pick<PatientRow, "id" | "full_name" | "phone" | "phone_last4">;
  doctor: Pick<DoctorRow, "id" | "full_name" | "specialty"> | null;
}

export interface WhatsappReminderRow {
  id: string;
  clinic_id: string;
  appointment_id: string;
  reminder_type: ReminderType;
  recipient_phone: string;
  scheduled_for: string;
  status: ReminderStatus;
  provider_message_id: string | null;
  payload: Record<string, unknown>;
  sent_at: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface PublicAppointmentPreview {
  clinic_name: string;
  doctor_name: string;
  service_label: string;
  starts_at: string;
  ends_at: string;
  status: AppointmentStatus;
  confirmed_at: string | null;
}

export type QueuePriority = "normal" | "urgent";

export type QueueTicketStatus =
  | "waiting"
  | "called"
  | "in_room"
  | "completed"
  | "skipped"
  | "cancelled";

export interface ClinicQueueBoardRow {
  id: string;
  clinic_id: string;
  board_token: string;
  is_active: boolean;
  display_title_ar: string | null;
  rotated_at: string;
  created_at: string;
  updated_at: string;
}

export interface QueueTicketRow {
  id: string;
  clinic_id: string;
  doctor_id: string;
  patient_id: string;
  appointment_id: string | null;
  queue_date: string;
  ticket_number: number;
  ticket_code: string;
  priority: QueuePriority;
  status: QueueTicketStatus;
  room_label: string | null;
  public_tracking_token: string;
  checked_in_at: string;
  called_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface QueueTicketWithRelations extends QueueTicketRow {
  patient: Pick<PatientRow, "id" | "full_name" | "phone" | "phone_last4">;
  doctor: Pick<
    DoctorRow,
    "id" | "full_name" | "specialty" | "slot_duration_minutes"
  >;
}

export interface PublicQueueActiveCall {
  ticket_code: string;
  status: "called" | "in_room";
  doctor_name: string;
  room_label: string | null;
  called_at: string | null;
}

export interface PublicQueueWaitingItem {
  ticket_code: string;
  priority: QueuePriority;
  doctor_name: string;
  checked_in_at: string;
}

export interface PublicQueueBoardPayload {
  clinic_name: string;
  display_title_ar: string;
  queue_date: string;
  active_calls: PublicQueueActiveCall[];
  waiting_tickets: PublicQueueWaitingItem[];
  waiting_count: number;
}

export interface PublicTicketStatusPayload {
  clinic_name: string;
  ticket_code: string;
  status: QueueTicketStatus;
  priority: QueuePriority;
  doctor_name: string;
  room_label: string | null;
  people_ahead: number;
  estimated_wait_minutes: number;
  called_at: string | null;
  queue_date: string;
  refresh_channel_token: string | null;
}

export type BloodType =
  | "A+"
  | "A-"
  | "B+"
  | "B-"
  | "AB+"
  | "AB-"
  | "O+"
  | "O-";

export type EmrEncounterStatus = "draft" | "signed";

export type EmrAttachmentCategory =
  | "before"
  | "after"
  | "xray"
  | "lab"
  | "document";

export type EmrAllowedMimeType =
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "application/pdf";

export interface EmrPrescriptionItem {
  drugName: string;
  dosage: string;
  frequency: string;
  duration: string;
  instructions: string;
}

export interface EmrPatientProfileRow {
  id: string;
  clinic_id: string;
  patient_id: string;
  blood_type: BloodType | null;
  allergies_encrypted: string | null;
  chronic_conditions_encrypted: string | null;
  medications_history_encrypted: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface DecryptedEmrPatientProfile {
  id: string;
  clinic_id: string;
  patient_id: string;
  blood_type: BloodType | null;
  allergies: string;
  chronic_conditions: string;
  medications_history: string;
  updated_at: string;
}

export interface EmrEncounterRow {
  id: string;
  clinic_id: string;
  patient_id: string;
  doctor_id: string;
  appointment_id: string | null;
  specialty_template: ClinicSpecialty;
  status: EmrEncounterStatus;
  parent_encounter_id: string | null;
  chief_complaint_encrypted: string;
  clinical_notes_encrypted: string;
  diagnosis_encrypted: string;
  treatment_plan_encrypted: string;
  chart_data: Record<string, unknown>;
  signed_at: string | null;
  signed_by: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface DecryptedEmrEncounter {
  id: string;
  clinic_id: string;
  patient_id: string;
  doctor_id: string;
  doctor_name: string;
  doctor_specialty: string;
  appointment_id: string | null;
  specialty_template: ClinicSpecialty;
  status: EmrEncounterStatus;
  parent_encounter_id: string | null;
  chief_complaint: string;
  clinical_notes: string;
  diagnosis: string;
  treatment_plan: string;
  chart_data: Record<string, unknown>;
  signed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface EmrPrescriptionRow {
  id: string;
  clinic_id: string;
  encounter_id: string;
  patient_id: string;
  doctor_id: string;
  prescription_number: string;
  items: EmrPrescriptionItem[];
  notes_encrypted: string | null;
  sent_via_whatsapp_at: string | null;
  created_by: string | null;
  created_at: string;
}

export interface DecryptedEmrPrescription {
  id: string;
  clinic_id: string;
  encounter_id: string;
  patient_id: string;
  doctor_id: string;
  doctor_name: string;
  prescription_number: string;
  items: EmrPrescriptionItem[];
  notes: string;
  sent_via_whatsapp_at: string | null;
  created_at: string;
}

export interface EmrAttachmentRow {
  id: string;
  clinic_id: string;
  patient_id: string;
  encounter_id: string | null;
  category: EmrAttachmentCategory;
  storage_path: string;
  original_filename: string;
  mime_type: EmrAllowedMimeType;
  file_size_bytes: number;
  label: string | null;
  uploaded_by: string | null;
  created_at: string;
}
