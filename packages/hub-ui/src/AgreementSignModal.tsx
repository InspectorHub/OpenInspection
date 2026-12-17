import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Banner, Button, Modal, Select } from "@inspectorhub/shared-ui";
import { useHubMessages } from "./messages";
import { SignaturePad, type SignaturePadHandle } from "./signature-pad/SignaturePad";

/**
 * Signing the inspection agreement in person: the inspector hands the
 * device over, the signer reads the agreement and draws their signature,
 * and the host records it against the same signing envelope the emailed
 * link would have used.
 *
 * Presentational, like the rest of the package. The agreement body and
 * the platform's language disclosure arrive as slots — the host renders
 * tenant content with its own sanitizer, and the disclosure must stay a
 * sibling of the agreement, never composed into it — while the signer
 * picking, the pad and the on-behalf capture live here so every host
 * offers the same signing surface. The signature leaves through
 * `onSign`; transport, gates and the result are the host's.
 */

export interface AgreementSignerOption {
  id: string;
  name: string;
  email: string;
  role: string;
  /** pending / sent / viewed / signed / declined / expired (display status). */
  status: string;
}

export interface AgreementSignPayload {
  signerId: string;
  /** PNG data-URL of the drawn signature. */
  signatureBase64: string;
  onBehalfOf?: string;
  onBehalfDisclaimer?: string;
}

export interface AgreementSignModalProps {
  open: boolean;
  agreementName: string;
  signers: AgreementSignerOption[];
  /** The agreement text, rendered by the host (tenant content, host-sanitized). */
  content: ReactNode;
  /** The platform language disclosure, a sibling of the agreement — never inside it. */
  disclosure?: ReactNode;
  submitting?: boolean;
  error?: string | null;
  /**
   * Records the signature. Return `false` when the host refuses the
   * submit synchronously (offline, say) without ever raising
   * `submitting`: the modal then unlocks its submit latch at once, so
   * the signer can try again instead of facing a dead button. Any other
   * return means the write is in flight and `submitting` governs.
   */
  onSign: (payload: AgreementSignPayload) => boolean | void;
  onClose: () => void;
}

const TERMINAL = new Set(["signed", "declined", "expired"]);

export function AgreementSignModal({
  open,
  agreementName,
  signers,
  content,
  disclosure,
  submitting = false,
  error,
  onSign,
  onClose,
}: AgreementSignModalProps) {
  const messages = useHubMessages();
  const padRef = useRef<SignaturePadHandle>(null);
  const [hasMark, setHasMark] = useState(false);
  const [signerId, setSignerId] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [onBehalfEnabled, setOnBehalfEnabled] = useState(false);
  const [onBehalfOf, setOnBehalfOf] = useState("");
  const [onBehalfDisclaimer, setOnBehalfDisclaimer] = useState("");
  const checkboxId = useId();
  const nameId = useId();
  const disclaimerId = useId();
  // Synchronous latch: two taps in one frame both run before `submitting`
  // has rendered, and a second submit would record the signature twice.
  const inFlight = useRef(false);
  useEffect(() => {
    if (!submitting) inFlight.current = false;
  }, [submitting]);

  const pending = signers.filter((signer) => !TERMINAL.has(signer.status));
  const selected: AgreementSignerOption | null =
    pending.find((signer) => signer.id === signerId) ?? pending[0] ?? null;
  const allSigned = signers.length > 0 && signers.every((signer) => signer.status === "signed");

  function submit(): void {
    if (inFlight.current || selected === null) return;
    const pad = padRef.current;
    if (!pad || pad.isEmpty()) {
      setLocalError(messages.portal_agreement_error_draw_signature());
      return;
    }
    inFlight.current = true;
    setLocalError(null);
    const payload: AgreementSignPayload = {
      signerId: selected.id,
      signatureBase64: pad.toDataURL(),
    };
    if (onBehalfEnabled) {
      const name = onBehalfOf.trim();
      const disclaimer = onBehalfDisclaimer.trim();
      if (name) payload.onBehalfOf = name;
      if (disclaimer) payload.onBehalfDisclaimer = disclaimer;
    }
    if (onSign(payload) === false) inFlight.current = false;
  }

  return (
    <Modal open={open} onClose={onClose} title={messages.agreement_sign_on_site_title()} size="lg">
      <div className="flex flex-col gap-4">
        <div>
          <p className="text-[15px] font-bold text-ih-fg-1">{agreementName}</p>
          <p className="mt-1 text-[13px] leading-relaxed text-ih-fg-3">
            {messages.agreement_sign_on_site_intro()}
          </p>
        </div>

        <div
          data-testid="agreement-body"
          className="max-h-72 overflow-y-auto rounded-lg border border-ih-border px-4 py-4"
        >
          {content}
        </div>
        {disclosure}

        {allSigned ? (
          <Banner tone="success">{messages.agreement_sign_all_signed()}</Banner>
        ) : selected === null ? (
          <Banner tone="warn">{messages.agreement_sign_load_failed()}</Banner>
        ) : (
          <>
            {signers.length > 1 && (
              <Select
                label={messages.agreement_sign_signer_label()}
                value={selected.id}
                onChange={(event) => setSignerId(event.target.value)}
                options={signers.map((signer) => ({
                  value: signer.id,
                  label:
                    signer.status === "signed"
                      ? messages.agreement_sign_signer_signed({ name: signer.name })
                      : signer.status === "declined"
                        ? messages.agreement_sign_signer_declined({ name: signer.name })
                        : signer.name,
                  disabled: TERMINAL.has(signer.status),
                }))}
              />
            )}

            <div>
              <p className="mb-2 text-sm font-bold text-ih-fg-3">
                {messages.portal_agreement_draw_prompt()}
              </p>
              <SignaturePad ref={padRef} disabled={submitting} onMarkChange={setHasMark} />
            </div>

            <div>
              <label htmlFor={checkboxId} className="flex cursor-pointer select-none items-start gap-2.5">
                <input
                  id={checkboxId}
                  type="checkbox"
                  checked={onBehalfEnabled}
                  disabled={submitting}
                  onChange={(event) => setOnBehalfEnabled(event.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-ih-border text-ih-primary focus:ring-ih-primary/30"
                />
                <span className="text-[13px] font-medium leading-snug text-ih-fg-2">
                  {messages.agreement_onbehalf_checkbox()}
                </span>
              </label>
              {onBehalfEnabled && (
                <div className="mt-3 space-y-3 pl-6">
                  <div>
                    <label
                      htmlFor={nameId}
                      className="mb-1 block text-[10px] font-bold uppercase tracking-widest text-ih-fg-3"
                    >
                      {messages.agreement_onbehalf_name_label()}
                    </label>
                    <input
                      id={nameId}
                      type="text"
                      value={onBehalfOf}
                      disabled={submitting}
                      maxLength={200}
                      autoCapitalize="words"
                      onChange={(event) => setOnBehalfOf(event.target.value)}
                      placeholder={messages.agreement_onbehalf_name_placeholder()}
                      className="w-full rounded-md border border-ih-border bg-ih-bg-card px-3 py-2 text-[16px] text-ih-fg-1 outline-none focus:ring-2 focus:ring-ih-primary/30"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={disclaimerId}
                      className="mb-1 block text-[10px] font-bold uppercase tracking-widest text-ih-fg-3"
                    >
                      {messages.agreement_onbehalf_disclaimer_label()}
                    </label>
                    <textarea
                      id={disclaimerId}
                      value={onBehalfDisclaimer}
                      disabled={submitting}
                      rows={3}
                      maxLength={2000}
                      onChange={(event) => setOnBehalfDisclaimer(event.target.value)}
                      placeholder={messages.agreement_onbehalf_disclaimer_placeholder()}
                      className="w-full rounded-md border border-ih-border bg-ih-bg-card px-3 py-2 text-[16px] text-ih-fg-1 outline-none focus:ring-2 focus:ring-ih-primary/30"
                    />
                  </div>
                </div>
              )}
            </div>

            {(localError ?? error) && (
              <Banner tone="danger">{localError ?? error}</Banner>
            )}

            <div className="flex gap-3">
              <Button variant="secondary" className="flex-1" onClick={onClose} disabled={submitting}>
                {messages.common_cancel()}
              </Button>
              <Button
                variant="primary"
                className="flex-[2]"
                pending={submitting}
                disabled={!hasMark}
                onClick={submit}
              >
                {submitting
                  ? messages.portal_agreement_signing_pending()
                  : messages.portal_agreement_sign_submit()}
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
