// @vitest-environment happy-dom
/**
 * #505 — the post-publish banner says delivery follows the automation rules
 * and must say WHERE to check it: the link goes to the Communication
 * section's Outbox, the per-recipient delivery record.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { PublishNotice } from "./PublishNotice";

afterEach(cleanup);

describe("PublishNotice", () => {
    it("links the delivery check to the Communication section", () => {
        render(<PublishNotice show notice={null} />);
        const link = screen.getByRole("link", { name: /check delivery status/i });
        expect(link.getAttribute("href")).toBe("#hub-communication");
    });

    it("still states that delivery follows the automation rules", () => {
        render(<PublishNotice show notice={null} />);
        expect(screen.getByText(/Delivery follows this company's report-published automation rules/i)).toBeTruthy();
    });

    it("restates the amendment notice choice when one was offered", () => {
        render(<PublishNotice show notice={{ offered: true, notified: true }} />);
        expect(screen.getByText(/report-updated notices were queued/i)).toBeTruthy();
        expect(screen.getByRole("link", { name: /check delivery status/i })).toBeTruthy();
    });

    it("renders nothing once dismissed", () => {
        render(<PublishNotice show notice={null} />);
        fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
        expect(screen.queryByText(/Report published/i)).toBeNull();
    });

    it("renders nothing when there was no publish", () => {
        render(<PublishNotice show={false} notice={null} />);
        expect(screen.queryByText(/Report published/i)).toBeNull();
    });
});
