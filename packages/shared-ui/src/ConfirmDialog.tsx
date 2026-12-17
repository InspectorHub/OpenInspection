import type { ReactNode } from "react";
import { Modal } from "./Modal";
import { PENDING_CLASS, pendingProps } from "./Button";

/**
 * Both button labels arrive as props from the host's message catalogue, and
 * the confirm label defaults rather than being hardcoded in English. They
 * used to be the bare strings "Cancel" and "Delete" — which meant this one
 * component silently shipped untranslated chrome to every one of its call
 * sites, in the middle of dialogs whose title and message were translated. A
 * shared component is the worst place to leave a literal: it does not look
 * like ten omissions, it looks like one. Hosts that render many of these wrap
 * it once with their catalogue's defaults (field-ui and hub-ui both do).
 */
export function ConfirmDialog({
  open, title, message, confirmLabel, cancelLabel, defaultConfirmLabel, defaultCancelLabel, tone = "danger", busy = false, confirmDisabled = false, onConfirm, onCancel, children,
}: {
  open: boolean;
  title: string;
  message: string;
  /** Defaults to the host's generic destructive verb, passed as `defaultConfirmLabel`. */
  confirmLabel?: string;
  defaultConfirmLabel: string;
  defaultCancelLabel: string;
  /**
   * Overrides the dismiss button's label. Defaults to the generic "Cancel",
   * which is the right word almost everywhere and exactly the wrong one when
   * the dialog is itself about cancelling something — "Cancel" beside "Cancel
   * the inspection" makes the safe choice read as the destructive one.
   */
  cancelLabel?: string;
  tone?: "danger" | "default";
  busy?: boolean;
  /** Keeps the confirm button inert until the dialog's own input is complete. */
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  /** Extra content under the message, e.g. a warning Banner or an error. */
  children?: ReactNode;
}) {
  const confirmClass =
    tone === "danger"
      ? "bg-ih-bad-fg text-white hover:opacity-90"
      : "bg-ih-primary text-ih-fg-inverse hover:opacity-90";
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      footer={
        <>
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-md border border-ih-border text-[13px] font-bold text-ih-fg-2 hover:bg-ih-bg-muted transition-colors"
          >
            {cancelLabel ?? defaultCancelLabel}
          </button>
          <button
            type="button"
            {...pendingProps(busy || confirmDisabled, onConfirm)}
            className={`px-4 py-2 rounded-md text-[13px] font-bold transition-opacity ${PENDING_CLASS} ${confirmClass}`}
          >
            {confirmLabel ?? defaultConfirmLabel}
          </button>
        </>
      }
    >
      <p className="text-[13px] text-ih-fg-2">{message}</p>
      {children}
    </Modal>
  );
}
