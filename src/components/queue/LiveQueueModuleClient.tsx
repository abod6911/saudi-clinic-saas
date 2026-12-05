"use client";

import { useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  BellRing,
  CheckCircle2,
  ClipboardCopy,
  DoorOpen,
  ExternalLink,
  Flame,
  Loader2,
  Megaphone,
  MonitorPlay,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  SkipForward,
  Ticket,
  Users,
  X,
  XCircle,
} from "lucide-react";
import {
  callNextQueueTicketAction,
  issueQueueTicketAction,
  recallQueueTicketAction,
  rotateQueueBoardTokenAction,
  updateQueueTicketStatusAction,
} from "@/app/clinic/[slug]/modules/live_queue/actions";
import { LocalQrCanvas } from "@/components/queue/LocalQrCanvas";
import {
  QUEUE_PRIORITY_LABELS_AR,
  QUEUE_STATUS_META,
  sortWaitingQueue,
} from "@/lib/queue/logic";
import type {
  AppointmentWithRelations,
  ClinicQueueBoardRow,
  DoctorRow,
  PatientRow,
  QueuePriority,
  QueueTicketStatus,
  QueueTicketWithRelations,
} from "@/types/database";

interface LiveQueueModuleClientProps {
  clinicId: string;
  clinicName: string;
  clinicSlug: string;
  querySuffix: string;
  queueDate: string;
  canManageBoard: boolean;
  appointmentsModuleEnabled: boolean;
  board: ClinicQueueBoardRow | null;
  doctors: DoctorRow[];
  recentPatients: PatientRow[];
  todayScheduledAppointments: AppointmentWithRelations[];
  tickets: QueueTicketWithRelations[];
}

interface PatientSearchHit {
  id: string;
  full_name: string;
  phone: string;
  phone_last4: string;
}

interface SlipModalData {
  ticketCode: string;
  doctorName: string;
  patientName: string;
  priority: QueuePriority;
  roomLabel: string | null;
  trackingToken: string;
}

export function LiveQueueModuleClient({
  clinicId,
  clinicName,
  clinicSlug,
  querySuffix,
  queueDate,
  canManageBoard,
  appointmentsModuleEnabled,
  board,
  doctors,
  recentPatients,
  todayScheduledAppointments,
  tickets,
}: LiveQueueModuleClientProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const activeDoctors = doctors.filter((d) => d.is_active);
  const [controlDoctorId, setControlDoctorId] = useState<string>(
    activeDoctors[0]?.id ?? ""
  );
  const [controlRoomLabel, setControlRoomLabel] = useState("عيادة 1");

  // Walk-in Check-in state
  const [walkinSearch, setWalkinSearch] = useState("");
  const [walkinHits, setWalkinHits] = useState<PatientSearchHit[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [walkinPatient, setWalkinPatient] = useState<PatientSearchHit | null>(
    recentPatients[0]
      ? {
          id: recentPatients[0].id,
          full_name: recentPatients[0].full_name,
          phone: recentPatients[0].phone,
          phone_last4: recentPatients[0].phone_last4,
        }
      : null
  );
  const [walkinDoctorId, setWalkinDoctorId] = useState<string>(
    activeDoctors[0]?.id ?? ""
  );
  const [walkinPriority, setWalkinPriority] = useState<QueuePriority>("normal");

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [slipModal, setSlipModal] = useState<SlipModalData | null>(null);
  const [copiedText, setCopiedText] = useState<string | null>(null);

  function getOrigin(): string {
    if (typeof window !== "undefined") {
      return window.location.origin;
    }
    return "";
  }

  function buildFullTrackUrl(token: string): string {
    const origin = getOrigin();
    return `${origin}/queue/track/${token}`;
  }

  function buildFullTvUrl(boardToken: string): string {
    const origin = getOrigin();
    return `${origin}/queue/tv/${boardToken}`;
  }

  async function copyToClipboard(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedText(label);
      setTimeout(() => setCopiedText(null), 2000);
    } catch {
      setToast({ type: "error", text: "تعذّر النسخ التلقائي. انسخ الرابط يدوياً." });
    }
  }

  async function handleWalkinSearch(q: string) {
    setWalkinSearch(q);
    if (q.trim().length < 2) {
      setWalkinHits([]);
      return;
    }
    setIsSearching(true);
    try {
      const res = await fetch(
        `/api/clinics/${encodeURIComponent(clinicSlug)}/patients/search?q=${encodeURIComponent(q.trim())}&limit=10`,
        { cache: "no-store" }
      );
      if (res.ok) {
        const json = (await res.json()) as { patients?: PatientSearchHit[] };
        setWalkinHits(json.patients ?? []);
      }
    } finally {
      setIsSearching(false);
    }
  }

  function handleIssueTicket(params: {
    patientId: string;
    patientName: string;
    doctorId: string;
    appointmentId?: string | null;
    priority: QueuePriority;
    busyId: string;
  }) {
    setToast(null);
    setBusyKey(params.busyId);
    const doctorObj = doctors.find((d) => d.id === params.doctorId);

    startTransition(async () => {
      const res = await issueQueueTicketAction({
        clinicId,
        doctorId: params.doctorId,
        patientId: params.patientId,
        queueDate,
        appointmentId: params.appointmentId ?? null,
        priority: params.priority,
        roomLabel: controlRoomLabel || null,
      });
      setBusyKey(null);
      if (!res.ok || !res.data) {
        setToast({ type: "error", text: res.messageAr });
        return;
      }

      setToast({ type: "success", text: res.messageAr });
      setSlipModal({
        ticketCode: res.data.ticket.ticket_code,
        doctorName: doctorObj?.full_name ?? "الطبيب",
        patientName: params.patientName,
        priority: res.data.ticket.priority,
        roomLabel: res.data.ticket.room_label,
        trackingToken: res.data.ticket.public_tracking_token,
      });
      router.refresh();
    });
  }

  function handleWalkinSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!walkinPatient || !walkinDoctorId) {
      setToast({ type: "error", text: "يرجى اختيار المريض والطبيب أولاً." });
      return;
    }
    handleIssueTicket({
      patientId: walkinPatient.id,
      patientName: walkinPatient.full_name,
      doctorId: walkinDoctorId,
      priority: walkinPriority,
      busyId: "walkin-issue",
    });
  }

  function handleCallNext() {
    if (!controlDoctorId) {
      setToast({ type: "error", text: "يرجى اختيار الطبيب أولاً." });
      return;
    }
    setToast(null);
    setBusyKey("call-next");
    startTransition(async () => {
      const res = await callNextQueueTicketAction({
        clinicId,
        doctorId: controlDoctorId,
        queueDate,
        roomLabel: controlRoomLabel || null,
        autoCompleteCurrent: true,
      });
      setBusyKey(null);
      setToast({ type: res.ok ? "success" : "error", text: res.messageAr });
      router.refresh();
    });
  }

  function handleStatusChange(ticketId: string, nextStatus: QueueTicketStatus) {
    setToast(null);
    setBusyKey(`st:${ticketId}:${nextStatus}`);
    startTransition(async () => {
      const res = await updateQueueTicketStatusAction({
        clinicId,
        ticketId,
        status: nextStatus,
        roomLabel:
          nextStatus === "in_room" || nextStatus === "called"
            ? controlRoomLabel || null
            : null,
      });
      setBusyKey(null);
      setToast({ type: res.ok ? "success" : "error", text: res.messageAr });
      if (res.ok) router.refresh();
    });
  }

  function handleRecall(ticketId: string) {
    setToast(null);
    setBusyKey(`recall:${ticketId}`);
    startTransition(async () => {
      const res = await recallQueueTicketAction({
        clinicId,
        ticketId,
        roomLabel: controlRoomLabel || null,
      });
      setBusyKey(null);
      setToast({ type: res.ok ? "success" : "error", text: res.messageAr });
      if (res.ok) router.refresh();
    });
  }

  function handleRotateBoardToken() {
    setToast(null);
    setBusyKey("rotate-board");
    startTransition(async () => {
      const res = await rotateQueueBoardTokenAction({
        clinicId,
        displayTitleAr: board?.display_title_ar ?? "شاشة الانتظار الذكية",
      });
      setBusyKey(null);
      setToast({ type: res.ok ? "success" : "error", text: res.messageAr });
      if (res.ok) router.refresh();
    });
  }

  // Group tickets cleanly
  const activeTickets = tickets.filter(
    (t) => t.status === "called" || t.status === "in_room"
  );
  const waitingTickets = sortWaitingQueue(tickets);
  const historyTickets = tickets.filter(
    (t) =>
      t.status === "completed" ||
      t.status === "skipped" ||
      t.status === "cancelled"
  );

  // Selected doctor's current active ticket & waiting count
  const doctorActiveTicket =
    activeTickets.find((t) => t.doctor_id === controlDoctorId) ?? null;
  const doctorWaitingCount = waitingTickets.filter(
    (t) => t.doctor_id === controlDoctorId
  ).length;

  // Exclude appointments that already have an active queue ticket
  const checkedInAppointmentIds = new Set(
    tickets
      .filter(
        (t) =>
          t.appointment_id &&
          (t.status === "waiting" ||
            t.status === "called" ||
            t.status === "in_room")
      )
      .map((t) => t.appointment_id)
  );
  const pendingCheckinAppointments = todayScheduledAppointments.filter(
    (a) => !checkedInAppointmentIds.has(a.id)
  );

  return (
    <div className="space-y-6">
      {/* Feedback Toast */}
      {toast && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-medium ${
            toast.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          <div className="flex items-center gap-2">
            {toast.type === "success" ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            ) : (
              <XCircle className="h-4 w-4 text-rose-600" />
            )}
            <span>{toast.text}</span>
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

      {/* DOCTOR FAST-CONTROL BAR (1-Click Call Next) */}
      <section className="rounded-2xl border border-teal-200 bg-gradient-to-l from-teal-900 to-slate-900 p-6 text-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-500/20 text-teal-300 ring-1 ring-teal-400/40">
              <Megaphone className="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-lg font-bold">
                لوحة تحكم الطبيب والنداء السريع
              </h2>
              <p className="text-xs text-teal-200">
                نداء فوري بنقرة واحدة مع تحديث لحظي لشاشة الانتظار وهواتف المرضى
                (تاريخ{" "}
                <span className="ltr-field font-mono">{queueDate}</span>)
              </p>
            </div>
          </div>

          <span className="rounded-xl bg-white/10 px-3.5 py-1.5 text-xs font-bold text-teal-100">
            في انتظار هذا الطبيب: {doctorWaitingCount}
          </span>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="md:col-span-4">
            <label className="mb-1 block text-[11px] font-semibold text-teal-200">
              الطبيب النشط
            </label>
            <select
              value={controlDoctorId}
              onChange={(e) => setControlDoctorId(e.target.value)}
              className="w-full rounded-xl border border-white/20 bg-slate-900/80 px-3.5 py-2.5 text-sm font-semibold text-white focus:border-teal-400 focus:outline-none"
            >
              {activeDoctors.length === 0 ? (
                <option value="">لا يوجد أطباء نشطون</option>
              ) : (
                activeDoctors.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    د. {doc.full_name} — {doc.specialty}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="md:col-span-3">
            <label className="mb-1 block text-[11px] font-semibold text-teal-200">
              رقم / اسم الغرفة
            </label>
            <input
              type="text"
              value={controlRoomLabel}
              onChange={(e) => setControlRoomLabel(e.target.value)}
              placeholder="عيادة 1"
              className="w-full rounded-xl border border-white/20 bg-slate-900/80 px-3.5 py-2.5 text-sm font-semibold text-white placeholder:text-slate-400 focus:border-teal-400 focus:outline-none"
            />
          </div>

          <div className="flex items-end md:col-span-5">
            <button
              type="button"
              disabled={isPending || !controlDoctorId}
              onClick={handleCallNext}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-3 text-sm font-extrabold text-slate-950 shadow-md transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isPending && busyKey === "call-next" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <BellRing className="h-4 w-4" />
              )}
              المريض التالي (Call Next)
            </button>
          </div>
        </div>

        {/* Currently Active Ticket for Selected Doctor */}
        {doctorActiveTicket && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-400/30 bg-white/10 p-4">
            <div className="flex items-center gap-4">
              <span className="ltr-field rounded-xl bg-emerald-500 px-4 py-2 font-mono text-2xl font-black text-slate-950">
                {doctorActiveTicket.ticket_code}
              </span>
              <div>
                <p className="text-sm font-bold text-white">
                  {doctorActiveTicket.patient.full_name}
                </p>
                <p className="text-xs text-teal-200">
                  الحالة:{" "}
                  <strong>
                    {QUEUE_STATUS_META[doctorActiveTicket.status].labelAr}
                  </strong>{" "}
                  • {doctorActiveTicket.room_label ?? controlRoomLabel}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {doctorActiveTicket.status === "called" && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() =>
                    handleStatusChange(doctorActiveTicket.id, "in_room")
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500 px-3.5 py-2 text-xs font-bold text-slate-950 transition hover:bg-sky-400"
                >
                  <DoorOpen className="h-3.5 w-3.5" />
                  إدخال للغرفة
                </button>
              )}

              <button
                type="button"
                disabled={isPending}
                onClick={() => handleRecall(doctorActiveTicket.id)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-white/25"
              >
                <Megaphone className="h-3.5 w-3.5" />
                إعادة النداء
              </button>

              {doctorActiveTicket.status === "called" && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() =>
                    handleStatusChange(doctorActiveTicket.id, "skipped")
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500/20 px-3.5 py-2 text-xs font-bold text-amber-200 ring-1 ring-amber-400/40 hover:bg-amber-500/30"
                >
                  <SkipForward className="h-3.5 w-3.5" />
                  تخطي
                </button>
              )}

              <button
                type="button"
                disabled={isPending}
                onClick={() =>
                  handleStatusChange(doctorActiveTicket.id, "completed")
                }
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-500 px-3.5 py-2 text-xs font-bold text-slate-950 transition hover:bg-teal-400"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                إنهاء الكشف
              </button>
            </div>
          </div>
        )}
      </section>

      {/* TV DISPLAY CONTROL CARD */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-teal-400">
            <MonitorPlay className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              شاشة الانتظار التلفزيونية (Zero-PII TV Board)
            </h3>
            <p className="text-xs text-slate-500">
              {board
                ? "رابط مشفّر وقابل للتدوير لا يكشف أسماء المرضى أو أرقامهم."
                : "أصدر أول تذكرة أو اضغط تفعيل الشاشة لإنشاء رابط العرض التلفزيوني."}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {board && (
            <>
              <button
                type="button"
                onClick={() =>
                  void copyToClipboard(
                    buildFullTvUrl(board.board_token),
                    "tv-url"
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                <ClipboardCopy className="h-3.5 w-3.5" />
                {copiedText === "tv-url" ? "تم نسخ الرابط!" : "نسخ رابط الشاشة"}
              </button>
              <Link
                href={`/queue/tv/${board.board_token}`}
                target="_blank"
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-800"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                فتح شاشة TV
              </Link>
            </>
          )}

          {canManageBoard && (
            <button
              type="button"
              disabled={isPending && busyKey === "rotate-board"}
              onClick={handleRotateBoardToken}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-60"
            >
              {isPending && busyKey === "rotate-board" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              {board ? "تدوير رابط الشاشة (Rotate)" : "إنشاء رابط شاشة TV"}
            </button>
          )}
        </div>
      </section>

      {/* RECEPTION CHECK-IN + LIVE QUEUE GRID */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left/Start: Reception Check-In (5 cols) */}
        <div className="space-y-5 lg:col-span-5">
          {/* Scheduled Appointments One-Click Check-In */}
          {appointmentsModuleEnabled && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  تسجيل حضور مواعيد اليوم ({pendingCheckinAppointments.length})
                </h3>
                <Link
                  href={`/clinic/${clinicSlug}/modules/appointments_whatsapp${querySuffix}`}
                  className="text-[11px] font-semibold text-teal-700 hover:underline"
                >
                  جدول المواعيد
                </Link>
              </div>

              {pendingCheckinAppointments.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-500">
                  لا توجد مواعيد مجدولة بانتظار تسجيل الحضور لهذا اليوم.
                </p>
              ) : (
                <ul className="space-y-2">
                  {pendingCheckinAppointments.slice(0, 8).map((appt) => (
                    <li
                      key={appt.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 p-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-slate-900">
                          {appt.patient.full_name}
                        </p>
                        <p className="truncate text-[11px] text-slate-500">
                          د. {appt.doctor.full_name} •{" "}
                          {new Intl.DateTimeFormat("ar-SA", {
                            timeZone: "Asia/Riyadh",
                            hour: "2-digit",
                            minute: "2-digit",
                          }).format(new Date(appt.starts_at))}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() =>
                          handleIssueTicket({
                            patientId: appt.patient_id,
                            patientName: appt.patient.full_name,
                            doctorId: appt.doctor_id,
                            appointmentId: appt.id,
                            priority: "normal",
                            busyId: `appt:${appt.id}`,
                          })
                        }
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-teal-800 disabled:opacity-60"
                      >
                        {isPending && busyKey === `appt:${appt.id}` ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Ticket className="h-3 w-3" />
                        )}
                        إصدار تذكرة
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {/* Walk-In Check-In & Ticket Issuer */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <h3 className="text-sm font-bold text-slate-900">
              إصدار تذكرة حضور مباشر (Walk-In)
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              ابحث عن المريض واختر الطبيب والأولوية لإصدار تذكرة مع رمز QR فوري.
            </p>

            <form onSubmit={handleWalkinSubmit} className="mt-4 space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  المريض *
                </label>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 start-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="search"
                    value={walkinSearch}
                    onChange={(e) => void handleWalkinSearch(e.target.value)}
                    placeholder="ابحث بالاسم أو آخر 4 أرقام..."
                    className="w-full rounded-xl border border-slate-300 py-2 ps-9 pe-3 text-xs focus:border-teal-600 focus:outline-none"
                  />
                </div>

                {walkinPatient && (
                  <div className="mt-2 flex items-center justify-between rounded-lg bg-teal-50 px-3 py-1.5 text-xs font-bold text-teal-900 ring-1 ring-teal-200">
                    <span>
                      المحدد: {walkinPatient.full_name} (
                      <span className="ltr-field font-mono">
                        {walkinPatient.phone_last4}
                      </span>
                      )
                    </span>
                    <button
                      type="button"
                      onClick={() => setWalkinPatient(null)}
                      className="text-teal-700 hover:text-teal-950"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {walkinSearch.trim().length >= 2 && (
                  <div className="mt-1.5 max-h-40 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-1.5">
                    {isSearching ? (
                      <p className="py-2 text-center text-[11px] text-slate-500">
                        جارٍ البحث...
                      </p>
                    ) : walkinHits.length === 0 ? (
                      <p className="py-2 text-center text-[11px] text-slate-500">
                        لا توجد نتائج مطابقة
                      </p>
                    ) : (
                      walkinHits.map((hit) => (
                        <button
                          key={hit.id}
                          type="button"
                          onClick={() => {
                            setWalkinPatient(hit);
                            setWalkinSearch("");
                            setWalkinHits([]);
                          }}
                          className="flex w-full items-center justify-between rounded-lg bg-white px-2.5 py-1.5 text-xs hover:bg-teal-50"
                        >
                          <span className="font-bold text-slate-800">
                            {hit.full_name}
                          </span>
                          <span className="ltr-field font-mono text-[11px] text-slate-500">
                            {hit.phone}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  الطبيب *
                </label>
                <select
                  value={walkinDoctorId}
                  onChange={(e) => setWalkinDoctorId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-teal-600 focus:outline-none"
                >
                  {activeDoctors.map((doc) => (
                    <option key={doc.id} value={doc.id}>
                      د. {doc.full_name} — {doc.specialty}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  الأولوية
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setWalkinPriority("normal")}
                    className={`rounded-xl border py-2 text-xs font-bold transition ${
                      walkinPriority === "normal"
                        ? "border-teal-700 bg-teal-700 text-white"
                        : "border-slate-300 bg-white text-slate-700"
                    }`}
                  >
                    عادي (FIFO)
                  </button>
                  <button
                    type="button"
                    onClick={() => setWalkinPriority("urgent")}
                    className={`inline-flex items-center justify-center gap-1 rounded-xl border py-2 text-xs font-bold transition ${
                      walkinPriority === "urgent"
                        ? "border-rose-600 bg-rose-600 text-white"
                        : "border-slate-300 bg-white text-slate-700"
                    }`}
                  >
                    <Flame className="h-3.5 w-3.5" />
                    مستعجل (Urgent)
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={
                  isPending ||
                  !walkinPatient ||
                  !walkinDoctorId ||
                  busyKey === "walkin-issue"
                }
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-teal-800 disabled:opacity-50"
              >
                {isPending && busyKey === "walkin-issue" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Ticket className="h-4 w-4" />
                )}
                إصدار تذكرة انتظار + رمز QR
              </button>
            </form>
          </section>
        </div>

        {/* Right/End: Live Grouped Clinic Queue Board (7 cols) */}
        <div className="space-y-5 lg:col-span-7">
          {/* Active Calls / In Room */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-900">
              <BellRing className="h-4 w-4 text-emerald-600" />
              جاري النداء / داخل العيادة ({activeTickets.length})
            </h3>

            {activeTickets.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-500">
                لا توجد تذاكر قيد النداء أو داخل العيادة حالياً.
              </p>
            ) : (
              <div className="space-y-2.5">
                {activeTickets.map((t) => {
                  const meta = QUEUE_STATUS_META[t.status];
                  return (
                    <div
                      key={t.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5"
                    >
                      <div className="flex items-center gap-3">
                        <span className="ltr-field rounded-lg bg-slate-900 px-3 py-1.5 font-mono text-sm font-black text-white">
                          {t.ticket_code}
                        </span>
                        <div>
                          <div className="flex items-center gap-2">
                            <p className="text-xs font-bold text-slate-900">
                              {t.patient.full_name}
                            </p>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${meta.badgeClass}`}
                            >
                              {meta.labelAr}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600">
                            د. {t.doctor.full_name} • {t.room_label ?? "العيادة"}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {t.status === "called" && (
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => handleStatusChange(t.id, "in_room")}
                            className="rounded-lg bg-sky-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-sky-700"
                          >
                            إدخال للغرفة
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleStatusChange(t.id, "completed")}
                          className="rounded-lg bg-teal-700 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-teal-800"
                        >
                          إنهاء
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setSlipModal({
                              ticketCode: t.ticket_code,
                              doctorName: t.doctor.full_name,
                              patientName: t.patient.full_name,
                              priority: t.priority,
                              roomLabel: t.room_label,
                              trackingToken: t.public_tracking_token,
                            })
                          }
                          className="rounded-lg border border-slate-300 bg-white p-1.5 text-slate-600 hover:bg-slate-50"
                          title="عرض QR التذكرة"
                        >
                          <QrCode className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Waiting Queue (Priority + FIFO) */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-900">
              <Users className="h-4 w-4 text-amber-600" />
              قائمة الانتظار الحالية ({waitingTickets.length})
            </h3>

            {waitingTickets.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-5 text-center text-xs text-slate-500">
                قائمة الانتظار فارغة حالياً.
              </p>
            ) : (
              <div className="space-y-2">
                {waitingTickets.map((t) => (
                  <div
                    key={t.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3.5 hover:bg-slate-50/70"
                  >
                    <div className="flex items-center gap-3">
                      <span className="ltr-field rounded-lg bg-slate-100 px-2.5 py-1.5 font-mono text-sm font-black text-slate-900 ring-1 ring-slate-200">
                        {t.ticket_code}
                      </span>
                      <div>
                        <div className="flex items-center gap-2">
                          <p className="text-xs font-bold text-slate-900">
                            {t.patient.full_name}
                          </p>
                          {t.priority === "urgent" && (
                            <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700 ring-1 ring-rose-200">
                              {QUEUE_PRIORITY_LABELS_AR.urgent}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500">
                          د. {t.doctor.full_name}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => handleStatusChange(t.id, "called")}
                        className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-700"
                      >
                        نداء
                      </button>
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => handleStatusChange(t.id, "skipped")}
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-100"
                      >
                        تخطي
                      </button>
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => handleStatusChange(t.id, "cancelled")}
                        className="rounded-lg border border-rose-200 bg-rose-50 px-2 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                      >
                        إلغاء
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setSlipModal({
                            ticketCode: t.ticket_code,
                            doctorName: t.doctor.full_name,
                            patientName: t.patient.full_name,
                            priority: t.priority,
                            roomLabel: t.room_label,
                            trackingToken: t.public_tracking_token,
                          })
                        }
                        className="rounded-lg border border-slate-300 bg-white p-1.5 text-slate-600 hover:bg-slate-50"
                        title="عرض QR التذكرة"
                      >
                        <QrCode className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Completed / Skipped / Cancelled */}
          {historyTickets.length > 0 && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <h3 className="mb-3 text-xs font-bold text-slate-600">
                تم الانتهاء / متخطى / ملغي ({historyTickets.length})
              </h3>
              <div className="space-y-2">
                {historyTickets.slice(0, 12).map((t) => {
                  const meta = QUEUE_STATUS_META[t.status];
                  return (
                    <div
                      key={t.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="ltr-field font-mono font-bold text-slate-700">
                          {t.ticket_code}
                        </span>
                        <span className="font-medium text-slate-800">
                          {t.patient.full_name}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${meta.badgeClass}`}
                        >
                          {meta.labelAr}
                        </span>
                      </div>
                      {t.status === "skipped" && (
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => handleStatusChange(t.id, "waiting")}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                        >
                          <RotateCcw className="h-3 w-3" />
                          إعادة للطابور
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>

      {/* TICKET & LOCAL QR SLIP MODAL */}
      {slipModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-sm rounded-3xl border border-slate-200 bg-white p-6 text-center shadow-2xl">
            <div className="flex items-center justify-between print:hidden">
              <span className="text-xs font-bold text-teal-700">
                تذكرة الانتظار الذكية
              </span>
              <button
                type="button"
                onClick={() => setSlipModal(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 rounded-2xl border border-dashed border-slate-300 bg-slate-50/80 p-5">
              <p className="text-xs font-bold text-slate-600">{clinicName}</p>
              <p className="ltr-field mt-2 font-mono text-5xl font-black text-slate-900">
                {slipModal.ticketCode}
              </p>
              <p className="mt-1.5 text-xs font-semibold text-slate-700">
                د. {slipModal.doctorName}
                {slipModal.roomLabel ? ` • ${slipModal.roomLabel}` : ""}
              </p>

              <div className="my-4 flex justify-center">
                <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-xs">
                  <LocalQrCanvas
                    value={buildFullTrackUrl(slipModal.trackingToken)}
                    size={180}
                  />
                </div>
              </div>

              <p className="text-[11px] leading-relaxed text-slate-500">
                امسح رمز QR بكاميرا الجوال لمتابعة دورك لحظياً ومعرفة عدد
                المراجعين أمامك
              </p>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2 print:hidden">
              <button
                type="button"
                onClick={() =>
                  void copyToClipboard(
                    buildFullTrackUrl(slipModal.trackingToken),
                    "slip-url"
                  )
                }
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                <ClipboardCopy className="h-3.5 w-3.5" />
                {copiedText === "slip-url" ? "تم النسخ!" : "نسخ الرابط"}
              </button>

              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-3 py-2 text-xs font-bold text-white hover:bg-teal-800"
              >
                <Printer className="h-3.5 w-3.5" />
                طباعة التذكرة
              </button>
            </div>

            <Link
              href={`/queue/track/${slipModal.trackingToken}`}
              target="_blank"
              className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline print:hidden"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              معاينة صفحة تتبع المريض
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
