export const MAX_PATIENT_SEARCH_RESULTS = 10;
export const MIN_PATIENT_SEARCH_LENGTH = 2;
export const MAX_PATIENT_SEARCH_LENGTH = 64;

export interface SanitizedSearchQuery {
  readonly ok: boolean;
  readonly query: string;
  readonly digitsOnly: string;
  readonly reason?: "empty" | "too_short";
}

/**
 * Sanitizes command-bar search input for safe PostgREST `.or(...)` ilike matching:
 * - Strips PostgREST filter syntax characters (commas, parens, wildcards, quotes, backslashes)
 * - Rejects empty or <2 char queries to prevent full-table roster enumeration
 */
export function sanitizePatientSearchQuery(raw: string): SanitizedSearchQuery {
  const cleaned = raw
    .replace(/[,()%*\\'"`;]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_PATIENT_SEARCH_LENGTH);

  if (cleaned.length === 0) {
    return { ok: false, query: "", digitsOnly: "", reason: "empty" };
  }

  if (cleaned.length < MIN_PATIENT_SEARCH_LENGTH) {
    return {
      ok: false,
      query: cleaned,
      digitsOnly: cleaned.replace(/\D/g, ""),
      reason: "too_short",
    };
  }

  return {
    ok: true,
    query: cleaned,
    digitsOnly: cleaned.replace(/\D/g, ""),
  };
}

/**
 * Strictly caps patient search results to MAX_PATIENT_SEARCH_RESULTS (10)
 * regardless of requested limit to prevent roster scraping.
 */
export function clampPatientSearchLimit(requestedLimit?: number): number {
  if (
    typeof requestedLimit !== "number" ||
    !Number.isFinite(requestedLimit) ||
    requestedLimit <= 0
  ) {
    return MAX_PATIENT_SEARCH_RESULTS;
  }
  return Math.min(Math.trunc(requestedLimit), MAX_PATIENT_SEARCH_RESULTS);
}
