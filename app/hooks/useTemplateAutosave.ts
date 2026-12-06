// Debounced autosave + Ctrl+S for the template editor (#480).
//
// Autosave goes through the plain submit path directly — it must NEVER pop
// the fake-custom cleanup dialog. That gate belongs to the manual Save only:
// it asks the owner a question about the standard they just changed, and an
// autosave answering it by saving anyway would silently skip the cleanup the
// owner was about to be offered. Skipping the dialog on autosave loses
// nothing: the items stay custom-marked, exactly as they were.
//
// The timer only arms for editor state it has not tried to save yet
// (`stateKey`). A save that fails leaves the state dirty, and without that
// guard the timer would re-fire on the same unchanged state forever — one
// retry per edit, not one per few seconds until the owner notices the error
// banner. The next edit re-arms it.
import { useEffect, useRef } from "react";

/** Idle time after the last change before an autosave fires. */
export const TEMPLATE_AUTOSAVE_DELAY_MS = 3000;

export function useTemplateAutosave(input: {
  /** True while the editor holds changes the last save did not include. */
  dirty: boolean;
  /** True while a save is in flight; the timer waits for it to settle. */
  saving: boolean;
  /** True while a modal owns the save decision (the cleanup dialog): autosave must not save under it. */
  paused: boolean;
  /** A stable signature of the current editor state (see the module note). */
  stateKey: string;
  /** The autosave path: submits through the existing submit path directly, with no dialog. */
  onAutosave: () => void;
  /** The manual-save path (Ctrl+S): the save button's handler, dialogs included. */
  onManualSave: () => void;
}) {
  const { dirty, saving, paused, stateKey, onAutosave, onManualSave } = input;
  // The callbacks close over the latest render's state, so they are read
  // through refs: the timer effect must not re-arm on every render.
  const autosaveRef = useRef(onAutosave);
  autosaveRef.current = onAutosave;
  const manualSaveRef = useRef(onManualSave);
  manualSaveRef.current = onManualSave;
  /** The stateKey of the last autosave attempt. */
  const attemptedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!dirty || saving || paused || stateKey === attemptedKeyRef.current) return;
    const timer = setTimeout(() => {
      attemptedKeyRef.current = stateKey;
      autosaveRef.current();
    }, TEMPLATE_AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [dirty, saving, paused, stateKey]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        manualSaveRef.current();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
