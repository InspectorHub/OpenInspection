import type { ShouldRevalidateFunctionArgs } from "react-router";
import { redirect, data } from "react-router";
import type { Route } from "./+types/inspections";
import { requireToken } from "~/lib/session.server";
import { createApi } from "~/lib/api-client.server";
import { deleteInspectionsViaApi } from "~/lib/inspection-delete.server";
import { buildCreateInspectionJson } from "~/lib/inspection-create";
import { IDEMPOTENCY_FIELD } from "~/hooks/useGuardedSubmit";
import { searchContactsForTypeahead } from "~/lib/contact-search.server";
import { createLandingPath } from "~/lib/create-landing";


/* ------------------------------------------------------------------ */
/*  Action                                                             */
/* ------------------------------------------------------------------ */

// A chunk with more behind it (`more=1`) does not re-read the list; the last one does.
export function shouldRevalidate({ formData, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) {
  const midBatch = formData?.get("intent") === "delete-many" && formData.get("more") === "1";
  return midBatch ? false : defaultShouldRevalidate;
}

export async function action({ request, context }: Route.ActionArgs) {
  const token = await requireToken(context, request);
  const formData = await request.formData();
  const intent = formData.get("intent");

  const api = createApi(context, { token });
  if (intent === "create") {
    // The New Inspection wizard posts here with intent:"create". Map its
    // fields to the create endpoint and bounce into the new inspection's
    // editor on success (which also refreshes the dashboard list — B-8).
    //
    // portal #105 — the wizard's idempotency key arrives as a FORM FIELD
    // (`fetcher.submit()` takes no headers and this is a BFF, so the browser
    // never talks to /api directly), while the server middleware keys off the
    // `Idempotency-Key` HEADER. This lift is the only thing joining the two:
    // without it the wizard mints a key nothing reads and a double submit
    // creates two inspections. The field is NOT forwarded in the JSON —
    // `buildCreateInspectionJson` builds an explicit whitelist, so the key
    // never reaches the created record.
    const idempotencyKey = String(formData.get(IDEMPOTENCY_FIELD) || "").trim();
    const res = await api.inspections.index.$post(
      { json: buildCreateInspectionJson(formData) },
      idempotencyKey ? { headers: { "Idempotency-Key": idempotencyKey } } : undefined,
    );
    if (res.ok) {
      const body = (await res.json().catch(() => ({}))) as { data?: { inspection?: { id?: string } } };
      const id = body?.data?.inspection?.id;
      if (id) return redirect(await createLandingPath(api, id));
    }
    // Surface the API rejection in the worker log — silent { ok:false }
    // responses have repeatedly cost full debugging rounds (see save-settings).
    // Also propagate the structured error (code + details) so the wizard can
    // branch on QUOTA_EXHAUSTED (402) and show the upgrade panel instead of
    // silently closing — see NewInspectionWizard's post-submit effect.
    const errBody = (await res.json().catch(() => ({}))) as {
      error?: { code?: string; message?: string; details?: { billingPortalUrl?: string | null } };
    };
    console.error("[create] POST /api/inspections failed", res.status, errBody);
    return { ok: false, intent: "create", error: errBody.error };
  }
  // People-step typeaheads (BFF pattern — no client-side fetch, C-12 rule).
  // Agents have searched Contacts since IA-1; Batch D gives the client the same
  // search, because a repeat client had to be re-typed by hand — name, email and
  // phone — beside a table that already held all three. The create endpoint
  // deduplicates the contact by email, which is why the email comes back too.
  if (intent === "search-agents") {
    const search = String(formData.get("search") || "").trim();
    return { intent: "search-agents" as const, agents: await searchContactsForTypeahead(api, "agent", search) };
  }
  if (intent === "search-clients") {
    const search = String(formData.get("search") || "").trim();
    return { intent: "search-clients" as const, clients: await searchContactsForTypeahead(api, "client", search) };
  }
  if (intent === "dismiss-checklist") {
    // IA-12: write checklistDismissed: true into onboardingState.
    // TODO(C-10): same hono/client collapse as auth.me — localized cast.
    const dismissPost = api.auth.checklist.dismiss.$post as unknown as (args?: unknown) => Promise<Response>;
    const res = await dismissPost().catch(() => null);
    return { ok: res?.ok ?? false, intent: "dismiss-checklist" as const };
  }
  if (intent === "delete-many") {
    // ONE request for the whole selection: several submits on one fetcher cancel
    // each other, and only the last would be seen.
    const result = await deleteInspectionsViaApi(api, String(formData.get("ids") ?? "").split(","));
    // More ids than one request may carry: refused whole, nothing deleted.
    return result.tooMany ? data(result, { status: 400 }) : result;
  }
  if (intent === "status") {
    const id = formData.get("id") as string;
    // #78 — no "cancelled": that moves money, so only POST /:id/cancel writes it
    // (the API 400s USE_CANCEL_ENDPOINT here). #81 — and this intent never
    // reaches an already-cancelled inspection either: that PATCH 400s
    // USE_UNCANCEL_ENDPOINT, and the row renders no dropdown for a cancelled
    // inspection at all — recovery is /resources/inspection-restore.
    const status = formData.get("status") as "requested" | "scheduled" | "confirmed" | "completed";
    const res = await api.inspections[":id"].$patch({
      param: { id },
      json: { status },
    });
    return { ok: res.ok, intent: "status" };
  }
  return { ok: false };
}

/* ------------------------------------------------------------------ */
/*  Page component                                                     */
/* ------------------------------------------------------------------ */
