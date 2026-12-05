import type {
  PublicQueueActiveCall,
  PublicQueueBoardPayload,
  PublicQueueWaitingItem,
  PublicTicketStatusPayload,
  QueuePriority,
  QueueTicketStatus,
} from "@/types/database";

export interface QueueComparableTicket {
  readonly id?: string;
  readonly doctor_id?: string;
  readonly queue_date?: string;
  readonly ticket_number: number;
  readonly priority: QueuePriority;
  readonly status: QueueTicketStatus;
  readonly checked_in_at: string;
}

export interface QueueStatusMeta {
  readonly status: QueueTicketStatus;
  readonly labelAr: string;
  readonly badgeClass: string;
  readonly dotClass: string;
}

export const QUEUE_STATUS_META: Readonly<
  Record<QueueTicketStatus, QueueStatusMeta>
> = {
  waiting: {
    status: "waiting",
    labelAr: "في الانتظار",
    badgeClass: "bg-amber-50 text-amber-800 ring-1 ring-amber-300",
    dotClass: "bg-amber-500",
  },
  called: {
    status: "called",
    labelAr: "جاري النداء",
    badgeClass: "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-300",
    dotClass: "bg-emerald-500",
  },
  in_room: {
    status: "in_room",
    labelAr: "داخل العيادة",
    badgeClass: "bg-sky-50 text-sky-800 ring-1 ring-sky-300",
    dotClass: "bg-sky-500",
  },
  completed: {
    status: "completed",
    labelAr: "تم الكشف",
    badgeClass: "bg-teal-50 text-teal-800 ring-1 ring-teal-300",
    dotClass: "bg-teal-600",
  },
  skipped: {
    status: "skipped",
    labelAr: "تم التخطي",
    badgeClass: "bg-orange-50 text-orange-800 ring-1 ring-orange-300",
    dotClass: "bg-orange-500",
  },
  cancelled: {
    status: "cancelled",
    labelAr: "ملغي",
    badgeClass: "bg-slate-100 text-slate-700 ring-1 ring-slate-300",
    dotClass: "bg-slate-400",
  },
};

export const QUEUE_PRIORITY_LABELS_AR: Readonly<Record<QueuePriority, string>> =
  {
    normal: "عادي",
    urgent: "مستعجل",
  };

/**
 * Valid queue ticket transitions matching Phase 3 workflow:
 * - waiting -> called, skipped, cancelled
 * - called -> in_room, skipped, completed
 * - in_room -> completed
 * - skipped -> waiting (re-queue), cancelled
 * - completed, cancelled -> terminal
 */
export const QUEUE_ALLOWED_TRANSITIONS: Readonly<
  Record<QueueTicketStatus, readonly QueueTicketStatus[]>
> = {
  waiting: ["called", "skipped", "cancelled"],
  called: ["in_room", "skipped", "completed"],
  in_room: ["completed"],
  skipped: ["waiting", "cancelled"],
  completed: [],
  cancelled: [],
};

export function canTransitionQueueStatus(
  from: QueueTicketStatus,
  to: QueueTicketStatus
): boolean {
  if (from === to) {
    return false;
  }
  return QUEUE_ALLOWED_TRANSITIONS[from].includes(to);
}

export function getNextAllowedQueueStatuses(
  current: QueueTicketStatus
): readonly QueueTicketStatus[] {
  return QUEUE_ALLOWED_TRANSITIONS[current];
}

/**
 * Formats positive integer ticket numbers cleanly:
 * 1 -> Q-001, 99 -> Q-099, 1000 -> Q-1000
 */
export function formatTicketCode(ticketNumber: number): string {
  if (!Number.isInteger(ticketNumber) || ticketNumber < 1) {
    throw new RangeError("ticketNumber must be a positive integer");
  }
  const str = String(ticketNumber);
  const padded = str.length >= 3 ? str : str.padStart(3, "0");
  return `Q-${padded}`;
}

/**
 * Deterministic FIFO + Priority comparator matching PostgreSQL `call_next_queue_ticket`:
 * 1. `urgent` always precedes `normal`
 * 2. Earlier `checked_in_at` precedes later
 * 3. Lower `ticket_number` breaks ties
 */
export function compareQueueTickets(
  a: QueueComparableTicket,
  b: QueueComparableTicket
): number {
  const priorityWeightA = a.priority === "urgent" ? 0 : 1;
  const priorityWeightB = b.priority === "urgent" ? 0 : 1;
  if (priorityWeightA !== priorityWeightB) {
    return priorityWeightA - priorityWeightB;
  }

  const timeA = new Date(a.checked_in_at).getTime();
  const timeB = new Date(b.checked_in_at).getTime();
  if (timeA !== timeB) {
    return timeA - timeB;
  }

  return a.ticket_number - b.ticket_number;
}

export function sortWaitingQueue<T extends QueueComparableTicket>(
  tickets: readonly T[]
): T[] {
  return tickets
    .filter((t) => t.status === "waiting")
    .slice()
    .sort(compareQueueTickets);
}

/**
 * Computes exact people ahead and estimated wait time in minutes
 * for a given ticket among all tickets for the same doctor and queue date.
 */
export function calculatePeopleAheadAndWait(params: {
  targetTicket: QueueComparableTicket;
  allTickets: readonly QueueComparableTicket[];
  slotDurationMinutes: number;
}): { peopleAhead: number; estimatedWaitMinutes: number } {
  const { targetTicket, allTickets, slotDurationMinutes } = params;

  if (targetTicket.status !== "waiting") {
    return { peopleAhead: 0, estimatedWaitMinutes: 0 };
  }

  const sameScopeWaiting = allTickets.filter((candidate) => {
    if (candidate.status !== "waiting") return false;
    if (
      targetTicket.doctor_id &&
      candidate.doctor_id &&
      candidate.doctor_id !== targetTicket.doctor_id
    ) {
      return false;
    }
    if (
      targetTicket.queue_date &&
      candidate.queue_date &&
      candidate.queue_date !== targetTicket.queue_date
    ) {
      return false;
    }
    if (targetTicket.id && candidate.id && candidate.id === targetTicket.id) {
      return false;
    }
    return true;
  });

  const peopleAhead = sameScopeWaiting.filter(
    (other) => compareQueueTickets(other, targetTicket) < 0
  ).length;

  const safeSlotMinutes = Math.max(10, Math.trunc(slotDurationMinutes || 15));
  return {
    peopleAhead,
    estimatedWaitMinutes: peopleAhead * safeSlotMinutes,
  };
}

/**
 * Strict Zero-PII projection for public Waiting Room TV Board payload.
 * Guarantees no patient names, phones, national IDs, or internal UUIDs ever leak.
 */
export function projectPublicQueueBoard(
  raw: Record<string, unknown>
): PublicQueueBoardPayload {
  const rawActive = Array.isArray(raw.active_calls) ? raw.active_calls : [];
  const rawWaiting = Array.isArray(raw.waiting_tickets)
    ? raw.waiting_tickets
    : [];

  const activeCalls: PublicQueueActiveCall[] = rawActive
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      ticket_code: String(item.ticket_code ?? ""),
      status: item.status === "in_room" ? "in_room" : "called",
      doctor_name: String(item.doctor_name ?? ""),
      room_label: typeof item.room_label === "string" ? item.room_label : null,
      called_at: typeof item.called_at === "string" ? item.called_at : null,
    }));

  const waitingTickets: PublicQueueWaitingItem[] = rawWaiting
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      ticket_code: String(item.ticket_code ?? ""),
      priority: item.priority === "urgent" ? "urgent" : "normal",
      doctor_name: String(item.doctor_name ?? ""),
      checked_in_at: String(item.checked_in_at ?? ""),
    }));

  return {
    clinic_name: String(raw.clinic_name ?? ""),
    display_title_ar: String(raw.display_title_ar ?? "شاشة الانتظار الذكية"),
    queue_date: String(raw.queue_date ?? ""),
    active_calls: activeCalls,
    waiting_tickets: waitingTickets,
    waiting_count:
      typeof raw.waiting_count === "number"
        ? raw.waiting_count
        : waitingTickets.length,
  };
}

/**
 * Strict Zero-PII projection for public Patient Mobile QR Tracker payload.
 */
export function projectPublicTicketStatus(
  raw: Record<string, unknown>
): PublicTicketStatusPayload {
  const validStatuses: readonly QueueTicketStatus[] = [
    "waiting",
    "called",
    "in_room",
    "completed",
    "skipped",
    "cancelled",
  ];
  const statusCandidate = String(raw.status ?? "waiting") as QueueTicketStatus;
  const status: QueueTicketStatus = validStatuses.includes(statusCandidate)
    ? statusCandidate
    : "waiting";

  return {
    clinic_name: String(raw.clinic_name ?? ""),
    ticket_code: String(raw.ticket_code ?? ""),
    status,
    priority: raw.priority === "urgent" ? "urgent" : "normal",
    doctor_name: String(raw.doctor_name ?? ""),
    room_label: typeof raw.room_label === "string" ? raw.room_label : null,
    people_ahead: typeof raw.people_ahead === "number" ? raw.people_ahead : 0,
    estimated_wait_minutes:
      typeof raw.estimated_wait_minutes === "number"
        ? raw.estimated_wait_minutes
        : 0,
    called_at: typeof raw.called_at === "string" ? raw.called_at : null,
    queue_date: String(raw.queue_date ?? ""),
    refresh_channel_token:
      typeof raw.refresh_channel_token === "string"
        ? raw.refresh_channel_token
        : null,
  };
}
