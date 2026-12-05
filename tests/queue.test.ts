import { describe, expect, it } from "vitest";
import {
  calculatePeopleAheadAndWait,
  canTransitionQueueStatus,
  formatTicketCode,
  getNextAllowedQueueStatuses,
  projectPublicQueueBoard,
  projectPublicTicketStatus,
  sortWaitingQueue,
  type QueueComparableTicket,
} from "@/lib/queue/logic";
import { buildQueueTrackingUrl, generateLocalQrSvg } from "@/lib/queue/qr";

describe("Queue Ticket Code Formatting", () => {
  it("formats sequential numbers cleanly including 3-digit padding and >=1000", () => {
    expect(formatTicketCode(1)).toBe("Q-001");
    expect(formatTicketCode(9)).toBe("Q-009");
    expect(formatTicketCode(99)).toBe("Q-099");
    expect(formatTicketCode(100)).toBe("Q-100");
    expect(formatTicketCode(1000)).toBe("Q-1000");
  });

  it("rejects zero, negative, or non-integer ticket numbers", () => {
    expect(() => formatTicketCode(0)).toThrow(RangeError);
    expect(() => formatTicketCode(-5)).toThrow(RangeError);
    expect(() => formatTicketCode(1.5)).toThrow(RangeError);
  });
});

describe("Priority + FIFO Queue Sorting", () => {
  it("places urgent tickets ahead of normal tickets and breaks ties by checked_in_at then ticket_number", () => {
    const tickets: QueueComparableTicket[] = [
      {
        id: "t1",
        ticket_number: 1,
        priority: "normal",
        status: "waiting",
        checked_in_at: "2026-12-10T09:00:00+03:00",
      },
      {
        id: "t2",
        ticket_number: 2,
        priority: "urgent",
        status: "waiting",
        checked_in_at: "2026-12-10T09:10:00+03:00",
      },
      {
        id: "t3",
        ticket_number: 3,
        priority: "urgent",
        status: "waiting",
        checked_in_at: "2026-12-10T09:05:00+03:00",
      },
      {
        id: "t4",
        ticket_number: 4,
        priority: "normal",
        status: "waiting",
        checked_in_at: "2026-12-10T09:00:00+03:00",
      },
      {
        id: "t5",
        ticket_number: 5,
        priority: "urgent",
        status: "completed",
        checked_in_at: "2026-12-10T08:00:00+03:00",
      },
    ];

    const sorted = sortWaitingQueue(tickets);
    expect(sorted.map((t) => t.id)).toEqual(["t3", "t2", "t1", "t4"]);
  });
});

describe("People-Ahead & Estimated Wait Calculation", () => {
  const allTickets: QueueComparableTicket[] = [
    {
      id: "doc1-called",
      doctor_id: "doc-1",
      queue_date: "2026-12-10",
      ticket_number: 1,
      priority: "normal",
      status: "called",
      checked_in_at: "2026-12-10T09:00:00+03:00",
    },
    {
      id: "doc1-skipped",
      doctor_id: "doc-1",
      queue_date: "2026-12-10",
      ticket_number: 2,
      priority: "normal",
      status: "skipped",
      checked_in_at: "2026-12-10T09:01:00+03:00",
    },
    {
      id: "doc1-wait-normal-1",
      doctor_id: "doc-1",
      queue_date: "2026-12-10",
      ticket_number: 3,
      priority: "normal",
      status: "waiting",
      checked_in_at: "2026-12-10T09:05:00+03:00",
    },
    {
      id: "doc1-wait-urgent",
      doctor_id: "doc-1",
      queue_date: "2026-12-10",
      ticket_number: 4,
      priority: "urgent",
      status: "waiting",
      checked_in_at: "2026-12-10T09:15:00+03:00",
    },
    {
      id: "doc1-wait-normal-2",
      doctor_id: "doc-1",
      queue_date: "2026-12-10",
      ticket_number: 5,
      priority: "normal",
      status: "waiting",
      checked_in_at: "2026-12-10T09:20:00+03:00",
    },
    {
      id: "doc2-wait-urgent",
      doctor_id: "doc-2",
      queue_date: "2026-12-10",
      ticket_number: 6,
      priority: "urgent",
      status: "waiting",
      checked_in_at: "2026-12-10T09:00:00+03:00",
    },
    {
      id: "doc1-completed",
      doctor_id: "doc-1",
      queue_date: "2026-12-10",
      ticket_number: 7,
      priority: "urgent",
      status: "completed",
      checked_in_at: "2026-12-10T08:50:00+03:00",
    },
  ];

  it("counts ONLY waiting tickets ahead for the same doctor and ignores called/skipped/completed/other-doctor rows", () => {
    const urgentResult = calculatePeopleAheadAndWait({
      targetTicket: allTickets[3]!,
      allTickets,
      slotDurationMinutes: 20,
    });
    expect(urgentResult).toEqual({
      peopleAhead: 0,
      estimatedWaitMinutes: 0,
    });

    const normalFirstResult = calculatePeopleAheadAndWait({
      targetTicket: allTickets[2]!,
      allTickets,
      slotDurationMinutes: 20,
    });
    expect(normalFirstResult).toEqual({
      peopleAhead: 1, // only doc1-wait-urgent is ahead
      estimatedWaitMinutes: 20,
    });

    const normalSecondResult = calculatePeopleAheadAndWait({
      targetTicket: allTickets[4]!,
      allTickets,
      slotDurationMinutes: 20,
    });
    expect(normalSecondResult).toEqual({
      peopleAhead: 2, // doc1-wait-urgent + doc1-wait-normal-1
      estimatedWaitMinutes: 40,
    });
  });

  it("returns 0 people ahead once a ticket is called or completed", () => {
    const calledResult = calculatePeopleAheadAndWait({
      targetTicket: allTickets[0]!,
      allTickets,
      slotDurationMinutes: 30,
    });
    expect(calledResult).toEqual({ peopleAhead: 0, estimatedWaitMinutes: 0 });
  });
});

describe("Queue Status Transitions", () => {
  it("allows valid workflow transitions and blocks invalid or terminal transitions", () => {
    expect(canTransitionQueueStatus("waiting", "called")).toBe(true);
    expect(canTransitionQueueStatus("waiting", "skipped")).toBe(true);
    expect(canTransitionQueueStatus("waiting", "cancelled")).toBe(true);
    expect(canTransitionQueueStatus("called", "in_room")).toBe(true);
    expect(canTransitionQueueStatus("called", "skipped")).toBe(true);
    expect(canTransitionQueueStatus("called", "completed")).toBe(true);
    expect(canTransitionQueueStatus("in_room", "completed")).toBe(true);
    expect(canTransitionQueueStatus("skipped", "waiting")).toBe(true);
    expect(canTransitionQueueStatus("skipped", "cancelled")).toBe(true);

    // Invalid / terminal transitions
    expect(canTransitionQueueStatus("waiting", "completed")).toBe(false);
    expect(canTransitionQueueStatus("in_room", "waiting")).toBe(false);
    expect(canTransitionQueueStatus("completed", "waiting")).toBe(false);
    expect(canTransitionQueueStatus("cancelled", "waiting")).toBe(false);
    expect(getNextAllowedQueueStatuses("completed")).toEqual([]);
    expect(getNextAllowedQueueStatuses("cancelled")).toEqual([]);
  });
});

describe("Local QR SVG Generation & Zero-PII Public Projections", () => {
  it("generates a local SVG QR code without calling any external image service", async () => {
    const url = buildQueueTrackingUrl(
      "550e8400-e29b-41d4-a716-446655440000",
      "https://clinic.sa"
    );
    expect(url).toBe(
      "https://clinic.sa/queue/track/550e8400-e29b-41d4-a716-446655440000"
    );

    const svg = await generateLocalQrSvg(url);
    expect(svg).toContain("<svg");
    expect(svg).toContain("<path");
    expect(svg).toContain("</svg>");
    expect(svg).not.toContain("<image");
    expect(svg).not.toContain("qrserver");
    expect(svg).not.toContain("chart.googleapis.com");
  });

  it("strips ALL patient PII and internal UUIDs from public TV board and tracker projections", () => {
    const taintedBoardRaw: Record<string, unknown> = {
      clinic_id: "11111111-1111-4111-8111-111111111111",
      clinic_name: "عيادات الرياض",
      display_title_ar: "شاشة الانتظار",
      queue_date: "2026-12-10",
      waiting_count: 1,
      active_calls: [
        {
          ticket_code: "Q-001",
          status: "called",
          doctor_name: "سارة العتيبي",
          room_label: "عيادة 1",
          called_at: "2026-12-10T10:00:00Z",
          patient_name: "SECRET PATIENT NAME",
          phone: "+966551234567",
          national_id: "1012345678",
          patient_id: "22222222-2222-4222-8222-222222222222",
        },
      ],
      waiting_tickets: [
        {
          ticket_code: "Q-002",
          priority: "urgent",
          doctor_name: "سارة العتيبي",
          checked_in_at: "2026-12-10T09:50:00Z",
          full_name: "SECRET WAITING PATIENT",
          phone: "+966559999999",
        },
      ],
    };

    const board = projectPublicQueueBoard(taintedBoardRaw);
    const boardJson = JSON.stringify(board);
    expect(boardJson).not.toContain("SECRET");
    expect(boardJson).not.toContain("+96655");
    expect(boardJson).not.toContain("1012345678");
    expect(boardJson).not.toContain("clinic_id");
    expect(boardJson).not.toContain("patient_id");
    expect(board.active_calls[0]?.ticket_code).toBe("Q-001");

    const taintedTrackRaw: Record<string, unknown> = {
      clinic_name: "عيادات الرياض",
      ticket_code: "Q-002",
      status: "waiting",
      priority: "normal",
      doctor_name: "سارة العتيبي",
      room_label: "عيادة 1",
      people_ahead: 2,
      estimated_wait_minutes: 40,
      called_at: null,
      queue_date: "2026-12-10",
      refresh_channel_token: "33333333-3333-4333-8333-333333333333",
      patient_name: "SECRET PATIENT",
      phone: "+966551112222",
      national_id: "1098765432",
      patient_id: "44444444-4444-4444-8444-444444444444",
    };

    const track = projectPublicTicketStatus(taintedTrackRaw);
    const trackJson = JSON.stringify(track);
    expect(trackJson).not.toContain("SECRET");
    expect(trackJson).not.toContain("+96655");
    expect(trackJson).not.toContain("1098765432");
    expect(trackJson).not.toContain("patient_id");
    expect(track.people_ahead).toBe(2);
    expect(track.estimated_wait_minutes).toBe(40);
  });
});
