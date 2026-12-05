import crypto from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;
const KEY_LENGTH_BYTES = 32;
const VERSION_PREFIX = "v1";

export class EmrEncryptionConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmrEncryptionConfigError";
  }
}

export class EmrDecryptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmrDecryptionError";
  }
}

function assertServerRuntime(): void {
  if (typeof window !== "undefined") {
    throw new EmrEncryptionConfigError(
      "EMR clinical crypto utilities are strictly server-only."
    );
  }
}

/**
 * Parses and validates EMR_ENCRYPTION_KEY (64 hex chars OR base64 decoding to 32 bytes).
 * Strictly fail-closed: throws EmrEncryptionConfigError if missing or invalid length.
 */
export function resolveEmrEncryptionKey(rawKey?: string): Buffer {
  assertServerRuntime();
  const value = (rawKey ?? process.env.EMR_ENCRYPTION_KEY ?? "").trim();

  if (!value) {
    throw new EmrEncryptionConfigError(
      "EMR_ENCRYPTION_KEY is missing. Generate one via `openssl rand -hex 32` and add it to .env.local."
    );
  }

  // Case 1: 64-char hex string (32 bytes)
  if (/^[0-9a-fA-F]{64}$/.test(value)) {
    return Buffer.from(value, "hex");
  }

  // Case 2: Base64 encoding of 32 bytes
  if (/^[A-Za-z0-9+/]+=*$/.test(value)) {
    const decoded = Buffer.from(value, "base64");
    if (decoded.length === KEY_LENGTH_BYTES) {
      return decoded;
    }
  }

  throw new EmrEncryptionConfigError(
    "EMR_ENCRYPTION_KEY must be a 32-byte key encoded as 64 hex characters or 32-byte base64."
  );
}

export function isEmrEncryptionConfigured(): boolean {
  try {
    resolveEmrEncryptionKey();
    return true;
  } catch {
    return false;
  }
}

/**
 * Encrypts clinical free-text using AES-256-GCM with a unique 12-byte random IV.
 * Envelope format: v1:<iv_b64>:<authTag_b64>:<ciphertext_b64>
 */
export function encryptClinicalText(
  plaintext: string,
  overrideKey?: string
): string {
  const key = resolveEmrEncryptionKey(overrideKey);
  const iv = crypto.randomBytes(IV_LENGTH_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });

  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return [
    VERSION_PREFIX,
    iv.toString("base64"),
    authTag.toString("base64"),
    encrypted.toString("base64"),
  ].join(":");
}

export function encryptNullableClinicalText(
  plaintext: string | null | undefined,
  overrideKey?: string
): string | null {
  if (plaintext === null || plaintext === undefined) {
    return null;
  }
  const trimmed = plaintext.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return encryptClinicalText(trimmed, overrideKey);
}

/**
 * Authenticates and decrypts a `v1:<iv>:<tag>:<ciphertext>` AES-256-GCM envelope.
 * Rejects tampered ciphertext, modified IV/tag, or malformed envelopes cleanly.
 */
export function decryptClinicalText(
  envelope: string,
  overrideKey?: string
): string {
  const key = resolveEmrEncryptionKey(overrideKey);
  const parts = envelope.split(":");

  if (parts.length !== 4 || parts[0] !== VERSION_PREFIX) {
    throw new EmrDecryptionError("Invalid clinical ciphertext envelope format.");
  }

  const iv = Buffer.from(parts[1] ?? "", "base64");
  const authTag = Buffer.from(parts[2] ?? "", "base64");
  const ciphertext = Buffer.from(parts[3] ?? "", "base64");

  if (
    iv.length !== IV_LENGTH_BYTES ||
    authTag.length !== AUTH_TAG_LENGTH_BYTES
  ) {
    throw new EmrDecryptionError("Invalid IV or authentication tag length.");
  }

  try {
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, {
      authTagLength: AUTH_TAG_LENGTH_BYTES,
    });
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    return decrypted.toString("utf8");
  } catch {
    throw new EmrDecryptionError(
      "Clinical record decryption failed: ciphertext authentication tag mismatch."
    );
  }
}

export function decryptNullableClinicalText(
  envelope: string | null | undefined,
  overrideKey?: string
): string {
  if (!envelope) {
    return "";
  }
  return decryptClinicalText(envelope, overrideKey);
}
