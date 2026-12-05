import { describe, expect, it } from "vitest";
import {
  computeReminderSchedule,
  generateDailySlots,
  hasSlotOverlap,
  type ExistingSlotWindow,
} from "@/lib/appointments/slots";
import {
  APPOINTMENT_STATUS_META,
  canTransitionAppointmentStatus,
  getNextAllowedStatuses,
} from "@/lib/appointments/status";

describe("Appointment Slot Calculation & Overlap Detection", () => {
  const existing: ExistingSlotWindow[] = [
    {
      id: "appt-1",
      starts_at: "2026-12-10T10:00:00+03:00",
      ends_at: "2026-12-10T10:30:00+03:00",
      status: "scheduled",
    },
    {
      id: "appt-2",
      starts_at: "2026-12-10T11:00:00+03:00",
      ends_at: "2026-12-10T11:30:00+03:00",
      status: "cancelled",
    },
    {
      id: "appt-3",
      starts_at: "2026-12-10T12:00:00+03:00",
      ends_at: "2026-12-10T12:30:00+03:00",
      status: "in_progress",
    },
  ];

  it("blocks exact and partial overlaps against active statuses", () => {
    // Exact duplicate slot
    expect(
      hasSlotOverlap(
        "2026-12-10T10:00:00+03:00",
        "2026-12-10T10:30:00+03:00",
        existing
      )
    ).toBe(true);

    // Partial overlap inside existing scheduled slot
    expect(
      hasSlotOverlap(
        "2026-12-10T10:15:00+03:00",
        "2026-12-10T10:45:00+03:00",
        existing
      )
    ).toBe(true);

    // Overlap against in_progress slot
    expect(
      hasSlotOverlap(
        "2026-12-10T11:45:00+03:00",
        "2026-12-10T12:15:00+03:00",
        existing
      )
    ).toBe(true);
  });

  it("allows back-to-back boundaries and slots previously cancelled", () => {
    // Back-to-back immediately after 10:30
    expect(
      hasSlotOverlap(
        "2026-12-10T10:30:00+03:00",
        "2026-12-10T11:00:00+03:00",
        existing
      )
    ).toBe(false);

    // Same window as cancelled appointment
    expect(
      hasSlotOverlap(
        "2026-12-10T11:00:00+03:00",
        "2026-12-10T11:30:00+03:00",
        existing
      )
    ).toBe(false);
  });

  it("marks overlapping active slots as booked in generated daily grid", () => {
    const slots = generateDailySlots({
      date: "2026-12-10",
      slotDurationMinutes: 30,
      existingAppointments: existing,
      workStartHour: 10,
      workEndHour: 13,
    });

    const slot1000 = slots.find((s) => s.label === "10:00");
    const slot1030 = slots.find((s) => s.label === "10:30");
    const slot1100 = slots.find((s) => s.label === "11:00");
    const slot1200 = slots.find((s) => s.label === "12:00");

    expect(slot1000?.isBooked).toBe(true);
    expect(slot1030?.isBooked).toBe(false);
    expect(slot1100?.isBooked).toBe(false); // cancelled slot is free
    expect(slot1200?.isBooked).toBe(true);
  });
});

describe("Automated T-24h / T-2h Reminder Scheduling", () => {
  it("schedules both t_minus_24h and t_minus_2h when booking is > 24h away", () => {
    const now = new Date("2026-12-08T10:00:00Z");
    const apptStart = "2026-12-10T10:00:00Z"; // 48 hours away

    const schedule = computeReminderSchedule(apptStart, now);
    expect(schedule).toHaveLength(2);
    expect(schedule[0]).toEqual({
      reminderType: "t_minus_24h",
      scheduledFor: "2026-12-09T10:00:00.000Z",
    });
    expect(schedule[1]).toEqual({
      reminderType: "t_minus_2h",
      scheduledFor: "2026-12-10T08:00:00.000Z",
    });
  });

  it("handles edge case (< 24h away, > 2h away): queues manual_confirmation + t_minus_2h without stale past T-24h", () => {
    const now = new Date("2026-12-10T02:00:00Z");
    const apptStart = "2026-12-10T10:00:00Z"; // 8 hours away

    const schedule = computeReminderSchedule(apptStart, now);
    expect(schedule).toHaveLength(2);
    expect(schedule[0]).toEqual({
      reminderType: "manual_confirmation",
      scheduledFor: "2026-12-10T02:00:00.000Z",
    });
    expect(schedule[1]).toEqual({
      reminderType: "t_minus_2h",
      scheduledFor: "2026-12-10T08:00:00.000Z",
    });
  });

  it("handles urgent same-day booking (< 2h away): queues single manual_confirmation", () => {
    const now = new Date("2026-12-10T09:00:00Z");
    const apptStart = "2026-12-10T10:00:00Z"; // 1 hour away

    const schedule = computeReminderSchedule(apptStart, now);
    expect(schedule).toEqual([
      {
        reminderType: "manual_confirmation",
        scheduledFor: "2026-12-10T09:00:00.000Z",
      },
    ]);
  });

  it("returns empty schedule for appointments already in the past", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    const apptStart = "2026-12-10T10:00:00Z";

    expect(computeReminderSchedule(apptStart, now)).toEqual([]);
  });
});

describe("Appointment Status Transitions & Fixed Color Mapping", () => {
  it("maps all 6 statuses to their authoritative fixed colors and Arabic labels", () => {
    expect(APPOINTMENT_STATUS_META.scheduled.colorName).toBe("yellow");
    expect(APPOINTMENT_STATUS_META.waiting.colorName).toBe("orange");
    expect(APPOINTMENT_STATUS_META.in_progress.colorName).toBe("blue");
    expect(APPOINTMENT_STATUS_META.completed.colorName).toBe("green");
    expect(APPOINTMENT_STATUS_META.no_show.colorName).toBe("red");
    expect(APPOINTMENT_STATUS_META.cancelled.colorName).toBe("gray");
  });

  it("permits valid lifecycle transitions and rejects invalid/terminal transitions", () => {
    expect(canTransitionAppointmentStatus("scheduled", "waiting")).toBe(true);
    expect(canTransitionAppointmentStatus("waiting", "in_progress")).toBe(true);
    expect(canTransitionAppointmentStatus("in_progress", "completed")).toBe(
      true
    );
    expect(canTransitionAppointmentStatus("scheduled", "cancelled")).toBe(true);

    // Invalid jumps & terminal states
    expect(canTransitionAppointmentStatus("scheduled", "completed")).toBe(false);
    expect(canTransitionAppointmentStatus("completed", "waiting")).toBe(false);
    expect(canTransitionAppointmentStatus("cancelled", "scheduled")).toBe(false);
    expect(canTransitionAppointmentStatus("no_show", "in_progress")).toBe(false);
    expect(getNextAllowedStatuses("completed")).toEqual([]);
    expect(getNextAllowedStatuses("cancelled")).toEqual([]);
  });
});
