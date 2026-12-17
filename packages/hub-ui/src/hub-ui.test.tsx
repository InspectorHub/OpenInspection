// @vitest-environment happy-dom
/**
 * The package contract: surfaces render the host's injected words and report
 * mutations through callback ports — no router, no catalogue of its own.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, fireEvent, screen } from "@testing-library/react";
import { HubUiProvider, type HubMessages } from "./messages";
import { SendSmsModal } from "./SendSmsModal";
import { InvoiceStatusCell, remainingCents } from "./InvoiceCells";
import { deliveryReasonText } from "./communication";
import type { HubPerson } from "./types";

afterEach(() => cleanup());

/** A dictionary whose every string names its key, so a rendered label proves which key produced it. */
function fakeMessages(): HubMessages {
  return new Proxy({} as HubMessages, {
    get: (_target, key) => (params?: Record<string, unknown>) =>
      params ? `${String(key)}:${Object.values(params).join(",")}` : String(key),
  });
}

const PEOPLE: HubPerson[] = [
  {
    id: "p1", contactId: "c1", roleKey: "client", roleLabel: "Client", kind: "client",
    name: "Alice Buyer", email: "alice@example.com", phone: "+1 555 0100",
  },
];

describe("hub-ui host contract", () => {
  it("renders injected words and sends through the onSend port", () => {
    const onSend = vi.fn();
    render(
      <HubUiProvider messages={fakeMessages()}>
        <SendSmsModal
          people={PEOPLE}
          submitting={false}
          delivery={null}
          onSend={onSend}
          onDeliveryBack={() => {}}
          onClose={() => {}}
        />
      </HubUiProvider>,
    );
    expect(screen.getByText("inspections_hub_send_sms_title")).toBeTruthy();
    fireEvent.click(screen.getByTestId("send-sms-person-p1"));
    fireEvent.click(screen.getByText("inspections_hub_send_sms_submit").closest("button")!);
    expect(onSend).toHaveBeenCalledWith([{ contactId: "c1", roleKey: "client" }]);
  });

  it("throws when a surface renders without the provider", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() =>
      render(<InvoiceStatusCell invoice={{ status: "paid", paymentMethod: "cash" }} />),
    ).toThrow(/HubUiProvider/);
    spy.mockRestore();
  });

  it("maps delivery reasons through the dictionary and never echoes an unknown one", () => {
    const messages = fakeMessages();
    expect(deliveryReasonText(messages, "no sms consent", "skipped")).toBe("comm_reason_no_sms_consent");
    expect(deliveryReasonText(messages, "provider said something private", "failed")).toBe("comm_reason_failed_generic");
    expect(deliveryReasonText(messages, null, undefined)).toBe("comm_reason_skipped_generic");
  });

  it("remainingCents is null when unknowable and clamps at zero", () => {
    expect(remainingCents({ amountCents: 45000, amountPaidCents: null })).toBeNull();
    expect(remainingCents({ amountCents: 45000, amountPaidCents: 60000 })).toBe(0);
    expect(remainingCents({ amountCents: 45000, amountPaidCents: 20000 })).toBe(25000);
  });
});
