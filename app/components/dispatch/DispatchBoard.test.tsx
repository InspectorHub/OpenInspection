// @vitest-environment happy-dom
/**
 * A dispatch board is a claim about WHERE work is: which person owns it, and
 * what hour it sits at. Both halves are silent when wrong — a card in the wrong
 * column still looks like a card, and a job at 06:00 that the axis cannot show
 * simply is not there.
 *
 * So the assertions here are about placement, not about pixels being pretty:
 * a card lands under its owner and nowhere else, an unowned inspection lands in
 * the lane, a company holiday belongs to the whole board rather than to a
 * person, and an out-of-axis job is clamped into view rather than dropped.
 */
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createRoutesStub } from "react-router";

/**
 * #508 — the untimed-unassign and still-moving toasts are asserted on the
 * call, not the pixels: no toast provider is mounted in this suite, and the
 * copy is the behaviour (a generic failure after a drop is the bug).
 */
const mockPushToast = vi.fn();
vi.mock("~/hooks/useToast", () => ({ pushToast: (...args: unknown[]) => mockPushToast(...args) }));

import { DispatchBoard } from "./DispatchBoard";
import {
  BOARD_START_HOUR,
  HOUR_HEIGHT_PX,
  bucketColumn,
  cardGeometry,
  closureItems,
  isDraggableItem,
  minuteFromOffsetY,
  shiftCivilDate,
  snapMinute,
  weekDates,
  type DispatchItem,
  type DispatchPayload,
} from "./dispatch-helpers";

function item(over: Partial<DispatchItem> & { id: string }): DispatchItem {
  return {
    kind: "inspection",
    title: "Job",
    start: "2027-03-15",
    end: "2027-03-15",
    civilDate: "2027-03-15",
    allDay: false,
    ...over,
  };
}

const ROSTER = [
  { id: "u-ada", name: "Ada", email: "ada@example.com", role: "inspector" },
  { id: "u-bo", name: null, email: "bo@example.com", role: "manager" },
];

const DAY_START_MS = Date.UTC(2027, 2, 15, 4, 0, 0);
const NOON_MS = Date.UTC(2027, 2, 15, 16, 0, 0);

const BOARD: DispatchPayload = {
  date: "2027-03-15",
  conflictPolicy: "block",
  slotIntervalMin: 30,
  dayStartMs: DAY_START_MS,
  noonMs: NOON_MS,
  inspectors: ROSTER,
  items: [
    item({ id: "i-1", title: "Maple St", startTime: "09:00", endTime: "11:00", inspectionId: "insp-1", userId: "u-ada" }),
    item({ id: "i-2", title: "Oak Ave", startTime: "13:00", endTime: "14:00", inspectionId: "insp-2", userId: "u-bo" }),
    item({ id: "i-3", title: "Pine Rd", startTime: "10:00", inspectionId: "insp-3" }),
    item({ id: "h-1", kind: "company_holiday", title: "Founders Day", allDay: true }),
  ],
  unassigned: [
    item({ id: "i-3", title: "Pine Rd", startTime: "10:00", inspectionId: "insp-3" }),
  ],
};

function renderBoard(
  board: DispatchPayload = BOARD,
  action?: (args: { request: Request }) => unknown,
) {
  const Stub = createRoutesStub([
    {
      path: "/",
      Component: () => <DispatchBoard board={board} />,
      ...(action ? { action } : {}),
    },
  ]);
  return render(<Stub initialEntries={["/"]} />);
}

/**
 * happy-dom reports a zero-origin rect, so clientY IS the axis offset here.
 *
 * The drop is dispatched as a real MouseEvent named "drop" rather than through
 * `fireEvent.drop`: happy-dom's DragEvent does not carry pointer coordinates,
 * and a drop with no clientY is exactly the case these tests exist to pin down.
 */
function dragCardTo(cardText: string, dropzone: Element, clientY: number) {
  const card = screen.getByText(cardText).closest("[data-item-id]") as HTMLElement;
  // A real dataTransfer, not a spy: the drop handler READS back what dragstart
  // wrote, which is the whole point of carrying the id through the gesture.
  const store: Record<string, string> = {};
  const dataTransfer = {
    setData: (key: string, value: string) => { store[key] = value; },
    getData: (key: string) => store[key] ?? "",
    effectAllowed: "",
  };
  fireEvent.dragStart(card, { dataTransfer });
  for (const type of ["dragover", "drop"]) {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
    Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
    fireEvent(dropzone, event);
  }
}

describe("DispatchBoard", () => {
  it("puts each card in its owner's column and nowhere else", () => {
    renderBoard();
    const columns = screen.getAllByTestId("dispatch-column");
    expect(columns).toHaveLength(2);

    expect(columns[0].getAttribute("data-inspector-id")).toBe("u-ada");
    expect(within(columns[0]).getByText("Maple St")).toBeTruthy();
    expect(within(columns[0]).queryByText("Oak Ave")).toBeNull();

    expect(columns[1].getAttribute("data-inspector-id")).toBe("u-bo");
    expect(within(columns[1]).getByText("Oak Ave")).toBeTruthy();
  });

  it("falls back to the email when an inspector has no name", () => {
    renderBoard();
    expect(screen.getByText("bo@example.com")).toBeTruthy();
  });

  it("keeps an unowned inspection in the lane and out of every column", () => {
    renderBoard();
    const lane = screen.getByTestId("dispatch-unassigned-lane");
    expect(within(lane).getByText("Pine Rd")).toBeTruthy();
    for (const column of screen.getAllByTestId("dispatch-column")) {
      expect(within(column).queryByText("Pine Rd")).toBeNull();
    }
  });

  it("shows a company closure once for the whole board, not per column", () => {
    renderBoard();
    expect(screen.getAllByText(/Founders Day/)).toHaveLength(1);
    for (const column of screen.getAllByTestId("dispatch-column")) {
      expect(within(column).queryByText(/Founders Day/)).toBeNull();
    }
  });

  it("renders an empty roster as an empty state rather than a bare axis", () => {
    renderBoard({ ...BOARD, inspectors: [], items: [], unassigned: [] });
    expect(screen.queryAllByTestId("dispatch-column")).toHaveLength(0);
    expect(screen.getByText("No inspectors yet")).toBeTruthy();
  });
});

describe("DispatchBoard drag-drop", () => {
  it("sends the dropped column AND the snapped instant in one write", async () => {
    const posted: Record<string, string>[] = [];
    renderBoard(BOARD, async ({ request }) => {
      const form = await request.formData();
      posted.push(Object.fromEntries(form) as Record<string, string>);
      return { ok: true, conflicts: [] };
    });

    const ada = screen.getAllByTestId("dispatch-column")[0];
    // 112px below the axis top = 09:00 on a 56px hour starting at 07:00.
    dragCardTo("Pine Rd", ada.querySelector("[data-dispatch-dropzone]")!, 112);

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({
      intent: "reschedule",
      inspectionId: "insp-3",
      leadInspectorId: "u-ada",
      scheduledStartMs: String(DAY_START_MS + 9 * 60 * 60_000),
    });
  });

  it("on the day the clock goes back, a drop at 09:00 writes 09:00 and not 08:00", async () => {
    // New York, 2026-11-01: midnight is still summer time and noon is winter time, so the day is 25 hours long.
    const board: DispatchPayload = { ...BOARD, date: "2026-11-01", dayStartMs: Date.UTC(2026, 10, 1, 4, 0, 0), noonMs: Date.UTC(2026, 10, 1, 17, 0, 0) };
    const posted: Record<string, string>[] = [];
    renderBoard(board, async ({ request }) => {
      posted.push(Object.fromEntries(await request.formData()) as Record<string, string>);
      return { ok: true, conflicts: [] };
    });
    const ada = screen.getAllByTestId("dispatch-column")[0];
    dragCardTo("Pine Rd", ada.querySelector("[data-dispatch-dropzone]")!, 112);
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].scheduledStartMs).toBe(String(Date.UTC(2026, 10, 1, 14, 0, 0)));
  });

  it("snaps a between-slots drop onto the tenant's booking lattice", async () => {
    const posted: Record<string, string>[] = [];
    renderBoard(BOARD, async ({ request }) => {
      const form = await request.formData();
      posted.push(Object.fromEntries(form) as Record<string, string>);
      return { ok: true, conflicts: [] };
    });

    const ada = screen.getAllByTestId("dispatch-column")[0];
    // 130px ≈ 09:19 — with a 30-minute interval the only honest answer is 09:30.
    dragCardTo("Pine Rd", ada.querySelector("[data-dispatch-dropzone]")!, 130);

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].scheduledStartMs).toBe(String(DAY_START_MS + (9 * 60 + 30) * 60_000));
  });

  it("unassigns with the time intact when a card is dropped on the lane", async () => {
    const posted: Record<string, string>[] = [];
    renderBoard(BOARD, async ({ request }) => {
      const form = await request.formData();
      posted.push(Object.fromEntries(form) as Record<string, string>);
      return { ok: true, conflicts: [] };
    });

    dragCardTo("Maple St", screen.getByTestId("dispatch-unassigned-lane"), 0);

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].leadInspectorId).toBe("");
    expect(posted[0].scheduledStartMs).toBe(String(DAY_START_MS + 9 * 60 * 60_000));
  });

  it("opens the conflict modal on a blocked drop instead of claiming success", async () => {
    renderBoard(BOARD, async () => ({
      ok: false,
      code: "SCHEDULE_CONFLICT",
      message: "blocked",
      conflicts: [{ inspectionId: "insp-9", propertyAddress: "77 Cedar Ln", date: "2027-03-15", inspectorId: "u-ada" }],
    }));

    const ada = screen.getAllByTestId("dispatch-column")[0];
    dragCardTo("Pine Rd", ada.querySelector("[data-dispatch-dropzone]")!, 112);

    await waitFor(() => expect(screen.getByText("77 Cedar Ln")).toBeTruthy());
    expect(screen.getByText("That slot is already taken")).toBeTruthy();
  });

  it("reads the dropped card from dataTransfer, not from a rendered state flush", async () => {
    // Found in Chrome: `dragstart` sets React state, and a drop that lands
    // before the re-render saw `null` and silently did nothing. Firing the drop
    // with NO preceding dragstart is that race, made deterministic.
    const posted: Record<string, string>[] = [];
    renderBoard(BOARD, async ({ request }) => {
      const form = await request.formData();
      posted.push(Object.fromEntries(form) as Record<string, string>);
      return { ok: true, conflicts: [] };
    });

    const ada = screen.getAllByTestId("dispatch-column")[0];
    const zone = ada.querySelector("[data-dispatch-dropzone]")!;
    const event = new MouseEvent("drop", { bubbles: true, cancelable: true, clientY: 112 });
    Object.defineProperty(event, "dataTransfer", { value: { getData: () => "i-3", setData: vi.fn() } });
    fireEvent(zone, event);

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].inspectionId).toBe("insp-3");
    expect(posted[0].leadInspectorId).toBe("u-ada");
  });

  it("marks only the moved card pending while the write is in flight", async () => {
    // #508 — the board used to freeze whole (pointer-events-none) while any
    // move was in flight. Now only the moved card is pending and the rest of
    // the board stays usable — including starting no second write, which the
    // guard refuses with a toast instead of a silent no-op.
    let resolveAction!: (value: unknown) => void;
    const posted: Record<string, string>[] = [];
    renderBoard(BOARD, async ({ request }) => {
      posted.push(Object.fromEntries(await request.formData()) as Record<string, string>);
      return new Promise((resolve) => { resolveAction = resolve; });
    });

    const ada = screen.getAllByTestId("dispatch-column")[0];
    dragCardTo("Pine Rd", ada.querySelector("[data-dispatch-dropzone]")!, 112);

    const pine = screen.getByText("Pine Rd").closest("[data-item-id]")!;
    await waitFor(() => expect(pine.getAttribute("data-pending")).toBe("true"));
    expect(pine.getAttribute("draggable")).toBe("false");
    expect(screen.getByText(/Moving…/)).toBeTruthy();
    // The rest of the board is not frozen: another card is still draggable.
    const maple = screen.getByText("Maple St").closest("[data-item-id]")!;
    expect(maple.getAttribute("data-pending")).toBeNull();
    expect(maple.getAttribute("draggable")).toBe("true");
    expect(screen.getByTestId("dispatch-board").className).not.toContain("pointer-events-none");

    // A second drop while the first is in flight is refused, out loud.
    mockPushToast.mockClear();
    dragCardTo("Maple St", ada.querySelector("[data-dispatch-dropzone]")!, 112);
    expect(mockPushToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringMatching(/Still moving/) }),
    );
    expect(posted).toHaveLength(1);

    resolveAction({ ok: true, conflicts: [] });
    await waitFor(() => expect(pine.getAttribute("data-pending")).toBeNull());
  });

  it("makes an all-day strip entry a real control, not a poster", () => {
    // The whole board read as read-only because EVERY card was in this strip and
    // the strip's entries had no link, no draggable and no handler anywhere up
    // six levels of ancestor. An untimed job is still a job someone opens.
    const board: DispatchPayload = {
      ...BOARD,
      items: [item({ id: "u-1", title: "Untimed Job", allDay: true, inspectionId: "insp-u", userId: "u-ada" })],
      unassigned: [],
    };
    renderBoard(board);
    const entry = screen.getByTestId("dispatch-all-day-entry");
    expect(entry.getAttribute("draggable")).toBe("true");
    expect(within(entry).getByRole("link").getAttribute("href")).toBe("/inspections/insp-u");
  });

  it("schedules an all-day job by dragging it from the strip onto an hour", async () => {
    const posted: Record<string, string>[] = [];
    const board: DispatchPayload = {
      ...BOARD,
      items: [item({ id: "u-1", title: "Untimed Job", allDay: true, inspectionId: "insp-u", userId: "u-ada" })],
      unassigned: [],
    };
    renderBoard(board, async ({ request }) => {
      const form = await request.formData();
      posted.push(Object.fromEntries(form) as Record<string, string>);
      return { ok: true, conflicts: [] };
    });

    const bo = screen.getAllByTestId("dispatch-column")[1];
    dragCardTo("Untimed Job", bo.querySelector("[data-dispatch-dropzone]")!, 112);

    await waitFor(() => expect(posted).toHaveLength(1));
    // One gesture, one write: the hour AND the new owner.
    expect(posted[0]).toMatchObject({
      inspectionId: "insp-u",
      leadInspectorId: "u-bo",
      scheduledStartMs: String(DAY_START_MS + 9 * 60 * 60_000),
    });
  });

  it("does not offer a company closure as a drag source", () => {
    renderBoard();
    const closure = screen.getByText(/Founders Day/);
    expect(closure.closest("[draggable=true]")).toBeNull();
    expect(isDraggableItem(item({ id: "h", kind: "company_holiday", allDay: true }))).toBe(false);
    expect(isDraggableItem(item({ id: "b", kind: "calendar_block", startTime: "09:00", userId: "u-ada" }))).toBe(false);
  });

  it("names the fix when an untimed job is dropped on the lane, instead of the generic failure", () => {
    mockPushToast.mockClear();
    const board: DispatchPayload = {
      ...BOARD,
      items: [item({ id: "u-1", title: "Untimed Job", allDay: true, inspectionId: "insp-u" })],
      unassigned: [item({ id: "u-1", title: "Untimed Job", allDay: true, inspectionId: "insp-u" })],
    };
    const posted: Record<string, string>[] = [];
    renderBoard(board, async ({ request }) => {
      posted.push(Object.fromEntries(await request.formData()) as Record<string, string>);
      return { ok: true, conflicts: [] };
    });

    // No start time: there is no instant to carry into the unassign write.
    dragCardTo("Untimed Job", screen.getByTestId("dispatch-unassigned-lane"), 0);

    expect(posted).toHaveLength(0);
    expect(mockPushToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringMatching(/can't be unassigned/) }),
    );
  });
});

describe("dispatch-helpers", () => {
  it("snaps to the tenant interval, never to a prettier number", () => {
    expect(snapMinute(9 * 60 + 19, 30)).toBe(9 * 60 + 30);
    expect(snapMinute(9 * 60 + 14, 30)).toBe(9 * 60);
    expect(snapMinute(9 * 60 + 7, 15)).toBe(9 * 60);
    expect(snapMinute(9 * 60 + 8, 15)).toBe(9 * 60 + 15);
    // A zero/garbage interval must not divide by zero into NaN minutes.
    expect(snapMinute(9 * 60 + 19, 0)).toBe(9 * 60 + 30);
  });

  it("clamps a drop past either end of the axis back onto it", () => {
    expect(minuteFromOffsetY(-500, 30)).toBe(BOARD_START_HOUR * 60);
    expect(minuteFromOffsetY(99_999, 30)).toBe(19 * 60);
  });


  it("places a card at the pixel its start hour implies", () => {
    const geometry = cardGeometry(item({ id: "x", startTime: "09:00", endTime: "11:00" }));
    expect(geometry).not.toBeNull();
    expect(geometry?.topPx).toBe((9 - BOARD_START_HOUR) * HOUR_HEIGHT_PX);
    expect(geometry?.heightPx).toBe(2 * HOUR_HEIGHT_PX);
    expect(geometry?.clippedStart).toBe(false);
  });

  it("gives an end-less card a default span instead of a zero-height sliver", () => {
    const geometry = cardGeometry(item({ id: "x", startTime: "09:00" }));
    expect(geometry?.heightPx).toBe(HOUR_HEIGHT_PX);
  });

  it("clamps a pre-dawn job into view and says it is clipped", () => {
    const geometry = cardGeometry(item({ id: "x", startTime: "05:00", endTime: "06:00" }));
    expect(geometry).not.toBeNull();
    expect(geometry?.topPx).toBe(0);
    expect(geometry?.clippedStart).toBe(true);
  });

  it("has no geometry for an all-day item, so it cannot land at a random hour", () => {
    expect(cardGeometry(item({ id: "x", allDay: true, startTime: "09:00" }))).toBeNull();
    expect(cardGeometry(item({ id: "y" }))).toBeNull();
  });

  it("keeps a company holiday out of a person's column even when it has a userId", () => {
    const items = [item({ id: "h", kind: "company_holiday", title: "Closed", allDay: true, userId: "u-ada" })];
    expect(bucketColumn(items, "u-ada").untimed).toHaveLength(0);
    expect(closureItems(items)).toHaveLength(1);
  });

  it("sorts a column by start time, not by feed order", () => {
    const items = [
      item({ id: "late", startTime: "15:00", userId: "u-ada" }),
      item({ id: "early", startTime: "08:00", userId: "u-ada" }),
    ];
    expect(bucketColumn(items, "u-ada").timed.map((i) => i.id)).toEqual(["early", "late"]);
  });

  it("steps civil dates across a month boundary and a DST spring-forward without drifting", () => {
    expect(shiftCivilDate("2027-02-28", 1)).toBe("2027-03-01");
    expect(shiftCivilDate("2027-01-01", -1)).toBe("2026-12-31");
    // US DST begins 2027-03-14; a day step must still be exactly one day.
    expect(shiftCivilDate("2027-03-14", 1)).toBe("2027-03-15");
  });

  it("returns the Monday-first week containing the date (#508)", () => {
    // 2027-03-15 is a Monday; the week straddles the DST spring-forward (03-14).
    const week = [
      "2027-03-15", "2027-03-16", "2027-03-17", "2027-03-18",
      "2027-03-19", "2027-03-20", "2027-03-21",
    ];
    expect(weekDates("2027-03-15")).toEqual(week);
    expect(weekDates("2027-03-17")).toEqual(week);
    expect(weekDates("2027-03-21")).toEqual(week);
  });

  it("steps the week strip across a month boundary", () => {
    // 2027-02-28 is a Sunday: its week starts the previous Monday.
    expect(weekDates("2027-02-28")).toEqual([
      "2027-02-22", "2027-02-23", "2027-02-24", "2027-02-25",
      "2027-02-26", "2027-02-27", "2027-02-28",
    ]);
    expect(weekDates("not-a-date")).toEqual([]);
  });
});
