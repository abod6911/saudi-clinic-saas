import type { AppointmentStatus, ReminderType } from "@/types/database";

export const SAUDI_UTC_OFFSET = "+03:00";

export const ACTIVE_BLOCKING_STATUSES: readonly AppointmentStatus[] = [
  "scheduled",
  "waiting",
  "in_progress",
];

export interface ExistingSlotWindow {
  readonly id?: string;
  readonly starts_at: string;
  readonly ends_at: string;
  readonly status: AppointmentStatus;
}

export interface GeneratedSlot {
  readonly startsAt: string;
  readonly endsAt: string;
  readonly label: string;
  readonly isBooked: boolean;
  readonly blockingAppointmentId: string | null;
}

export interface ScheduledReminderPlan {
  readonly reminderType: ReminderType;
  readonly scheduledFor: string;
}

export function isBlockingStatus(status: AppointmentStatus): boolean {
  return ACTIVE_BLOCKING_STATUSES.includes(status);
}

/**
 * Checks whether a candidate [candidateStart, candidateEnd) interval overlaps
 * any active (scheduled, waiting, in_progress) appointment for the same doctor.
 * Back-to-back boundaries (endA === startB) are allowed and do NOT overlap.
 */
export function findOverlappingAppointment(
  candidateStartIso: string,
  candidateEndIso: string,
  existingAppointments: readonly ExistingSlotWindow[],
  ignoreAppointmentId?: string
): ExistingSlotWindow | null {
  const candStart = new Date(candidateStartIso).getTime();
  const candEnd = new Date(candidateEndIso).getTime();

  if (!Number.isFinite(candStart) || !Number.isFinite(candEnd) || candEnd <= candStart) {
    return null;
  }

  for (const existing of existingAppointments) {
    if (ignoreAppointmentId && existing.id === ignoreAppointmentId) {
      continue;
    }
    if (!isBlockingStatus(existing.status)) {
      continue;
    }
    const existStart = new Date(existing.starts_at).getTime();
    const existEnd = new Date(existing.ends_at).getTime();
    if (!Number.isFinite(existStart) || !Number.isFinite(existEnd)) {
      continue;
    }

    if (candStart < existEnd && existStart < candEnd) {
      return existing;
    }
  }

  return null;
}

export function hasSlotOverlap(
  candidateStartIso: string,
  candidateEndIso: string,
  existingAppointments: readonly ExistingSlotWindow[],
  ignoreAppointmentId?: string
): boolean {
  return (
    findOverlappingAppointment(
      candidateStartIso,
      candidateEndIso,
      existingAppointments,
      ignoreAppointmentId
    ) !== null
  );
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Generates clinic slots for a given Saudi date (YYYY-MM-DD, Asia/Riyadh UTC+03:00),
 * automatically marking any slot that overlaps an active booking as booked.
 */
export function generateDailySlots(params: {
  date: string;
  slotDurationMinutes: number;
  existingAppointments: readonly ExistingSlotWindow[];
  workStartHour?: number;
  workEndHour?: number;
}): GeneratedSlot[] {
  const {
    date,
    slotDurationMinutes,
    existingAppointments,
    workStartHour = 9,
    workEndHour = 21,
  } = params;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return [];
  }

  const duration = Math.max(10, Math.min(180, Math.trunc(slotDurationMinutes)));
  const startMinutes = workStartHour * 60;
  const endMinutes = workEndHour * 60;
  const slots: GeneratedSlot[] = [];

  for (let m = startMinutes; m + duration <= endMinutes; m += duration) {
    const startH = Math.floor(m / 60);
    const startMin = m % 60;
    const endTotal = m + duration;
    const endH = Math.floor(endTotal / 60);
    const endMin = endTotal % 60;

    const startsAt = `${date}T${pad2(startH)}:${pad2(startMin)}:00${SAUDI_UTC_OFFSET}`;
    const endsAt = `${date}T${pad2(endH)}:${pad2(endMin)}:00${SAUDI_UTC_OFFSET}`;
    const blocking = findOverlappingAppointment(
      startsAt,
      endsAt,
      existingAppointments
    );

    slots.push({
      startsAt,
      endsAt,
      label: `${pad2(startH)}:${pad2(startMin)}`,
      isBooked: blocking !== null,
      blockingAppointmentId: blocking?.id ?? null,
    });
  }

  return slots;
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * Computes automated WhatsApp reminder timestamps for an appointment:
 * - If appointment is > 24h away: schedules `t_minus_24h` and `t_minus_2h`.
 * - If appointment is between 2h and 24h away: schedules immediate `manual_confirmation` + `t_minus_2h`.
 * - If appointment is < 2h away (but still in the future): schedules immediate `manual_confirmation` only.
 * - If appointment is already in the past: returns empty list.
 */
export function computeReminderSchedule(
  startsAtIso: string,
  nowDate: Date = new Date()
): ScheduledReminderPlan[] {
  const startMs = new Date(startsAtIso).getTime();
  const nowMs = nowDate.getTime();

  if (!Number.isFinite(startMs) || !Number.isFinite(nowMs) || startMs <= nowMs) {
    return [];
  }

  const tMinus24hMs = startMs - 24 * HOUR_MS;
  const tMinus2hMs = startMs - 2 * HOUR_MS;

  if (tMinus24hMs > nowMs) {
    return [
      {
        reminderType: "t_minus_24h",
        scheduledFor: new Date(tMinus24hMs).toISOString(),
      },
      {
        reminderType: "t_minus_2h",
        scheduledFor: new Date(tMinus2hMs).toISOString(),
      },
    ];
  }

  if (tMinus2hMs > nowMs) {
    return [
      {
        reminderType: "manual_confirmation",
        scheduledFor: new Date(nowMs).toISOString(),
      },
      {
        reminderType: "t_minus_2h",
        scheduledFor: new Date(tMinus2hMs).toISOString(),
      },
    ];
  }

  return [
    {
      reminderType: "manual_confirmation",
      scheduledFor: new Date(nowMs).toISOString(),
    },
  ];
}

export function getSaudiDateString(date: Date = new Date()): string {
  const riyadhMs = date.getTime() + 3 * HOUR_MS;
  return new Date(riyadhMs).toISOString().slice(0, 10);
}

export function getSaudiDayRange(dateStr: string): {
  dayStartIso: string;
  dayEndIso: string;
} {
  return {
    dayStartIso: `${dateStr}T00:00:00${SAUDI_UTC_OFFSET}`,
    dayEndIso: `${dateStr}T23:59:59${SAUDI_UTC_OFFSET}`,
  };
}
