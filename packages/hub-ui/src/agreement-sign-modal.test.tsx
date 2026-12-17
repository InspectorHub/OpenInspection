// @vitest-environment happy-dom
/**
 * The on-site signing surface: the signer reads the host-rendered
 * agreement, picks who is signing when there is more than one signer,
 * draws, and the signature leaves through the onSign port — never before
 * there is a mark, and never for a signer who already signed.
 */
import { describe, it, expect, vi, afterEach, beforeAll } from "vitest";
import { render, cleanup, fireEvent, screen } from "@testing-library/react";
import { HubUiProvider, type HubMessages } from "./messages";
import { AgreementSignModal, type AgreementSignerOption } from "./AgreementSignModal";

afterEach(() => cleanup());

beforeAll(() => {
  // happy-dom has no canvas rasterizer; the pad only needs the calls to exist.
  HTMLCanvasElement.prototype.getContext = (() =>
    new Proxy(
      {},
      { get: () => () => undefined, set: () => true },
    )) as never;
  HTMLCanvasElement.prototype.toDataURL = () => "data:image/png;base64,AAAA";
  HTMLElement.prototype.setPointerCapture = () => undefined;
});

function fakeMessages(): HubMessages {
  return new Proxy({} as HubMessages, {
    get: (_target, key) => (params?: Record<string, unknown>) =>
      params ? `${String(key)}:${Object.values(params).join(",")}` : String(key),
  });
}

const SIGNERS: AgreementSignerOption[] = [
  { id: "s1", name: "Jane Doe", email: "jane@example.test", role: "client", status: "sent" },
  { id: "s2", name: "John Doe", email: "john@example.test", role: "co_client", status: "signed" },
];

function renderModal(signers: AgreementSignerOption[], onSign = vi.fn()) {
  render(
    <HubUiProvider messages={fakeMessages()}>
      <AgreementSignModal
        open
        agreementName="Standard Agreement"
        signers={signers}
        content={<p>Agreement terms</p>}
        disclosure={<p>Disclosure note</p>}
        onSign={onSign}
        onClose={() => {}}
      />
    </HubUiProvider>,
  );
  return onSign;
}

function drawSignature() {
  const canvas = screen.getByLabelText("media_signature_aria");
  fireEvent.pointerDown(canvas, { pointerId: 1, pointerType: "touch", clientX: 10, clientY: 10, pressure: 0.5 });
  fireEvent.pointerMove(canvas, { pointerId: 1, pointerType: "touch", clientX: 40, clientY: 30, pressure: 0.5 });
  fireEvent.pointerUp(canvas, { pointerId: 1, pointerType: "touch", clientX: 40, clientY: 30, pressure: 0.5 });
}

describe("AgreementSignModal", () => {
  it("shows the agreement and disclosure, and disables the signer who already signed", () => {
    renderModal(SIGNERS);
    expect(screen.getByText("Agreement terms")).toBeTruthy();
    expect(screen.getByText("Disclosure note")).toBeTruthy();
    const select = screen.getByLabelText("agreement_sign_signer_label") as unknown as HTMLSelectElement;
    expect(select.value).toBe("s1");
    const signedOption = screen.getByRole("option", {
      name: "agreement_sign_signer_signed:John Doe",
    }) as HTMLOptionElement;
    expect(signedOption.disabled).toBe(true);
  });

  it("does not submit before a signature is drawn, then submits for the picked signer", () => {
    const onSign = renderModal(SIGNERS);
    const submit = screen.getByText("portal_agreement_sign_submit").closest("button")!;
    expect(submit.disabled).toBe(true);
    fireEvent.click(submit);
    expect(onSign).not.toHaveBeenCalled();

    drawSignature();

    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    expect(onSign).toHaveBeenCalledWith({
      signerId: "s1",
      signatureBase64: "data:image/png;base64,AAAA",
    });
  });

  it("lets the signer retry when the host refuses the submit synchronously", () => {
    // A host that refuses without raising `submitting` (the app offline,
    // say) returns false; without the unlock the latch would leave the
    // submit button dead for the rest of the modal's life.
    const onSign = vi.fn().mockReturnValueOnce(false).mockReturnValue(undefined);
    renderModal(SIGNERS, onSign);
    drawSignature();
    const submit = screen.getByText("portal_agreement_sign_submit").closest("button")!;
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(onSign).toHaveBeenCalledTimes(2);
    // The accepted second submit latches again: a third tap in the same
    // frame must not record the signature twice.
    fireEvent.click(submit);
    expect(onSign).toHaveBeenCalledTimes(2);
  });

  it("says everyone has signed instead of offering the pad again", () => {
    renderModal(SIGNERS.map((signer) => ({ ...signer, status: "signed" })));
    expect(screen.getByText("agreement_sign_all_signed")).toBeTruthy();
    expect(screen.queryByLabelText("media_signature_aria")).toBeNull();
  });
});
