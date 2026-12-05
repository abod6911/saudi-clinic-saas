import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowRight,
  CheckCircle2,
  Lock,
  ShieldAlert,
  Sliders,
} from "lucide-react";
import { AppointmentsModuleClient } from "@/components/appointments/AppointmentsModuleClient";
import { BillingPackagesModuleClient } from "@/components/billing/BillingPackagesModuleClient";
import { ClinicWorkspaceShell } from "@/components/clinic/ClinicWorkspaceShell";
import { ModuleApiProbeButton } from "@/components/clinic/ModuleApiProbeButton";
import { SetupRequiredBanner } from "@/components/common/SetupRequiredBanner";
import { SmartEmrModuleClient } from "@/components/emr/SmartEmrModuleClient";
import { ModuleIcon } from "@/components/modules/ModuleIcon";
import { LiveQueueModuleClient } from "@/components/queue/LiveQueueModuleClient";
import { AutoRecallModuleClient } from "@/components/recall/AutoRecallModuleClient";
import { SmartReviewsModuleClient } from "@/components/reviews/SmartReviewsModuleClient";
import {
  getSaudiDateString,
  getSaudiDayRange,
} from "@/lib/appointments/slots";
import { loadClinicWorkspaceContext } from "@/lib/clinic/loader";
import { loadPatientEmrBundle } from "@/lib/emr/loader";
import { evaluateModuleAccess } from "@/lib/modules/guards";
import {
  canManageBillingFinancials,
  ROLE_LABELS_AR,
} from "@/lib/security/rbac";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isWhatsAppCloudConfigured } from "@/lib/whatsapp/provider";
import type {
  AppointmentWithRelations,
  ClinicBillingSettingsRow,
  ClinicQueueBoardRow,
  ClinicRecallRuleRow,
  ClinicReviewSettingsRow,
  DailyCashCloseoutRow,
  DoctorCommissionWithRelations,
  DoctorRow,
  InvoicePaymentRow,
  InvoiceWithRelations,
  PackageRedemptionRow,
  PatientPackageWithRelations,
  PatientRow,
  QueueTicketWithRelations,
  RecallTaskWithRelations,
  ReviewInviteWithRelations,
  ReviewResponseWithRelations,
  ServiceCatalogRow,
  WaitlistWithRelations,
  WhatsappReminderRow,
} from "@/types/database";

export const dynamic = "force-dynamic";

interface ClinicModulePageProps {
  params: Promise<{ slug: string; moduleKey: string }>;
  searchParams: Promise<{
    as?: string;
    date?: string;
    bookPatientId?: string;
    patientId?: string;
  }>;
}

interface RawAppointmentRow {
  id: string;
  clinic_id: string;
  patient_id: string;
  doctor_id: string;
  starts_at: string;
  ends_at: string;
  status: AppointmentWithRelations["status"];
  service_label: string;
  confirmation_token: string;
  confirmed_at: string | null;
  cancellation_reason: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  patient:
    | AppointmentWithRelations["patient"]
    | AppointmentWithRelations["patient"][]
    | null;
  doctor:
    | AppointmentWithRelations["doctor"]
    | AppointmentWithRelations["doctor"][]
    | null;
}

interface RawWaitlistRow {
  id: string;
  clinic_id: string;
  patient_id: string;
  doctor_id: string | null;
  preferred_date: string;
  notes: string;
  status: WaitlistWithRelations["status"];
  created_at: string;
  updated_at: string;
  patient:
    | WaitlistWithRelations["patient"]
    | WaitlistWithRelations["patient"][]
    | null;
  doctor:
    | WaitlistWithRelations["doctor"]
    | WaitlistWithRelations["doctor"][]
    | null;
}

interface RawQueueTicketRow {
  id: string;
  clinic_id: string;
  doctor_id: string;
  patient_id: string;
  appointment_id: string | null;
  queue_date: string;
  ticket_number: number;
  ticket_code: string;
  priority: QueueTicketWithRelations["priority"];
  status: QueueTicketWithRelations["status"];
  room_label: string | null;
  public_tracking_token: string;
  checked_in_at: string;
  called_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  patient:
    | QueueTicketWithRelations["patient"]
    | QueueTicketWithRelations["patient"][]
    | null;
  doctor:
    | QueueTicketWithRelations["doctor"]
    | QueueTicketWithRelations["doctor"][]
    | null;
}

export default async function ClinicModulePage({
  params,
  searchParams,
}: ClinicModulePageProps) {
  if (!isSupabaseConfigured()) {
    return <SetupRequiredBanner />;
  }

  const { slug, moduleKey } = await params;
  const {
    as: previewAs,
    date: rawDate,
    bookPatientId,
    patientId: requestedPatientId,
  } = await searchParams;
  const workspace = await loadClinicWorkspaceContext(slug, previewAs);

  if (!workspace) {
    notFound();
  }

  const { clinic, effectiveModules, effectiveViewRole, isSuperAdmin } =
    workspace;
  const querySuffix = isSuperAdmin ? `?as=${effectiveViewRole}` : "";

  // Layer 2 (Route Guard): evaluates module key, effective feature flag, and RBAC.
  const guard = evaluateModuleAccess({
    moduleKey,
    effectiveModules,
    role: effectiveViewRole,
  });

  if (!guard.allowed) {
    return (
      <ClinicWorkspaceShell
        workspace={workspace}
        activePath={moduleKey}
        currentRelativePath={`/clinic/${clinic.slug}/modules/${moduleKey}`}
      >
        <section className="rounded-2xl border border-rose-200 bg-white p-8 shadow-xs">
          <div className="mx-auto max-w-lg text-center">
            <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-rose-50 text-rose-600 ring-1 ring-rose-200">
              {guard.reason === "module_disabled" ? (
                <Lock className="h-8 w-8" />
              ) : (
                <ShieldAlert className="h-8 w-8" />
              )}
            </div>

            <p className="ltr-field text-xs font-bold tracking-widest text-rose-600 uppercase">
              HTTP 403 • {guard.reason.toUpperCase()}
            </p>

            <h2 className="mt-2 text-2xl font-bold text-slate-900">
              {guard.messageAr}
            </h2>

            <p className="mt-2.5 text-sm leading-relaxed text-slate-600">
              {guard.reason === "module_disabled"
                ? `الموديول المطلوب (${guard.module?.nameAr ?? moduleKey}) غير مفعّل حالياً لعيادة "${clinic.name}". يمكنك ترقية الباقة أو تفعيل التخصيص الفردي من لوحة مدير المنصة.`
                : guard.reason === "role_forbidden"
                  ? `الدور النشط (${ROLE_LABELS_AR[effectiveViewRole]}) لا يملك صلاحية الوصول إلى "${guard.module?.nameAr ?? moduleKey}" وفق مصفوفة الصلاحيات (RBAC).`
                  : "الرابط المطلوب لا يطابق أي موديول معتمد في السجل المركزي."}
            </p>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Link
                href={`/clinic/${clinic.slug}${querySuffix}`}
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-800"
              >
                <ArrowRight className="h-4 w-4" />
                العودة إلى لوحة العيادة
              </Link>

              {isSuperAdmin && (
                <Link
                  href="/admin"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  <Sliders className="h-4 w-4" />
                  تفعيل الموديول من لوحة الإدارة
                </Link>
              )}
            </div>
          </div>

          <div className="mx-auto mt-8 max-w-xl">
            <ModuleApiProbeButton
              clinicSlug={clinic.slug}
              moduleKey={moduleKey}
            />
          </div>
        </section>
      </ClinicWorkspaceShell>
    );
  }

  const mod = guard.module;

  // Phase 2 Full Module 1: appointments_whatsapp
  if (mod.key === "appointments_whatsapp") {
    const selectedDate =
      rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
        ? rawDate
        : getSaudiDateString();
    const { dayStartIso, dayEndIso } = getSaudiDayRange(selectedDate);
    const supabase = await createSupabaseServerClient();

    const [
      doctorsResult,
      patientsResult,
      appointmentsResult,
      waitlistResult,
      remindersResult,
    ] = await Promise.all([
      supabase
        .from("doctors")
        .select(
          "id, clinic_id, user_id, full_name, specialty, slot_duration_minutes, commission_rate, is_active, created_at, updated_at"
        )
        .eq("clinic_id", clinic.id)
        .order("full_name", { ascending: true }),
      supabase
        .from("patients")
        .select(
          "id, clinic_id, full_name, phone, phone_last4, national_id, gender, date_of_birth, notes, created_by, created_at, updated_at"
        )
        .eq("clinic_id", clinic.id)
        .order("updated_at", { ascending: false })
        .limit(25),
      supabase
        .from("appointments")
        .select(
          "id, clinic_id, patient_id, doctor_id, starts_at, ends_at, status, service_label, confirmation_token, confirmed_at, cancellation_reason, created_by, created_at, updated_at, patient:patients(id, full_name, phone, phone_last4), doctor:doctors(id, full_name, specialty, slot_duration_minutes)"
        )
        .eq("clinic_id", clinic.id)
        .gte("starts_at", dayStartIso)
        .lte("starts_at", dayEndIso)
        .order("starts_at", { ascending: true }),
      supabase
        .from("appointment_waitlist")
        .select(
          "id, clinic_id, patient_id, doctor_id, preferred_date, notes, status, created_at, updated_at, patient:patients(id, full_name, phone, phone_last4), doctor:doctors(id, full_name, specialty)"
        )
        .eq("clinic_id", clinic.id)
        .eq("status", "waiting")
        .order("preferred_date", { ascending: true })
        .limit(30),
      supabase
        .from("whatsapp_reminders")
        .select(
          "id, clinic_id, appointment_id, reminder_type, recipient_phone, scheduled_for, status, provider_message_id, payload, sent_at, error_message, created_at, updated_at"
        )
        .eq("clinic_id", clinic.id)
        .order("created_at", { ascending: false })
        .limit(40),
    ]);

    const doctors = (doctorsResult.data ?? []) as DoctorRow[];
    const recentPatients = (patientsResult.data ?? []) as PatientRow[];

    const rawAppts = (appointmentsResult.data ??
      []) as unknown as RawAppointmentRow[];
    const appointments: AppointmentWithRelations[] = rawAppts
      .map((row) => {
        const pat = Array.isArray(row.patient) ? row.patient[0] : row.patient;
        const doc = Array.isArray(row.doctor) ? row.doctor[0] : row.doctor;
        if (!pat || !doc) return null;
        return {
          ...row,
          patient: pat,
          doctor: doc,
        };
      })
      .filter((item): item is AppointmentWithRelations => item !== null);

    const rawWaitlist = (waitlistResult.data ?? []) as unknown as RawWaitlistRow[];
    const waitlist: WaitlistWithRelations[] = rawWaitlist
      .map((row) => {
        const pat = Array.isArray(row.patient) ? row.patient[0] : row.patient;
        const doc = Array.isArray(row.doctor) ? row.doctor[0] : row.doctor;
        if (!pat) return null;
        return {
          ...row,
          patient: pat,
          doctor: doc ?? null,
        };
      })
      .filter((item): item is WaitlistWithRelations => item !== null);

    const reminders = (remindersResult.data ?? []) as WhatsappReminderRow[];

    let initialBookPatient: PatientRow | null = null;
    if (bookPatientId) {
      initialBookPatient =
        recentPatients.find((p) => p.id === bookPatientId) ?? null;
      if (!initialBookPatient) {
        const { data: specificPatient } = await supabase
          .from("patients")
          .select(
            "id, clinic_id, full_name, phone, phone_last4, national_id, gender, date_of_birth, notes, created_by, created_at, updated_at"
          )
          .eq("clinic_id", clinic.id)
          .eq("id", bookPatientId)
          .maybeSingle();
        if (specificPatient) {
          initialBookPatient = specificPatient as PatientRow;
        }
      }
    }

    return (
      <ClinicWorkspaceShell
        workspace={workspace}
        activePath={mod.key}
        currentRelativePath={`/clinic/${clinic.slug}/modules/${mod.key}`}
      >
        <AppointmentsModuleClient
          clinicId={clinic.id}
          clinicSlug={clinic.slug}
          querySuffix={querySuffix}
          selectedDate={selectedDate}
          doctors={doctors}
          recentPatients={recentPatients}
          appointments={appointments}
          waitlist={waitlist}
          reminders={reminders}
          isWhatsAppCloudMode={isWhatsAppCloudConfigured()}
          initialBookPatient={initialBookPatient}
        />
      </ClinicWorkspaceShell>
    );
  }

  // Phase 3 Full Module 2: live_queue
  if (mod.key === "live_queue") {
    const queueDate = getSaudiDateString();
    const { dayStartIso, dayEndIso } = getSaudiDayRange(queueDate);
    const supabase = await createSupabaseServerClient();
    const appointmentsModuleEnabled =
      effectiveModules.appointments_whatsapp === true;
    const canManageBoard =
      effectiveViewRole === "clinic_owner" ||
      effectiveViewRole === "super_admin";

    const [
      boardResult,
      doctorsResult,
      patientsResult,
      ticketsResult,
      scheduledApptsResult,
    ] = await Promise.all([
      supabase
        .from("clinic_queue_boards")
        .select(
          "id, clinic_id, board_token, is_active, display_title_ar, rotated_at, created_at, updated_at"
        )
        .eq("clinic_id", clinic.id)
        .maybeSingle(),
      supabase
        .from("doctors")
        .select(
          "id, clinic_id, user_id, full_name, specialty, slot_duration_minutes, commission_rate, is_active, created_at, updated_at"
        )
        .eq("clinic_id", clinic.id)
        .order("full_name", { ascending: true }),
      supabase
        .from("patients")
        .select(
          "id, clinic_id, full_name, phone, phone_last4, national_id, gender, date_of_birth, notes, created_by, created_at, updated_at"
        )
        .eq("clinic_id", clinic.id)
        .order("updated_at", { ascending: false })
        .limit(20),
      supabase
        .from("queue_tickets")
        .select(
          "id, clinic_id, doctor_id, patient_id, appointment_id, queue_date, ticket_number, ticket_code, priority, status, room_label, public_tracking_token, checked_in_at, called_at, started_at, completed_at, created_by, created_at, updated_at, patient:patients(id, full_name, phone, phone_last4), doctor:doctors(id, full_name, specialty, slot_duration_minutes)"
        )
        .eq("clinic_id", clinic.id)
        .eq("queue_date", queueDate)
        .order("ticket_number", { ascending: true }),
      appointmentsModuleEnabled
        ? supabase
            .from("appointments")
            .select(
              "id, clinic_id, patient_id, doctor_id, starts_at, ends_at, status, service_label, confirmation_token, confirmed_at, cancellation_reason, created_by, created_at, updated_at, patient:patients(id, full_name, phone, phone_last4), doctor:doctors(id, full_name, specialty, slot_duration_minutes)"
            )
            .eq("clinic_id", clinic.id)
            .eq("status", "scheduled")
            .gte("starts_at", dayStartIso)
            .lte("starts_at", dayEndIso)
            .order("starts_at", { ascending: true })
        : Promise.resolve({ data: [] as unknown[] }),
    ]);

    const board = (boardResult.data ?? null) as ClinicQueueBoardRow | null;
    const doctors = (doctorsResult.data ?? []) as DoctorRow[];
    const recentPatients = (patientsResult.data ?? []) as PatientRow[];

    const rawTickets = (ticketsResult.data ?? []) as unknown as RawQueueTicketRow[];
    const tickets: QueueTicketWithRelations[] = rawTickets
      .map((row) => {
        const pat = Array.isArray(row.patient) ? row.patient[0] : row.patient;
        const doc = Array.isArray(row.doctor) ? row.doctor[0] : row.doctor;
        if (!pat || !doc) return null;
        return {
          ...row,
          patient: pat,
          doctor: doc,
        };
      })
      .filter((item): item is QueueTicketWithRelations => item !== null);

    const rawScheduled = (scheduledApptsResult.data ??
      []) as unknown as RawAppointmentRow[];
    const todayScheduledAppointments: AppointmentWithRelations[] = rawScheduled
      .map((row) => {
        const pat = Array.isArray(row.patient) ? row.patient[0] : row.patient;
        const doc = Array.isArray(row.doctor) ? row.doctor[0] : row.doctor;
        if (!pat || !doc) return null;
        return {
          ...row,
          patient: pat,
          doctor: doc,
        };
      })
      .filter((item): item is AppointmentWithRelations => item !== null);

    return (
      <ClinicWorkspaceShell
        workspace={workspace}
        activePath={mod.key}
        currentRelativePath={`/clinic/${clinic.slug}/modules/${mod.key}`}
      >
        <LiveQueueModuleClient
          clinicId={clinic.id}
          clinicName={clinic.name}
          clinicSlug={clinic.slug}
          querySuffix={querySuffix}
          queueDate={queueDate}
          canManageBoard={canManageBoard}
          appointmentsModuleEnabled={appointmentsModuleEnabled}
          board={board}
          doctors={doctors}
          recentPatients={recentPatients}
          todayScheduledAppointments={todayScheduledAppointments}
          tickets={tickets}
        />
      </ClinicWorkspaceShell>
    );
  }

  // Phase 4 Full Module 3: smart_emr (Strictly locked out for receptionist at Layer 2 + Layer 3 + DB RLS)
  if (mod.key === "smart_emr") {
    const supabase = await createSupabaseServerClient();
    const [doctorsResult, patientsResult] = await Promise.all([
      supabase
        .from("doctors")
        .select(
          "id, clinic_id, user_id, full_name, specialty, slot_duration_minutes, commission_rate, is_active, created_at, updated_at"
        )
        .eq("clinic_id", clinic.id)
        .order("full_name", { ascending: true }),
      supabase
        .from("patients")
        .select(
          "id, clinic_id, full_name, phone, phone_last4, national_id, gender, date_of_birth, notes, created_by, created_at, updated_at"
        )
        .eq("clinic_id", clinic.id)
        .order("updated_at", { ascending: false })
        .limit(20),
    ]);

    const doctors = (doctorsResult.data ?? []) as DoctorRow[];
    const recentPatients = (patientsResult.data ?? []) as PatientRow[];

    let selectedPatient: PatientRow | null = null;
    if (requestedPatientId) {
      selectedPatient =
        recentPatients.find((p) => p.id === requestedPatientId) ?? null;
      if (!selectedPatient) {
        const { data: specificPatient } = await supabase
          .from("patients")
          .select(
            "id, clinic_id, full_name, phone, phone_last4, national_id, gender, date_of_birth, notes, created_by, created_at, updated_at"
          )
          .eq("clinic_id", clinic.id)
          .eq("id", requestedPatientId)
          .maybeSingle();
        if (specificPatient) {
          selectedPatient = specificPatient as PatientRow;
        }
      }
    } else if (recentPatients[0]) {
      selectedPatient = recentPatients[0];
    }

    const bundle = selectedPatient
      ? await loadPatientEmrBundle({
          clinicId: clinic.id,
          patientId: selectedPatient.id,
          actorUserId: workspace.userId,
          actorRole: workspace.actualRole,
        })
      : {
          encryptionReady: true,
          decryptionError: null,
          profile: null,
          encounters: [],
          prescriptions: [],
          attachments: [],
        };

    return (
      <ClinicWorkspaceShell
        workspace={workspace}
        activePath={mod.key}
        currentRelativePath={`/clinic/${clinic.slug}/modules/${mod.key}`}
      >
        <SmartEmrModuleClient
          clinicId={clinic.id}
          clinicSlug={clinic.slug}
          clinicSpecialty={clinic.specialty}
          querySuffix={querySuffix}
          doctors={doctors}
          recentPatients={recentPatients}
          selectedPatient={selectedPatient}
          encryptionReady={bundle.encryptionReady}
          decryptionError={bundle.decryptionError}
          profile={bundle.profile}
          encounters={bundle.encounters}
          prescriptions={bundle.prescriptions}
          attachments={bundle.attachments}
        />
      </ClinicWorkspaceShell>
    );
  }

  // Phase 5 Full Module 4: billing_packages (Strictly denies doctor with 403 at Layer 2 + Layer 3 + DB RLS)
  if (mod.key === "billing_packages") {
    const todayDate = getSaudiDateString();
    const { dayStartIso, dayEndIso } = getSaudiDayRange(todayDate);
    const isFinancialOwner = canManageBillingFinancials(effectiveViewRole);
    const supabase = await createSupabaseServerClient();

    const [
      settingsRes,
      servicesRes,
      doctorsRes,
      patientsRes,
      invoicesRes,
      todayPaymentsRes,
      packagesRes,
      redemptionsRes,
      commissionsRes,
      closeoutsRes,
    ] = await Promise.all([
      supabase
        .from("clinic_billing_settings")
        .select("*")
        .eq("clinic_id", clinic.id)
        .maybeSingle(),
      supabase
        .from("service_catalog")
        .select("*")
        .eq("clinic_id", clinic.id)
        .order("created_at", { ascending: false }),
      supabase
        .from("doctors")
        .select("*")
        .eq("clinic_id", clinic.id)
        .order("full_name", { ascending: true }),
      supabase
        .from("patients")
        .select("*")
        .eq("clinic_id", clinic.id)
        .order("updated_at", { ascending: false })
        .limit(25),
      supabase
        .from("invoices")
        .select(
          "*, patient:patients(id, full_name, phone, phone_last4), doctor:doctors(id, full_name, specialty)"
        )
        .eq("clinic_id", clinic.id)
        .order("issued_at", { ascending: false })
        .limit(40),
      supabase
        .from("invoice_payments")
        .select("*")
        .eq("clinic_id", clinic.id)
        .gte("paid_at", dayStartIso)
        .lte("paid_at", dayEndIso),
      supabase
        .from("patient_packages")
        .select("*, patient:patients(id, full_name, phone, phone_last4)")
        .eq("clinic_id", clinic.id)
        .order("created_at", { ascending: false })
        .limit(40),
      supabase
        .from("package_session_redemptions")
        .select("*")
        .eq("clinic_id", clinic.id)
        .order("redeemed_at", { ascending: false })
        .limit(60),
      isFinancialOwner
        ? supabase
            .from("doctor_commission_entries")
            .select(
              "*, doctor:doctors(id, full_name, specialty), invoice:invoices(id, invoice_number, invoice_type)"
            )
            .eq("clinic_id", clinic.id)
            .order("created_at", { ascending: false })
            .limit(60)
        : Promise.resolve({ data: [] as unknown[] }),
      supabase
        .from("daily_cash_closeouts")
        .select("*")
        .eq("clinic_id", clinic.id)
        .order("closeout_date", { ascending: false })
        .limit(15),
    ]);

    const normalizedInvoices: InvoiceWithRelations[] = (
      (invoicesRes.data ?? []) as Array<
        Record<string, unknown> & {
          patient:
            | InvoiceWithRelations["patient"]
            | InvoiceWithRelations["patient"][]
            | null;
          doctor:
            | InvoiceWithRelations["doctor"]
            | InvoiceWithRelations["doctor"][]
            | null;
        }
      >
    )
      .map((row) => {
        const pat = Array.isArray(row.patient) ? row.patient[0] : row.patient;
        const doc = Array.isArray(row.doctor) ? row.doctor[0] : row.doctor;
        if (!pat) return null;
        return {
          ...(row as unknown as InvoiceWithRelations),
          patient: pat,
          doctor: doc ?? null,
        };
      })
      .filter((item): item is InvoiceWithRelations => item !== null);

    const normalizedPackages: PatientPackageWithRelations[] = (
      (packagesRes.data ?? []) as Array<
        Record<string, unknown> & {
          patient:
            | PatientPackageWithRelations["patient"]
            | PatientPackageWithRelations["patient"][]
            | null;
        }
      >
    )
      .map((row) => {
        const pat = Array.isArray(row.patient) ? row.patient[0] : row.patient;
        if (!pat) return null;
        return {
          ...(row as unknown as PatientPackageWithRelations),
          patient: pat,
        };
      })
      .filter((item): item is PatientPackageWithRelations => item !== null);

    const normalizedCommissions: DoctorCommissionWithRelations[] = (
      (commissionsRes.data ?? []) as Array<
        Record<string, unknown> & {
          doctor:
            | DoctorCommissionWithRelations["doctor"]
            | DoctorCommissionWithRelations["doctor"][]
            | null;
          invoice:
            | DoctorCommissionWithRelations["invoice"]
            | DoctorCommissionWithRelations["invoice"][]
            | null;
        }
      >
    )
      .map((row) => {
        const doc = Array.isArray(row.doctor) ? row.doctor[0] : row.doctor;
        const inv = Array.isArray(row.invoice) ? row.invoice[0] : row.invoice;
        if (!doc || !inv) return null;
        return {
          ...(row as unknown as DoctorCommissionWithRelations),
          doctor: doc,
          invoice: inv,
        };
      })
      .filter((item): item is DoctorCommissionWithRelations => item !== null);

    return (
      <ClinicWorkspaceShell
        workspace={workspace}
        activePath={mod.key}
        currentRelativePath={`/clinic/${clinic.slug}/modules/${mod.key}`}
      >
        <BillingPackagesModuleClient
          clinicId={clinic.id}
          clinicName={clinic.name}
          clinicSlug={clinic.slug}
          querySuffix={querySuffix}
          todayDate={todayDate}
          isFinancialOwner={isFinancialOwner}
          settings={(settingsRes.data ?? null) as ClinicBillingSettingsRow | null}
          services={(servicesRes.data ?? []) as ServiceCatalogRow[]}
          doctors={(doctorsRes.data ?? []) as DoctorRow[]}
          recentPatients={(patientsRes.data ?? []) as PatientRow[]}
          invoices={normalizedInvoices}
          todayPayments={(todayPaymentsRes.data ?? []) as InvoicePaymentRow[]}
          packages={normalizedPackages}
          redemptions={(redemptionsRes.data ?? []) as PackageRedemptionRow[]}
          commissions={normalizedCommissions}
          closeouts={(closeoutsRes.data ?? []) as DailyCashCloseoutRow[]}
        />
      </ClinicWorkspaceShell>
    );
  }

  // Phase 6 Full Module 5: auto_recall (Allows clinic_owner, receptionist, super_admin; denies doctor)
  if (mod.key === "auto_recall") {
    const supabase = await createSupabaseServerClient();
    const isOwner =
      effectiveViewRole === "clinic_owner" ||
      effectiveViewRole === "super_admin";

    const [rulesRes, tasksRes, doctorsRes, patientsRes] = await Promise.all([
      supabase
        .from("clinic_recall_rules")
        .select("*")
        .eq("clinic_id", clinic.id)
        .order("delay_days", { ascending: true }),
      supabase
        .from("recall_tasks")
        .select(
          "*, patient:patients(id, full_name, phone, phone_last4), doctor:doctors(id, full_name, specialty)"
        )
        .eq("clinic_id", clinic.id)
        .order("due_at", { ascending: true })
        .limit(80),
      supabase
        .from("doctors")
        .select("*")
        .eq("clinic_id", clinic.id)
        .order("full_name", { ascending: true }),
      supabase
        .from("patients")
        .select("*")
        .eq("clinic_id", clinic.id)
        .order("updated_at", { ascending: false })
        .limit(25),
    ]);

    const normalizedTasks: RecallTaskWithRelations[] = (
      (tasksRes.data ?? []) as Array<
        Record<string, unknown> & {
          patient:
            | RecallTaskWithRelations["patient"]
            | RecallTaskWithRelations["patient"][]
            | null;
          doctor:
            | RecallTaskWithRelations["doctor"]
            | RecallTaskWithRelations["doctor"][]
            | null;
        }
      >
    )
      .map((row) => {
        const pat = Array.isArray(row.patient) ? row.patient[0] : row.patient;
        const doc = Array.isArray(row.doctor) ? row.doctor[0] : row.doctor;
        if (!pat) return null;
        return {
          ...(row as unknown as RecallTaskWithRelations),
          patient: pat,
          doctor: doc ?? null,
        };
      })
      .filter((item): item is RecallTaskWithRelations => item !== null);

    return (
      <ClinicWorkspaceShell
        workspace={workspace}
        activePath={mod.key}
        currentRelativePath={`/clinic/${clinic.slug}/modules/${mod.key}`}
      >
        <AutoRecallModuleClient
          clinicId={clinic.id}
          clinicSlug={clinic.slug}
          clinicName={clinic.name}
          querySuffix={querySuffix}
          isOwner={isOwner}
          isWhatsAppCloudMode={isWhatsAppCloudConfigured()}
          rules={(rulesRes.data ?? []) as ClinicRecallRuleRow[]}
          tasks={normalizedTasks}
          doctors={(doctorsRes.data ?? []) as DoctorRow[]}
          recentPatients={(patientsRes.data ?? []) as PatientRow[]}
        />
      </ClinicWorkspaceShell>
    );
  }

  // Phase 6 Full Module 6: smart_reviews (Strictly clinic_owner & super_admin ONLY; denies doctor & receptionist)
  if (mod.key === "smart_reviews") {
    const supabase = await createSupabaseServerClient();

    const [settingsRes, invitesRes, responsesRes, doctorsRes, patientsRes] =
      await Promise.all([
        supabase
          .from("clinic_review_settings")
          .select("*")
          .eq("clinic_id", clinic.id)
          .maybeSingle(),
        supabase
          .from("review_invites")
          .select(
            "*, patient:patients(id, full_name, phone, phone_last4), doctor:doctors(id, full_name, specialty)"
          )
          .eq("clinic_id", clinic.id)
          .order("created_at", { ascending: false })
          .limit(50),
        supabase
          .from("review_responses")
          .select(
            "*, patient:patients(id, full_name, phone, phone_last4), doctor:doctors(id, full_name, specialty)"
          )
          .eq("clinic_id", clinic.id)
          .order("created_at", { ascending: false })
          .limit(100),
        supabase
          .from("doctors")
          .select("*")
          .eq("clinic_id", clinic.id)
          .order("full_name", { ascending: true }),
        supabase
          .from("patients")
          .select("*")
          .eq("clinic_id", clinic.id)
          .order("updated_at", { ascending: false })
          .limit(25),
      ]);

    const normalizedInvites: ReviewInviteWithRelations[] = (
      (invitesRes.data ?? []) as Array<
        Record<string, unknown> & {
          patient:
            | ReviewInviteWithRelations["patient"]
            | ReviewInviteWithRelations["patient"][]
            | null;
          doctor:
            | ReviewInviteWithRelations["doctor"]
            | ReviewInviteWithRelations["doctor"][]
            | null;
        }
      >
    ).map((row) => {
      const pat = Array.isArray(row.patient) ? row.patient[0] : row.patient;
      const doc = Array.isArray(row.doctor) ? row.doctor[0] : row.doctor;
      return {
        ...(row as unknown as ReviewInviteWithRelations),
        patient: pat ?? null,
        doctor: doc ?? null,
      };
    });

    const normalizedResponses: ReviewResponseWithRelations[] = (
      (responsesRes.data ?? []) as Array<
        Record<string, unknown> & {
          patient:
            | ReviewResponseWithRelations["patient"]
            | ReviewResponseWithRelations["patient"][]
            | null;
          doctor:
            | ReviewResponseWithRelations["doctor"]
            | ReviewResponseWithRelations["doctor"][]
            | null;
        }
      >
    ).map((row) => {
      const pat = Array.isArray(row.patient) ? row.patient[0] : row.patient;
      const doc = Array.isArray(row.doctor) ? row.doctor[0] : row.doctor;
      return {
        ...(row as unknown as ReviewResponseWithRelations),
        patient: pat ?? null,
        doctor: doc ?? null,
      };
    });

    return (
      <ClinicWorkspaceShell
        workspace={workspace}
        activePath={mod.key}
        currentRelativePath={`/clinic/${clinic.slug}/modules/${mod.key}`}
      >
        <SmartReviewsModuleClient
          clinicId={clinic.id}
          clinicName={clinic.name}
          isWhatsAppCloudMode={isWhatsAppCloudConfigured()}
          settings={(settingsRes.data ?? null) as ClinicReviewSettingsRow | null}
          invites={normalizedInvites}
          responses={normalizedResponses}
          doctors={(doctorsRes.data ?? []) as DoctorRow[]}
          recentPatients={(patientsRes.data ?? []) as PatientRow[]}
        />
      </ClinicWorkspaceShell>
    );
  }

  // Fallback guarded shell (all 6 core modules are now implemented)
  return (
    <ClinicWorkspaceShell
      workspace={workspace}
      activePath={mod.key}
      currentRelativePath={`/clinic/${clinic.slug}/modules/${mod.key}`}
    >
      <section className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-5">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-teal-700 ring-1 ring-teal-200">
              <ModuleIcon name={mod.icon} className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-bold text-slate-900">
                  {mod.nameAr}
                </h2>
                <span className="ltr-field rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600">
                  {mod.key}
                </span>
              </div>
              <p className="mt-1 text-sm text-slate-600">{mod.descriptionAr}</p>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
            <CheckCircle2 className="h-4 w-4" />
            مفعّل ومصرّح للدور ({ROLE_LABELS_AR[effectiveViewRole]})
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-semibold text-slate-500">
              الطبقة الأولى (UI Gate)
            </p>
            <p className="mt-1 text-sm font-bold text-emerald-700">
              تم التحقق بنجاح
            </p>
            <p className="mt-1 text-xs text-slate-600">
              ظاهر في القائمة الجانبية لأن الموديول مفعّل ومطابق للدور.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-semibold text-slate-500">
              الطبقة الثانية (Route Guard)
            </p>
            <p className="mt-1 text-sm font-bold text-emerald-700">
              تم التحقق بنجاح (HTTP 200)
            </p>
            <p className="mt-1 text-xs text-slate-600">
              تم تمرير فحص الجلسة والعضوية ومصفوفة الصلاحيات على الخادم.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-semibold text-slate-500">
              خارطة البناء التشغيلي
            </p>
            <p className="mt-1 text-sm font-bold text-slate-900">
              {mod.plannedPhaseAr}
            </p>
            <p className="mt-1 text-xs text-slate-600">
              هيكل الموديول جاهز ومحمي بالكامل لاستقبال وحدات الأعمال في المرحلة
              المجدولة.
            </p>
          </div>
        </div>

        <ModuleApiProbeButton clinicSlug={clinic.slug} moduleKey={mod.key} />
      </section>
    </ClinicWorkspaceShell>
  );
}
