import type { AppointmentStatus } from "@/types/database";

export interface AppointmentStatusMeta {
  readonly status: AppointmentStatus;
  readonly labelAr: string;
  readonly colorName: string;
  readonly badgeClass: string;
  readonly dotClass: string;
  readonly actionButtonClass: string;
}

export const APPOINTMENT_STATUS_META: Readonly<
  Record<AppointmentStatus, AppointmentStatusMeta>
> = {
  scheduled: {
    status: "scheduled",
    labelAr: "محجوز",
    colorName: "yellow",
    badgeClass: "bg-amber-50 text-amber-800 ring-1 ring-amber-300",
    dotClass: "bg-amber-400",
    actionButtonClass:
      "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100",
  },
  waiting: {
    status: "waiting",
    labelAr: "في الانتظار",
    colorName: "orange",
    badgeClass: "bg-orange-50 text-orange-800 ring-1 ring-orange-300",
    dotClass: "bg-orange-500",
    actionButtonClass:
      "border-orange-300 bg-orange-50 text-orange-900 hover:bg-orange-100",
  },
  in_progress: {
    status: "in_progress",
    labelAr: "داخل العيادة",
    colorName: "blue",
    badgeClass: "bg-sky-50 text-sky-800 ring-1 ring-sky-300",
    dotClass: "bg-sky-500",
    actionButtonClass:
      "border-sky-300 bg-sky-50 text-sky-900 hover:bg-sky-100",
  },
  completed: {
    status: "completed",
    labelAr: "انتهى",
    colorName: "green",
    badgeClass: "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-300",
    dotClass: "bg-emerald-500",
    actionButtonClass:
      "border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100",
  },
  no_show: {
    status: "no_show",
    labelAr: "لم يحضر",
    colorName: "red",
    badgeClass: "bg-rose-50 text-rose-800 ring-1 ring-rose-300",
    dotClass: "bg-rose-500",
    actionButtonClass:
      "border-rose-300 bg-rose-50 text-rose-900 hover:bg-rose-100",
  },
  cancelled: {
    status: "cancelled",
    labelAr: "ملغي",
    colorName: "gray",
    badgeClass: "bg-slate-100 text-slate-700 ring-1 ring-slate-300",
    dotClass: "bg-slate-400",
    actionButtonClass:
      "border-slate-300 bg-slate-100 text-slate-700 hover:bg-slate-200",
  },
};

export const APPOINTMENT_STATUS_LIST: readonly AppointmentStatus[] = [
  "scheduled",
  "waiting",
  "in_progress",
  "completed",
  "no_show",
  "cancelled",
];

/**
 * Deterministic appointment lifecycle transitions.
 * Terminal states: completed, no_show, cancelled.
 */
export const ALLOWED_STATUS_TRANSITIONS: Readonly<
  Record<AppointmentStatus, readonly AppointmentStatus[]>
> = {
  scheduled: ["waiting", "in_progress", "no_show", "cancelled"],
  waiting: ["in_progress", "no_show", "cancelled"],
  in_progress: ["completed", "cancelled"],
  completed: [],
  no_show: [],
  cancelled: [],
};

export function canTransitionAppointmentStatus(
  from: AppointmentStatus,
  to: AppointmentStatus
): boolean {
  if (from === to) {
    return false;
  }
  return ALLOWED_STATUS_TRANSITIONS[from].includes(to);
}

export function getNextAllowedStatuses(
  current: AppointmentStatus
): readonly AppointmentStatus[] {
  return ALLOWED_STATUS_TRANSITIONS[current];
}
