// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { ReviewPanel } from "./ReviewPanel";
import type { NewInspectionSummary } from "~/lib/wizard-review";

// The panel renders a scheduled datetime, so it reads the session display
// preferences (#270). These hooks go through useRouteLoaderData, which throws
// outside a data router — this suite renders bare, so it stubs them.
vi.mock("~/hooks/useSessionContext", () => ({
    useInspectionDateTimeFormat: () => ({ locale: "en-US", dateFormat: "us", timeFormat: "12h" }),
}));

afterEach(cleanup);

const FULL: NewInspectionSummary = {
    address: "412 Alder Court, Springfield, IL",
    template: "Mold Inspection",
    client: "Dana Whitfield · dana@example.com",
    agent: "Ray Agent",
    services: { names: ["Full Home Inspection"], totalCents: 45000 },
    assignee: "Sam Owner",
};

const EMPTY: NewInspectionSummary = {
    address: "",
    template: null,
    client: null,
    agent: null,
    services: null,
    assignee: null,
};

function renderPanel(summary: NewInspectionSummary, onJump = vi.fn()) {
    render(
        <ReviewPanel
            summary={summary}
            scheduledIso="2026-07-25T09:00:00.000Z"
            timeZone="UTC"
            currentStep="confirm"
            onJump={onJump}
        />,
    );
    return onJump;
}

/**
 * The review was the bottom half of the last step: read once, at the end, in
 * plain text. Correcting a wrong template meant pressing Back three times and
 * knowing which step owned it. Every row is now the way to the step that decides
 * it — which is also what makes the panel worth keeping on screen throughout.
 */
describe("ReviewPanel — every row goes to the step that owns it", () => {
    it("sends the address and the template to Property", () => {
        const onJump = renderPanel(FULL);
        fireEvent.click(screen.getByText(FULL.address));
        expect(onJump).toHaveBeenCalledWith("property");
        onJump.mockClear();
        fireEvent.click(screen.getByText("Mold Inspection"));
        expect(onJump).toHaveBeenCalledWith("property");
    });

    it("sends the client and the agent to People", () => {
        const onJump = renderPanel(FULL);
        fireEvent.click(screen.getByText(/Dana Whitfield/));
        expect(onJump).toHaveBeenCalledWith("people");
        onJump.mockClear();
        fireEvent.click(screen.getByText("Ray Agent"));
        expect(onJump).toHaveBeenCalledWith("people");
    });

    it("sends the services line to Services", () => {
        const onJump = renderPanel(FULL);
        fireEvent.click(screen.getByText(/Full Home Inspection/));
        expect(onJump).toHaveBeenCalledWith("services");
    });

    it("sends the schedule and the assignee to Confirm", () => {
        const onJump = renderPanel(FULL);
        fireEvent.click(screen.getByText("Sam Owner"));
        expect(onJump).toHaveBeenCalledWith("confirm");
    });
});

describe("ReviewPanel — what it says when it has nothing to say", () => {
    it("omits rows with no answer rather than showing them blank", () => {
        renderPanel(EMPTY);
        // People and Services are legal skips; "Client: —" reads like a field
        // someone forgot to fill.
        expect(screen.queryByText(/client/i)).toBeNull();
        expect(screen.queryByText(/agent/i)).toBeNull();
    });

    it("says it will fill in, instead of looking broken", () => {
        renderPanel(EMPTY);
        expect(screen.getByText(/fills in as you go/i)).toBeTruthy();
    });

    it("names the viewer as the inspector when nothing else is known", () => {
        renderPanel(EMPTY);
        expect(screen.getByText("You")).toBeTruthy();
    });

    it("does not name office staff as the inspector: with none chosen it says the job is not assigned yet", () => {
        render(
            <ReviewPanel
                summary={EMPTY}
                scheduledIso="2026-07-25T09:00:00.000Z"
                timeZone="UTC"
                currentStep="confirm"
                viewerCanInspect={false}
                onJump={vi.fn()}
            />,
        );
        expect(screen.getByText("Not assigned yet")).toBeTruthy();
        expect(screen.queryByText("You")).toBeNull();
    });
});

describe("ReviewPanel — hidden prices", () => {
    it("shows the service names without an amount when the total is unknown", () => {
        renderPanel({ ...FULL, services: { names: ["Full Home Inspection"], totalCents: null } });
        const text = document.body.textContent ?? "";
        expect(text).toContain("Full Home Inspection");
        expect(text).not.toContain("$0.00");
        expect(text).not.toContain("Full Home Inspection ·");
    });
});

/**
 * #503 — the date defaults to today, so a rushed inspector could book the
 * wrong day and only learn the date was a company holiday at Confirm, after
 * every other step. The block (and the advisory overlap) is stated in this
 * panel from step 1, and jumps to the step that can change the date.
 */
describe("ReviewPanel — schedule and holiday state from step 1 (#503)", () => {
    function renderSchedulePanel(props: {
        holidayEffect?: "none" | "block" | "advisory";
        holidayName?: string | null;
        conflictCount?: number;
    }) {
        const onJump = vi.fn();
        render(
            <ReviewPanel
                summary={FULL}
                scheduledIso="2026-07-25T09:00:00.000Z"
                timeZone="UTC"
                currentStep="property"
                holidayEffect={props.holidayEffect}
                holidayName={props.holidayName}
                conflictCount={props.conflictCount}
                onJump={onJump}
            />,
        );
        return onJump;
    }

    it("states a holiday block and jumps to Confirm", () => {
        const onJump = renderSchedulePanel({ holidayEffect: "block", holidayName: "Founders Day" });
        const blocked = screen.getByText(/Founders Day.*bookings blocked/i);
        expect(blocked).toBeTruthy();
        fireEvent.click(blocked);
        expect(onJump).toHaveBeenCalledWith("confirm");
    });

    it("states a block even when the holiday has no name", () => {
        renderSchedulePanel({ holidayEffect: "block", holidayName: null });
        expect(screen.getByText(/Company closed day.*bookings blocked/i)).toBeTruthy();
    });

    it("states an advisory holiday without the block wording", () => {
        renderSchedulePanel({ holidayEffect: "advisory", holidayName: "Founders Day" });
        expect(screen.getByText("Founders Day")).toBeTruthy();
        expect(screen.queryByText(/bookings blocked/i)).toBeNull();
    });

    it("states an overlap count, singular and plural", () => {
        renderSchedulePanel({ conflictCount: 1 });
        expect(screen.getByText("1 overlapping inspection")).toBeTruthy();
        cleanup();
        renderSchedulePanel({ conflictCount: 3 });
        expect(screen.getByText("3 overlapping inspections")).toBeTruthy();
    });

    it("says nothing about the schedule state when no check has run", () => {
        renderSchedulePanel({});
        expect(screen.queryByText(/blocked/i)).toBeNull();
        expect(screen.queryByText(/overlapping/i)).toBeNull();
    });
});

describe("ReviewPanel — empty services", () => {
    it("states the empty selection as a warning row with its $0.00, jumping to Services", () => {
        const onJump = vi.fn();
        render(
            <ReviewPanel
                summary={{ ...FULL, services: null }}
                scheduledIso="2026-07-25T09:00:00.000Z"
                timeZone="UTC"
                currentStep="confirm"
                servicesEmpty
                servicesTotalVisible
                onJump={onJump}
            />,
        );
        const row = screen.getByText(/No services selected/);
        expect(row.textContent).toContain("$0.00");
        fireEvent.click(row);
        expect(onJump).toHaveBeenCalledWith("services");
    });

    it("omits the $0.00 for a viewer who may not see prices", () => {
        render(
            <ReviewPanel
                summary={{ ...FULL, services: null }}
                scheduledIso="2026-07-25T09:00:00.000Z"
                timeZone="UTC"
                currentStep="confirm"
                servicesEmpty
                onJump={vi.fn()}
            />,
        );
        expect(screen.getByText(/No services selected/)).toBeTruthy();
        expect(document.body.textContent).not.toContain("$0.00");
    });
});
