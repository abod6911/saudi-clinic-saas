"use client";

import { useState } from "react";
import { CheckCircle2, Loader2, ShieldAlert, Terminal } from "lucide-react";

interface ModuleApiProbeButtonProps {
  clinicSlug: string;
  moduleKey: string;
}

interface ProbeState {
  status: number;
  body: Record<string, unknown>;
}

export function ModuleApiProbeButton({
  clinicSlug,
  moduleKey,
}: ModuleApiProbeButtonProps) {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ProbeState | null>(null);

  async function runProbe() {
    setLoading(true);
    try {
      const response = await fetch(
        `/api/clinics/${encodeURIComponent(clinicSlug)}/modules/${encodeURIComponent(moduleKey)}/status`,
        { method: "GET", cache: "no-store" }
      );
      const json = (await response.json()) as Record<string, unknown>;
      setResult({ status: response.status, body: json });
    } catch {
      setResult({
        status: 500,
        body: { error: "NETWORK_ERROR", message: "تعذّر الاتصال بالخادم." },
      });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
          <Terminal className="h-4 w-4 text-teal-700" />
          <span>التحقق الحي من بوابة الطبقة الثالثة (Layer 3 API Guard)</span>
        </div>
        <button
          type="button"
          onClick={runProbe}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60"
        >
          {loading ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              جارٍ الفحص...
            </>
          ) : (
            "اختبار استجابة API"
          )}
        </button>
      </div>

      {result && (
        <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3">
          <div className="mb-2 flex items-center gap-2 text-xs font-bold">
            {result.status === 200 ? (
              <>
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                <span className="ltr-field text-emerald-700">
                  HTTP {result.status} OK
                </span>
              </>
            ) : (
              <>
                <ShieldAlert className="h-4 w-4 text-rose-600" />
                <span className="ltr-field text-rose-700">
                  HTTP {result.status} DENIED
                </span>
              </>
            )}
          </div>
          <pre className="ltr-field overflow-x-auto rounded bg-slate-950 p-3 font-mono text-[11px] text-slate-100">
            {JSON.stringify(result.body, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}
