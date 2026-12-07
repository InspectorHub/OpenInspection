// @vitest-environment happy-dom
/**
 * Spec 2 Task 7 — "Send report" modal. `SendReportModal` receives its
 * fetcher as a prop (independent per-mutation fetcher, B-17), so tests build
 * a plain fetcher stub rather than mocking react-router's `useFetcher` (the
 * component never calls that hook itself).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { createElement } from "react";
import type { useFetcher } from "react-router";
import { SendReportModal } from "~/components/inspection/SendReportModal";
import type { PersonRow } from "~/components/inspection/PeopleEditor";
import type { action } from "~/routes/inspector-portal";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Fetcher = ReturnType<typeof useFetcher<typeof action>>;

function makeFetcher(overrides: Partial<Fetcher> = {}): Fetcher {
  return {
    state: "idle",
    data: undefined,
    Form: ({ children, ...props }: { children?: React.ReactNode; [k: string]: unknown }) =>
      createElement("form", props, children),
    ...overrides,
  } as unknown as Fetcher;
}

const people: PersonRow[] = [
  {
    id: "p1",
    contactId: "c1",
    roleProfileId: "rp1",
    roleKey: "client",
    roleLabel: "Client",
    kind: "client",
    name: "Alice Buyer",
    email: "alice@example.com",
    phone: null,
    agency: null,
  },
  {
    id: "p2",
    contactId: "c2",
    roleProfileId: "rp2",
    roleKey: "buyer_agent",
    roleLabel: "Buyer Agent",
    kind: "agent",
    name: "Bob Agent",
    email: "bob@example.com",
    phone: null,
    agency: "Acme Realty",
  },
  {
    id: "p3",
    contactId: "c3",
    roleProfileId: "rp3",
    roleKey: "seller",
    roleLabel: "Seller",
    kind: "other",
    name: "Carol Seller",
    email: null,
    phone: null,
    agency: null,
  },
];

function recipientsField(container: HTMLElement): Array<Record<string, unknown>> {
  const el = container.querySelector('input[name="recipients"]') as HTMLInputElement;
  return JSON.parse(el.value);
}

function submitButton() {
  return screen.getByText("Send").closest("button") as HTMLButtonElement;
}

/**
 * Un-tick everyone the dialog pre-selected.
 *
 * The tests below that are about the disabled
 * submit, predate the pre-selection and are still about what they were about —
 * so they start from an empty selection EXPLICITLY rather than relying on the
 * dialog opening empty, which it no longer does.
 */
function clearPreselected(container: HTMLElement) {
  for (const id of ["p1", "p2"]) {
    const box = container.querySelector(`input[data-testid="send-report-person-${id}"]`) as HTMLInputElement;
    if (box.checked) fireEvent.click(box);
  }
}

describe("SendReportModal", () => {
  it("renders the inspection's people grouped by role; a person without an email is disabled", () => {
    const { container } = render(
      <SendReportModal people={people} fetcher={makeFetcher()} onClose={vi.fn()} />,
    );

    expect(screen.getByTestId("people-group-client")).toBeTruthy();
    expect(screen.getByTestId("people-group-agent")).toBeTruthy();
    expect(screen.getByTestId("people-group-other")).toBeTruthy();

    expect(screen.getByText("Alice Buyer")).toBeTruthy();
    expect(screen.getByText("Bob Agent")).toBeTruthy();
    expect(screen.getByText("Carol Seller")).toBeTruthy();
    expect(screen.getByText("No email on file")).toBeTruthy();

    const carolCheckbox = container.querySelector('input[data-testid="send-report-person-p3"]') as HTMLInputElement;
    expect(carolCheckbox.disabled).toBe(true);
  });

  it("offers an Add person button that hands off to the page without sending anything", () => {
    const onAddPerson = vi.fn();
    const fetcher = makeFetcher({ submit: vi.fn() } as Partial<Fetcher>);
    render(
      <SendReportModal people={people} fetcher={fetcher} onClose={vi.fn()} onAddPerson={onAddPerson} />,
    );

    const add = screen.getByRole("button", { name: "Add person" }) as HTMLButtonElement;
    // A button, not a submit: inside the form a submit-type control would send the report.
    expect(add.type).toBe("button");
    fireEvent.click(add);

    expect(onAddPerson).toHaveBeenCalledTimes(1);
    expect(fetcher.submit).not.toHaveBeenCalled();
  });

  it("submit is disabled when nothing is selected or entered", () => {
    const { container } = render(
      <SendReportModal people={people} fetcher={makeFetcher()} onClose={vi.fn()} />,
    );
    clearPreselected(container);
    expect(submitButton().disabled).toBe(true);
  });

  /* ---------------------------------------------------------------- */
  /*  Who is pre-selected                                             */
  /* ---------------------------------------------------------------- */

  it("opens with the client and the agents already ticked, and ready to send", () => {
    // The dialog used to open with nobody ticked and the Send button disabled,
    // for an inspection whose client and agent were on file WITH email
    // addresses — so the product asked the inspector to re-nominate the people
    // they had entered themselves.
    const { container } = render(
      <SendReportModal people={people} fetcher={makeFetcher()} onClose={vi.fn()} />,
    );
    const box = (id: string) =>
      container.querySelector(`input[data-testid="send-report-person-${id}"]`) as HTMLInputElement;

    expect(box("p1").checked).toBe(true);
    expect(box("p2").checked).toBe(true);
    expect(recipientsField(container)).toEqual(
      expect.arrayContaining([
        { contactId: "c1", roleKey: "client" },
        { contactId: "c2", roleKey: "buyer_agent" },
      ]),
    );
    expect(submitButton().disabled).toBe(false);
  });

  it("leaves the `other` bucket un-ticked", () => {
    // The half that makes the test above discriminating: "tick everyone" would
    // satisfy it and would send the report to whoever else is on the order — an
    // attorney, a contractor — which cannot be taken back. (Carol also has no
    // email, so this pins the kind rule and the email rule at once; the
    // disabled-row assertion lives in the first test.)
    const { container } = render(
      <SendReportModal people={people} fetcher={makeFetcher()} onClose={vi.fn()} />,
    );
    const carol = container.querySelector('input[data-testid="send-report-person-p3"]') as HTMLInputElement;
    expect(carol.checked).toBe(false);
    expect(recipientsField(container)).toHaveLength(2);
  });

  it("never pre-ticks a person the endpoint would skip for having no email", () => {
    const agentNoEmail: PersonRow[] = [
      { ...people[1], id: "p9", contactId: "c9", name: "Dana Agent", email: null },
    ];
    const { container } = render(
      <SendReportModal people={agentNoEmail} fetcher={makeFetcher()} onClose={vi.fn()} />,
    );
    const box = container.querySelector('input[data-testid="send-report-person-p9"]') as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(recipientsField(container)).toEqual([]);
    expect(submitButton().disabled).toBe(true);
  });

  it("selecting two people serializes both as {contactId, roleKey} into the hidden recipients field", () => {
    const { container } = render(
      <SendReportModal people={people} fetcher={makeFetcher()} onClose={vi.fn()} />,
    );

    // Ticked -> unticked -> ticked: the serialization is asserted on a selection
    // the test performed, not on the one the dialog opened with.
    clearPreselected(container);
    fireEvent.click(container.querySelector('input[data-testid="send-report-person-p1"]') as HTMLInputElement);
    fireEvent.click(container.querySelector('input[data-testid="send-report-person-p2"]') as HTMLInputElement);

    const recipients = recipientsField(container);
    expect(recipients).toEqual(
      expect.arrayContaining([
        { contactId: "c1", roleKey: "client" },
        { contactId: "c2", roleKey: "buyer_agent" },
      ]),
    );
    expect(recipients).toHaveLength(2);
    expect(submitButton().disabled).toBe(false);
  });

  // #512 — an ad-hoc recipient: a free-typed email for someone not on the
  // inspection, confirmed in a second step that reads the address + role
  // back, then serialized as {email, roleKey} alongside the people.
  it("adds a free-typed recipient after a confirm step, serialized as {email, roleKey}", () => {
    const { container } = render(
      <SendReportModal people={people} fetcher={makeFetcher()} onClose={vi.fn()} />,
    );
    clearPreselected(container);

    fireEvent.change(screen.getByTestId("send-report-adhoc-email"), { target: { value: "attorney@example.com" } });
    fireEvent.click(screen.getByText("Add recipient"));

    // The confirm step reads the address + role back before anything is sent.
    expect(screen.getByText(/Send the report to attorney@example\.com as Attorney\?/)).toBeTruthy();
    expect(recipientsField(container)).toEqual([]);
    fireEvent.click(screen.getByText("Yes, add"));

    expect(screen.getByText("attorney@example.com")).toBeTruthy();
    expect(recipientsField(container)).toEqual([{ email: "attorney@example.com", roleKey: "attorney" }]);
    expect(submitButton().disabled).toBe(false);
  });

  it("lets the confirm step pick a different role for the ad-hoc recipient", () => {
    const { container } = render(
      <SendReportModal people={people} fetcher={makeFetcher()} onClose={vi.fn()} />,
    );
    clearPreselected(container);

    fireEvent.change(screen.getByTestId("send-report-adhoc-email"), { target: { value: "coord@example.com" } });
    fireEvent.change(screen.getByTestId("send-report-adhoc-role"), { target: { value: "transaction_coordinator" } });
    fireEvent.click(screen.getByText("Add recipient"));
    expect(screen.getByText(/as Transaction Coordinator\?/)).toBeTruthy();
    fireEvent.click(screen.getByText("Yes, add"));

    expect(recipientsField(container)).toEqual([{ email: "coord@example.com", roleKey: "transaction_coordinator" }]);
  });

  it("cancelling the confirm step adds nobody", () => {
    const { container } = render(
      <SendReportModal people={people} fetcher={makeFetcher()} onClose={vi.fn()} />,
    );
    clearPreselected(container);

    fireEvent.change(screen.getByTestId("send-report-adhoc-email"), { target: { value: "attorney@example.com" } });
    fireEvent.click(screen.getByText("Add recipient"));
    // The confirm step's Cancel — not the footer's: scope inside the box
    // that reads the address back.
    const confirmBox = screen.getByText(/Send the report to attorney@example\.com/).closest("div") as HTMLElement;
    fireEvent.click(within(confirmBox).getByText("Cancel"));

    expect(screen.queryByText("attorney@example.com")).toBeNull();
    expect(recipientsField(container)).toEqual([]);
    expect(submitButton().disabled).toBe(true);
  });

  it("refuses an invalid ad-hoc email without reaching the confirm step", () => {
    render(
      <SendReportModal people={people} fetcher={makeFetcher()} onClose={vi.fn()} />,
    );
    fireEvent.change(screen.getByTestId("send-report-adhoc-email"), { target: { value: "not-an-email" } });
    fireEvent.click(screen.getByText("Add recipient"));

    expect(screen.getByText(/valid email address/i)).toBeTruthy();
    expect(screen.queryByText(/Send the report to/)).toBeNull();
  });

  it("refuses an ad-hoc email that is already a person on the inspection", () => {
    render(
      <SendReportModal people={people} fetcher={makeFetcher()} onClose={vi.fn()} />,
    );
    fireEvent.change(screen.getByTestId("send-report-adhoc-email"), { target: { value: "alice@example.com" } });
    fireEvent.click(screen.getByText("Add recipient"));

    expect(screen.getByText(/already on the list/i)).toBeTruthy();
    expect(screen.queryByText(/Send the report to/)).toBeNull();
  });

  it("removing a confirmed ad-hoc recipient drops it from the send", () => {
    const { container } = render(
      <SendReportModal people={people} fetcher={makeFetcher()} onClose={vi.fn()} />,
    );
    clearPreselected(container);

    fireEvent.change(screen.getByTestId("send-report-adhoc-email"), { target: { value: "attorney@example.com" } });
    fireEvent.click(screen.getByText("Add recipient"));
    fireEvent.click(screen.getByText("Yes, add"));
    expect(recipientsField(container)).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: /Remove attorney@example\.com/ }));
    expect(recipientsField(container)).toEqual([]);
    expect(submitButton().disabled).toBe(true);
  });

  // #505 — the double-notify warning: the dialog loads the Outbox delivery
  // rows and warns when the automation already reached (or queued) a ticked
  // person for this version. Warn, never block: the Send button stays live.
  const automationPayload = (deliveries: Array<Record<string, unknown>>) => ({
    messages: [],
    deliveries,
    reportLinks: [],
  });

  function automationRow(overrides: Record<string, unknown> = {}) {
    return {
      id: "d1",
      channel: "email",
      recipient: "alice@example.com",
      recipientContactId: "c1",
      roleKey: "client",
      roleLabel: "Client",
      status: "sent",
      reasonCode: null,
      source: "automation",
      automationId: "auto-1",
      automationName: "Report published",
      noticeId: "n1",
      sendAt: 1_700_000_000_000,
      deliveredAt: 1_700_000_000_000,
      ...overrides,
    };
  }

  function stubCommunication(deliveries: Array<Record<string, unknown>>) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => automationPayload(deliveries) })),
    );
  }

  it("warns when the automation already emailed a ticked person for this version", async () => {
    stubCommunication([automationRow({})]);
    render(
      <SendReportModal
        people={people}
        fetcher={makeFetcher()}
        onClose={vi.fn()}
        inspectionId="insp-1"
        publishedAtMs={1_700_000_000_000}
      />,
    );
    const warning = await screen.findByTestId("send-report-automation-warning");
    expect(warning.textContent).toMatch(/Alice Buyer was already emailed this report by automation/);
    expect(warning.textContent).toMatch(/second copy/);
    expect(submitButton().disabled).toBe(false);
  });

  it("warns as queued when the automation row is still pending", async () => {
    stubCommunication([automationRow({ status: "pending", deliveredAt: null })]);
    render(
      <SendReportModal
        people={people}
        fetcher={makeFetcher()}
        onClose={vi.fn()}
        inspectionId="insp-1"
        publishedAtMs={1_700_000_000_000}
      />,
    );
    const warning = await screen.findByTestId("send-report-automation-warning");
    expect(warning.textContent).toMatch(/Alice Buyer is queued to be emailed this report by automation/);
  });

  it("stays silent when the only automation row is from an earlier version", async () => {
    stubCommunication([automationRow({ sendAt: 1_700_000_000_000 - 120_000 })]);
    render(
      <SendReportModal
        people={people}
        fetcher={makeFetcher()}
        onClose={vi.fn()}
        inspectionId="insp-1"
        publishedAtMs={1_700_000_000_000}
      />,
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId("send-report-automation-warning")).toBeNull();
  });

  it("stays silent without an inspection id — the warning is off, the dialog works", async () => {
    const fetchSpy = vi.fn(async () => ({ ok: true, json: async () => automationPayload([automationRow({})]) }));
    vi.stubGlobal("fetch", fetchSpy);
    render(<SendReportModal people={people} fetcher={makeFetcher()} onClose={vi.fn()} />);
    await new Promise((r) => setTimeout(r, 50));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.queryByTestId("send-report-automation-warning")).toBeNull();
  });

  it("auto-closes once the fetcher settles idle with a successful send-report result", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <SendReportModal
        people={people}
        fetcher={makeFetcher({ state: "submitting", data: undefined })}
        onClose={onClose}
      />,
    );
    expect(onClose).not.toHaveBeenCalled();

    rerender(
      <SendReportModal
        people={people}
        fetcher={makeFetcher({
          state: "idle",
          data: { ok: true, intent: "send-report", error: undefined },
        })}
        onClose={onClose}
      />,
    );

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not close when the fetcher settles idle with a failed send-report result, and shows the error", () => {
    const onClose = vi.fn();
    const { rerender } = render(<SendReportModal people={people} fetcher={makeFetcher({ state: "submitting", data: undefined })} onClose={onClose} />);
    rerender(
      <SendReportModal
        people={people}
        fetcher={makeFetcher({
          state: "idle",
          data: { ok: false, intent: "send-report", error: "Could not send the report. Please try again." },
        })}
        onClose={onClose}
      />,
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("Could not send the report. Please try again.")).toBeTruthy();
  });
});
