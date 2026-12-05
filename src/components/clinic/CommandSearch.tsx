"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CalendarPlus, Loader2, Search, User, X } from "lucide-react";

interface PatientSearchHit {
  id: string;
  full_name: string;
  phone: string;
  phone_last4: string;
  national_id: string | null;
  gender: "male" | "female";
}

interface CommandSearchProps {
  clinicSlug: string;
  querySuffix: string;
  canQuickBook: boolean;
}

export function CommandSearch({
  clinicSlug,
  querySuffix,
  canQuickBook,
}: CommandSearchProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PatientSearchHit[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Keyboard shortcut: Ctrl+K / Cmd+K
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
        setIsOpen(true);
      } else if (e.key === "Escape") {
        setIsOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Close on outside click
  useEffect(() => {
    function onPointerDown(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  // Debounced search
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setErrorMsg(null);
      setIsLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setIsLoading(true);
      setErrorMsg(null);
      try {
        const res = await fetch(
          `/api/clinics/${encodeURIComponent(clinicSlug)}/patients/search?q=${encodeURIComponent(trimmed)}&limit=10`,
          { signal: controller.signal, cache: "no-store" }
        );
        const data = (await res.json()) as {
          patients?: PatientSearchHit[];
          message?: string;
        };
        if (!res.ok) {
          setResults([]);
          setErrorMsg(data.message ?? "تعذّر البحث.");
        } else {
          setResults(data.patients ?? []);
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setErrorMsg("تعذّر الاتصال بخدمة البحث.");
        }
      } finally {
        setIsLoading(false);
      }
    }, 220);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [clinicSlug, query]);

  function buildHref(path: string, extraParam: string): string {
    if (!querySuffix) {
      return `${path}?${extraParam}`;
    }
    return `${path}${querySuffix}&${extraParam}`;
  }

  return (
    <div ref={containerRef} className="relative w-full max-w-xl">
      <div className="relative flex items-center">
        <Search className="pointer-events-none absolute start-3.5 h-4 w-4 text-slate-400" />
        <input
          ref={inputRef}
          type="search"
          value={query}
          onFocus={() => setIsOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setIsOpen(true);
          }}
          placeholder="بحث فوري عن مريض (آخر 4 أرقام، الهوية، أو الاسم)..."
          aria-label="بحث فوري عن مريض"
          className="w-full rounded-xl border border-slate-200 bg-white py-2.5 ps-10 pe-16 text-sm text-slate-900 shadow-xs placeholder:text-slate-400 focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20 focus:outline-none"
        />
        <div className="absolute end-2.5 flex items-center gap-1.5">
          {isLoading ? (
            <Loader2 className="h-4 w-4 animate-spin text-teal-700" />
          ) : query.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setResults([]);
                inputRef.current?.focus();
              }}
              aria-label="مسح البحث"
              className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <kbd className="ltr-field hidden rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-500 sm:inline-block">
              Ctrl+K
            </kbd>
          )}
        </div>
      </div>

      {isOpen && query.trim().length >= 2 && (
        <div className="absolute inset-x-0 top-full z-30 mt-2 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lg">
          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-2 text-[11px] font-semibold text-slate-500">
            <span>نتائج البحث الفوري (بحد أقصى 10 مرضى)</span>
            <span>{results.length} نتيجة</span>
          </div>

          {errorMsg ? (
            <p className="p-4 text-center text-xs text-rose-600">{errorMsg}</p>
          ) : results.length === 0 && !isLoading ? (
            <div className="p-5 text-center">
              <p className="text-xs font-medium text-slate-600">
                لم يتم العثور على مريض مطابق لعبارة «{query.trim()}».
              </p>
              <Link
                href={`/clinic/${clinicSlug}/patients${querySuffix}`}
                onClick={() => setIsOpen(false)}
                className="mt-2 inline-block text-xs font-semibold text-teal-700 hover:underline"
              >
                فتح سجل المرضى لإضافة مريض جديد
              </Link>
            </div>
          ) : (
            <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
              {results.map((patient) => (
                <li
                  key={patient.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-slate-900">
                      {patient.full_name}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="ltr-field font-mono">
                        {patient.phone}
                      </span>
                      {patient.national_id && (
                        <>
                          <span>•</span>
                          <span className="ltr-field font-mono">
                            هوية: {patient.national_id}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <Link
                      href={buildHref(
                        `/clinic/${clinicSlug}/patients`,
                        `highlight=${patient.id}`
                      )}
                      onClick={() => setIsOpen(false)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
                    >
                      <User className="h-3.5 w-3.5" />
                      عرض الملف
                    </Link>

                    {canQuickBook && (
                      <Link
                        href={buildHref(
                          `/clinic/${clinicSlug}/modules/appointments_whatsapp`,
                          `bookPatientId=${patient.id}`
                        )}
                        onClick={() => setIsOpen(false)}
                        className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-teal-800"
                      >
                        <CalendarPlus className="h-3.5 w-3.5" />
                        حجز سريع
                      </Link>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
