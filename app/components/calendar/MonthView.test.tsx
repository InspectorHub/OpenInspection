// @vitest-environment happy-dom
/**
 * #501 — month event rows are 36px touch targets, and "+N more" is a real
 * control that jumps to Day view for that date instead of a plain span the
 * 4th job on a busy day could never be opened from.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MonthView } from "./MonthView";
import type { CalendarEvent } from "./calendar-helpers";

function event(id: string, civilDate: string): CalendarEvent {
    return {
        id,
        title: `Job ${id}`,
        start: `${civilDate}T09:00:00.000Z`,
        civilDate,
        startTime: "09:00",
        extendedProps: { kind: "inspection" },
    };
}

describe("MonthView (#501)", () => {
    it("+N more jumps to Day view for that date", () => {
        const onShowDay = vi.fn();
        const day = "2026-08-04";
        const events = [event("a", day), event("b", day), event("c", day), event("d", day)];
        render(
            <MonthView
                firstDay={2}
                daysInMonth={31}
                year={2026}
                month={7}
                getEventsForDate={(d) => (d === day ? events : [])}
                isToday={() => false}
                handleDayClick={vi.fn()}
                setDragTarget={vi.fn()}
                handleDrop={vi.fn()}
                handleEventClick={vi.fn()}
                onShowDay={onShowDay}
            />,
        );
        fireEvent.click(screen.getByRole("button", { name: "+1 more" }));
        expect(onShowDay).toHaveBeenCalledWith(day);
    });

    it("month event rows are 36px minimum", () => {
        const day = "2026-08-04";
        render(
            <MonthView
                firstDay={2}
                daysInMonth={31}
                year={2026}
                month={7}
                getEventsForDate={(d) => (d === day ? [event("a", day)] : [])}
                isToday={() => false}
                handleDayClick={vi.fn()}
                setDragTarget={vi.fn()}
                handleDrop={vi.fn()}
                handleEventClick={vi.fn()}
                onShowDay={vi.fn()}
            />,
        );
        expect(screen.getByRole("button", { name: "Job a" }).className).toContain("min-h-9");
    });
});
