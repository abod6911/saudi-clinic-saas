"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AlertCircle, Loader2, Lock, LogOut, ShieldAlert } from "lucide-react";
import {
  recordIdleLockAuditAction,
  unlockIdleSessionAction,
} from "@/app/security/actions";
import {
  clampIdleTimeoutMinutes,
  getIdleTimeoutMs,
  hasIdleTimeoutElapsed,
  persistLastActivity,
  persistLockState,
  readPersistedLastActivity,
  readPersistedLockState,
} from "@/lib/security/idle";

interface IdleSessionLockProps {
  userEmail: string;
  clinicId?: string | null;
  clinicName?: string | null;
  idleTimeoutMinutes?: number;
  variant?: "header" | "sidebar" | "icon";
}

const ACTIVITY_EVENTS = [
  "mousemove",
  "keydown",
  "pointerdown",
  "scroll",
  "touchstart",
] as const;

export function IdleSessionLock({
  userEmail,
  clinicId = null,
  clinicName = null,
  idleTimeoutMinutes = 10,
  variant = "header",
}: IdleSessionLockProps) {
  const effectiveMinutes = clampIdleTimeoutMinutes(idleTimeoutMinutes);
  const timeoutMs = getIdleTimeoutMs(effectiveMinutes);

  const [isLocked, setIsLocked] = useState<boolean>(false);
  const [lockReason, setLockReason] = useState<"idle_timeout" | "manual_lock">(
    "idle_timeout"
  );
  const [password, setPassword] = useState<string>("");
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [isUnlocking, setIsUnlocking] = useState<boolean>(false);

  const lastActivityRef = useRef<number>(Date.now());
  const lastThrottleRef = useRef<number>(0);
  const isLockedRef = useRef<boolean>(false);

  const engageLock = useCallback(
    (reason: "idle_timeout" | "manual_lock", emitAudit: boolean) => {
      if (isLockedRef.current) return;
      isLockedRef.current = true;
      setLockReason(reason);
      setIsLocked(true);
      setPassword("");
      setUnlockError(null);
      if (typeof window !== "undefined") {
        persistLockState(window.sessionStorage, true);
      }
      if (emitAudit) {
        void recordIdleLockAuditAction({ clinicId, reason });
      }
    },
    [clinicId]
  );

  // Restore lock state from sessionStorage on mount (refresh CANNOT bypass lock!)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const now = Date.now();
    const persistedLocked = readPersistedLockState(window.sessionStorage);
    const persistedActivity = readPersistedLastActivity(
      window.sessionStorage,
      now
    );

    if (
      persistedLocked ||
      hasIdleTimeoutElapsed(persistedActivity, now, timeoutMs)
    ) {
      engageLock("idle_timeout", !persistedLocked);
    } else {
      lastActivityRef.current = now;
      persistLastActivity(window.sessionStorage, now);
    }
  }, [engageLock, timeoutMs]);

  // Lock body scroll while overlay is active
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (isLocked) {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = prevOverflow;
      };
    }
    return undefined;
  }, [isLocked]);

  // Track user activity & wall-clock elapsed time (resilient to laptop sleep / tab suspension)
  useEffect(() => {
    if (typeof window === "undefined") return;

    function handleActivity() {
      if (isLockedRef.current) return;
      const now = Date.now();
      if (now - lastThrottleRef.current < 2000) return;
      lastThrottleRef.current = now;
      lastActivityRef.current = now;
      persistLastActivity(window.sessionStorage, now);
    }

    function checkElapsed() {
      if (isLockedRef.current) return;
      const now = Date.now();
      if (hasIdleTimeoutElapsed(lastActivityRef.current, now, timeoutMs)) {
        engageLock("idle_timeout", true);
      }
    }

    function handleVisibilityOrFocus() {
      checkElapsed();
    }

    for (const evt of ACTIVITY_EVENTS) {
      window.addEventListener(evt, handleActivity, { passive: true });
    }
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("focus", handleVisibilityOrFocus);

    const intervalId = window.setInterval(checkElapsed, 5000);

    return () => {
      for (const evt of ACTIVITY_EVENTS) {
        window.removeEventListener(evt, handleActivity);
      }
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("focus", handleVisibilityOrFocus);
      window.clearInterval(intervalId);
    };
  }, [engageLock, timeoutMs]);

  async function handleUnlockSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setUnlockError(null);
    setIsUnlocking(true);
    try {
      const res = await unlockIdleSessionAction({
        clinicId,
        password,
      });
      if (!res.ok) {
        setUnlockError(res.messageAr);
        return;
      }

      const now = Date.now();
      isLockedRef.current = false;
      lastActivityRef.current = now;
      if (typeof window !== "undefined") {
        persistLockState(window.sessionStorage, false);
        persistLastActivity(window.sessionStorage, now);
      }
      setPassword("");
      setIsLocked(false);
    } catch {
      setUnlockError("تعذّر التحقق من كلمة المرور حالياً. يرجى المحاولة مجدداً.");
    } finally {
      setIsUnlocking(false);
    }
  }

  function handleFullSignoutSubmit() {
    if (typeof window !== "undefined") {
      persistLockState(window.sessionStorage, false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => engageLock("manual_lock", true)}
        title={`قفل الشاشة الآن (قفل تلقائي بعد ${effectiveMinutes} دقائق)`}
        aria-label="قفل الشاشة الآن"
        className={
          variant === "icon"
            ? "inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50"
            : variant === "sidebar"
              ? "flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
              : "inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
        }
      >
        <Lock className="h-4 w-4 text-slate-600" strokeWidth={1.75} />
        {variant !== "icon" && <span>قفل الشاشة</span>}
      </button>

      {isLocked && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="idle-lock-title"
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-md"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl sm:p-7">
            <div className="text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-teal-200 bg-teal-50 text-teal-700">
                <ShieldAlert className="h-6 w-6" strokeWidth={1.75} />
              </div>
              {clinicName && (
                <p className="mt-3 text-xs font-semibold text-teal-700">
                  {clinicName}
                </p>
              )}
              <h2
                id="idle-lock-title"
                className="mt-1.5 text-lg font-semibold text-slate-900"
              >
                تم قفل الشاشة لحماية البيانات
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                {lockReason === "manual_lock"
                  ? "أدخل كلمة مرور حسابك لاستئناف العمل."
                  : `أُقفلت الجلسة تلقائياً بعد ${effectiveMinutes} دقائق من عدم النشاط.`}
              </p>
              <p className="ltr-field mt-3 inline-block rounded-md border border-slate-200 bg-slate-50 px-3 py-1 font-mono text-xs font-medium text-slate-700">
                {userEmail}
              </p>
            </div>

            <form onSubmit={handleUnlockSubmit} className="mt-6 space-y-4">
              {unlockError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{unlockError}</span>
                </div>
              )}

              <div>
                <label
                  htmlFor="idle-unlock-password"
                  className="mb-1.5 block text-xs font-semibold text-slate-700"
                >
                  كلمة مرور الحساب
                </label>
                <input
                  id="idle-unlock-password"
                  type="password"
                  autoComplete="current-password"
                  autoFocus
                  required
                  dir="ltr"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-left text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={isUnlocking || password.length < 6}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-3 text-sm font-bold text-white transition hover:bg-teal-800 disabled:opacity-50"
              >
                {isUnlocking ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    جارٍ التحقق...
                  </>
                ) : (
                  <>
                    <Lock className="h-4 w-4" />
                    فك القفل واستئناف العمل
                  </>
                )}
              </button>
            </form>

            <form
              action="/auth/signout"
              method="post"
              onSubmit={handleFullSignoutSubmit}
              className="mt-3 border-t border-slate-100 pt-3"
            >
              <button
                type="submit"
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
              >
                <LogOut className="h-3.5 w-3.5" />
                تسجيل الخروج الكامل
              </button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
