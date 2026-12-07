// @vitest-environment happy-dom
/**
 * #501 — the calendar event modal is the touch/keyboard alternative to
 * drag-and-drop: a "Move to…" date picker that submits the same reschedule
 * as a drop. External busy time, which used to swallow the tap entirely,
 * opens the modal and says so.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { createRoutesStub } from "react-router";

import { CalendarEventModal } from "./CalendarEventModal";
import { calendarItemToEvent, type CalendarItem } from "./calendar-helpers";

const INSPECTION: CalendarItem = {
    id: "insp-9",
    kind: "inspection",
    title: "742 Evergreen Terrace",
    start: "2026-08-04T09:00:00.000Z",
    end: "2026-08-04T10:00:00.000Z",
    civilDate: "2026-08-04",
    startTime: "09:00",
    endTime: "10:00",
    allDay: false,
    inspectionId: "insp-9",
    meta: { status: "scheduled" },
};

const BUSY: CalendarItem = {
    id: "busy-1",
    kind: "external_busy",
    title: "Busy",
    start: "2026-08-04T13:00:00.000Z",
    end: "2026-08-04T14:00:00.000Z",
    civilDate: "2026-08-04",
    startTime: "13:00",
    endTime: "14:00",
    allDay: false,
};

function renderModal(item: CalendarItem, onMove = vi.fn()) {
    const onClose = vi.fn();
    const Stub = createRoutesStub([
        {
            path: "/calendar",
            Component: () => (
                <CalendarEventModal
                    event={calendarItemToEvent(item)}
                    open
                    displayTz="America/New_York"
                    locale="en-US"
                    onClose={onClose}
                    onMove={onMove}
                />
            ),
        },
    ]);
    render(<Stub initialEntries={["/calendar"]} />);
    return { onMove, onClose };
}

describe("CalendarEventModal move picker (#501)", () => {
    it("moves an inspection to the picked date and closes", () => {
        const { onMove, onClose } = renderModal(INSPECTION);
        expect(screen.getByText("Move to…")).toBeTruthy();
        const dateInput = screen.getByLabelText("New date") as HTMLInputElement;
        expect(dateInput.value).toBe("2026-08-04");
        fireEvent.change(dateInput, { target: { value: "2026-08-06" } });
        fireEvent.click(screen.getByRole("button", { name: "Move" }));
        expect(onMove).toHaveBeenCalledWith("insp-9", "2026-08-06");
        expect(onClose).toHaveBeenCalled();
    });

    it("disables Move when the picked date is the day it is already on", () => {
        renderModal(INSPECTION);
        expect((screen.getByRole("button", { name: "Move" }) as HTMLButtonElement).disabled).toBe(true);
    });

    it("offers no picker for an event that cannot be dragged", () => {
        renderModal({ ...INSPECTION, kind: "company_holiday", id: "holiday:2026-08-04", inspectionId: undefined });
        expect(screen.queryByText("Move to…")).toBeNull();
    });

    it("external busy time opens and says so instead of swallowing the tap", () => {
        renderModal(BUSY);
        expect(document.body.textContent).toContain("Busy — no details available.");
        expect(screen.queryByText("Move to…")).toBeNull();
    });
});
