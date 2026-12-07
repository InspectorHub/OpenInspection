// @vitest-environment happy-dom
/**
 * #513 — landing on an inspection just created toasts once ("Inspection
 * created") and strips the `?created=1` marker so a refresh does not
 * re-toast. No marker, no toast.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import { ToastPortal } from "~/components/Toast";
import { useCreatedToast } from "~/hooks/useCreatedToast";

afterEach(cleanup);

function Landing() {
    useCreatedToast();
    return <p>Landing page</p>;
}

function renderLanding(url: string) {
    const Stub = createRoutesStub([{ path: "/inspections/:id", Component: Landing }]);
    return render(
        <>
            <Stub initialEntries={[url]} />
            <ToastPortal />
        </>,
    );
}

describe("useCreatedToast (#513)", () => {
    it("toasts once on ?created=1", async () => {
        renderLanding("/inspections/abc?created=1");
        await waitFor(() => expect(screen.getByText("Inspection created.")).toBeTruthy());
        // Once, not once per render: the marker is consumed, so a later
        // re-render does not stack a second toast.
        await new Promise((resolve) => setTimeout(resolve, 200));
        expect(screen.getAllByText("Inspection created.")).toHaveLength(1);
    });

    it("stays silent with no marker", async () => {
        renderLanding("/inspections/abc");
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(screen.queryByText("Inspection created.")).toBeNull();
    });
});
