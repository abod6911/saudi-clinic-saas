"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import {
  recordMfaAuditAction,
  updateClinicSecurityPolicyAction,
} from "@/app/security/actions";
import { LocalQrCanvas } from "@/components/queue/LocalQrCanvas";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

interface MfaSettingsClientProps {
  userEmail: string;
  requiredEnrollment: boolean;
  nextPath: string;
  ownedClinic?: {
    id: string;
    name: string;
    idleTimeoutMinutes: number;
    requireOwnerMfa: boolean;
  } | null;
}

interface TotpFactorSummary {
  id: string;
  friendly_name?: string;
  status: string;
  created_at?: string;
}

interface PendingEnrollment {
  factorId: string;
  secret: string;
  uri: string;
}

export function MfaSettingsClient({
  userEmail,
  requiredEnrollment,
  nextPath,
  ownedClinic = null,
}: MfaSettingsClientProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [currentLevel, setCurrentLevel] = useState<string | null>(null);
  const [verifiedFactors, setVerifiedFactors] = useState<TotpFactorSummary[]>(
    []
  );
  const [pendingEnrollment, setPendingEnrollment] =
    useState<PendingEnrollment | null>(null);
  const [verifyCode, setVerifyCode] = useState("");
  const [removeCode, setRemoveCode] = useState("");
  const [removingFactorId, setRemovingFactorId] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Optional clinic security policy editor for clinic owners
  const [idleMinutes, setIdleMinutes] = useState<number>(
    ownedClinic?.idleTimeoutMinutes ?? 10
  );
  const [requireOwnerMfa, setRequireOwnerMfa] = useState<boolean>(
    ownedClinic?.requireOwnerMfa ?? false
  );
  const [savingPolicy, setSavingPolicy] = useState(false);

  const loadMfaState = useCallback(async () => {
    setLoading(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const [factorsRes, aalRes] = await Promise.all([
        supabase.auth.mfa.listFactors(),
        supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
      ]);

      const totpList = (factorsRes.data?.totp ?? []) as TotpFactorSummary[];
      setVerifiedFactors(totpList.filter((f) => f.status === "verified"));
      setCurrentLevel(aalRes.data?.currentLevel ?? "aal1");
    } catch {
      setFeedback({
        type: "error",
        text: "تعذّر تحميل حالة المصادقة الثنائية.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMfaState();
  }, [loadMfaState]);

  async function handleStartEnrollment() {
    setFeedback(null);
    setBusy(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: "Authenticator App",
      });

      if (error || !data) {
        setFeedback({
          type: "error",
          text: `تعذّر بدء تفعيل 2FA: ${error?.message ?? "خطأ غير معروف"}`,
        });
        return;
      }

      setPendingEnrollment({
        factorId: data.id,
        secret: data.totp.secret,
        uri: data.totp.uri,
      });
      setVerifyCode("");
    } catch {
      setFeedback({
        type: "error",
        text: "حدث خطأ أثناء الاتصال بخدمة المصادقة.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyEnrollment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pendingEnrollment) return;

    const cleanCode = verifyCode.replace(/\s+/g, "");
    if (!/^\d{6}$/.test(cleanCode)) {
      setFeedback({
        type: "error",
        text: "يرجى إدخال رمز التحقق المكوّن من 6 أرقام.",
      });
      return;
    }

    setFeedback(null);
    setBusy(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const challengeRes = await supabase.auth.mfa.challenge({
        factorId: pendingEnrollment.factorId,
      });
      if (challengeRes.error || !challengeRes.data) {
        setFeedback({
          type: "error",
          text: `تعذّر إنشاء تحدي التحقق: ${challengeRes.error?.message ?? ""}`,
        });
        return;
      }

      const verifyRes = await supabase.auth.mfa.verify({
        factorId: pendingEnrollment.factorId,
        challengeId: challengeRes.data.id,
        code: cleanCode,
      });

      if (verifyRes.error) {
        setFeedback({
          type: "error",
          text: "الرمز غير صحيح أو منتهي الصلاحية. يرجى المحاولة مرة أخرى.",
        });
        return;
      }

      await recordMfaAuditAction({ action: "security.mfa_enrolled" });
      setPendingEnrollment(null);
      setVerifyCode("");
      setFeedback({
        type: "success",
        text: "تم تفعيل المصادقة الثنائية (2FA - AAL2) لحسابك بنجاح!",
      });
      await loadMfaState();
      if (requiredEnrollment) {
        router.push(nextPath);
        router.refresh();
      }
    } catch {
      setFeedback({
        type: "error",
        text: "تعذّر إكمال التحقق من الرمز.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleUnenroll(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!removingFactorId) return;

    const cleanCode = removeCode.replace(/\s+/g, "");
    if (!/^\d{6}$/.test(cleanCode)) {
      setFeedback({
        type: "error",
        text: "يرجى إدخال رمز التحقق الحالي (6 أرقام) لتأكيد إزالة المصادقة الثنائية.",
      });
      return;
    }

    setFeedback(null);
    setBusy(true);
    try {
      const supabase = createSupabaseBrowserClient();
      // Verify live TOTP code before unenrolling for defense-in-depth
      const challengeRes = await supabase.auth.mfa.challenge({
        factorId: removingFactorId,
      });
      if (challengeRes.error || !challengeRes.data) {
        setFeedback({
          type: "error",
          text: "تعذّر التحقق من العامل النشط قبل الإزالة.",
        });
        return;
      }
      const verifyRes = await supabase.auth.mfa.verify({
        factorId: removingFactorId,
        challengeId: challengeRes.data.id,
        code: cleanCode,
      });
      if (verifyRes.error) {
        setFeedback({
          type: "error",
          text: "رمز التحقق غير صحيح. لم تتم إزالة المصادقة الثنائية.",
        });
        return;
      }

      const unenrollRes = await supabase.auth.mfa.unenroll({
        factorId: removingFactorId,
      });
      if (unenrollRes.error) {
        setFeedback({
          type: "error",
          text: `تعذّر إلغاء التفعيل: ${unenrollRes.error.message}`,
        });
        return;
      }

      await recordMfaAuditAction({ action: "security.mfa_unenrolled" });
      setRemovingFactorId(null);
      setRemoveCode("");
      setFeedback({
        type: "success",
        text: "تم إلغاء تفعيل عامل المصادقة الثنائية وتوثيق الإجراء في سجل التدقيق.",
      });
      await loadMfaState();
    } catch {
      setFeedback({ type: "error", text: "تعذّر إلغاء تفعيل 2FA." });
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveClinicPolicy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ownedClinic) return;
    setFeedback(null);
    setSavingPolicy(true);
    try {
      const res = await updateClinicSecurityPolicyAction({
        clinicId: ownedClinic.id,
        idleTimeoutMinutes: idleMinutes,
        requireOwnerMfa,
      });
      setFeedback({
        type: res.ok ? "success" : "error",
        text: res.messageAr,
      });
    } finally {
      setSavingPolicy(false);
    }
  }

  async function handleCopySecret(secret: string) {
    try {
      await navigator.clipboard.writeText(secret);
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 2000);
    } catch {
      setFeedback({ type: "error", text: "تعذّر نسخ المفتاح السري." });
    }
  }

  const isMfaActive = verifiedFactors.length > 0;
  const isAal2 = currentLevel === "aal2";

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">
            إعدادات الأمان والمصادقة الثنائية (2FA / TOTP)
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            حساب المستخدم:{" "}
            <span className="ltr-field font-mono font-semibold text-slate-800">
              {userEmail}
            </span>
          </p>
        </div>

        <Link
          href={nextPath}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
        >
          <ArrowRight className="h-4 w-4" />
          العودة إلى لوحة العمل
        </Link>
      </div>

      {requiredEnrollment && !isMfaActive && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <div>
            <p className="font-bold">
              تفعيل المصادقة الثنائية (2FA) مطلوب لمتابعة الدخول
            </p>
            <p className="mt-0.5 text-xs leading-relaxed">
              تفرض سياسة الأمان الحالية تفعيل المصادقة الثنائية لحسابات مدير المنصة ومالكي العيادات قبل الوصول للبيانات الحساسة.
            </p>
          </div>
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-medium ${
            feedback.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          {feedback.type === "success" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* TOTP Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-50 text-teal-700 ring-1 ring-teal-200">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                تطبيق المصادقة (Google Authenticator / Apple Passwords)
              </h2>
              <p className="text-xs text-slate-500">
                حماية الحساب برمز مؤقت متجدد كل 30 ثانية (TOTP RFC 6238).
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ring-1 ${
              isMfaActive && isAal2
                ? "bg-emerald-50 text-emerald-800 ring-emerald-200"
                : isMfaActive
                  ? "bg-amber-50 text-amber-800 ring-amber-200"
                  : "bg-slate-100 text-slate-700 ring-slate-200"
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            {isMfaActive && isAal2
              ? "مفعّل - AAL2"
              : isMfaActive
                ? "مفعّل - يلزم تحقق AAL2"
                : "غير مفعّل - AAL1"}
          </span>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            جارٍ تحميل حالة المصادقة الثنائية...
          </div>
        ) : (
          <div className="mt-5 space-y-5">
            {/* Active Factors */}
            {verifiedFactors.length > 0 && (
              <div className="space-y-3">
                {verifiedFactors.map((factor) => (
                  <div
                    key={factor.id}
                    className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-bold text-slate-900">
                          {factor.friendly_name || "تطبيق المصادقة TOTP"}
                        </p>
                        <p className="text-xs text-emerald-800">
                          مفعّل وموثّق — يحمي جميع جلسات تسجيل الدخول.
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setRemovingFactorId(
                            removingFactorId === factor.id ? null : factor.id
                          );
                          setRemoveCode("");
                        }}
                        className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        إلغاء التفعيل
                      </button>
                    </div>

                    {removingFactorId === factor.id && (
                      <form
                        onSubmit={handleUnenroll}
                        className="mt-4 flex flex-wrap items-end gap-2 border-t border-emerald-200/70 pt-3"
                      >
                        <div className="flex-1">
                          <label className="mb-1 block text-xs font-semibold text-slate-700">
                            أدخل رمز التحقق الحالي (6 أرقام) لتأكيد الإلغاء:
                          </label>
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            dir="ltr"
                            required
                            value={removeCode}
                            onChange={(e) =>
                              setRemoveCode(e.target.value.replace(/\D/g, ""))
                            }
                            placeholder="123456"
                            className="w-44 rounded-xl border border-slate-300 bg-white px-3 py-2 text-center font-mono text-sm tracking-widest text-slate-900 focus:border-rose-500 focus:outline-none"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={busy || removeCode.length !== 6}
                          className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
                        >
                          تأكيد الإلغاء
                        </button>
                      </form>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Start Enrollment */}
            {!isMfaActive && !pendingEnrollment && (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center">
                <p className="text-sm font-semibold text-slate-800">
                  المصادقة الثنائية غير مفعّلة حالياً على هذا الحساب.
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  اضغط الزر أدناه لتوليد رمز QR محلي وربطه بتطبيق المصادقة على جوالك.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleStartEnrollment()}
                  className="mt-4 inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-teal-800 disabled:opacity-50"
                >
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <KeyRound className="h-4 w-4" />
                  )}
                  بدء تفعيل التحقق الثنائي (2FA)
                </button>
              </div>
            )}

            {/* Pending Enrollment QR + Verify */}
            {pendingEnrollment && (
              <div className="space-y-5 rounded-2xl border border-teal-200 bg-teal-50/40 p-5">
                <div className="grid grid-cols-1 items-center gap-6 sm:grid-cols-2">
                  <div className="flex flex-col items-center rounded-2xl border border-slate-200 bg-white p-4">
                    <LocalQrCanvas value={pendingEnrollment.uri} size={196} />
                    <p className="mt-2 text-[11px] font-semibold text-slate-500">
                      امسح الرمز عبر Google Authenticator أو Apple Passwords
                    </p>
                  </div>

                  <div className="space-y-4">
                    <div>
                      <p className="text-xs font-bold text-slate-700">
                        أو أدخل المفتاح السري يدوياً:
                      </p>
                      <div className="mt-1.5 flex items-center gap-2">
                        <code className="ltr-field flex-1 overflow-x-auto rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-800">
                          {pendingEnrollment.secret}
                        </code>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopySecret(pendingEnrollment.secret)
                          }
                          className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          {copiedSecret ? (
                            <Check className="h-4 w-4 text-emerald-600" />
                          ) : (
                            <Copy className="h-4 w-4" />
                          )}
                          نسخ
                        </button>
                      </div>
                    </div>

                    <form onSubmit={handleVerifyEnrollment} className="space-y-3">
                      <div>
                        <label
                          htmlFor="totp-enroll-code"
                          className="mb-1 block text-xs font-bold text-slate-700"
                        >
                          أدخل الرمز المكون من 6 أرقام لتأكيد التفعيل:
                        </label>
                        <input
                          id="totp-enroll-code"
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          dir="ltr"
                          required
                          value={verifyCode}
                          onChange={(e) =>
                            setVerifyCode(e.target.value.replace(/\D/g, ""))
                          }
                          placeholder="000000"
                          className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-center font-mono text-lg tracking-[0.4em] text-slate-900 focus:border-teal-600 focus:outline-none"
                        />
                      </div>

                      <div className="flex gap-2">
                        <button
                          type="submit"
                          disabled={busy || verifyCode.length !== 6}
                          className="flex-1 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-teal-800 disabled:opacity-50"
                        >
                          {busy ? "جارٍ التفعيل..." : "تأكيد وتفعيل 2FA"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingEnrollment(null)}
                          className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                        >
                          إلغاء
                        </button>
                      </div>
                    </form>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Optional Clinic Idle Timeout Policy (Owner-Only) */}
      {ownedClinic && (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="text-base font-bold text-slate-900">
            سياسة قفل الشاشة التلقائي لعيادة &quot;{ownedClinic.name}&quot;
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            يُطبَّق القفل التلقائي على جميع أجهزة الاستقبال والأطباء عند الخمول لحماية بيانات المرضى (الافتراضي: 10 دقائق).
          </p>

          <form
            onSubmit={handleSaveClinicPolicy}
            className="mt-4 flex flex-wrap items-end gap-4"
          >
            <div>
              <label
                htmlFor="idle-minutes"
                className="mb-1 block text-xs font-semibold text-slate-700"
              >
                مدة الخمول قبل القفل (5 – 30 دقيقة)
              </label>
              <input
                id="idle-minutes"
                type="number"
                min={5}
                max={30}
                dir="ltr"
                value={idleMinutes}
                onChange={(e) =>
                  setIdleMinutes(
                    Math.min(30, Math.max(5, Number(e.target.value) || 10))
                  )
                }
                className="w-32 rounded-xl border border-slate-300 px-3 py-2 text-center font-mono text-sm font-semibold text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <label className="inline-flex items-center gap-2 pb-2 text-xs font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={requireOwnerMfa}
                onChange={(e) => setRequireOwnerMfa(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-700"
              />
              توصية بإلزام التحقق الثنائي لمالك العيادة
            </label>

            <button
              type="submit"
              disabled={savingPolicy}
              className="rounded-xl bg-slate-900 px-5 py-2.5 text-xs font-bold text-white transition hover:bg-slate-800 disabled:opacity-50"
            >
              {savingPolicy ? "جارٍ الحفظ..." : "حفظ السياسة"}
            </button>
          </form>
        </section>
      )}
    </div>
  );
}
