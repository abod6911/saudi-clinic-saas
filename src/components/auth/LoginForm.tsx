"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Loader2, Lock, Mail, ShieldCheck } from "lucide-react";
import { signInWithPasswordAction } from "@/app/login/actions";
import { loginSchema } from "@/lib/validation/schemas";

interface LoginFormProps {
  nextPath: string;
}

export function LoginForm({ nextPath }: LoginFormProps) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{
    email?: string;
    password?: string;
  }>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(null);
    setFieldErrors({});

    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      const flattened = parsed.error.flatten().fieldErrors;
      setFieldErrors({
        email: flattened.email?.[0],
        password: flattened.password?.[0],
      });
      return;
    }

    setIsLoading(true);
    try {
      const result = await signInWithPasswordAction({
        email: parsed.data.email,
        password: parsed.data.password,
      });

      if (!result.ok) {
        if (result.fieldErrors) {
          setFieldErrors({
            email: result.fieldErrors.email?.[0],
            password: result.fieldErrors.password?.[0],
          });
        }
        if (result.messageAr) {
          setSubmitError(result.messageAr);
        }
        return;
      }

      const safeNext =
        nextPath.startsWith("/") && !nextPath.startsWith("//") ? nextPath : "/";

      if (result.requiresMfa) {
        router.push(`/login/mfa?next=${encodeURIComponent(safeNext)}`);
        router.refresh();
        return;
      }

      router.push(safeNext);
      router.refresh();
    } catch {
      setSubmitError("حدث خطأ غير متوقع أثناء الاتصال بالخادم.");
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5" noValidate>
      {submitError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{submitError}</span>
        </div>
      )}

      <div>
        <label
          htmlFor="email"
          className="mb-1.5 block text-sm font-semibold text-slate-800"
        >
          البريد الإلكتروني
        </label>
        <div className="relative">
          <Mail className="pointer-events-none absolute top-1/2 start-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            dir="ltr"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="doctor@clinic.sa"
            className="w-full rounded-xl border border-slate-300 bg-white py-2.5 ps-10 pe-4 text-left text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20 focus:outline-none"
          />
        </div>
        {fieldErrors.email && (
          <p className="mt-1.5 text-xs font-medium text-rose-600">
            {fieldErrors.email}
          </p>
        )}
      </div>

      <div>
        <label
          htmlFor="password"
          className="mb-1.5 block text-sm font-semibold text-slate-800"
        >
          كلمة المرور
        </label>
        <div className="relative">
          <Lock className="pointer-events-none absolute top-1/2 start-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            dir="ltr"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            className="w-full rounded-xl border border-slate-300 bg-white py-2.5 ps-10 pe-4 text-left text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20 focus:outline-none"
          />
        </div>
        {fieldErrors.password && (
          <p className="mt-1.5 text-xs font-medium text-rose-600">
            {fieldErrors.password}
          </p>
        )}
      </div>

      <button
        type="submit"
        disabled={isLoading}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {isLoading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            جارٍ التحقق من الجلسة...
          </>
        ) : (
          <>
            <ShieldCheck className="h-4 w-4" />
            تسجيل الدخول الآمن
          </>
        )}
      </button>
    </form>
  );
}
