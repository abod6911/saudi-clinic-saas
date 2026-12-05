"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Clock,
  MonitorPlay,
  Radio,
  Users,
  Volume2,
  VolumeX,
  WifiOff,
} from "lucide-react";
import {
  getQueueBroadcastChannelName,
  QUEUE_FALLBACK_POLL_MS,
  QUEUE_REFRESH_EVENT,
} from "@/lib/queue/realtime";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import type { PublicQueueBoardPayload } from "@/types/database";

interface QueueTvDisplayClientProps {
  boardToken: string;
  initialBoard: PublicQueueBoardPayload;
  realtimeEnabled: boolean;
}

function playGentleCallChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, start: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration);
    };

    playTone(659.25, now, 0.28); // E5
    playTone(880.0, now + 0.22, 0.42); // A5
    setTimeout(() => {
      void ctx.close();
    }, 900);
  } catch {
    // Ignore browser autoplay restrictions until user enables sound
  }
}

export function QueueTvDisplayClient({
  boardToken,
  initialBoard,
  realtimeEnabled,
}: QueueTvDisplayClientProps) {
  const [board, setBoard] = useState<PublicQueueBoardPayload | null>(
    initialBoard
  );
  const [inactive, setInactive] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [clockText, setClockText] = useState("");
  const [highlightedCode, setHighlightedCode] = useState<string | null>(null);

  const lastCalledSignatureRef = useRef<string>(
    initialBoard.active_calls
      .filter((c) => c.status === "called")
      .map((c) => `${c.ticket_code}:${c.called_at ?? ""}`)
      .join("|")
  );
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  // Live Riyadh clock
  useEffect(() => {
    const updateClock = () => {
      setClockText(
        new Intl.DateTimeFormat("ar-SA", {
          timeZone: "Asia/Riyadh",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }).format(new Date())
      );
    };
    updateClock();
    const timer = setInterval(updateClock, 1000);
    return () => clearInterval(timer);
  }, []);

  const refreshBoard = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/public/queue/board/${encodeURIComponent(boardToken)}`,
        { cache: "no-store" }
      );
      if (res.status === 404) {
        setInactive(true);
        setBoard(null);
        return;
      }
      if (!res.ok) return;

      const nextBoard = (await res.json()) as PublicQueueBoardPayload;
      setInactive(false);
      setBoard(nextBoard);

      const calledItems = nextBoard.active_calls.filter(
        (c) => c.status === "called"
      );
      const nextSignature = calledItems
        .map((c) => `${c.ticket_code}:${c.called_at ?? ""}`)
        .join("|");

      if (
        nextSignature &&
        nextSignature !== lastCalledSignatureRef.current &&
        calledItems[0]
      ) {
        setHighlightedCode(calledItems[0].ticket_code);
        if (soundEnabledRef.current) {
          playGentleCallChime();
        }
        setTimeout(() => setHighlightedCode(null), 5000);
      }
      lastCalledSignatureRef.current = nextSignature;
    } catch {
      // Keep current display state on transient network hiccup
    }
  }, [boardToken]);

  // Zero-PII Supabase Realtime Broadcast listener + 15s fallback poll
  useEffect(() => {
    const fallbackTimer = setInterval(() => {
      void refreshBoard();
    }, QUEUE_FALLBACK_POLL_MS);

    if (!realtimeEnabled) {
      return () => clearInterval(fallbackTimer);
    }

    let cleanupChannel: (() => void) | undefined;
    try {
      const supabase = createSupabaseBrowserClient();
      const channel = supabase
        .channel(getQueueBroadcastChannelName(boardToken))
        .on("broadcast", { event: QUEUE_REFRESH_EVENT }, () => {
          void refreshBoard();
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
  }, [boardToken, realtimeEnabled, refreshBoard]);

  if (inactive || !board) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 p-8 text-white">
        <div className="max-w-lg rounded-3xl border border-slate-800 bg-slate-900 p-10 text-center">
          <WifiOff className="mx-auto h-14 w-14 text-amber-400" />
          <h1 className="mt-4 text-2xl font-bold">
            شاشة الانتظار غير نشطة حالياً
          </h1>
          <p className="mt-2 text-sm text-slate-400">
            تم إيقاف رابط الشاشة أو تدويره من لوحة العيادة، أو أن موديول طابور
            الانتظار غير مفعّل.
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen flex-col bg-slate-950 text-white">
      {/* Top TV Header Bar */}
      <header className="border-b border-slate-800 bg-slate-900/90 px-6 py-5 sm:px-10">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-teal-600 text-white shadow-lg shadow-teal-900/40">
              <MonitorPlay className="h-7 w-7" />
            </div>
            <div>
              <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
                {board.clinic_name}
              </h1>
              <p className="text-sm font-medium text-teal-300 sm:text-base">
                {board.display_title_ar}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                const next = !soundEnabled;
                setSoundEnabled(next);
                if (next) playGentleCallChime();
              }}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition sm:text-sm ${
                soundEnabled
                  ? "bg-emerald-600 text-white hover:bg-emerald-500"
                  : "border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
              }`}
            >
              {soundEnabled ? (
                <>
                  <Volume2 className="h-4 w-4" />
                  صوت النداء مفعّل
                </>
              ) : (
                <>
                  <VolumeX className="h-4 w-4" />
                  تفعيل صوت النداء
                </>
              )}
            </button>

            <span
              className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-bold ${
                realtimeConnected
                  ? "bg-emerald-950 text-emerald-300 ring-1 ring-emerald-700"
                  : "bg-slate-800 text-slate-300 ring-1 ring-slate-700"
              }`}
            >
              <Radio
                className={`h-3.5 w-3.5 ${realtimeConnected ? "animate-pulse text-emerald-400" : "text-slate-400"}`}
              />
              {realtimeConnected ? "تحديث لحظي متصل" : "تحديث دوري (15ث)"}
            </span>

            <div className="flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2.5">
              <Clock className="h-4 w-4 text-teal-400" />
              <span className="ltr-field font-mono text-lg font-bold text-white">
                {clockText || "--:--:--"}
              </span>
            </div>
          </div>
        </div>
      </header>

      {/* Main 16:9 Stage */}
      <div className="mx-auto grid w-full max-w-[1600px] flex-1 grid-cols-1 gap-6 p-6 lg:grid-cols-12 lg:p-10">
        {/* Active Calls Stage (8 cols) */}
        <section className="flex flex-col lg:col-span-8">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-xl font-bold text-teal-300 sm:text-2xl">
              النداء الحالي والعيادات النشطة
            </h2>
            <span className="ltr-field rounded-lg bg-slate-900 px-3 py-1 font-mono text-xs text-slate-400">
              {board.queue_date}
            </span>
          </div>

          {board.active_calls.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center rounded-3xl border border-slate-800 bg-slate-900/60 p-12 text-center">
              <MonitorPlay className="h-16 w-16 text-slate-700" />
              <p className="mt-4 text-2xl font-bold text-slate-300">
                في انتظار النداء التالي
              </p>
              <p className="mt-2 text-base text-slate-500">
                يرجى الانتظار حتى يظهر رقم تذكرتك على الشاشة
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              {board.active_calls.map((call) => {
                const isCalled = call.status === "called";
                const isPulsing = highlightedCode === call.ticket_code;
                return (
                  <article
                    key={`${call.ticket_code}-${call.called_at ?? ""}`}
                    className={`rounded-3xl border p-7 transition ${
                      isPulsing
                        ? "animate-pulse border-emerald-400 bg-emerald-950/70 ring-4 ring-emerald-500/40"
                        : isCalled
                          ? "border-emerald-500/70 bg-gradient-to-br from-emerald-950/80 to-slate-900 shadow-lg shadow-emerald-950/50"
                          : "border-sky-500/40 bg-slate-900/90"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`rounded-full px-3.5 py-1 text-xs font-extrabold sm:text-sm ${
                          isCalled
                            ? "bg-emerald-500 text-slate-950"
                            : "bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/40"
                        }`}
                      >
                        {isCalled ? "جاري النداء الآن" : "داخل العيادة"}
                      </span>
                      <span className="rounded-xl bg-slate-800 px-3.5 py-1.5 text-sm font-bold text-teal-200 sm:text-base">
                        {call.room_label ?? "العيادة"}
                      </span>
                    </div>

                    <p className="ltr-field my-6 text-center font-mono text-6xl font-black tracking-wider text-white sm:text-7xl">
                      {call.ticket_code}
                    </p>

                    <div className="border-t border-slate-800 pt-4 text-center text-lg font-bold text-slate-200">
                      د. {call.doctor_name}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Upcoming Waiting Queue Column (4 cols) */}
        <aside className="flex flex-col rounded-3xl border border-slate-800 bg-slate-900/80 p-6 lg:col-span-4">
          <div className="mb-5 flex items-center justify-between border-b border-slate-800 pb-4">
            <div className="flex items-center gap-2.5">
              <Users className="h-6 w-6 text-amber-400" />
              <h2 className="text-xl font-bold text-white">في الانتظار</h2>
            </div>
            <span className="rounded-2xl bg-amber-500/20 px-4 py-1.5 font-mono text-xl font-black text-amber-300 ring-1 ring-amber-400/40">
              {board.waiting_count}
            </span>
          </div>

          {board.waiting_tickets.length === 0 ? (
            <div className="flex flex-1 items-center justify-center text-center text-base text-slate-500">
              لا يوجد مراجعون في الانتظار حالياً
            </div>
          ) : (
            <ul className="space-y-3 overflow-y-auto">
              {board.waiting_tickets.slice(0, 10).map((item, idx) => (
                <li
                  key={`${item.ticket_code}-${idx}`}
                  className="flex items-center justify-between rounded-2xl border border-slate-800 bg-slate-950/70 px-5 py-3.5"
                >
                  <div className="flex items-center gap-3">
                    <span className="ltr-field font-mono text-2xl font-black text-white">
                      {item.ticket_code}
                    </span>
                    {item.priority === "urgent" && (
                      <span className="rounded-full bg-rose-500/20 px-2.5 py-0.5 text-xs font-bold text-rose-300 ring-1 ring-rose-500/40">
                        مستعجل
                      </span>
                    )}
                  </div>
                  <span className="truncate text-sm font-medium text-slate-300">
                    د. {item.doctor_name}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </main>
  );
}
