/**
 * The email-signature flag carried by a form, or `undefined` when the form does
 * not carry one.
 *
 * ABSENCE IS NOT `false`, and that distinction is the whole function. The
 * toggle used to live inside the profile form; it now saves itself, so the
 * profile form no longer submits it. The obvious read —
 * `fd.getAll(...).at(-1) === "true"` — evaluates `undefined === "true"` on a
 * form that omits the field, quietly switching every inspector's signature OFF
 * the next time they save an unrelated profile field. Nothing on screen would
 * say so; they would find out from a recipient.
 *
 * When the field IS present it arrives twice (a hidden `false` plus a checked
 * `true`), so the last value wins.
 *
 * Client-safe (pure FormData read): the profile route re-exports it for its
 * unit test, and the server action reads it — so it lives here, not in
 * ./settings-profile-action.server.ts, which the client bundle must never
 * import.
 */
export function signatureEnabledFromForm(fd: FormData): boolean | undefined {
  if (!fd.has("signatureEnabled")) return undefined;
  const vals = fd.getAll("signatureEnabled");
  return vals[vals.length - 1] === "true";
}
