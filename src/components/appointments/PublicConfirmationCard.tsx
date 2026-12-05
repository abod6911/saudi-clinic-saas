"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Calendar,
  CheckCircle2,
  Clock,
  Loader2,
  Stethoscope,
  XCircle,
} from "lucide-react";
import { respondToPublicAppointmentAction } from "@/app/confirm/[token]/actions";
import { APPOINTMENT_STATUS_META } from "@/lib/appointments/status";
import type { PublicAppointmentPreview } from "@/types/database";

interface PublicConfirmationCardProps {
  token: string;
  preview: PublicAppointmentPreview;
  formattedDateAr: string;
  formattedTimeAr: string;
}

export function PublicConfirmationCard({
  token,
  preview,
  formattedDateAr,
  formattedTimeAr,
}: PublicConfirmationCardProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [status, setStatus] = useState(preview.status);
  const [confirmedAt, setConfirmedAt] = useState(preview.confirmed_at);
  const [feedback, setFeedback] = useState<{
    ok: boolean;
    messageAr: string;
  } | null>(null);
  const [activeDecision, setActiveDecision] = useState<
    "confirm" | "cancel" | null
  >(null);

  function submitDecision(decision: "confirm" | "cancel") {
    setFeedback(null);
    setActiveDecision(decision);
    startTransition(async () => {
      const res = await respondToPublicAppointmentAction({ token, decision });
      setActiveDecision(null);
      setFeedback({ ok: res.ok, messageAr: res.messageAr });
      if (res.ok) {
        if (decision === "confirm") {
          setConfirmedAt(res.confirmedAt ?? new Date().toISOString());
        } else {
          setStatus("cancelled");
          setConfirmedAt(null);
        }
        router.refresh();
      }
    });
  }

  const statusMeta = APPOINTMENT_STATUS_META[status];
  const isScheduled = status === "scheduled";

  return (
    <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
      <div className="text-center">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${statusMeta.badgeClass}`}
        >
          <span className={`h-2 w-2 rounded-full ${statusMeta.dotClass}`} />
          {statusMeta.labelAr}
        </span>
        <h1 className="mt-3 text-xl font-bold text-slate-900">
          {preview.clinic_name}
        </h1>
        <p className="mt-1 text-xs text-slate-500">
          تأكيد أو إلغاء موعدك الطبي بضغطة زر
        </p>
      </div>

      {/* Appointment Details (Zero PII: clinic, doctor, service, date/time only) */}
      <div className="mt-6 space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm">
        <div className="flex items-center gap-3">
          <Stethoscope className="h-4 w-4 shrink-0 text-teal-700" />
          <div>
            <p className="text-[11px] text-slate-500">الطبيب والخدمة</p>
            <p className="font-bold text-slate-900">
              د. {preview.doctor_name} — {preview.service_label}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 border-t border-slate-200/70 pt-3">
          <Calendar className="h-4 w-4 shrink-0 text-teal-700" />
          <div>
            <p className="text-[11px] text-slate-500">التاريخ</p>
            <p className="font-semibold text-slate-900">{formattedDateAr}</p>
          </div>
        </div>

        <div className="flex items-center gap-3 border-t border-slate-200/70 pt-3">
          <Clock className="h-4 w-4 shrink-0 text-teal-700" />
          <div>
            <p className="text-[11px] text-slate-500">الوقت (توقيت الرياض)</p>
            <p className="font-semibold text-slate-900">{formattedTimeAr}</p>
          </div>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`mt-5 flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs font-semibold ${
            feedback.ok
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          {feedback.ok ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          ) : (
            <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          )}
          <span>{feedback.messageAr}</span>
        </div>
      )}

      {confirmedAt && isScheduled && (
        <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-center text-xs font-semibold text-emerald-800">
          تم تأكيد حضورك لهذا الموعد بنجاح. نتطلع لاستقبالك في العيادة.
        </div>
      )}

      {isScheduled ? (
        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <button
            type="button"
            disabled={isPending || Boolean(confirmedAt)}
            onClick={() => submitDecision("confirm")}
            className="flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-3 text-sm font-bold text-white transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-55"
          >
            {isPending && activeDecision === "confirm" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle2 className="h-4 w-4" />
            )}
            {confirmedAt ? "تم تأكيد الحضور" : "تأكيد الحضور"}
          </button>

          <button
            type="button"
            disabled={isPending}
            onClick={() => submitDecision("cancel")}
            className="flex items-center justify-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm font-bold text-rose-800 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-55"
          >
            {isPending && activeDecision === "cancel" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <XCircle className="h-4 w-4" />
            )}
            إلغاء الموعد
          </button>
        </div>
      ) : (
        <p className="mt-6 rounded-xl bg-slate-100 p-3.5 text-center text-xs font-medium text-slate-600">
          {status === "cancelled"
            ? "تم إلغاء هذا الموعد. لحجز موعد جديد يرجى التواصل مع العيادة."
            : "لا يمكن تعديل حالة هذا الموعد في وضعه الحالي."}
        </p>
      )}
    </div>
  );
}
