// @vitest-environment happy-dom
/**
 * When nobody has set a timezone, the Schedule step reads the typed time in
 * this device's zone. It used to call that "the workspace timezone", which
 * was false, and said nothing about the missing setting. Now the hint names
 * the zone plainly and a warning offers the settings page — without blocking
 * scheduling, because a booking in the device zone beats no booking.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, screen } from "@testing-library/react";
import { HubUiProvider, ScheduleStep } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

afterEach(cleanup);

function renderStep(declared: boolean) {
    return render(
        <HubUiProvider messages={hubMessages}>
            <ScheduleStep
                date="2026-12-28"
                setDate={vi.fn()}
                time="09:00"
                setTime={vi.fn()}
                locale="en-US"
                timeZone="America/Denver"
                timeZoneDeclared={declared}
                timeZoneSettingsHref="/settings/workspace?setup=timezone"
            />
        </HubUiProvider>,
    );
}

describe("ScheduleStep — undeclared timezone", () => {
    it("warns, names the device zone honestly, and links to settings", () => {
        const { container } = renderStep(false);
        expect(container.textContent).toContain("No timezone is set yet");
        expect(container.textContent).toContain("America/Denver");
        expect(container.textContent).not.toContain("workspace timezone");
        const link = screen.getByRole("link", { name: "Set timezone" });
        expect(link.getAttribute("href")).toBe("/settings/workspace?setup=timezone");
        // Not a block: the date and time fields stay usable.
        const date = container.querySelector<HTMLInputElement>('input[type="date"]');
        const time = container.querySelector<HTMLInputElement>('input[type="time"]');
        expect(date?.disabled).toBe(false);
        expect(date?.readOnly).toBe(false);
        expect(time?.disabled).toBe(false);
        expect(time?.readOnly).toBe(false);
    });

    it("CONTROL - a declared zone shows no warning", () => {
        const { container } = renderStep(true);
        expect(container.textContent).toContain("Times are in America/Denver.");
        expect(container.textContent).not.toContain("No timezone is set yet");
        expect(screen.queryByRole("link", { name: "Set timezone" })).toBeNull();
    });
});
