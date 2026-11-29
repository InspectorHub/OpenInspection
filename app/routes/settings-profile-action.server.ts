import type { Route } from "./+types/settings-profile";
import { requireToken } from "~/lib/session.server";
import { createApi } from "~/lib/api-client.server";
import { parseWithZod } from "@conform-to/zod/v4";
import { makeProfileSchema, overrideFieldFromForm } from "~/lib/forms/settings.schema";
import { bulkNotificationChoice, grantNotificationSms, saveNotificationChoice } from "~/lib/settings-notifications.server";
import { reorderCredentials } from "~/lib/settings/credential-reorder.server";
import { m } from "~/paraglide/messages";

// Profile action intents, split out of ./settings-profile.tsx so the route file
// stays under its size cap. The route module re-exports
// `signatureEnabledFromForm` below, so its import sites keep working.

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
 */
export function signatureEnabledFromForm(fd: FormData): boolean | undefined {
  if (!fd.has("signatureEnabled")) return undefined;
  const vals = fd.getAll("signatureEnabled");
  return vals[vals.length - 1] === "true";
}

/**
 * The reason the API refused, or a generic fallback.
 *
 * The envelope is `{ success: false, error: { code, message } }` — the message
 * is NESTED. Reading `err.message` off the top level (which several call sites
 * did) always misses, so every refusal collapsed to "Save failed": a 3 MB badge
 * upload told the reader nothing about the 2 MB limit it had just broken, which
 * is indistinguishable from the button doing nothing at all.
 */
async function apiErrorMessage(res: { json: () => Promise<unknown> }): Promise<string> {
  const body = await res.json().catch(() => ({}));
  const nested = (body as { error?: { message?: string } })?.error?.message;
  const flat = (body as { message?: string })?.message;
  return nested || flat || m.settings_error_save_failed();
}


export async function handleSettingsProfileAction({ request, context }: Route.ActionArgs) {
  const token = await requireToken(context, request);
  const api = createApi(context, { token });
  const fd = await request.formData();
  const intent = fd.get("intent") as string | null;

  if (intent === "save-notification") {
    return { ...(await saveNotificationChoice(api, fd)), intent };
  }

  if (intent === "bulk-notification") {
    return { ...(await bulkNotificationChoice(api, fd)), intent };
  }

  if (intent === "grant-notification-sms") {
    return { ...(await grantNotificationSms(api, request)), intent };
  }

  // Handle save-signature intent from the SignaturePad fetcher
  if (intent === "save-signature") {
    const signatureBase64 = fd.get("signatureBase64") as string | null;
    if (!signatureBase64) {
      return { success: false, error: m.settings_profile_error_no_signature(), intent };
    }
    // TODO(C-10 collapse): hono/client collapses api.users.me so .signature is not
    // accessible; localized assertion until the typed-hono spike resolves it. Binding preserved.
    const usersClient = api.users as unknown as { me: { signature: { $post: (args: { json: { signatureBase64: string } }) => Promise<Response> } } };
    const res = await usersClient.me.signature.$post({
      json: { signatureBase64 },
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return { success: false, error: (err as Record<string, string>)?.message || m.settings_error_save_failed(), intent };
    }
    return { success: true, error: null, intent };
  }

  // Profile photo upload
  if (intent === "photo-upload") {
    const photo = fd.get("photo");
    if (!(photo instanceof File) || photo.size === 0) {
      return { success: false, error: m.settings_profile_error_no_photo(), intent };
    }
    // hono/client form: keys must match the API schema field names
    const res = await api.profile.photo.$post({ form: { photo } } as Parameters<typeof api.profile.photo.$post>[0]);
    if (!res.ok) {
      return { success: false, error: await apiErrorMessage(res), intent };
    }
    return { success: true, error: null, intent };
  }

  // Inspector credentials (Spec B) — each mutation revalidates the loader so the
  // editor re-renders with fresh rows. '' member number clears to null.
  // Each of these four used to `await` the call and return `success: true`
  // whatever came back, so a rejected write reported as a save. That was
  // survivable while nothing rendered the result; it is not survivable now that
  // the page's rule is "no button means it saved" and these are the sections
  // with no button.
  // Typed structurally rather than as `Response`: hono/client returns a
  // `ClientResponse`, which carries the response contract but not Workers'
  // `webSocket` field. Only `ok` and `json()` are read here.
  const credentialResult = async (res: { ok: boolean; json: () => Promise<unknown> }, i: string) => {
    if (res.ok) return { success: true, error: null, intent: i };
    return { success: false, error: await apiErrorMessage(res), intent: i };
  };
  if (intent === "credential-add") {
    return credentialResult(await api.credentials.index.$post({ json: { label: "" } }), intent);
  }
  if (intent === "credential-update") {
    const id = fd.get("id") as string;
    const patch: Record<string, unknown> = {};
    if (fd.has("label")) patch.label = fd.get("label") as string;
    if (fd.has("memberNumber")) patch.memberNumber = (fd.get("memberNumber") as string) || null;
    return credentialResult(await api.credentials[":id"].$patch({ param: { id }, json: patch }), intent);
  }
  /**
   * Reorder = choose. The list order decides the licence line AND the badge
   * beside the signature (`primaryLicenseOf` / `primaryBadgeOf`), so this is
   * not a cosmetic sort — it is how the inspector says which credential is
   * theirs to lead with.
   *
   * Reindexes the WHOLE list rather than swapping two rows: every credential
   * created before this control shipped sits at `sortOrder = 0`, and swapping
   * two zeroes is a no-op that looks exactly like a broken button.
   */
  if (intent === "credential-reorder") {
    const ids = String(fd.get("ids") ?? "").split(",").filter(Boolean);
    if (!ids.length) return { success: false, error: m.settings_profile_error_reorder_failed(), intent };
    const { failed } = await reorderCredentials(api, ids);
    if (failed === "threw") return { success: false, error: m.settings_profile_error_reorder_failed(), intent };
    return failed ? credentialResult(failed, intent) : { success: true, error: null, intent };
  }
  if (intent === "credential-delete") {
    const id = fd.get("id") as string;
    return credentialResult(await api.credentials[":id"].$delete({ param: { id } }), intent);
  }
  if (intent === "credential-image") {
    const id = fd.get("id") as string;
    const image = fd.get("image");
    if (!(image instanceof File) || image.size === 0) {
      return { success: false, error: m.settings_profile_error_no_photo(), intent };
    }
    return credentialResult(
      await api.credentials[":id"].image.$post({ param: { id }, form: { image } } as Parameters<typeof api.credentials[":id"]["image"]["$post"]>[0]),
      intent,
    );
  }

  // The language switcher (#269) lives in the sidebar user menu, not on this
  // page, and submits here through a fetcher — this action is already the one
  // place `users.locale` is written, and a second writer would be a second set
  // of rules about what a valid stored tag is.
  //
  // Its own intent rather than the default branch: that branch parses the WHOLE
  // profile form, and a submission carrying two fields would fail validation on
  // everything the switcher does not know about.
  if (intent === "set-locale") {
    const res = await api.profile.index.$patch({ json: { locale: String(fd.get("locale") ?? "") } });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return { success: false, error: (err as Record<string, string>)?.message || m.settings_error_save_failed(), intent };
    }
    return { success: true, error: null, intent };
  }

  // The email-signature toggle saves itself (it is no longer inside the profile
  // form), so it needs its own intent rather than riding the default branch.
  if (intent === "signature-toggle") {
    const res = await api.profile.index.$patch({
      json: { signatureEnabled: fd.get("signatureEnabled") === "true" },
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return { success: false, error: (err as Record<string, string>)?.message || m.settings_error_save_failed(), intent };
    }
    return { success: true, error: null, intent };
  }

  // Default: save profile fields
  const submission = parseWithZod(fd, { schema: makeProfileSchema() });
  if (submission.status !== "success") {
    return submission.reply();
  }
  const v = submission.value;
  const body: Record<string, unknown> = {};
  // DB-12 / IA-26 — "slug" intentionally removed; inspector booking slugs frozen.
  for (const key of ["name", "phone", "statutoryLicenseType", "statutoryQualification"] as const) {
    if (v[key] !== undefined) body[key] = v[key];
  }
  // The four inherit-or-override <select>s. Their values come from the raw
  // FormData, NOT from `submission.value`: Conform maps '' to undefined, and ''
  // is the CLEAR signal here (API maps '' -> NULL = inherit tenant), so reading
  // the parsed value made "Use workspace default" a no-op. See
  // `overrideFieldFromForm`. An absent key still means "leave it alone", so a
  // form that does not carry these controls cannot wipe them.
  for (const key of ["timezone", "locale", "dateFormat", "timeFormat"] as const) {
    const value = overrideFieldFromForm(fd, key);
    if (value !== undefined) body[key] = value;
  }
  const sigEnabled = signatureEnabledFromForm(fd);
  if (sigEnabled !== undefined) body.signatureEnabled = sigEnabled;
  const res = await api.profile.index.$patch({ json: body });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    return submission.reply({
      formErrors: [(err as Record<string, string>)?.message || m.settings_error_save_failed()],
    });
  }
  return { success: true, error: null, intent };
}
