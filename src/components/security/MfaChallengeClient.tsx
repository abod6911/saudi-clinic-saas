"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, KeyRound, Loader2, LogOut, ShieldCheck } from "lucide-react";
import { recordMfaAuditAction } from "@/app/security/actions";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

interface MfaChallengeClientProps {
  userEmail: string;
  nextPath: string;
}

export function MfaChallengeClient({
  userEmail,
  nextPath,
}: MfaChallengeClientProps) {
  const router = useRouter();
  const [factorId, setFactorId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [loadingFactors, setLoadingFactors] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    async function loadFactor() {
      try {
        const supabase = createSupabaseBrowserClient();
        const { data } = await supabase.auth.mfa.listFactors();
        const verified = (data?.totp ?? []).find(
          (f) => f.status === "verified"
        );
        if (mounted) {
          if (!verified) {
            router.replace(nextPath);
            return;
          }
          setFactorId(verified.id);
        }
      } catch {
        if (mounted) {
          setErrorMsg("تعذّر تحميل بيانات التحقق الثنائي.");
        }
      } finally {
        if (mounted) setLoadingFactors(false);
      }
    }
    void loadFactor();
    return () => {
      mounted = false;
    };
  }, [nextPath, router]);

  async function handleVerify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!factorId) return;

    const cleanCode = code.replace(/\s+/g, "");
    if (!/^\d{6}$/.test(cleanCode)) {
      setErrorMsg("يرجى إدخال رمز التحقق المكون من 6 أرقام.");
      return;
    }

    setErrorMsg(null);
    setSubmitting(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const challengeRes = await supabase.auth.mfa.challenge({ factorId });
      if (challengeRes.error || !challengeRes.data) {
        setErrorMsg("تعذّر إنشاء جلسة التحقق. يرجى المحاولة مجدداً.");
        return;
      }

      const verifyRes = await supabase.auth.mfa.verify({
        factorId,
        challengeId: challengeRes.data.id,
        code: cleanCode,
      });

      if (verifyRes.error) {
        setErrorMsg("الرمز غير صحيح أو منتهي الصلاحية. يرجى التحقق من تطبيق المصادقة.");
        return;
      }

      await recordMfaAuditAction({ action: "security.mfa_verified" });
      router.push(nextPath);
      router.refresh();
    } catch {
      setErrorMsg("حدث خطأ أثناء التحقق من الرمز.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-7 shadow-sm">
      <div className="text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-teal-700 text-white shadow-sm">
          <KeyRound className="h-7 w-7" />
        </div>
        <h1 className="mt-4 text-xl font-extrabold text-slate-900">
          التحقق الثنائي مطلوب (AAL2)
        </h1>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
          أدخل الرمز المكون من 6 أرقام من تطبيق المصادقة لإكمال الدخول الآمن إلى حسابك.
        </p>
        <p className="ltr-field mt-2 inline-block rounded-lg bg-slate-100 px-3 py-1 font-mono text-xs font-semibold text-slate-700">
          {userEmail}
        </p>
      </div>

      {loadingFactors ? (
        <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          جارٍ التحضير...
        </div>
      ) : (
        <form onSubmit={handleVerify} className="mt-6 space-y-4">
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div>
            <label
              htmlFor="mfa-challenge-code"
              className="mb-1.5 block text-xs font-semibold text-slate-700"
            >
              رمز المصادقة (6 أرقام)
            </label>
            <input
              id="mfa-challenge-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              maxLength={6}
              dir="ltr"
              required
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              placeholder="000000"
              className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-center font-mono text-xl tracking-[0.45em] text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={submitting || code.length !== 6 || !factorId}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-3 text-sm font-bold text-white transition hover:bg-teal-800 disabled:opacity-50"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                جارٍ التحقق...
              </>
            ) : (
              <>
                <ShieldCheck className="h-4 w-4" />
                تأكيد الدخول الآمن
              </>
            )}
          </button>
        </form>
      )}

      <form
        action="/auth/signout"
        method="post"
        className="mt-4 border-t border-slate-100 pt-4"
      >
        <button
          type="submit"
          className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
        >
          <LogOut className="h-3.5 w-3.5" />
          تسجيل الخروج
        </button>
      </form>
    </div>
  );
}
