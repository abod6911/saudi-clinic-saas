"use client";

import { useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  BellRing,
  Calendar,
  CalendarCheck,
  CalendarPlus,
  CheckCircle2,
  Clock,
  ExternalLink,
  ListChecks,
  Loader2,
  MessageSquareText,
  Plus,
  Search,
  Send,
  Sparkles,
  UserPlus,
  X,
  XCircle,
} from "lucide-react";
import { quickCreatePatientAction } from "@/app/clinic/[slug]/actions";
import {
  convertWaitlistToAppointmentAction,
  createAppointmentAction,
  createWaitlistEntryAction,
  dismissWaitlistEntryAction,
  updateAppointmentStatusAction,
} from "@/app/clinic/[slug]/modules/appointments_whatsapp/actions";
import { generateDailySlots } from "@/lib/appointments/slots";
import {
  APPOINTMENT_STATUS_LIST,
  APPOINTMENT_STATUS_META,
  getNextAllowedStatuses,
} from "@/lib/appointments/status";
import type {
  AppointmentStatus,
  AppointmentWithRelations,
  DoctorRow,
  PatientGender,
  PatientRow,
  ReminderStatus,
  ReminderType,
  WaitlistWithRelations,
  WhatsappReminderRow,
} from "@/types/database";

interface AppointmentsModuleClientProps {
  clinicId: string;
  clinicSlug: string;
  querySuffix: string;
  selectedDate: string;
  doctors: DoctorRow[];
  recentPatients: PatientRow[];
  appointments: AppointmentWithRelations[];
  waitlist: WaitlistWithRelations[];
  reminders: WhatsappReminderRow[];
  isWhatsAppCloudMode: boolean;
  initialBookPatient: PatientRow | null;
}

interface PatientSearchHit {
  id: string;
  full_name: string;
  phone: string;
  phone_last4: string;
}

interface FreedSlotWaitlistPrompt {
  doctorId: string;
  startsAt: string;
  endsAt: string;
  serviceLabel: string;
  candidates: WaitlistWithRelations[];
}

const REMINDER_TYPE_AR: Readonly<Record<ReminderType, string>> = {
  t_minus_24h: "قبل الموعد بـ 24 ساعة",
  t_minus_2h: "قبل الموعد بساعتين",
  manual_confirmation: "تأكيد حجز فوري",
};

const REMINDER_STATUS_META: Readonly<
  Record<ReminderStatus, { labelAr: string; badgeClass: string }>
> = {
  pending: {
    labelAr: "مجدول",
    badgeClass: "bg-amber-50 text-amber-800 ring-1 ring-amber-200",
  },
  sent: {
    labelAr: "تم الإرسال (Meta)",
    badgeClass: "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200",
  },
  sandbox_logged: {
    labelAr: "مسجّل (Sandbox)",
    badgeClass: "bg-sky-50 text-sky-800 ring-1 ring-sky-200",
  },
  failed: {
    labelAr: "فشل الإرسال",
    badgeClass: "bg-rose-50 text-rose-800 ring-1 ring-rose-200",
  },
  cancelled: {
    labelAr: "ملغي",
    badgeClass: "bg-slate-100 text-slate-600 ring-1 ring-slate-200",
  },
};

function formatRiyadhTime(iso: string): string {
  return new Intl.DateTimeFormat("ar-SA", {
    timeZone: "Asia/Riyadh",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

function formatRiyadhDateTime(iso: string): string {
  return new Intl.DateTimeFormat("ar-SA", {
    timeZone: "Asia/Riyadh",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function AppointmentsModuleClient({
  clinicId,
  clinicSlug,
  querySuffix,
  selectedDate,
  doctors,
  recentPatients,
  appointments,
  waitlist,
  reminders,
  isWhatsAppCloudMode,
  initialBookPatient,
}: AppointmentsModuleClientProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [activeTab, setActiveTab] = useState<
    "agenda" | "waitlist" | "reminders"
  >("agenda");
  const [doctorFilter, setDoctorFilter] = useState<string>("all");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    type: "success" | "error";
    text: string;
    confirmToken?: string;
  } | null>(null);

  // Automatic waitlist fill prompt triggered immediately after cancellation
  const [waitlistPrompt, setWaitlistPrompt] =
    useState<FreedSlotWaitlistPrompt | null>(null);

  // 3-Click Quick Booking Modal state
  const activeDoctors = doctors.filter((d) => d.is_active);
  const [bookingOpen, setBookingOpen] = useState(Boolean(initialBookPatient));
  const [bookingStep, setBookingStep] = useState<1 | 2 | 3>(
    initialBookPatient ? 2 : 1
  );
  const [selectedPatient, setSelectedPatient] =
    useState<PatientSearchHit | null>(
      initialBookPatient
        ? {
            id: initialBookPatient.id,
            full_name: initialBookPatient.full_name,
            phone: initialBookPatient.phone,
            phone_last4: initialBookPatient.phone_last4,
          }
        : null
    );
  const [patientSearchQuery, setPatientSearchQuery] = useState("");
  const [patientSearchHits, setPatientSearchHits] = useState<
    PatientSearchHit[]
  >([]);
  const [isSearchingPatient, setIsSearchingPatient] = useState(false);

  // Inline Quick Create Patient inside Step 1
  const [showInlineCreate, setShowInlineCreate] = useState(false);
  const [inlineName, setInlineName] = useState("");
  const [inlinePhone, setInlinePhone] = useState("");
  const [inlineGender, setInlineGender] = useState<PatientGender>("male");

  // Step 2: Doctor + Slot + Service
  const [bookingDoctorId, setBookingDoctorId] = useState<string>(
    activeDoctors[0]?.id ?? ""
  );
  const [bookingSlot, setBookingSlot] = useState<{
    startsAt: string;
    endsAt: string;
    label: string;
  } | null>(null);
  const [bookingService, setBookingService] = useState("كشف واستشارة طبية");

  // Waitlist form state
  const [wlPatientId, setWlPatientId] = useState(recentPatients[0]?.id ?? "");
  const [wlDoctorId, setWlDoctorId] = useState("");
  const [wlDate, setWlDate] = useState(selectedDate);
  const [wlNotes, setWlNotes] = useState("");
  const [convertingWaitlist, setConvertingWaitlist] =
    useState<WaitlistWithRelations | null>(null);
  const [convertDoctorId, setConvertDoctorId] = useState(
    activeDoctors[0]?.id ?? ""
  );
  const [convertSlot, setConvertSlot] = useState<{
    startsAt: string;
    endsAt: string;
    label: string;
  } | null>(null);

  // Reminder dispatcher state
  const [isDispatching, setIsDispatching] = useState(false);

  function buildPageHref(nextDate: string): string {
    const base = `/clinic/${clinicSlug}/modules/appointments_whatsapp`;
    return querySuffix
      ? `${base}${querySuffix}&date=${nextDate}`
      : `${base}?date=${nextDate}`;
  }

  function handleDateChange(nextDate: string) {
    setBookingSlot(null);
    setWaitlistPrompt(null);
    router.push(buildPageHref(nextDate));
  }

  function openQuickBooking(preselected?: PatientSearchHit) {
    setToast(null);
    setBookingSlot(null);
    if (preselected) {
      setSelectedPatient(preselected);
      setBookingStep(2);
    } else {
      setSelectedPatient(null);
      setBookingStep(1);
    }
    if (!bookingDoctorId && activeDoctors[0]) {
      setBookingDoctorId(activeDoctors[0].id);
    }
    setBookingOpen(true);
  }

  async function runPatientSearch(q: string) {
    setPatientSearchQuery(q);
    if (q.trim().length < 2) {
      setPatientSearchHits([]);
      return;
    }
    setIsSearchingPatient(true);
    try {
      const res = await fetch(
        `/api/clinics/${encodeURIComponent(clinicSlug)}/patients/search?q=${encodeURIComponent(q.trim())}&limit=10`,
        { cache: "no-store" }
      );
      if (res.ok) {
        const json = (await res.json()) as { patients?: PatientSearchHit[] };
        setPatientSearchHits(json.patients ?? []);
      }
    } finally {
      setIsSearchingPatient(false);
    }
  }

  function handleInlineQuickCreatePatient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusyKey("inline-patient");
    startTransition(async () => {
      const res = await quickCreatePatientAction({
        clinicId,
        fullName: inlineName,
        phone: inlinePhone,
        gender: inlineGender,
      });
      setBusyKey(null);
      if (!res.ok || !res.data) {
        setToast({ type: "error", text: res.messageAr });
        return;
      }
      setSelectedPatient({
        id: res.data.id,
        full_name: res.data.full_name,
        phone: res.data.phone,
        phone_last4: res.data.phone_last4,
      });
      setInlineName("");
      setInlinePhone("");
      setShowInlineCreate(false);
      setBookingStep(2);
      router.refresh();
    });
  }

  function handleConfirmBooking() {
    if (!selectedPatient || !bookingDoctorId || !bookingSlot) {
      setToast({ type: "error", text: "يرجى استكمال اختيار المريض والطبيب والوقت." });
      return;
    }

    setBusyKey("confirm-booking");
    startTransition(async () => {
      const res = await createAppointmentAction({
        clinicId,
        patientId: selectedPatient.id,
        doctorId: bookingDoctorId,
        startsAt: bookingSlot.startsAt,
        endsAt: bookingSlot.endsAt,
        serviceLabel: bookingService.trim() || "كشف واستشارة طبية",
      });
      setBusyKey(null);
      if (!res.ok) {
        setToast({ type: "error", text: res.messageAr });
        return;
      }
      setBookingOpen(false);
      setBookingSlot(null);
      setToast({
        type: "success",
        text: res.messageAr,
        confirmToken: res.data?.confirmationToken,
      });
      router.refresh();
    });
  }

  function handleStatusTransition(
    appointmentId: string,
    nextStatus: AppointmentStatus
  ) {
    setBusyKey(`status:${appointmentId}:${nextStatus}`);
    setToast(null);
    startTransition(async () => {
      const res = await updateAppointmentStatusAction({
        clinicId,
        appointmentId,
        status: nextStatus,
      });
      setBusyKey(null);
      if (!res.ok) {
        setToast({ type: "error", text: res.messageAr });
        return;
      }
      setToast({ type: "success", text: res.messageAr });

      if (
        nextStatus === "cancelled" &&
        res.data?.freedSlot &&
        res.data.waitlistCandidates &&
        res.data.waitlistCandidates.length > 0
      ) {
        setWaitlistPrompt({
          ...res.data.freedSlot,
          candidates: res.data.waitlistCandidates,
        });
      }
      router.refresh();
    });
  }

  function handleFillFromWaitlist(
    waitlistId: string,
    slot: { doctorId: string; startsAt: string; endsAt: string; serviceLabel: string }
  ) {
    setBusyKey(`fill:${waitlistId}`);
    startTransition(async () => {
      const res = await convertWaitlistToAppointmentAction({
        clinicId,
        waitlistId,
        doctorId: slot.doctorId,
        startsAt: slot.startsAt,
        endsAt: slot.endsAt,
        serviceLabel: slot.serviceLabel || "موعد من قائمة الانتظار",
      });
      setBusyKey(null);
      setToast({ type: res.ok ? "success" : "error", text: res.messageAr });
      if (res.ok) {
        setWaitlistPrompt(null);
        setConvertingWaitlist(null);
        setConvertSlot(null);
        router.refresh();
      }
    });
  }

  function handleAddWaitlist(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!wlPatientId) {
      setToast({ type: "error", text: "يرجى اختيار المريض أولاً." });
      return;
    }
    setBusyKey("add-waitlist");
    startTransition(async () => {
      const res = await createWaitlistEntryAction({
        clinicId,
        patientId: wlPatientId,
        doctorId: wlDoctorId || null,
        preferredDate: wlDate,
        notes: wlNotes,
      });
      setBusyKey(null);
      setToast({ type: res.ok ? "success" : "error", text: res.messageAr });
      if (res.ok) {
        setWlNotes("");
        router.refresh();
      }
    });
  }

  function handleDismissWaitlist(waitlistId: string) {
    setBusyKey(`dismiss:${waitlistId}`);
    startTransition(async () => {
      const res = await dismissWaitlistEntryAction({ clinicId, waitlistId });
      setBusyKey(null);
      setToast({ type: res.ok ? "success" : "error", text: res.messageAr });
      if (res.ok) router.refresh();
    });
  }

  async function handleDispatchReminders(includeFutureForTesting: boolean) {
    setIsDispatching(true);
    setToast(null);
    try {
      const res = await fetch(
        `/api/clinics/${encodeURIComponent(clinicSlug)}/modules/appointments_whatsapp/reminders/dispatch`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ includeFutureForTesting }),
        }
      );
      const data = (await res.json()) as {
        ok?: boolean;
        messageAr?: string;
        message?: string;
      };
      setToast({
        type: res.ok ? "success" : "error",
        text: data.messageAr ?? data.message ?? "تمت المعالجة.",
      });
      if (res.ok) router.refresh();
    } catch {
      setToast({ type: "error", text: "تعذّر الاتصال بمحرك إرسال التذكيرات." });
    } finally {
      setIsDispatching(false);
    }
  }

  const filteredAppointments =
    doctorFilter === "all"
      ? appointments
      : appointments.filter((a) => a.doctor_id === doctorFilter);

  const selectedBookingDoctor = activeDoctors.find(
    (d) => d.id === bookingDoctorId
  );
  const bookingSlots = selectedBookingDoctor
    ? generateDailySlots({
        date: selectedDate,
        slotDurationMinutes: selectedBookingDoctor.slot_duration_minutes,
        existingAppointments: appointments.filter(
          (a) => a.doctor_id === selectedBookingDoctor.id
        ),
      })
    : [];

  const convertDoctor = activeDoctors.find((d) => d.id === convertDoctorId);
  const convertSlots = convertDoctor
    ? generateDailySlots({
        date: selectedDate,
        slotDurationMinutes: convertDoctor.slot_duration_minutes,
        existingAppointments: appointments.filter(
          (a) => a.doctor_id === convertDoctor.id
        ),
      })
    : [];

  const waitingEntries = waitlist.filter((w) => w.status === "waiting");
  const pendingRemindersCount = reminders.filter(
    (r) => r.status === "pending"
  ).length;

  return (
    <div className="space-y-5">
      {/* Feedback Toast */}
      {toast && (
        <div
          role="status"
          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-medium ${
            toast.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          <div className="flex flex-wrap items-center gap-2.5">
            {toast.type === "success" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            ) : (
              <XCircle className="h-4 w-4 shrink-0 text-rose-600" />
            )}
            <span>{toast.text}</span>
            {toast.confirmToken && (
              <Link
                href={`/confirm/${toast.confirmToken}`}
                target="_blank"
                className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-xs font-bold text-teal-800 ring-1 ring-emerald-300 hover:bg-emerald-50"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                فتح رابط تأكيد المريض
              </Link>
            )}
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-xs font-semibold opacity-70 hover:opacity-100"
          >
            إغلاق
          </button>
        </div>
      )}

      {/* Automatic Waitlist Fill Prompt after Cancellation */}
      {waitlistPrompt && (
        <section className="rounded-2xl border border-indigo-200 bg-indigo-50/80 p-5 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white">
                <Sparkles className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-indigo-950">
                  توفّر وقت شاغر فوراً — تعبئة الموعد من قائمة الانتظار
                </h3>
                <p className="mt-0.5 text-xs text-indigo-800">
                  الساعة {formatRiyadhTime(waitlistPrompt.startsAt)} أصبحت متاحة
                  ويوجد {waitlistPrompt.candidates.length} مريض في قائمة
                  الانتظار لهذا اليوم.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setWaitlistPrompt(null)}
              className="rounded-lg p-1 text-indigo-600 hover:bg-indigo-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-4 space-y-2">
            {waitlistPrompt.candidates.map((candidate) => (
              <div
                key={candidate.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-white px-4 py-3"
              >
                <div>
                  <p className="text-sm font-bold text-slate-900">
                    {candidate.patient.full_name}
                  </p>
                  <p className="ltr-field text-xs font-mono text-slate-500">
                    {candidate.patient.phone}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() =>
                    handleFillFromWaitlist(candidate.id, waitlistPrompt)
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-700 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-indigo-800 disabled:opacity-60"
                >
                  {isPending && busyKey === `fill:${candidate.id}` ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CalendarCheck className="h-3.5 w-3.5" />
                  )}
                  تعبئة الموعد من قائمة الانتظار
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Module Header & Controls */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-50 text-teal-700 ring-1 ring-teal-200">
              <CalendarCheck className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                المواعيد وتأكيدات واتساب الذكية
              </h2>
              <p className="text-xs text-slate-500">
                حجز ذكي بـ 3 نقرات • منع التداخل تلقائياً • تعبئة فورية من قائمة
                الانتظار • تذكيرات واتساب
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => openQuickBooking()}
            className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-teal-800"
          >
            <CalendarPlus className="h-4 w-4" />
            حجز موعد سريع (3 نقرات)
          </button>
        </div>

        {/* Date, Doctor Filter, and Tabs */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
            <button
              type="button"
              onClick={() => setActiveTab("agenda")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                activeTab === "agenda"
                  ? "bg-teal-700 text-white"
                  : "text-slate-600 hover:bg-white"
              }`}
            >
              <Calendar className="h-3.5 w-3.5" />
              جدول اليوم ({appointments.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("waitlist")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                activeTab === "waitlist"
                  ? "bg-teal-700 text-white"
                  : "text-slate-600 hover:bg-white"
              }`}
            >
              <ListChecks className="h-3.5 w-3.5" />
              قائمة الانتظار ({waitingEntries.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("reminders")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                activeTab === "reminders"
                  ? "bg-teal-700 text-white"
                  : "text-slate-600 hover:bg-white"
              }`}
            >
              <BellRing className="h-3.5 w-3.5" />
              تذكيرات واتساب ({pendingRemindersCount} معلّق)
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="date"
              dir="ltr"
              aria-label="تاريخ الجدول"
              value={selectedDate}
              onChange={(e) => handleDateChange(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 focus:border-teal-600 focus:outline-none"
            />
            <select
              aria-label="تصفية حسب الطبيب"
              value={doctorFilter}
              onChange={(e) => setDoctorFilter(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 focus:border-teal-600 focus:outline-none"
            >
              <option value="all">جميع الأطباء ({doctors.length})</option>
              {doctors.map((doc) => (
                <option key={doc.id} value={doc.id}>
                  د. {doc.full_name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* TAB 1: DAILY AGENDA & STATUS BOARD */}
      {activeTab === "agenda" && (
        <div className="space-y-4">
          {/* 6 Fixed Color-Coded Status Pills Summary */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            {APPOINTMENT_STATUS_LIST.map((st) => {
              const meta = APPOINTMENT_STATUS_META[st];
              const count = filteredAppointments.filter(
                (a) => a.status === st
              ).length;
              return (
                <div
                  key={st}
                  className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-xs"
                >
                  <span className="inline-flex items-center gap-2 text-xs font-bold text-slate-700">
                    <span className={`h-2.5 w-2.5 rounded-full ${meta.dotClass}`} />
                    {meta.labelAr}
                  </span>
                  <span className="text-sm font-bold text-slate-900">
                    {count}
                  </span>
                </div>
              );
            })}
          </div>

          {activeDoctors.length === 0 && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-xs font-medium text-amber-900">
              لا يوجد أطباء نشطون في العيادة بعد. يرجى إضافة طبيب واحد على الأقل
              من صفحة{" "}
              <Link
                href={`/clinic/${clinicSlug}/doctors${querySuffix}`}
                className="font-bold underline"
              >
                إدارة الأطباء
              </Link>{" "}
              لبدء حجز المواعيد.
            </div>
          )}

          {filteredAppointments.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
              <Calendar className="mx-auto h-9 w-9 text-slate-300" />
              <p className="mt-2 text-sm font-semibold text-slate-700">
                لا توجد مواعيد مسجلة ليوم{" "}
                <span className="ltr-field font-mono">{selectedDate}</span>
              </p>
              <button
                type="button"
                onClick={() => openQuickBooking()}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
              >
                <Plus className="h-4 w-4" />
                حجز أول موعد لهذا اليوم
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredAppointments.map((appt) => {
                const statusMeta = APPOINTMENT_STATUS_META[appt.status];
                const nextStatuses = getNextAllowedStatuses(appt.status);

                return (
                  <article
                    key={appt.id}
                    className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:flex-row lg:items-center"
                  >
                    <div className="flex items-start gap-4">
                      <div className="flex min-w-[76px] flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-center">
                        <Clock className="h-3.5 w-3.5 text-teal-700" />
                        <span className="mt-1 text-sm font-bold text-slate-900">
                          {formatRiyadhTime(appt.starts_at)}
                        </span>
                        <span className="text-[10px] text-slate-500">
                          {formatRiyadhTime(appt.ends_at)}
                        </span>
                      </div>

                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-bold text-slate-900">
                            {appt.patient.full_name}
                          </h3>
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${statusMeta.badgeClass}`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`}
                            />
                            {statusMeta.labelAr}
                          </span>
                          {appt.confirmed_at && appt.status === "scheduled" && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                              <CheckCircle2 className="h-3 w-3" />
                              مؤكد من المريض
                            </span>
                          )}
                        </div>

                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                          <span>د. {appt.doctor.full_name}</span>
                          <span>•</span>
                          <span>{appt.service_label}</span>
                          <span>•</span>
                          <span className="ltr-field font-mono text-slate-500">
                            {appt.patient.phone}
                          </span>
                        </div>

                        <div className="mt-2">
                          <Link
                            href={`/confirm/${appt.confirmation_token}`}
                            target="_blank"
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:underline"
                          >
                            <ExternalLink className="h-3 w-3" />
                            رابط تأكيد المريض العام (/confirm/...)
                          </Link>
                        </div>
                      </div>
                    </div>

                    {/* One-Click Status Transitions */}
                    <div className="flex flex-wrap items-center gap-2">
                      {nextStatuses.map((targetStatus) => {
                        const targetMeta = APPOINTMENT_STATUS_META[targetStatus];
                        const isBusy =
                          isPending &&
                          busyKey === `status:${appt.id}:${targetStatus}`;
                        return (
                          <button
                            key={targetStatus}
                            type="button"
                            disabled={isPending}
                            onClick={() =>
                              handleStatusTransition(appt.id, targetStatus)
                            }
                            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition disabled:opacity-60 ${targetMeta.actionButtonClass}`}
                          >
                            {isBusy && (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            )}
                            {targetMeta.labelAr}
                          </button>
                        );
                      })}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: WAITLIST PANEL */}
      {activeTab === "waitlist" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-5">
            <h3 className="text-base font-bold text-slate-900">
              إضافة مريض إلى قائمة الانتظار
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              عند إلغاء أي موعد في هذا التاريخ، سيقترح النظام تعبئة الموعد فوراً
              من هذه القائمة.
            </p>

            <form onSubmit={handleAddWaitlist} className="mt-4 space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  المريض *
                </label>
                <select
                  value={wlPatientId}
                  onChange={(e) => setWlPatientId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-teal-600 focus:outline-none"
                >
                  <option value="">-- اختر مريضاً --</option>
                  {recentPatients.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name} ({p.phone_last4})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  الطبيب المفضل (اختياري)
                </label>
                <select
                  value={wlDoctorId}
                  onChange={(e) => setWlDoctorId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-teal-600 focus:outline-none"
                >
                  <option value="">أي طبيب متاح</option>
                  {activeDoctors.map((doc) => (
                    <option key={doc.id} value={doc.id}>
                      د. {doc.full_name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  التاريخ المفضل *
                </label>
                <input
                  type="date"
                  dir="ltr"
                  value={wlDate}
                  onChange={(e) => setWlDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-left text-xs focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  ملاحظة (اختياري)
                </label>
                <input
                  type="text"
                  value={wlNotes}
                  onChange={(e) => setWlNotes(e.target.value)}
                  placeholder="مثال: يفضل الفترة المسائية"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-teal-600 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={isPending && busyKey === "add-waitlist"}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-teal-800 disabled:opacity-60"
              >
                {isPending && busyKey === "add-waitlist" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                إضافة لقائمة الانتظار
              </button>
            </form>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7">
            <h3 className="mb-4 text-base font-bold text-slate-900">
              المرضى المنتظرون ({waitingEntries.length})
            </h3>

            {waitingEntries.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-xs text-slate-500">
                لا توجد طلبات انتظار نشطة حالياً.
              </p>
            ) : (
              <div className="space-y-3">
                {waitingEntries.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4"
                  >
                    <div>
                      <p className="text-sm font-bold text-slate-900">
                        {item.patient.full_name}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="ltr-field font-mono">
                          {item.preferred_date}
                        </span>
                        <span>•</span>
                        <span>
                          {item.doctor
                            ? `د. ${item.doctor.full_name}`
                            : "أي طبيب متاح"}
                        </span>
                        {item.notes && (
                          <>
                            <span>•</span>
                            <span>{item.notes}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setConvertingWaitlist(item);
                          setConvertDoctorId(
                            item.doctor_id ?? activeDoctors[0]?.id ?? ""
                          );
                          setConvertSlot(null);
                        }}
                        className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-800"
                      >
                        تحويل إلى موعد
                      </button>
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => handleDismissWaitlist(item.id)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                      >
                        استبعاد
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Inline Slot Picker for Waitlist Conversion */}
            {convertingWaitlist && (
              <div className="mt-5 rounded-xl border border-teal-200 bg-teal-50/50 p-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-teal-950">
                    اختيار موعد لـ {convertingWaitlist.patient.full_name} (يوم{" "}
                    <span className="ltr-field font-mono">{selectedDate}</span>)
                  </h4>
                  <button
                    type="button"
                    onClick={() => setConvertingWaitlist(null)}
                    className="text-xs text-slate-500 hover:text-slate-800"
                  >
                    إلغاء
                  </button>
                </div>

                <div className="mt-3">
                  <select
                    value={convertDoctorId}
                    onChange={(e) => {
                      setConvertDoctorId(e.target.value);
                      setConvertSlot(null);
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  >
                    {activeDoctors.map((d) => (
                      <option key={d.id} value={d.id}>
                        د. {d.full_name} ({d.slot_duration_minutes} د)
                      </option>
                    ))}
                  </select>
                </div>

                <div className="mt-3 grid grid-cols-4 gap-1.5 sm:grid-cols-6">
                  {convertSlots.map((slot) => (
                    <button
                      key={slot.startsAt}
                      type="button"
                      disabled={slot.isBooked}
                      onClick={() => setConvertSlot(slot)}
                      className={`ltr-field rounded-lg border py-1.5 font-mono text-xs font-semibold transition ${
                        slot.isBooked
                          ? "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400 line-through"
                          : convertSlot?.startsAt === slot.startsAt
                            ? "border-teal-700 bg-teal-700 text-white"
                            : "border-slate-300 bg-white text-slate-800 hover:border-teal-500"
                      }`}
                    >
                      {slot.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  disabled={!convertSlot || !convertDoctorId || isPending}
                  onClick={() => {
                    if (!convertSlot) return;
                    handleFillFromWaitlist(convertingWaitlist.id, {
                      doctorId: convertDoctorId,
                      startsAt: convertSlot.startsAt,
                      endsAt: convertSlot.endsAt,
                      serviceLabel: "موعد من قائمة الانتظار",
                    });
                  }}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
                >
                  <CalendarCheck className="h-3.5 w-3.5" />
                  تأكيد التحويل إلى موعد
                </button>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: WHATSAPP REMINDERS ENGINE */}
      {activeTab === "reminders" && (
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold text-slate-900">
                  سجل ومحرك تذكيرات واتساب ({reminders.length})
                </h3>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                    isWhatsAppCloudMode
                      ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200"
                      : "bg-sky-50 text-sky-800 ring-1 ring-sky-200"
                  }`}
                >
                  {isWhatsAppCloudMode
                    ? "Meta WhatsApp Cloud API نشط"
                    : "وضع التجربة الآمن (Sandbox Mode)"}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                يُنشئ النظام تلقائياً تذكيرات قبل 24 ساعة وساعتين لكل موعد مع
                رابط تأكيد وإلغاء مشفّر بـ UUID.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isDispatching}
                onClick={() => handleDispatchReminders(false)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white transition hover:bg-teal-800 disabled:opacity-60"
              >
                {isDispatching ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                إرسال التذكيرات المستحقة الآن
              </button>

              {!isWhatsAppCloudMode && pendingRemindersCount > 0 && (
                <button
                  type="button"
                  disabled={isDispatching}
                  onClick={() => handleDispatchReminders(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-sky-300 bg-sky-50 px-3.5 py-2 text-xs font-bold text-sky-900 transition hover:bg-sky-100 disabled:opacity-60"
                >
                  <MessageSquareText className="h-3.5 w-3.5" />
                  اختبار إرسال المعلّقة (Sandbox)
                </button>
              )}
            </div>
          </div>

          {reminders.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-xs text-slate-500">
              لا توجد تذكيرات مسجلة بعد. احجز موعداً جديداً لمشاهدة جدولة
              التذكيرات تلقائياً.
            </p>
          ) : (
            <div className="space-y-3">
              {reminders.map((rem) => {
                const stMeta = REMINDER_STATUS_META[rem.status];
                const bodyText =
                  typeof rem.payload?.body === "string"
                    ? rem.payload.body
                    : null;

                return (
                  <div
                    key={rem.id}
                    className="rounded-xl border border-slate-200 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-slate-900">
                          {REMINDER_TYPE_AR[rem.reminder_type]}
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${stMeta.badgeClass}`}
                        >
                          {stMeta.labelAr}
                        </span>
                        <span className="ltr-field font-mono text-xs text-slate-500">
                          {rem.recipient_phone}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-500">
                        مجدول لـ: {formatRiyadhDateTime(rem.scheduled_for)}
                      </span>
                    </div>

                    {bodyText && (
                      <pre className="mt-3 whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-3 font-[family-name:var(--font-arabic)] text-xs leading-relaxed text-slate-700">
                        {bodyText}
                      </pre>
                    )}

                    {rem.error_message && (
                      <p className="mt-2 text-xs font-medium text-rose-600">
                        خطأ: {rem.error_message}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* 3-CLICK SMART BOOKING MODAL */}
      {bookingOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="mb-5 flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  الحجز الذكي في 3 نقرات
                </h3>
                <p className="text-xs text-slate-500">
                  الخطوة {bookingStep} من 3 — يوم{" "}
                  <span className="ltr-field font-mono">{selectedDate}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBookingOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Stepper Pills */}
            <div className="mb-5 grid grid-cols-3 gap-2 text-center text-xs font-bold">
              <button
                type="button"
                onClick={() => setBookingStep(1)}
                className={`rounded-xl py-2 ${
                  bookingStep === 1
                    ? "bg-teal-700 text-white"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                1. اختيار المريض
              </button>
              <button
                type="button"
                disabled={!selectedPatient}
                onClick={() => setBookingStep(2)}
                className={`rounded-xl py-2 disabled:opacity-50 ${
                  bookingStep === 2
                    ? "bg-teal-700 text-white"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                2. الطبيب والوقت
              </button>
              <button
                type="button"
                disabled={!selectedPatient || !bookingSlot}
                onClick={() => setBookingStep(3)}
                className={`rounded-xl py-2 disabled:opacity-50 ${
                  bookingStep === 3
                    ? "bg-teal-700 text-white"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                3. تأكيد الحجز
              </button>
            </div>

            {/* STEP 1: Pick Patient OR Inline Quick Create */}
            {bookingStep === 1 && (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-700">
                    ابحث بالاسم أو آخر 4 أرقام:
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowInlineCreate((v) => !v)}
                    className="inline-flex items-center gap-1 text-xs font-bold text-teal-700 hover:underline"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    {showInlineCreate
                      ? "العودة للبحث"
                      : "تسجيل مريض جديد سريع"}
                  </button>
                </div>

                {showInlineCreate ? (
                  <form
                    onSubmit={handleInlineQuickCreatePatient}
                    className="space-y-3 rounded-xl border border-teal-200 bg-teal-50/40 p-4"
                  >
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-700">
                        اسم المريض *
                      </label>
                      <input
                        type="text"
                        required
                        value={inlineName}
                        onChange={(e) => setInlineName(e.target.value)}
                        placeholder="الاسم الكامل"
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          رقم الجوال السعودي *
                        </label>
                        <input
                          type="tel"
                          dir="ltr"
                          required
                          value={inlinePhone}
                          onChange={(e) => setInlinePhone(e.target.value)}
                          placeholder="05XXXXXXXX"
                          className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-left text-sm"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-700">
                          الجنس
                        </label>
                        <select
                          value={inlineGender}
                          onChange={(e) =>
                            setInlineGender(e.target.value as PatientGender)
                          }
                          className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                        >
                          <option value="male">ذكر</option>
                          <option value="female">أنثى</option>
                        </select>
                      </div>
                    </div>
                    <button
                      type="submit"
                      disabled={isPending && busyKey === "inline-patient"}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800"
                    >
                      {isPending && busyKey === "inline-patient" && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      حفظ والمتابعة للخطوة 2
                    </button>
                  </form>
                ) : (
                  <>
                    <div className="relative">
                      <Search className="pointer-events-none absolute top-1/2 start-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        type="search"
                        value={patientSearchQuery}
                        onChange={(e) => runPatientSearch(e.target.value)}
                        placeholder="اكتب اسم المريض أو آخر 4 أرقام..."
                        className="w-full rounded-xl border border-slate-300 py-2.5 ps-10 pe-4 text-sm focus:border-teal-600 focus:outline-none"
                      />
                    </div>

                    <div className="max-h-60 space-y-1.5 overflow-y-auto">
                      {isSearchingPatient ? (
                        <p className="py-4 text-center text-xs text-slate-500">
                          جارٍ البحث...
                        </p>
                      ) : (
                        (patientSearchQuery.trim().length >= 2
                          ? patientSearchHits
                          : recentPatients.slice(0, 8)
                        ).map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                              setSelectedPatient(p);
                              setBookingStep(2);
                            }}
                            className="flex w-full items-center justify-between rounded-xl border border-slate-200 px-4 py-2.5 text-start transition hover:border-teal-500 hover:bg-teal-50/50"
                          >
                            <span className="text-sm font-bold text-slate-900">
                              {p.full_name}
                            </span>
                            <span className="ltr-field font-mono text-xs text-slate-500">
                              {p.phone}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* STEP 2: Pick Doctor + Available Slot */}
            {bookingStep === 2 && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      الطبيب *
                    </label>
                    <select
                      value={bookingDoctorId}
                      onChange={(e) => {
                        setBookingDoctorId(e.target.value);
                        setBookingSlot(null);
                      }}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                    >
                      {activeDoctors.map((doc) => (
                        <option key={doc.id} value={doc.id}>
                          د. {doc.full_name} — {doc.specialty} (
                          {doc.slot_duration_minutes} د)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      الخدمة / سبب الزيارة
                    </label>
                    <input
                      type="text"
                      value={bookingService}
                      onChange={(e) => setBookingService(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <p className="mb-2 text-xs font-semibold text-slate-700">
                    اختر الوقت المتاح ليوم{" "}
                    <span className="ltr-field font-mono">{selectedDate}</span>:
                  </p>
                  <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                    {bookingSlots.map((slot) => (
                      <button
                        key={slot.startsAt}
                        type="button"
                        disabled={slot.isBooked}
                        onClick={() => {
                          setBookingSlot(slot);
                          setBookingStep(3);
                        }}
                        className={`ltr-field rounded-xl border py-2 font-mono text-xs font-bold transition ${
                          slot.isBooked
                            ? "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400 line-through"
                            : bookingSlot?.startsAt === slot.startsAt
                              ? "border-teal-700 bg-teal-700 text-white"
                              : "border-slate-300 bg-white text-slate-800 hover:border-teal-600 hover:bg-teal-50"
                        }`}
                      >
                        {slot.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* STEP 3: Confirm Booking */}
            {bookingStep === 3 &&
              selectedPatient &&
              selectedBookingDoctor &&
              bookingSlot && (
                <div className="space-y-5">
                  <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm">
                    <div className="flex justify-between">
                      <span className="text-slate-500">المريض:</span>
                      <span className="font-bold text-slate-900">
                        {selectedPatient.full_name}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">رقم الجوال:</span>
                      <span className="ltr-field font-mono font-semibold text-slate-800">
                        {selectedPatient.phone}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">الطبيب:</span>
                      <span className="font-bold text-slate-900">
                        د. {selectedBookingDoctor.full_name}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">الموعد:</span>
                      <span className="ltr-field font-mono font-bold text-teal-800">
                        {selectedDate} • {bookingSlot.label}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">الخدمة:</span>
                      <span className="font-semibold text-slate-800">
                        {bookingService}
                      </span>
                    </div>
                  </div>

                  <p className="text-xs text-slate-600">
                    سيتم تأكيد الحجز وجدولة تذكيرات واتساب التلقائية (قبل 24
                    ساعة وقبل ساعتين) وتوثيق الحجز في سجل التدقيق فور الاعتماد.
                  </p>

                  <div className="flex items-center justify-end gap-2.5">
                    <button
                      type="button"
                      onClick={() => setBookingStep(2)}
                      className="rounded-xl border border-slate-300 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      تعديل الوقت
                    </button>
                    <button
                      type="button"
                      disabled={isPending && busyKey === "confirm-booking"}
                      onClick={handleConfirmBooking}
                      className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-xs font-bold text-white transition hover:bg-teal-800 disabled:opacity-60"
                    >
                      {isPending && busyKey === "confirm-booking" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4" />
                      )}
                      تأكيد الحجز وجدولة التذكيرات
                    </button>
                  </div>
                </div>
              )}
          </div>
        </div>
      )}
    </div>
  );
}
