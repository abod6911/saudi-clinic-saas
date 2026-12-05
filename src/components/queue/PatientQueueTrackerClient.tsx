"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  BellRing,
  CheckCircle2,
  Clock,
  DoorOpen,
  Radio,
  RefreshCw,
  Stethoscope,
  Users,
} from "lucide-react";
import { QUEUE_STATUS_META } from "@/lib/queue/logic";
import {
  getQueueBroadcastChannelName,
  QUEUE_FALLBACK_POLL_MS,
  QUEUE_REFRESH_EVENT,
} from "@/lib/queue/realtime";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import type { PublicTicketStatusPayload } from "@/types/database";

interface PatientQueueTrackerClientProps {
  trackingToken: string;
  initialTicket: PublicTicketStatusPayload;
  realtimeEnabled: boolean;
}

export function PatientQueueTrackerClient({
  trackingToken,
  initialTicket,
  realtimeEnabled,
}: PatientQueueTrackerClientProps) {
  const [ticket, setTicket] = useState<PublicTicketStatusPayload>(initialTicket);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const prevStatusRef = useRef(initialTicket.status);

  const refreshStatus = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const res = await fetch(
        `/api/public/queue/track/${encodeURIComponent(trackingToken)}`,
        { cache: "no-store" }
      );
      if (!res.ok) return;
      const next = (await res.json()) as PublicTicketStatusPayload;
      setTicket(next);

      if (
        next.status === "called" &&
        prevStatusRef.current !== "called" &&
        typeof navigator !== "undefined" &&
        typeof navigator.vibrate === "function"
      ) {
        navigator.vibrate([200, 100, 200]);
      }
      prevStatusRef.current = next.status;
    } catch {
      // Retain last known status during transient mobile drop
    } finally {
      setIsRefreshing(false);
    }
  }, [trackingToken]);

  useEffect(() => {
    const fallbackTimer = setInterval(() => {
      void refreshStatus();
    }, QUEUE_FALLBACK_POLL_MS);

    if (!realtimeEnabled || !ticket.refresh_channel_token) {
      return () => clearInterval(fallbackTimer);
    }

    let cleanupChannel: (() => void) | undefined;
    try {
      const supabase = createSupabaseBrowserClient();
      const channel = supabase
        .channel(getQueueBroadcastChannelName(ticket.refresh_channel_token))
        .on("broadcast", { event: QUEUE_REFRESH_EVENT }, () => {
          void refreshStatus();
        })
        .subscribe((status) => {
          setRealtimeConnected(status === "SUBSCRIBED");
        });

      cleanupChannel = () => {
        void supabase.removeChannel(channel);
      };
    } catch {
      setRealtimeConnected(false);
    }

    return () => {
      clearInterval(fallbackTimer);
      cleanupChannel?.();
    };
  }, [realtimeEnabled, ticket.refresh_channel_token, refreshStatus]);

  const statusMeta = QUEUE_STATUS_META[ticket.status];
  const isCalled = ticket.status === "called";
  const isInRoom = ticket.status === "in_room";
  const isWaiting = ticket.status === "waiting";
  const isCompleted = ticket.status === "completed";

  return (
    <div className="w-full max-w-md space-y-4">
      {/* Prominent Called Alert */}
      {isCalled && (
        <div
          role="alert"
          className="rounded-3xl border-2 border-emerald-500 bg-emerald-600 p-5 text-center text-white shadow-lg shadow-emerald-600/25"
        >
          <BellRing className="mx-auto h-9 w-9 animate-bounce" />
          <h2 className="mt-2 text-xl font-extrabold">حان دورك الآن!</h2>
          <p className="mt-1 text-sm font-medium text-emerald-50">
            يرجى التوجه مباشرة إلى{" "}
            <strong className="underline">
              {ticket.room_label ?? `عيادة د. ${ticket.doctor_name}`}
            </strong>
          </p>
        </div>
      )}

      {/* Main Ticket Card (Zero PII) */}
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-7">
        <div className="text-center">
          <p className="text-xs font-bold text-teal-700">
            {ticket.clinic_name}
          </p>
          <div className="mt-2.5 flex items-center justify-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${statusMeta.badgeClass}`}
            >
              <span className={`h-2 w-2 rounded-full ${statusMeta.dotClass}`} />
              {statusMeta.labelAr}
            </span>
            {ticket.priority === "urgent" && (
              <span className="rounded-full bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-700 ring-1 ring-rose-200">
                أولوية مستعجلة
              </span>
            )}
          </div>

          <p className="mt-4 text-xs font-medium text-slate-500">رقم تذكرتك</p>
          <p className="ltr-field mt-1 font-mono text-6xl font-black tracking-wider text-slate-900">
            {ticket.ticket_code}
          </p>
        </div>

        {/* Live Waiting Counter */}
        {isWaiting && (
          <div className="mt-6 grid grid-cols-2 gap-3">
            <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-center">
              <Users className="mx-auto h-5 w-5 text-amber-700" />
              <p className="mt-1.5 text-2xl font-black text-amber-950">
                {ticket.people_ahead}
              </p>
              <p className="text-xs font-semibold text-amber-800">
                {ticket.people_ahead === 0
                  ? "أنت التالي مباشرة"
                  : `أمامك ${ticket.people_ahead} مراجعين`}
              </p>
            </div>

            <div className="rounded-2xl border border-teal-200 bg-teal-50/70 p-4 text-center">
              <Clock className="mx-auto h-5 w-5 text-teal-700" />
              <p className="mt-1.5 text-2xl font-black text-teal-950">
                ~{ticket.estimated_wait_minutes} د
              </p>
              <p className="text-xs font-semibold text-teal-800">
                الانتظار التقديري
              </p>
            </div>
          </div>
        )}

        {isInRoom && (
          <div className="mt-6 rounded-2xl border border-sky-200 bg-sky-50 p-4 text-center text-sm font-bold text-sky-900">
            أنت الآن داخل غرفة الكشف — نتمنى لك دوام الصحة والعافية.
          </div>
        )}

        {isCompleted && (
          <div className="mt-6 flex items-center justify-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-bold text-emerald-900">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
            <span>تم إنهاء زيارتك بنجاح. شكراً لزيارتكم.</span>
          </div>
        )}

        {/* Doctor & Room Info */}
        <div className="mt-6 space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm">
          <div className="flex items-center gap-3">
            <Stethoscope className="h-4 w-4 shrink-0 text-teal-700" />
            <div>
              <p className="text-[11px] text-slate-500">الطبيب المعالج</p>
              <p className="font-bold text-slate-900">
                د. {ticket.doctor_name}
              </p>
            </div>
          </div>

          {ticket.room_label && (
            <div className="flex items-center gap-3 border-t border-slate-200/70 pt-3">
              <DoorOpen className="h-4 w-4 shrink-0 text-teal-700" />
              <div>
                <p className="text-[11px] text-slate-500">غرفة الكشف</p>
                <p className="font-bold text-slate-900">{ticket.room_label}</p>
              </div>
            </div>
          )}
        </div>

        {/* Footer Sync Indicator */}
        <div className="mt-5 flex items-center justify-between text-[11px] text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <Radio
              className={`h-3.5 w-3.5 ${realtimeConnected ? "text-emerald-600" : "text-slate-400"}`}
            />
            {realtimeConnected ? "تتبع لحظي نشط" : "تحديث تلقائي كل 15 ثانية"}
          </span>

          <button
            type="button"
            disabled={isRefreshing}
            onClick={() => void refreshStatus()}
            className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:underline disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`}
            />
            تحديث الآن
          </button>
        </div>
      </section>
    </div>
  );
}
