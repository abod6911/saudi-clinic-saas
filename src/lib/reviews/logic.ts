import type {
  ComplaintResolutionStatus,
  ReviewRouteDestination,
  ReviewSource,
} from "@/types/database";

export interface ReviewRoutingDecision {
  readonly routedTo: ReviewRouteDestination;
  readonly googleReviewUrl: string | null;
  readonly resolutionStatus: ComplaintResolutionStatus;
}

export interface ReviewMetricsSummary {
  readonly totalResponses: number;
  readonly averageRating: number;
  readonly positiveCount: number;
  readonly positiveSharePercent: number;
  readonly googleMapsCount: number;
  readonly googleMapsSharePercent: number;
  readonly openComplaintsCount: number;
  readonly resolvedComplaintsCount: number;
}

export const RATING_LABELS_AR: Readonly<Record<1 | 2 | 3 | 4 | 5, string>> = {
  1: "سيئة جداً",
  2: "دون التوقعات",
  3: "متوسطة",
  4: "جيدة جداً",
  5: "ممتازة",
};

export const COMPLAINT_STATUS_META: Readonly<
  Record<ComplaintResolutionStatus, { labelAr: string; badgeClass: string }>
> = {
  not_required: {
    labelAr: "تقييم إيجابي",
    badgeClass: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  },
  open: {
    labelAr: "شكوى مفتوحة",
    badgeClass: "bg-rose-50 text-rose-800 ring-rose-200",
  },
  in_progress: {
    labelAr: "قيد المعالجة",
    badgeClass: "bg-amber-50 text-amber-800 ring-amber-200",
  },
  resolved: {
    labelAr: "تمت المعالجة",
    badgeClass: "bg-teal-50 text-teal-800 ring-teal-200",
  },
};

export const REVIEW_SOURCE_LABELS_AR: Readonly<Record<ReviewSource, string>> = {
  post_invoice_whatsapp: "واتساب بعد الفاتورة",
  manual_whatsapp: "واتساب يدوي",
  nfc_qr_stand: "ستاند الاستقبال NFC / QR",
};

/**
 * Strictly validates that a clinic's external Google Review URL uses HTTPS
 * with a valid public hostname (rejects `javascript:`, `data:`, `http:`, etc.).
 */
export function isValidGoogleReviewUrl(
  url: string | null | undefined
): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 500 || /\s/.test(trimmed)) {
    return false;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return false;
    if (!parsed.hostname || !parsed.hostname.includes(".")) return false;
    if (parsed.username || parsed.password) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Evaluates smart review routing:
 * - Rating >= positiveThreshold AND valid HTTPS Google Review URL => route to `google_maps`
 * - Otherwise => route to `internal_inbox` with `googleReviewUrl: null` and `open` complaint status
 */
export function evaluateReviewRoute(
  rating: number,
  positiveThreshold: number,
  googleReviewUrl: string | null | undefined
): ReviewRoutingDecision {
  const normalizedRating = Math.trunc(rating);
  if (normalizedRating < 1 || normalizedRating > 5) {
    throw new Error("Rating must be an integer between 1 and 5");
  }
  const normalizedThreshold =
    positiveThreshold === 5 ? 5 : 4;

  if (
    normalizedRating >= normalizedThreshold &&
    isValidGoogleReviewUrl(googleReviewUrl)
  ) {
    return {
      routedTo: "google_maps",
      googleReviewUrl: googleReviewUrl!.trim(),
      resolutionStatus: "not_required",
    };
  }

  return {
    routedTo: "internal_inbox",
    googleReviewUrl: null,
    resolutionStatus: "open",
  };
}

export function computeReviewMetrics(
  responses: ReadonlyArray<{
    rating: number;
    routed_to: string;
    resolution_status: string;
  }>
): ReviewMetricsSummary {
  const totalResponses = responses.length;
  if (totalResponses === 0) {
    return {
      totalResponses: 0,
      averageRating: 0,
      positiveCount: 0,
      positiveSharePercent: 0,
      googleMapsCount: 0,
      googleMapsSharePercent: 0,
      openComplaintsCount: 0,
      resolvedComplaintsCount: 0,
    };
  }

  let ratingSum = 0;
  let positiveCount = 0;
  let googleMapsCount = 0;
  let openComplaintsCount = 0;
  let resolvedComplaintsCount = 0;

  for (const row of responses) {
    ratingSum += row.rating;
    if (row.rating >= 4) {
      positiveCount += 1;
    }
    if (row.routed_to === "google_maps") {
      googleMapsCount += 1;
    } else if (row.routed_to === "internal_inbox") {
      if (
        row.resolution_status === "open" ||
        row.resolution_status === "in_progress"
      ) {
        openComplaintsCount += 1;
      } else if (row.resolution_status === "resolved") {
        resolvedComplaintsCount += 1;
      }
    }
  }

  return {
    totalResponses,
    averageRating: Math.round((ratingSum / totalResponses) * 10) / 10,
    positiveCount,
    positiveSharePercent: Math.round((positiveCount / totalResponses) * 100),
    googleMapsCount,
    googleMapsSharePercent: Math.round(
      (googleMapsCount / totalResponses) * 100
    ),
    openComplaintsCount,
    resolvedComplaintsCount,
  };
}

export function buildPublicReviewUrl(token: string, baseUrl?: string): string {
  const raw =
    baseUrl?.trim() ||
    (typeof window !== "undefined" ? window.location.origin : "") ||
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    "http://localhost:3000";
  return `${raw.replace(/\/+$/, "")}/review/${encodeURIComponent(token)}`;
}
