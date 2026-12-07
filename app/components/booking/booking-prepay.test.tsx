// @vitest-environment happy-dom
/**
 * BookingPrepayPanel: the deposit hold is minted once and confirmed once.
 *
 * The panel mints a card HOLD against a booking draft (issue #509) — the
 * booking does not exist yet, so a double mint is two chargeable holds and
 * a double confirm is two capture attempts on the same one. The pending
 * button only goes inert after React renders, which is too late for the
 * second event in the same frame.
 *
 * The hold also has a status the panel must respect: only `requires_capture`
 * authorizes the booking. A confirm that resolves any other way is not a
 * hold to book on, and a decline must say so plainly — no booking was made,
 * the opposite of the post-booking panel's copy.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, cleanup, act, fireEvent, screen } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import { BookingPrepayPanel } from "./BookingPrepayPanel";

const stripe = vi.hoisted(() => ({ confirmPayment: vi.fn() }));
vi.mock("@stripe/stripe-js", () => ({ loadStripe: vi.fn(() => Promise.resolve(null)) }));
vi.mock("@stripe/react-stripe-js", () => ({
    Elements: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    PaymentElement: () => null,
    useStripe: () => stripe,
    useElements: () => ({}),
}));

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const intentResponse = () =>
    new Response(JSON.stringify({ data: { clientSecret: "cs_1", publishableKey: "pk_1" } }), { status: 200 });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
    fetchMock = vi.fn(() => Promise.resolve(intentResponse()));
    vi.stubGlobal("fetch", fetchMock);
    stripe.confirmPayment.mockReset();
});
afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

function mount(over: Record<string, unknown> = {}) {
    const onAuthorized = vi.fn();
    const onResetDraft = vi.fn();
    const Stub = createRoutesStub([{
        path: "/",
        Component: () => (
            <BookingPrepayPanel
                tenant="acme"
                serviceIds={["svc-1"]}
                depositCents={9000}
                currency="USD"
                companyName="Acme"
                draftToken="draft-1"
                authorizedIntentId={null}
                onAuthorized={onAuthorized}
                onBeginPayment={() => {}}
                onResetDraft={onResetDraft}
                {...(over as object)}
            />
        ),
    }]);
    const result = render(<Stub initialEntries={["/"]} />);
    return { ...result, onAuthorized, onResetDraft };
}

describe("BookingPrepayPanel hold mint", () => {
    it("mints ONE draft hold for two same-frame clicks, against the draft", async () => {
        mount();
        const start = screen.getByRole("button", { name: /Pay \$90\.00 deposit/ });
        act(() => { start.click(); start.click(); });
        await settle();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock).toHaveBeenCalledWith(
            "/api/public/book/acme/deposit-intent",
            expect.objectContaining({
                body: JSON.stringify({ services: [{ serviceId: "svc-1" }], draftToken: "draft-1" }),
            }),
        );
    });

    it("CONTROL - a single click mints the hold and mounts the card form", async () => {
        const { container } = mount();
        act(() => { screen.getByRole("button", { name: /Pay \$90\.00 deposit/ }).click(); });
        await settle();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(container.querySelector("form")).not.toBeNull();
    });

    it("says the payment could not be started when the mint fails", async () => {
        fetchMock.mockResolvedValue(new Response("{}", { status: 500 }));
        mount();
        act(() => { screen.getByRole("button", { name: /Pay \$90\.00 deposit/ }).click(); });
        await settle();
        expect(screen.getByText(/could not be started/i)).toBeTruthy();
    });
});

describe("BookingPrepayPanel hold confirm", () => {
    it("authorizes the booking ONCE for two same-frame submits, and again after a decline", async () => {
        stripe.confirmPayment.mockResolvedValue({
            paymentIntent: { id: "pi_1", status: "requires_capture" },
        });
        const { container, onAuthorized } = mount();
        act(() => { screen.getByRole("button", { name: /Pay \$90\.00 deposit/ }).click(); });
        await settle();
        const form = container.querySelector("form") as HTMLFormElement;
        act(() => { fireEvent.submit(form); fireEvent.submit(form); });
        await settle();
        expect(stripe.confirmPayment).toHaveBeenCalledTimes(1);
        expect(onAuthorized).toHaveBeenCalledTimes(1);
        expect(onAuthorized).toHaveBeenCalledWith("pi_1");
    });

    it("declines without authorizing, says no booking was made, and lets the visitor retry", async () => {
        stripe.confirmPayment
            .mockResolvedValueOnce({ error: { message: "Your card was declined." } })
            .mockResolvedValueOnce({ paymentIntent: { id: "pi_1", status: "requires_capture" } });
        const { container, onAuthorized } = mount();
        act(() => { screen.getByRole("button", { name: /Pay \$90\.00 deposit/ }).click(); });
        await settle();
        const form = container.querySelector("form") as HTMLFormElement;
        act(() => { fireEvent.submit(form); });
        await settle();
        expect(onAuthorized).not.toHaveBeenCalled();
        expect(screen.getByText(/Your card was declined/)).toBeTruthy();
        // DISCRIMINATING: the post-booking panel says the appointment is
        // still booked. Here there is no appointment.
        expect(screen.getByText(/no booking was made/i)).toBeTruthy();

        act(() => { fireEvent.submit(form); });
        await settle();
        expect(stripe.confirmPayment).toHaveBeenCalledTimes(2);
        expect(onAuthorized).toHaveBeenCalledWith("pi_1");
    });

    it("does NOT authorize on a confirm that resolves to any other status", async () => {
        stripe.confirmPayment.mockResolvedValue({
            paymentIntent: { id: "pi_1", status: "succeeded" },
        });
        const { container, onAuthorized } = mount();
        act(() => { screen.getByRole("button", { name: /Pay \$90\.00 deposit/ }).click(); });
        await settle();
        const form = container.querySelector("form") as HTMLFormElement;
        act(() => { fireEvent.submit(form); });
        await settle();
        expect(onAuthorized).not.toHaveBeenCalled();
        expect(screen.getByText(/could not be charged/i)).toBeTruthy();
    });
});

describe("BookingPrepayPanel authorized state", () => {
    it("renders the authorized state from the prop and mints nothing", () => {
        const { onResetDraft } = mount({ authorizedIntentId: "pi_1" });
        expect(screen.getByText(/Deposit authorized on your card/)).toBeTruthy();
        expect(fetchMock).not.toHaveBeenCalled();
        expect(screen.queryByRole("button", { name: /Pay \$90\.00 deposit/ })).toBeNull();

        act(() => { screen.getByRole("button", { name: /Use a different card/ }).click(); });
        expect(onResetDraft).toHaveBeenCalledTimes(1);
    });
});
