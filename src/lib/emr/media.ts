import crypto from "node:crypto";
import type { EmrAllowedMimeType } from "@/types/database";

export const EMR_MEDIA_BUCKET = "clinic-emr-media";
export const SIGNED_URL_TTL_SECONDS = 120; // Strict 2-minute expiration
export const EMR_MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

export const EMR_ALLOWED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
] as const satisfies readonly EmrAllowedMimeType[];

const MIME_TO_EXT: Readonly<Record<EmrAllowedMimeType, string>> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isAllowedEmrMimeType(
  mimeType: string
): mimeType is EmrAllowedMimeType {
  return (EMR_ALLOWED_MIME_TYPES as readonly string[]).includes(mimeType);
}

/**
 * Sanitizes original user filename to strip path traversal sequences,
 * directory separators, null bytes, and control characters.
 */
export function sanitizeOriginalFilename(raw: string): string {
  const base = raw
    .replace(/\0/g, "")
    .replace(/\\/g, "/")
    .split("/")
    .pop() ?? "file";

  const cleaned = base
    .replace(/\.\.+/g, ".")
    .replace(/[^\w.\-\u0600-\u06FF\s]/g, "_")
    .trim()
    .slice(0, 180);

  return cleaned.length > 0 ? cleaned : "attachment";
}

export function validateEmrUploadMeta(params: {
  filename: string;
  mimeType: string;
  sizeBytes: number;
}):
  | {
      ok: true;
      mimeType: EmrAllowedMimeType;
      extension: string;
      sanitizedFilename: string;
    }
  | { ok: false; code: string; messageAr: string } {
  const { filename, mimeType, sizeBytes } = params;

  if (!isAllowedEmrMimeType(mimeType)) {
    return {
      ok: false,
      code: "INVALID_MIME_TYPE",
      messageAr:
        "نوع الملف غير مسموح به. الأنواع المعتمدة: JPG, PNG, WEBP, PDF فقط.",
    };
  }

  if (
    !Number.isFinite(sizeBytes) ||
    sizeBytes <= 0 ||
    sizeBytes > EMR_MAX_FILE_SIZE_BYTES
  ) {
    return {
      ok: false,
      code: "FILE_TOO_LARGE",
      messageAr: "حجم الملف يتجاوز الحد الأقصى المسموح به (10 ميجابايت).",
    };
  }

  return {
    ok: true,
    mimeType,
    extension: MIME_TO_EXT[mimeType],
    sanitizedFilename: sanitizeOriginalFilename(filename),
  };
}

/**
 * Builds a strict tenant-scoped private storage path:
 *   <clinicId>/<patientId>/<encounterId | "general">/<uuid>.<ext>
 * Rejects any non-UUID tenant/patient/encounter ID or path-traversal sequence.
 */
export function buildEmrStoragePath(params: {
  clinicId: string;
  patientId: string;
  encounterId?: string | null;
  mimeType: EmrAllowedMimeType;
  fileUuid?: string;
}): string {
  const { clinicId, patientId, encounterId, mimeType, fileUuid } = params;

  if (!UUID_REGEX.test(clinicId)) {
    throw new Error("Invalid clinicId for EMR storage path");
  }
  if (!UUID_REGEX.test(patientId)) {
    throw new Error("Invalid patientId for EMR storage path");
  }

  let scopeSegment = "general";
  if (encounterId) {
    if (!UUID_REGEX.test(encounterId)) {
      throw new Error("Invalid encounterId for EMR storage path");
    }
    scopeSegment = encounterId.toLowerCase();
  }

  const safeUuid = fileUuid && UUID_REGEX.test(fileUuid)
    ? fileUuid.toLowerCase()
    : crypto.randomUUID();

  const ext = MIME_TO_EXT[mimeType];
  const fullPath = `${clinicId.toLowerCase()}/${patientId.toLowerCase()}/${scopeSegment}/${safeUuid}.${ext}`;

  if (fullPath.includes("..") || fullPath.startsWith("/")) {
    throw new Error("Unsafe EMR storage path rejected");
  }

  return fullPath;
}
