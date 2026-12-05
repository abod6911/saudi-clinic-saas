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

export type ServiceCategory = "consultation" | "procedure" | "package" | "lab";

export type InvoiceType = "tax_invoice" | "credit_note";

export type InvoiceStatus = "issued" | "partially_paid" | "paid" | "refunded";

export type PaymentMethod =
  | "cash"
  | "mada"
  | "card"
  | "tabby"
  | "tamara"
  | "bank_transfer";

export type PatientPackageStatus =
  | "active"
  | "completed"
  | "expired"
  | "cancelled";

export type CommissionEntryType = "earning" | "reversal";

export type CommissionStatus = "accrued" | "settled";

export interface ClinicBillingSettingsRow {
  clinic_id: string;
  legal_name_ar: string;
  legal_name_en: string | null;
  vat_number: string | null;
  commercial_registration: string | null;
  address_ar: string | null;
  default_vat_rate: number;
  invoice_prefix: string;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ServiceCatalogRow {
  id: string;
  clinic_id: string;
  name_ar: string;
  name_en: string | null;
  category: ServiceCategory;
  unit_price_halala: number;
  vat_rate: number;
  package_sessions_count: number | null;
  package_validity_days: number | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface InvoiceRow {
  id: string;
  clinic_id: string;
  invoice_number: string;
  invoice_type: InvoiceType;
  original_invoice_id: string | null;
  patient_id: string;
  doctor_id: string | null;
  appointment_id: string | null;
  status: InvoiceStatus;
  subtotal_halala: number;
  discount_halala: number;
  vat_halala: number;
  total_halala: number;
  paid_halala: number;
  vat_rate: number;
  zatca_qr_base64: string;
  notes: string | null;
  issued_at: string;
  created_by: string | null;
  created_at: string;
}

export interface InvoiceWithRelations extends InvoiceRow {
  patient: Pick<PatientRow, "id" | "full_name" | "phone" | "phone_last4">;
  doctor: Pick<DoctorRow, "id" | "full_name" | "specialty"> | null;
}

export interface InvoiceItemRow {
  id: string;
  clinic_id: string;
  invoice_id: string;
  service_id: string | null;
  description_ar: string;
  quantity: number;
  unit_price_halala: number;
  vat_rate: number;
  line_subtotal_halala: number;
  line_vat_halala: number;
  line_total_halala: number;
  created_at: string;
}

export interface InvoicePaymentRow {
  id: string;
  clinic_id: string;
  invoice_id: string;
  amount_halala: number;
  payment_method: PaymentMethod;
  reference_no: string | null;
  paid_at: string;
  recorded_by: string | null;
  created_at: string;
}

export interface PatientPackageRow {
  id: string;
  clinic_id: string;
  patient_id: string;
  service_id: string | null;
  invoice_id: string | null;
  package_name_ar: string;
  total_sessions: number;
  used_sessions: number;
  status: PatientPackageStatus;
  expires_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface PatientPackageWithRelations extends PatientPackageRow {
  patient: Pick<PatientRow, "id" | "full_name" | "phone" | "phone_last4">;
}

export interface PackageRedemptionRow {
  id: string;
  clinic_id: string;
  patient_package_id: string;
  doctor_id: string | null;
  appointment_id: string | null;
  notes: string | null;
  redeemed_by: string | null;
  redeemed_at: string;
}

export interface DoctorCommissionEntryRow {
  id: string;
  clinic_id: string;
  doctor_id: string;
  invoice_id: string;
  entry_type: CommissionEntryType;
  basis_halala: number;
  commission_rate: number;
  commission_halala: number;
  status: CommissionStatus;
  settled_at: string | null;
  settled_by: string | null;
  created_at: string;
}

export interface DoctorCommissionWithRelations extends DoctorCommissionEntryRow {
  doctor: Pick<DoctorRow, "id" | "full_name" | "specialty">;
  invoice: Pick<InvoiceRow, "id" | "invoice_number" | "invoice_type">;
}

export interface DailyCashCloseoutRow {
  id: string;
  clinic_id: string;
  closeout_date: string;
  expected_cash_halala: number;
  expected_mada_halala: number;
  expected_card_halala: number;
  expected_bnpl_halala: number;
  expected_transfer_halala: number;
  counted_cash_halala: number;
  counted_mada_halala: number;
  variance_cash_halala: number;
  variance_mada_halala: number;
  notes: string | null;
  closed_by: string | null;
  closed_at: string;
}

export type RecallType =
  | "post_visit_checkin"
  | "laser_touchup"
  | "routine_recall"
  | "dental_cleaning"
  | "custom";

export type RecallTaskStatus =
  | "pending"
  | "sent"
  | "sandbox_logged"
  | "booked_followup"
  | "dismissed"
  | "failed";

export type ReviewSource =
  | "post_invoice_whatsapp"
  | "manual_whatsapp"
  | "nfc_qr_stand";

export type ReviewWhatsappStatus =
  | "not_applicable"
  | "pending"
  | "sent"
  | "sandbox_logged"
  | "failed";

export type ReviewRouteDestination = "google_maps" | "internal_inbox";

export type ComplaintResolutionStatus =
  | "not_required"
  | "open"
  | "in_progress"
  | "resolved";

export interface ClinicRecallRuleRow {
  id: string;
  clinic_id: string;
  name_ar: string;
  recall_type: RecallType;
  delay_days: number;
  message_template_ar: string;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface RecallTaskRow {
  id: string;
  clinic_id: string;
  patient_id: string;
  doctor_id: string | null;
  rule_id: string | null;
  source_appointment_id: string | null;
  source_invoice_id: string | null;
  recall_type: RecallType;
  due_at: string;
  status: RecallTaskStatus;
  message_body: string;
  provider_message_id: string | null;
  sent_at: string | null;
  error_message: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface RecallTaskWithRelations extends RecallTaskRow {
  patient: Pick<PatientRow, "id" | "full_name" | "phone" | "phone_last4">;
  doctor: Pick<DoctorRow, "id" | "full_name" | "specialty"> | null;
}

export interface ClinicReviewSettingsRow {
  clinic_id: string;
  google_review_url: string | null;
  positive_threshold: number;
  welcome_message_ar: string;
  auto_send_after_paid_invoice: boolean;
  nfc_qr_token: string;
  is_active: boolean;
  rotated_at: string;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ReviewInviteRow {
  id: string;
  clinic_id: string;
  patient_id: string | null;
  doctor_id: string | null;
  invoice_id: string | null;
  appointment_id: string | null;
  source: ReviewSource;
  invite_token: string;
  whatsapp_status: ReviewWhatsappStatus;
  provider_message_id: string | null;
  sent_at: string | null;
  responded_at: string | null;
  created_by: string | null;
  created_at: string;
}

export interface ReviewInviteWithRelations extends ReviewInviteRow {
  patient: Pick<PatientRow, "id" | "full_name" | "phone_last4"> | null;
  doctor: Pick<DoctorRow, "id" | "full_name"> | null;
}

export interface ReviewResponseRow {
  id: string;
  clinic_id: string;
  invite_id: string | null;
  patient_id: string | null;
  doctor_id: string | null;
  source: ReviewSource;
  rating: number;
  routed_to: ReviewRouteDestination;
  comment: string | null;
  contact_phone_optional: string | null;
  resolution_status: ComplaintResolutionStatus;
  manager_notes: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ReviewResponseWithRelations extends ReviewResponseRow {
  patient: Pick<PatientRow, "id" | "full_name" | "phone" | "phone_last4"> | null;
  doctor: Pick<DoctorRow, "id" | "full_name"> | null;
}

export interface PublicReviewContextPayload {
  mode: "invite" | "stand";
  clinic_name: string;
  doctor_name: string | null;
  welcome_message_ar: string;
  already_submitted: boolean;
}
