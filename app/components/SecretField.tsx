import { useState, useRef, useCallback, useEffect } from "react";
import { useActionData, useNavigation } from "react-router";

/**
 * Secrets UI — reusable input field for integration API keys.
 *
 * - Shows masked value (bullet characters) when a secret is already set
 * - Shows "Not configured" placeholder when empty
 * - On focus, clears the mask so the user can type a new value
 * - On blur without changes, restores the original mask
 * - After a successful save, the loader revalidates with a fresh masked value
 *   and the field re-masks itself (typed plaintext never outlives the submit)
 * - The hidden input holds the actual value to submit; the visible input
 *   is just for display/editing
 *
 * Rendered inside a React Router route: the re-mask after save keys off the
 * navigation returning to idle (see below), so it needs that context. Every
 * caller is a settings panel inside a route form.
 */
export function SecretField({
  name,
  label,
  value,
  hint,
  error,
  emptyPlaceholder = "Not configured",
  emptyBadge = "",
  type = "password",
  onChange,
}: {
  name: string;
  label: string;
  /** Masked value from the API (e.g. "re_1••••••••xyz") or "" if not set */
  value: string;
  hint?: string;
  /** Validation error to render under the field (conditional only). */
  error?: string;
  /** Notified as the field is typed into, so a sibling control can probe the
   *  value on screen rather than the one last saved. The field keeps owning
   *  its own state — this only mirrors it out. */
  onChange?: (value: string) => void;
  /**
   * What an empty field means, when it does not mean "unset". A key this
   * deployment supplies through its Worker env is in force but has no stored
   * value to mask, and the default copy would call a working integration
   * unconfigured. The field stays writable: a stored value is the documented
   * self-host override path.
   */
  emptyPlaceholder?: string;
  /** Corner badge for that same case; "" leaves the corner blank. */
  emptyBadge?: string;
  /**
   * Kept for API stability. Masking comes from the server-side masked VALUE,
   * not the input type — plaintext-while-typing is intentional (keys are
   * pasted and need visual confirmation).
   */
  type?: "password" | "text";
}) {
  void type;
  const isSet = value.length > 0;
  const [editing, setEditing] = useState(false);
  const [inputValue, setInputValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const navigation = useNavigation();
  // The form's own save result: a sibling field rejecting the save
  // leaves this field error-free, but nothing was stored, so the
  // typed key must survive exactly as on its own field error.
  const actionData = useActionData() as
    | { success?: unknown; ok?: unknown; error?: unknown }
    | undefined;
  const saveFailed = actionData?.success === false
    || actionData?.ok === false
    || (typeof actionData?.error === "string" && actionData.error !== "");

  // Latest onChange, so the mask paths can mirror the cleared value out
  // without the re-mask effect depending on the callback's identity (an
  // inline callback would otherwise re-run it on every render and mask the
  // field mid-typing).
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const inputValueRef = useRef(inputValue);
  inputValueRef.current = inputValue;

  const mask = useCallback(() => {
    if (inputValueRef.current !== "") onChangeRef.current?.("");
    setEditing(false);
    setInputValue("");
  }, []);

  // The value this field submitted, so re-masking after save only
  // clears that exact plaintext: a replacement typed while the save
  // was in flight is the user's next edit and must survive.
  const submittedValueRef = useRef<string | null>(null);
  const maskSubmitted = useCallback(() => {
    // Unsaved typing (no submit, or a replacement typed during one)
    // is never cleared by a loader refresh.
    if (inputValueRef.current !== ""
      && inputValueRef.current !== submittedValueRef.current) {
      return;
    }
    submittedValueRef.current = null;
    mask();
  }, [mask]);

  // Re-mask after save: when the loader revalidates and delivers a fresh
  // masked value, drop the local editing state so the typed plaintext never
  // outlives the submit (it used to stay visible until a full reload).
  useEffect(() => {
    if (!error && !saveFailed) maskSubmitted();
  }, [value, maskSubmitted, error, saveFailed]);

  // Re-saving the SAME key delivers the identical masked string, so the
  // effect above never fires and the typed plaintext stayed on screen. Force
  // the mask off the save itself instead: mark this field when its own form
  // submits a typed value, then mask when the navigation settles back to
  // idle (action + revalidation done), whatever the masked value did. The
  // mark is scoped to this field's form, so saving a sibling panel never
  // clears a key typed here but not yet saved. A field error keeps the
  // plaintext so it can be corrected and resubmitted.
  const submittedRef = useRef(false);
  useEffect(() => {
    const form = inputRef.current?.closest("form");
    if (!form) return;
    const onSubmit = () => {
      // A prevented duplicate submit must not overwrite the value the
      // in-flight save actually carries.
      if (submittedRef.current) return;
      if (inputValueRef.current.trim() !== "") {
        submittedRef.current = true;
        submittedValueRef.current = inputValueRef.current;
      }
    };
    form.addEventListener("submit", onSubmit);
    return () => form.removeEventListener("submit", onSubmit);
  }, []);

  useEffect(() => {
    if (!submittedRef.current || navigation.state !== "idle") return;
    submittedRef.current = false;
    if (error || saveFailed) {
      // The save failed: this plaintext was never stored. Expire the
      // submitted marker so a later unrelated error clearing cannot
      // mask (and discard) the key the inspector still needs to fix.
      submittedValueRef.current = null;
    } else {
      maskSubmitted();
    }
  });

  const handleFocus = useCallback(() => {
    if (!editing) {
      setEditing(true);
      setInputValue("");
    }
  }, [editing]);

  const handleBlur = useCallback(() => {
    // If the user didn't type anything, revert to masked display
    if (inputValue.trim() === "") {
      setEditing(false);
      setInputValue("");
    }
  }, [inputValue]);

  // The actual value to submit:
  // - If editing and user typed something: the new value
  // - If not editing: empty string (meaning "no change" — server ignores empty)
  const submitValue = editing && inputValue.trim() !== "" ? inputValue : "";

  return (
    <div className="space-y-1">
      <label
        htmlFor={`secret-${name}`}
        className="block text-[10px] font-bold uppercase tracking-[0.2em] text-ih-fg-3"
      >
        {label}
      </label>
      <div className="relative">
        {/* Hidden input carries the actual submit value */}
        <input type="hidden" name={name} value={submitValue} />
        <input
          ref={inputRef}
          id={`secret-${name}`}
          type="text"
          value={editing ? inputValue : (isSet ? value : "")}
          placeholder={isSet ? "" : emptyPlaceholder}
          onFocus={handleFocus}
          onBlur={handleBlur}
          onChange={(e) => { setInputValue(e.target.value); onChange?.(e.target.value); }}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          className={`w-full h-9 px-3 rounded-md border ${
            error ? "border-ih-bad" : "border-ih-border"
          } bg-ih-bg-card text-[16px] focus:border-ih-primary focus:shadow-ih-focus outline-none transition-all ${
            isSet && !editing
              ? "font-mono text-ih-fg-3"
              : "text-ih-fg-1"
          }`}
        />
        {/* Status indicator */}
        {!editing && (
          <span
            className={`absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-bold uppercase tracking-widest ${
              isSet ? "text-ih-ok-fg" : "text-ih-fg-3"
            }`}
          >
            {isSet ? "Set" : emptyBadge}
          </span>
        )}
      </div>
      {hint && (
        <p className="text-[11px] text-ih-fg-3">{hint}</p>
      )}
      {error && <p className="text-[11px] text-ih-bad-fg">{error}</p>}
    </div>
  );
}
