// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PhoneConnectionStatus } from "./PhoneConnectionStatus";
import type { MediaDrainStatus } from "../hooks/useMediaDrain";

const idle: MediaDrainStatus = { draining: false, total: 0, uploaded: 0, failed: 0, lastFinishedAt: null };

function renderStatus(over: Partial<React.ComponentProps<typeof PhoneConnectionStatus>> = {}) {
  const onRetry = vi.fn();
  render(
    <PhoneConnectionStatus online queued={0} drain={idle} onRetry={onRetry} {...over} />,
  );
  return { onRetry };
}

describe("PhoneConnectionStatus (#490)", () => {
  it("says nothing when online with an empty queue", () => {
    renderStatus();
    expect(screen.queryByTestId("phone-connection-status")).toBeNull();
    cleanup();
  });

  it("shows Offline, with the queued count when photos are waiting", () => {
    renderStatus({ online: false });
    const el = screen.getByTestId("phone-connection-status");
    expect(el.getAttribute("data-state")).toBe("offline");
    expect(el.textContent).toContain("Offline");
    cleanup();
    renderStatus({ online: false, queued: 3 });
    expect(screen.getByTestId("phone-connection-status").textContent).toContain("3 photos waiting to upload");
    cleanup();
  });

  it("shows drain progress as a count, and a stalled queue with a Retry that re-runs the drain", () => {
    renderStatus({ drain: { ...idle, draining: true, total: 12, uploaded: 2, failed: 1 } });
    const draining = screen.getByTestId("phone-connection-status");
    expect(draining.getAttribute("data-state")).toBe("draining");
    expect(draining.textContent).toContain("Uploading 3 of 12 photos");
    cleanup();
    const { onRetry } = renderStatus({ queued: 4, drain: { ...idle, lastFinishedAt: Date.now() } });
    const waiting = screen.getByTestId("phone-connection-status");
    expect(waiting.getAttribute("data-state")).toBe("waiting");
    expect(waiting.textContent).toContain("4 photos waiting to upload");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    cleanup();
  });

  it("offers no Retry while offline — it could not work there", () => {
    renderStatus({ online: false, queued: 2 });
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    cleanup();
  });
});
