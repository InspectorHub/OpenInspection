// @vitest-environment happy-dom
/**
 * What the client is told about the deposit, and when.
 *
 * Two rules, and both of them are about not surprising anyone:
 *
 *  1. The amount is stated BEFORE the client commits. A charge discovered
 *     after clicking Book is a chargeback and a review, so the services step
 *     and the confirm summary both quote it, and both say it comes off the
 *     total rather than on top.
 *  2. The payment step only exists AFTER the booking does, and only when the
 *     SERVER says money is owed. A workspace with no deposit configured sees
 *     no payment step at all — the client-side quote can never conjure one,
 *     because the figure the panel charges is the one the server froze.
 */
import { describe, it, expect, vi } from "vitest";
import { render, fireEvent, screen, waitFor } from "@testing-library/react";
import { createRoutesStub } from "react-router";

import BookingPage from "~/routes/public/booking";

/**
 * A date the booking rules accept, computed rather than written down.
 *
 * These fixtures used to hardcode `2026-09-01`, which silently became a date in
 * the past and — once F42 started refusing those — stopped the wizard at the
 * schedule step. A booking fixture cannot carry a literal date: the rule it has
 * to satisfy is relative to today.
 */
function bookableDate(): string {
  const d = new Date(Date.now() + 30 * 86_400_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}


type DepositPolicy = { type: "none" | "percent" | "fixed"; percent?: number; amountCents?: number } | null;
type BookingService = { id: string; name: string; price: number; duration: number; depositPolicy: DepositPolicy };

const BASE_SERVICES: BookingService[] = [
  { id: "svc-1", name: "Full Inspection", price: 45000, duration: 180, depositPolicy: null },
  { id: "svc-2", name: "Radon", price: 9500, duration: 60, depositPolicy: null },
];

const BASE_PROFILE = {
  company: "Acme Inspections",
  services: BASE_SERVICES,
  inspectors: [],
  allowInspectorChoice: false,
  bookingOpen: true,
  turnstileSiteKey: null,
  conciergeReviewRequired: false,
  currency: "USD",
  depositPolicy: null as DepositPolicy,
  paymentsAvailable: true,
};

/** `| undefined` so a test can model a server that never sends a field. */
type ProfileOverrides = { [K in keyof typeof BASE_PROFILE]?: (typeof BASE_PROFILE)[K] | undefined };

function renderBooking(profile: ProfileOverrides = {}) {
  const Stub = createRoutesStub([
    {
      path: "/book/:tenant",
      Component: BookingPage,
      loader: () => ({
        profile: { ...BASE_PROFILE, ...profile },
        preselected: null, error: null, tenant: "acme", agentRefSlug: null,
        brand: {}, privacyUrl: null, termsUrl: null, agentBooking: null,
      }),
      action: async () => ({ ok: true }),
    },
  ]);
  return render(<Stub initialEntries={["/book/acme"]} />);
}

/** Walk the wizard to the step named, filling only what each gate requires. */
async function walkTo(step: "services" | "confirm") {
  fireEvent.change(await screen.findByPlaceholderText(/123 Main St/i), { target: { value: "123 Main St" } });
  fireEvent.click(await screen.findByText("Continue"));
  fireEvent.click(await screen.findByText("Full Inspection"));
  if (step === "services") return;
  fireEvent.click(await screen.findByText("Continue"));
  fireEvent.change(screen.getByPlaceholderText("Jane Doe"), { target: { value: "Jane Doe" } });
  fireEvent.change(screen.getByPlaceholderText("jane@example.com"), { target: { value: "jane@example.com" } });
  const date = document.querySelector("input[type='date']") as HTMLInputElement;
  fireEvent.change(date, { target: { value: bookableDate() } });
  fireEvent.click(await screen.findByText("Continue"));
}

describe("the deposit is quoted before the client commits", () => {
  it("states the amount on the services step, and that it comes off the total", async () => {
    renderBooking({ depositPolicy: { type: "percent", percent: 20 } });
    await walkTo("services");
    expect(await screen.findByText(/\$90\.00 is collected when you book/)).toBeTruthy();
    expect(screen.getByText(/comes off the total, not on top of it/)).toBeTruthy();
  });

  it("repeats it as a line on the confirm summary", async () => {
    renderBooking({ depositPolicy: { type: "percent", percent: 20 } });
    await walkTo("confirm");
    expect(await screen.findByText("Deposit due today")).toBeTruthy();
    expect(screen.getByText(/A \$90\.00 deposit is due to confirm this booking/)).toBeTruthy();
  });

  it("says nothing at all when the workspace asks for no deposit", async () => {
    renderBooking({ depositPolicy: null });
    await walkTo("confirm");
    expect(screen.queryByText("Deposit due today")).toBeNull();
    expect(screen.queryByText(/deposit/i)).toBeNull();
  });

  it("honours a service that opted out, so the quote matches what will be charged", async () => {
    renderBooking({
      depositPolicy: { type: "percent", percent: 20 },
      services: [{ id: "svc-1", name: "Full Inspection", price: 45000, duration: 180, depositPolicy: { type: "none" } }],
    });
    await walkTo("services");
    // Nothing is owed, so nothing is said — the alternative is quoting a figure
    // the server will not charge.
    expect(screen.queryByText(/is collected when you book/)).toBeNull();
  });
});

// #509 — the hold is collected BEFORE the booking exists, so there is no
// pay-after-booking step any more: without an authorized hold the confirm
// click is refused and nothing is submitted, and the appointment is not
// booked yet, so no panel may say it is.
describe("the hold is collected before the booking exists", () => {
  const submitBooking = async (response: unknown) => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(response), { status: 200, headers: { "content-type": "application/json" } }),
    );
    renderBooking({ depositPolicy: { type: "percent", percent: 20 } });
    await walkTo("confirm");
    return fetchSpy;
  };

  it("refuses to submit without the hold, and says the deposit comes first", async () => {
    const fetchSpy = await submitBooking({ success: true, data: { success: true, inspectionId: "insp-a", depositRequiredCents: 9000 } });
    // The hold panel is on the confirm step, before the booking exists.
    expect(await screen.findByText("Deposit to confirm your booking")).toBeTruthy();
    // Walking the wizard may fetch availability; only the submit click counts.
    fetchSpy.mockClear();
    fireEvent.click(await screen.findByText("Request Inspection"));
    // The click is refused: the booking is not submitted without the hold.
    expect(await screen.findByText(/A deposit is due before this booking can be confirmed/)).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.queryByText("Deposit to hold your slot")).toBeNull();
    expect(screen.queryByText(/Your appointment is already booked/)).toBeNull();
  });

  it("shows no hold panel and submits straight through when nothing is owed", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ success: true, data: { success: true, inspectionId: "insp-a", depositRequiredCents: 0 } }), {
        status: 200, headers: { "content-type": "application/json" },
      }),
    );
    renderBooking({ depositPolicy: null });
    await walkTo("confirm");
    expect(screen.queryByText("Deposit to confirm your booking")).toBeNull();
    fireEvent.click(await screen.findByText("Request Inspection"));
    await waitFor(() => expect(screen.getByText("Request Submitted")).toBeTruthy());
    expect(screen.queryByText("Deposit to hold your slot")).toBeNull();
  });

  it("quotes the client-side amount on the hold panel before submit", async () => {
    // The server's frozen amount only matters at submit verification (the
    // server refuses a hold that does not match what it computed); the panel
    // the visitor sees first quotes the catalogue figure.
    renderBooking({ depositPolicy: { type: "percent", percent: 20 } });
    await walkTo("confirm");
    expect(await screen.findByText("Deposit to confirm your booking")).toBeTruthy();
    expect(screen.getByText("Pay $90.00 deposit")).toBeTruthy();
  });
});

describe("a deposit is only quoted or offered for payment when a card can be taken", () => {
  const submit = async (profile: ProfileOverrides) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ success: true, data: { success: true, inspectionId: "insp-a", depositRequiredCents: 9000 } }), {
        status: 200, headers: { "content-type": "application/json" },
      }),
    );
    renderBooking({ depositPolicy: { type: "percent", percent: 20 }, ...profile });
    await walkTo("confirm");
  };

  it("quotes nothing before booking when payments are unavailable", async () => {
    renderBooking({ depositPolicy: { type: "percent", percent: 20 }, paymentsAvailable: false });
    await walkTo("services");
    expect(screen.queryByText(/is collected when you book/)).toBeNull();
  });

  it("shows no deposit row or hold-the-slot note on the review step when payments are unavailable", async () => {
    renderBooking({ depositPolicy: { type: "percent", percent: 20 }, paymentsAvailable: false });
    await walkTo("confirm");
    expect(await screen.findByText("Request Inspection")).toBeTruthy();
    expect(screen.queryByText("Deposit due today")).toBeNull();
    expect(screen.queryByText(/deposit to hold this slot/)).toBeNull();
  });

  it("after booking, says the company will be in touch instead of offering a Pay button", async () => {
    await submit({ paymentsAvailable: false });
    fireEvent.click(await screen.findByText("Request Inspection"));
    expect(await screen.findByTestId("booking-deposit-contact")).toBeTruthy();
    expect(screen.getByTestId("booking-deposit-contact").textContent).toContain("Acme Inspections will contact you about the deposit");
    expect(screen.queryByText("Deposit to hold your slot")).toBeNull();
    expect(screen.queryByText(/Pay \$90\.00 deposit/)).toBeNull();
  });

  it("an older server that never sends the field is treated as unavailable, not as ready", async () => {
    renderBooking({ depositPolicy: { type: "percent", percent: 20 }, paymentsAvailable: undefined });
    await walkTo("services");
    expect(screen.queryByText(/is collected when you book/)).toBeNull();
  });

  it("keeps the Pay flow when payments are available", async () => {
    await submit({ paymentsAvailable: true });
    fireEvent.click(await screen.findByText("Request Inspection"));
    expect(await screen.findByText("Pay $90.00 deposit")).toBeTruthy();
    expect(screen.queryByTestId("booking-deposit-contact")).toBeNull();
  });
});

describe("when the up-front amount is the whole fee, the wording does not call it a deposit", () => {
  const FULL = { type: "percent" as const, percent: 100 };

  it("quotes the full fee on the services step and the summary", async () => {
    renderBooking({ depositPolicy: FULL });
    await walkTo("services");
    expect(await screen.findByText(/The full fee of \$450\.00 is collected when you book/)).toBeTruthy();
    expect(screen.queryByText(/comes off the total/)).toBeNull();
  });

  it("labels the confirm row and note as an amount due, not a deposit", async () => {
    renderBooking({ depositPolicy: FULL });
    await walkTo("confirm");
    expect(await screen.findByText("Amount due today")).toBeTruthy();
    expect(screen.getByText(/The full fee of \$450\.00 is due to confirm this booking/)).toBeTruthy();
    expect(screen.queryByText("Deposit due today")).toBeNull();
    expect(screen.queryByText(/deducted from your total/)).toBeNull();
  });

  it("refuses to submit the full fee without the hold, like a deposit", async () => {
    // #509 — the whole fee is held before the booking exists, same as a
    // deposit: no hold, no submit, and no pay-after-booking panel.
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ success: true, data: { success: true, inspectionId: "insp-a", depositRequiredCents: 45000 } }), {
        status: 200, headers: { "content-type": "application/json" },
      }),
    );
    renderBooking({ depositPolicy: FULL });
    await walkTo("confirm");
    expect(await screen.findByText("Full fee to confirm your booking")).toBeTruthy();
    expect(screen.getByText("Pay $450.00")).toBeTruthy();
    // Walking the wizard may fetch availability; only the submit click counts.
    fetchSpy.mockClear();
    fireEvent.click(await screen.findByText("Request Inspection"));
    expect(await screen.findByText(/A deposit is due before this booking can be confirmed/)).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
    // The hold panel and the summary row stay in full-fee wording: no
    // "Deposit due today" row and no pay-after-booking panel.
    expect(screen.queryByText("Deposit due today")).toBeNull();
    expect(screen.queryByText("Deposit to hold your slot")).toBeNull();
  });
});
