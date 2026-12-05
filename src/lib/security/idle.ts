export const DEFAULT_IDLE_TIMEOUT_MINUTES = 10;
export const MIN_IDLE_TIMEOUT_MINUTES = 5;
export const MAX_IDLE_TIMEOUT_MINUTES = 30;

export const IDLE_LOCK_STORAGE_KEY = "clinic_saas_idle_locked_v1";
export const IDLE_LAST_ACTIVITY_STORAGE_KEY = "clinic_saas_last_activity_v1";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function clampIdleTimeoutMinutes(
  minutes: number | null | undefined
): number {
  if (typeof minutes !== "number" || !Number.isFinite(minutes)) {
    return DEFAULT_IDLE_TIMEOUT_MINUTES;
  }
  const rounded = Math.trunc(minutes);
  if (rounded < MIN_IDLE_TIMEOUT_MINUTES) return MIN_IDLE_TIMEOUT_MINUTES;
  if (rounded > MAX_IDLE_TIMEOUT_MINUTES) return MAX_IDLE_TIMEOUT_MINUTES;
  return rounded;
}

export function getIdleTimeoutMs(minutes?: number | null): number {
  return clampIdleTimeoutMinutes(minutes) * 60 * 1000;
}

/**
 * Deterministic wall-clock comparison resilient to browser tab suspension / laptop sleep.
 */
export function hasIdleTimeoutElapsed(
  lastActivityMs: number,
  nowMs: number,
  timeoutMs: number
): boolean {
  if (
    !Number.isFinite(lastActivityMs) ||
    !Number.isFinite(nowMs) ||
    !Number.isFinite(timeoutMs) ||
    timeoutMs <= 0
  ) {
    return false;
  }
  return nowMs - lastActivityMs >= timeoutMs;
}

export function getRemainingIdleMs(
  lastActivityMs: number,
  nowMs: number,
  timeoutMs: number
): number {
  if (!Number.isFinite(lastActivityMs) || !Number.isFinite(nowMs)) {
    return Math.max(0, timeoutMs);
  }
  return Math.max(0, timeoutMs - (nowMs - lastActivityMs));
}

export function readPersistedLockState(storage: StorageLike | null): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(IDLE_LOCK_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function persistLockState(
  storage: StorageLike | null,
  locked: boolean
): void {
  if (!storage) return;
  try {
    if (locked) {
      storage.setItem(IDLE_LOCK_STORAGE_KEY, "1");
    } else {
      storage.removeItem(IDLE_LOCK_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota/privacy mode exceptions cleanly
  }
}

export function readPersistedLastActivity(
  storage: StorageLike | null,
  fallbackNowMs: number
): number {
  if (!storage) return fallbackNowMs;
  try {
    const raw = storage.getItem(IDLE_LAST_ACTIVITY_STORAGE_KEY);
    if (!raw) return fallbackNowMs;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackNowMs;
  } catch {
    return fallbackNowMs;
  }
}

export function persistLastActivity(
  storage: StorageLike | null,
  timestampMs: number
): void {
  if (!storage) return;
  try {
    storage.setItem(IDLE_LAST_ACTIVITY_STORAGE_KEY, String(timestampMs));
  } catch {
    // Ignore storage errors cleanly
  }
}
