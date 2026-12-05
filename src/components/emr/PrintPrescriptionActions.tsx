"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  Loader2,
  MessageSquareText,
  Printer,
  XCircle,
} from "lucide-react";
import { sendPrescriptionWhatsappAction } from "@/app/clinic/[slug]/modules/smart_emr/actions";

interface PrintPrescriptionActionsProps {
  clinicId: string;
  clinicSlug: string;
  prescriptionId: string;
  backHref: string;
  sentViaWhatsappAt: string | null;
}

export function PrintPrescriptionActions({
  clinicId,
  prescriptionId,
  backHref,
  sentViaWhatsappAt,
}: PrintPrescriptionActionsProps) {
  const [isPending, startTransition] = useTransition();
  const [sentAt, setSentAt] = useState(sentViaWhatsappAt);
  const [feedback, setFeedback] = useState<{
    ok: boolean;
    text: string;
    previewMessage?: string;
  } | null>(null);

  function handleSendWhatsapp() {
    setFeedback(null);
    startTransition(async () => {
      const res = await sendPrescriptionWhatsappAction({
        clinicId,
        prescriptionId,
      });
      setFeedback({
        ok: res.ok,
        text: res.messageAr,
        previewMessage: res.data?.previewMessage,
      });
      if (res.ok) {
        setSentAt(new Date().toISOString());
      }
    });
  }

  return (
    <div className="mx-auto mb-6 max-w-[210mm] space-y-3 print:hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
        <Link
          href={backHref}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
        >
          <ArrowRight className="h-4 w-4" />
          العودة للملف الطبي
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isPending}
            onClick={handleSendWhatsapp}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2 text-xs font-bold text-emerald-900 hover:bg-emerald-100 disabled:opacity-60"
          >
            {isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <MessageSquareText className="h-4 w-4" />
            )}
            {sentAt ? "إعادة إرسال عبر واتساب" : "إرسال لواتساب المريض"}
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800"
          >
            <Printer className="h-4 w-4" />
            طباعة / حفظ كـ PDF
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl border p-4 text-xs ${
            feedback.ok
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          <div className="flex items-center gap-2 font-bold">
            {feedback.ok ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            ) : (
              <XCircle className="h-4 w-4 text-rose-600" />
            )}
            <span>{feedback.text}</span>
          </div>
          {feedback.previewMessage && (
            <pre className="mt-2 whitespace-pre-wrap rounded-lg border border-emerald-200 bg-white p-3 font-[family-name:var(--font-arabic)] text-xs text-slate-800">
              {feedback.previewMessage}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
