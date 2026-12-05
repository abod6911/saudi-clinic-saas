"use client";

import { useState } from "react";
import {
  CheckCircle2,
  ExternalLink,
  HeartHandshake,
  ShieldCheck,
  Star,
} from "lucide-react";
import { RATING_LABELS_AR } from "@/lib/reviews/logic";
import type { PublicReviewContextPayload } from "@/types/database";

interface PublicReviewCardProps {
  token: string;
  context: PublicReviewContextPayload;
}

interface SubmitApiResponse {
  ok: boolean;
  routed_to?: "google_maps" | "internal_inbox";
  google_review_url?: string | null;
  message_ar: string;
}

export function PublicReviewCard({ token, context }: PublicReviewCardProps) {
  const [selectedRating, setSelectedRating] = useState<1 | 2 | 3 | 4 | 5 | null>(
    null
  );
  const [hoveredRating, setHoveredRating] = useState<number | null>(null);
  const [comment, setComment] = useState<string>("");
  const [contactPhone, setContactPhone] = useState<string>("");
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submittedResult, setSubmittedResult] =
    useState<SubmitApiResponse | null>(null);

  if (context.already_submitted && !submittedResult) {
    return (
      <div className="mx-auto max-w-md rounded-3xl border border-emerald-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
          <CheckCircle2 className="h-9 w-9" />
        </div>
        <h1 className="mt-4 text-xl font-extrabold text-slate-900">
          تم استلام تقييمك مسبقاً
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          شكراً لمشاركتك رأيك حول زيارتك في{" "}
          <strong className="text-slate-900">{context.clinic_name}</strong>.
        </p>
      </div>
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedRating) return;

    setErrorMsg(null);
    setIsSubmitting(true);
    try {
      const response = await fetch(
        `/api/public/review/${encodeURIComponent(token)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            rating: selectedRating,
            comment: comment.trim() || null,
            contactPhone: contactPhone.trim() || null,
          }),
        }
      );

      const data = (await response.json()) as SubmitApiResponse;
      if (!response.ok || !data.ok) {
        setErrorMsg(data.message_ar || "تعذّر حفظ التقييم حالياً.");
      } else {
        setSubmittedResult(data);
      }
    } catch {
      setErrorMsg("تعذّر الاتصال بالخادم. يرجى المحاولة مرة أخرى.");
    } finally {
      setIsSubmitting(false);
    }
  }

  if (submittedResult?.ok) {
    const isGoogleRouted =
      submittedResult.routed_to === "google_maps" &&
      Boolean(submittedResult.google_review_url);

    return (
      <div className="mx-auto max-w-md rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <div
          className={`mx-auto flex h-16 w-16 items-center justify-center rounded-2xl ${
            isGoogleRouted
              ? "bg-emerald-50 text-emerald-600"
              : "bg-teal-50 text-teal-700"
          }`}
        >
          {isGoogleRouted ? (
            <CheckCircle2 className="h-9 w-9" />
          ) : (
            <HeartHandshake className="h-9 w-9" />
          )}
        </div>

        <h1 className="mt-4 text-2xl font-extrabold text-slate-900">
          {isGoogleRouted
            ? "شكراً جزيلاً لتقييمك الرائع!"
            : "شكراً لصراحتك وملاحظتك"}
        </h1>

        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          {submittedResult.message_ar}
        </p>

        {isGoogleRouted && submittedResult.google_review_url && (
          <div className="mt-6">
            <a
              href={submittedResult.google_review_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-teal-700 px-6 py-4 text-base font-bold text-white shadow-sm transition hover:bg-teal-800"
            >
              <span>شاركنا تقييمك على خرائط جوجل (Google Maps)</span>
              <ExternalLink className="h-5 w-5" />
            </a>
          </div>
        )}
      </div>
    );
  }

  const activeStar = hoveredRating ?? selectedRating ?? 0;
  const isNegativeSelection = selectedRating !== null && selectedRating <= 3;

  return (
    <div className="mx-auto max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
      <div className="text-center">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-3 py-1 text-xs font-bold text-teal-800 ring-1 ring-teal-200">
          <ShieldCheck className="h-3.5 w-3.5" />
          {context.clinic_name}
        </span>

        <h1 className="mt-4 text-2xl font-extrabold text-slate-900">
          {context.welcome_message_ar}
        </h1>

        {context.doctor_name && (
          <p className="mt-1.5 text-sm font-medium text-slate-600">
            زيارتك مع د. {context.doctor_name}
          </p>
        )}
      </div>

      <form onSubmit={handleSubmit} className="mt-7 space-y-6">
        {/* Interactive 1-5 Star Picker */}
        <div className="text-center">
          <div
            className="flex items-center justify-center gap-2"
            role="radiogroup"
            aria-label="التقييم بالنجوم من 1 إلى 5"
          >
            {([1, 2, 3, 4, 5] as const).map((starValue) => {
              const filled = starValue <= activeStar;
              return (
                <button
                  key={starValue}
                  type="button"
                  role="radio"
                  aria-checked={selectedRating === starValue}
                  aria-label={`${starValue} نجوم — ${RATING_LABELS_AR[starValue]}`}
                  onMouseEnter={() => setHoveredRating(starValue)}
                  onMouseLeave={() => setHoveredRating(null)}
                  onClick={() => setSelectedRating(starValue)}
                  className="rounded-2xl p-2 transition hover:scale-110 focus:outline-none focus:ring-2 focus:ring-teal-500"
                >
                  <Star
                    className={`h-10 w-10 transition sm:h-11 sm:w-11 ${
                      filled
                        ? "fill-amber-400 text-amber-500"
                        : "text-slate-300"
                    }`}
                  />
                </button>
              );
            })}
          </div>

          <p className="mt-2 h-5 text-sm font-bold text-slate-700">
            {selectedRating ? RATING_LABELS_AR[selectedRating] : "اختر عدد النجوم"}
          </p>
        </div>

        {/* Empathetic internal complaint fields for 1-3 stars */}
        {isNegativeSelection && (
          <div className="space-y-4 rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
            <p className="text-xs leading-relaxed font-semibold text-amber-900">
              نعتذر إن لم تكن تجربتك بالمستوى المأمول. ملاحظتك تصل مباشرة وبسرية تامة إلى مدير العيادة لمعالجتها فوراً.
            </p>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                أخبرنا بما حدث وكيف يمكننا تحسين خدمتك
              </label>
              <textarea
                rows={4}
                maxLength={1500}
                placeholder="اكتب ملاحظتك هنا..."
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                رقم الجوال للتواصل معك (اختياري)
              </label>
              <input
                type="tel"
                placeholder="05XXXXXXXX"
                maxLength={30}
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                className="ltr-field w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>
        )}

        {errorMsg && (
          <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-center text-xs font-semibold text-rose-700">
            {errorMsg}
          </p>
        )}

        <button
          type="submit"
          disabled={!selectedRating || isSubmitting}
          className="w-full rounded-2xl bg-teal-700 px-6 py-3.5 text-base font-bold text-white transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {isSubmitting
            ? "جارٍ إرسال التقييم..."
            : isNegativeSelection
              ? "إرسال الملاحظة لمدير العيادة"
              : "إرسال التقييم"}
        </button>
      </form>
    </div>
  );
}
