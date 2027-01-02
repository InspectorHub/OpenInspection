import type { Route } from "../+types/inspection-edit";
import { requireToken } from "~/lib/session.server";
import { isPathSegment } from "~/lib/path-segment";
import { createApi } from "~/lib/api-client.server";
import { sanitizeSettingsPatch } from "~/lib/settings-patch";
import { mapPool } from "~/lib/map-pool";
import { handleStatutoryIntent } from "./action-statutory.server";
import { handleFollowupIntent } from "./action-followup.server";
import { handleEditAgainIntent } from "./action-edit-again.server";
import { publishBody } from "./action-publish-body.server";
import { handleUnitIntent } from "./action-units.server";
import { handleComplianceIntent } from "./action-compliance.server";
import { writeKeyFor } from "./action-idempotency.server";
import { attempt, refusalMessage } from "./action-errors.server";
import { mergeAdditiveTemplateSchema } from "./action-template-additive.server";

export async function action({ request, params, context }: Route.ActionArgs) {
 const token = await requireToken(context, request);
 if (!isPathSegment(params.id)) return Response.json({ ok: false, error: "Invalid inspection id" }, { status: 400 });
 const formData = await request.formData();
 const intent = formData.get("intent");
 const api = createApi(context, { token, idempotencyKey: writeKeyFor(intent, formData), inFlightAsResponse: new URL(request.url).pathname.startsWith("/resources/") });
 // B-17: every branch must record whether the API write actually landed — returning { ok: true }
 // unconditionally turned failed PATCHes into silent data loss (the save pill said "Saved" either way).
 let ok = true;

 // `complete` is not on the typed client (like submit/return/unpublish).
 const completeEndpoint = () => (api.inspections[":id"] as unknown as {
 complete: { $post: (args: { param: { id: string } }) => Promise<Response> };
 }).complete.$post({ param: { id: params.id } });

 // Both statutory writes live together in action-statutory.server.ts; null
 // means "not one of mine" and the chain below carries on.
 const statutory = await handleStatutoryIntent(String(intent ?? ""), formData, api, params.id);
 if (statutory) return statutory;

 // #119 — a re-inspection's follow-up verdict; see action-followup.server.ts.
 const followup = await handleFollowupIntent(String(intent ?? ""), formData, api, params.id, new URL(request.url).searchParams.get("reportId") || undefined);
 if (followup) return followup;

 const editAgain = await handleEditAgainIntent(String(intent ?? ""), api, params.id, new URL(request.url).searchParams.get("reportId") || undefined);
 if (editAgain) return editAgain;

 if (intent === "complete") {
 // Advisory order-lifecycle move; decoupled from publishing, never a gate.
 const res = await completeEndpoint();
 return { ok: res.ok, intent: "complete" as const };
 }

 if (intent === "publish") {
 // "Mark complete and publish": fire complete first — idempotent and
 // non-blocking, so a failure there never stops the publish that follows.
 if (formData.get("markComplete") === "true") await completeEndpoint().catch(() => undefined);
 // AUTO-SIGN IS SET HERE, AND AWAITED, because the publish handler decides
 // whether to sign by re-reading the inspection row. The checkbox used to
 // fire its own fetcher alongside this request, so the two raced: when the
 // toggle lost, publish read the old value and the report went out UNSIGNED
 // while the flag still landed — so the NEXT publish signed and the reader
 // concluded they had mis-clicked. Ordering it here is what makes the
 // checkbox mean what it says on the publish it was ticked for.
 const autoSign = formData.get("autoSignOnPublish");
 if (autoSign !== null) {
 // A refused or failed write must stop the publish: it would otherwise sign (or not) by the OLD flag.
 const saved = await attempt(() => api.inspections[":id"].$patch({ param: { id: params.id }, json: { autoSignOnPublish: autoSign === "true" } }));
 if (!saved?.ok) return { ok: false as const, intent: "publish", error: await refusalMessage(saved ?? new Response(null), "Couldn't save the signing preference, so the report was not published.") };
 }
 const addressedReportId = new URL(request.url).searchParams.get("reportId") || undefined;
 const res = await api.inspections[":id"].publish.$post({ param: { id: params.id }, json: { ...publishBody(formData), ...(addressedReportId ? { reportId: addressedReportId } : {}) } });
 // Publish has meaningful precondition failures (e.g. "Inspection must be
 // completed before publishing the report.") that the inspector MUST see —
 // returning a bare { ok:false } here routed the publish through the generic
 // autosave "Save failed" toast and swallowed the real reason. Parse the
 // AppError body ({ error: { code, message } }) and carry the message back
 // so the publish modal can show it inline.
 if (!res.ok) return { ok: false as const, intent: "publish", error: await refusalMessage(res, "Couldn't publish the report. Please try again.") };
 // Nothing changed since the latest version: the server answered with that version and published nothing. Say so.
 const answer = await res.json().catch(() => null) as { data?: { unchangedSinceVersion?: unknown; reportUrl?: unknown } } | null;
 const since = answer?.data?.unchangedSinceVersion;
 const reportUrl = answer?.data?.reportUrl;
 return { ok: true as const, intent: "publish", ...(typeof since === "number" ? { unchangedSinceVersion: since } : {}), ...(typeof reportUrl === "string" && reportUrl ? { reportUrl } : {}) };
 }

 // B-22 follow-up (C-12 class): the settings sheet's "Save changes" used to
 // do a raw client-side fetch('/api/inspections/:id', PATCH) which could never
 // pass requireCsrfToken (the __Host-csrf cookie can't be set by client JS and
 // the pair is attached server-side only) — every save 401/403'd silently.
 // Route it through the BFF relay like every other mutation.
 if (intent === "save-settings") {
 const payload = JSON.parse(String(formData.get("payload") ?? "{}"));
 // The sheet forwards its WHOLE form; sanitize at the BFF boundary so
 // empty-string "unchanged" fields and date-only <input type=date> values
 // pass UpdateInspectionSchema (date wants ISO datetime, price a number).
 const res = await api.inspections[":id"].$patch({
 param: { id: params.id },
 json: sanitizeSettingsPatch(payload),
 });
 if (!res.ok) {
 // Surface the API rejection in the worker log — a silent { ok:false }
 // already cost two debugging rounds on this path.
 console.error("[save-settings] PATCH failed", res.status, await res.text().catch(() => ""));
 }
 return { ok: res.ok, intent: "save-settings" };
 }

 // Commercial PCA Phase S — narrative editor panel saves one block per blur.
 // Rides the BFF relay like every other mutation (no raw client fetch to
 // /api/... — see feedback_core_bff_no_client_fetch): the route action holds
 // the authed tenant context and calls the same service method the Task 9
 // /api/inspections/:id/pca-narrative endpoint uses.
 if (intent === "save-pca-narrative") {
 const key = String(formData.get("key") ?? "");
 const value = String(formData.get("value") ?? "");
 if (!key) return { ok: false as const, intent: "save-pca-narrative" };
 const res = await api.inspections[":id"]["pca-narrative"].$patch({
 param: { id: params.id },
 json: { [key]: value },
 });
 return { ok: res.ok, intent: "save-pca-narrative" };
 }

 // Commercial PCA Phase T — the commercial subtype + report tier selectors
 // (CommercialReportControls) persist through the real property-facts PATCH
 // like every other mutation (no raw client fetch — see
 // feedback_core_bff_no_client_fetch). Reuses the same
 // /api/inspections/:id/property-facts endpoint. PropertyInfoForm's fields are
 // validated against PropertyFactsWriteSchema (strip keys + the commercial
 // subtype-preset `metadata` envelope); the whole payload is relayed as-is.
 if (intent === "save-property-facts") {
 const payload = JSON.parse(String(formData.get("payload") ?? "{}"));
 const res = await api.inspections[":id"]["property-facts"].$patch({
 param: { id: params.id },
 json: payload,
 });
 return { ok: res.ok, intent: "save-property-facts" };
 }

 // #200 — "Fetch property details": look up public-records property facts for
 // the inspection's address via the Estated proxy. Rides the BFF relay (no raw
 // client fetch — feedback_core_bff_no_client_fetch). Read-only: it does NOT
 // persist; the client fills empty fields and commits via save-property-facts.
 if (intent === "autofill-property-facts") {
 const addressString = String(formData.get("addressString") ?? "").trim();
 if (addressString.length < 5) {
 return { ok: false as const, intent: "autofill-property-facts", facts: null, reason: "BAD_ADDRESS" as const };
 }
 const res = await api.inspections[":id"]["property-facts"].autofill.$post({
 param: { id: params.id },
 json: { addressString },
 });
 if (!res.ok) {
 return { ok: false as const, intent: "autofill-property-facts", facts: null, reason: "REQUEST_FAILED" as const };
 }
 const body = (await res.json()) as { data?: { facts?: Record<string, unknown> | null; reason?: string } };
 return {
 ok: true as const,
 intent: "autofill-property-facts",
 facts: body.data?.facts ?? null,
 reason: body.data?.reason ?? null,
 };
 }

 const units = await handleUnitIntent(String(intent ?? ""), formData, api, params.id, new URL(request.url).searchParams.get("reportId") || undefined);
 if (units) return units;

 if (intent === "set-cover") {
 // DB-16 — set/clear the report cover photo. The value is the R2 key of a
 // photo belonging to this inspection (validated server-side); empty clears.
 const raw = formData.get("coverPhotoId");
 const coverPhotoId = raw ? String(raw) : null;
 const res = await api.inspections[":id"].$patch({
 param: { id: params.id },
 json: { coverPhotoId },
 });
 return { ok: res.ok, intent: "set-cover" };
 }

 if (intent === "upload-cover") {
 // DB-16 — direct cover upload: upload an image to the
 // loose media pool, then set it as the report cover in one step. Rides the
 // BFF relay like every other mutation (no raw client fetch).
 const file = formData.get("file");
 if (!(file instanceof File)) return { ok: false as const, intent: "upload-cover" };
 const up = await api.inspections[":id"].media.upload.$post({
 param: { id: params.id },
 form: { file },
 });
 if (!up.ok) return { ok: false as const, intent: "upload-cover" };
 const body = (await up.json()) as { data?: { key?: string; url?: string } };
 const key = body.data?.key;
 if (!key) return { ok: false as const, intent: "upload-cover" };
 const patch = await api.inspections[":id"].$patch({
 param: { id: params.id },
 json: { coverPhotoId: key },
 });
 // Return the uploaded photo's key + url so the sheet can append it to the
 // grid locally — avoids reloading (and visibly flickering) the whole sheet.
 return { ok: patch.ok, intent: "upload-cover", coverKey: key, coverUrl: body.data?.url ?? null };
 }

 if (intent === "crop-cover") {
 const image = formData.get("image");
 const sourceKey = String(formData.get("sourceKey") ?? "");
 const crop = String(formData.get("crop") ?? "");
 if (!(image instanceof File) || !sourceKey) return { ok: false as const, intent: "crop-cover" };
 const res = await api.inspections[":id"].cover.$post({
 param: { id: params.id },
 form: { image, sourceKey, crop },
 });
 const body = (await res.json().catch(() => null)) as { data?: { coverImageKey?: string } } | null;
 return { ok: res.ok, intent: "crop-cover", coverKey: body?.data?.coverImageKey ?? null };
 }

 if (intent === "annotate") {
 const image = formData.get("image");
 const itemId = String(formData.get("itemId") ?? "");
 const photoIndex = Number(formData.get("photoIndex") ?? "-1");
 const nodes = String(formData.get("nodes") ?? "[]");
 const sectionId = String(formData.get("sectionId") ?? "");
 if (!(image instanceof File) || !itemId || photoIndex < 0) return { ok: false as const, intent: "annotate" };
 const annotateReportId = new URL(request.url).searchParams.get("reportId") || undefined;
 const res = await api.inspections[":id"].items[":itemId"].photos[":photoIndex"].annotation.$post({
 param: { id: params.id, itemId, photoIndex: String(photoIndex) },
 query: annotateReportId ? { reportId: annotateReportId } : {},
 form: sectionId ? { image, nodes, sectionId } : { image, nodes },
 });
 return { ok: res.ok, intent: "annotate" };
 }

 // D8 — structural-edit pipeline: persist the next snapshot + optionally
 // converge the DO so live collab clients resync.
 // NOTE the two calls below sit behind DIFFERENT authorization surfaces: the
 // template-snapshot PATCH is tenant-role gated (owner/manager/inspector),
 // while collab/restructure is assignment-scoped (canAccessInspectionCollab).
 // They cannot diverge in the common case (the editor only loads for an
 // authorized user), but if the collab ping is refused we must NOT report a
 // clean convergence over a drifted doc — see the status check below.
 if (intent === "restructure") {
  const id = params.id;
  let snapshot: ReturnType<typeof JSON.parse>;
  try { snapshot = JSON.parse(String(formData.get("snapshot") ?? "{}")); } catch { return { ok: false as const, intent: "restructure", error: "The structure could not be read, so nothing was saved." }; }
  // #519 — editing a named report (captured into the command when the edit
  // was made, carried into the form by the encoder) writes THAT report's
  // snapshot;
  // without the scope this PATCH would overwrite the primary structure
  // with the ancillary report's.
  const reportId = String(formData.get("reportId") ?? "") || new URL(request.url).searchParams.get("reportId") || undefined;
  const stored = await attempt(() => api.inspections[":id"]["template-snapshot"].$patch({ param: { id }, json: reportId ? { snapshot, reportId } : { snapshot } }));
  const notStored = "The structure could not be saved.";
  if (!stored?.ok) return { ok: false as const, intent: "restructure", error: stored ? await refusalMessage(stored, notStored) : notStored };
  if (formData.get("collab") === "1") {
   try {
    const res = await api.inspections[":id"].collab.restructure.$post({ param: { id }, query: reportId ? { reportId } : {} });
    // 501 = DO binding absent / collab off — tolerated (single-client
    // fallback; revalidation still refreshes this editor). Any OTHER non-ok
    // (e.g. 403 when this user isn't authorized for collab on this
    // inspection) means D1 changed but the live DO did NOT converge: surface
    // it instead of presenting a converged-looking UI over a drifted doc.
    if (!res.ok && res.status !== 501) {
     return {
      ok: false as const,
      intent: "restructure",
      error: "Structure saved, but live sync did not converge. Reload to continue editing.",
     };
    }
   } catch {
    // network / binding exception — revalidation still refreshes editor state.
   }
  }
  return { ok: true as const, intent: "restructure" };
 }

 // D8 — save the inspection's current structure back to its source template,
 // or fork it into a new template. Reuses the existing template service.
 if (intent === "save-structure-template") {
  const snapshot = JSON.parse(String(formData.get("snapshot") ?? "{}"));
  const mode = formData.get("mode") === "new" ? "new" : "back";
  if (mode === "new") {
   const name = String(formData.get("name") ?? "").trim() || "Custom Template";
   const res = await api.inspections.templates.$post({ json: { name, schema: snapshot } });
   return { ok: res.ok, intent: "save-structure-template" };
  }
  // mode === "back" — update the source template in place (PUT needs its name).
  const templateId = String(formData.get("templateId") ?? "");
  if (!templateId) return { ok: false as const, intent: "save-structure-template", error: "No source template" };
  // Fetch the source name for the PUT. If we cannot resolve it, FAIL the save
  // rather than PUT a placeholder name — silently renaming the source template
  // would be a surprising, hard-to-undo side effect.
  const tplRes = await api.inspections.templates[":id"].$get({ param: { id: templateId } });
  if (!tplRes.ok) {
   return { ok: false as const, intent: "save-structure-template", error: "Could not load the source template to update it." };
  }
  const tpl = (await tplRes.json()).data?.template as { name?: unknown; schema?: unknown } | null;
  const name = typeof tpl?.name === "string" ? tpl.name.trim() : "";
  if (!name) {
   return { ok: false as const, intent: "save-structure-template", error: "The source template has no name." };
  }
  const additiveRaw = formData.get("additive");
  let schemaToSave: unknown = snapshot;
  if (typeof additiveRaw === "string" && additiveRaw) {
    let additive: { sectionId?: unknown; itemId?: unknown; attributes?: unknown };
    try { additive = JSON.parse(additiveRaw); } catch {
      return { ok: false as const, intent: "save-structure-template", error: "Could not read the template addition." };
    }
    if (!additive || typeof additive !== "object" || Array.isArray(additive)) {
      return { ok: false as const, intent: "save-structure-template", error: "Could not read the template addition." };
    }
    const merged = mergeAdditiveTemplateSchema(tpl?.schema, additive);
    if (!merged) {
      return { ok: false as const, intent: "save-structure-template", error: "The source template no longer has that item." };
    }
    schemaToSave = merged;
  }
  const res = await api.inspections.templates[":id"].$put({ param: { id: templateId }, json: { name, schema: schemaToSave } });
  return { ok: res.ok, intent: "save-structure-template" };
 }

if (intent === "sign-inspector") {
 const signatureBase64 = String(formData.get("signatureBase64") ?? "");
 if (signatureBase64) {
 const res = await api.inspectionSync[":id"]["inspector-signature"].$post({
 param: { id: params.id },
 json: { signatureBase64, signedAt: Date.now() },
 });
 ok = res.ok;
 }
 }

 const compliance = await handleComplianceIntent(String(intent ?? ""), formData, api, params.id);
 if (compliance) return compliance;

 // FE-2: photo upload rides the BFF relay like every other mutation —
 // the old client-side fetch('/api/…/upload') was unauthenticated in saas
 // (C-12 class). Accepts one or many files (burst camera) per submission.
 // FE-3: optional targetType='defect' + customId pins the photo to a
 // specific defect row; defectKind ('canned' | 'custom') is a client-side
 // routing hint echoed back so the effect attaches the key to the right
 // store (it never reaches the API).
 if (intent === "upload-photo") {
 const itemId = String(formData.get("itemId"));
 const targetType = formData.get("targetType") === "defect" ? ("defect" as const) : ("item" as const);
 const customId = String(formData.get("customId") ?? "");
 const defectKind = formData.get("defectKind") === "custom" ? ("custom" as const) : ("canned" as const);
 const files = formData.getAll("file").filter((f): f is File => f instanceof File);
 // Task 15: fan out per-file uploads with bounded concurrency instead of
 // awaiting them one at a time — burst-camera submissions of a dozen+
 // files no longer serialize behind each other's upload round trip. The
 // concurrency cap bounds R2-write / isolate-memory pressure on this
 // Worker, not the total subrequest count for the submission (the client
 // is responsible for chunking very large batches to stay under the
 // Worker subrequest cap).
 const CONCURRENCY = 4;
 type UploadResult = { index: number; ok: boolean; key?: string; error?: string };
 const results: UploadResult[] = await mapPool(files, CONCURRENCY, async (file, index) => {
 try {
 const uploadReportId = new URL(request.url).searchParams.get("reportId") || undefined;
 const res = await api.inspections[":id"].upload.$post({
 param: { id: params.id },
 query: uploadReportId ? { reportId: uploadReportId } : {},
 form: {
 file,
 itemId,
 ...(targetType === "defect" ? { targetType, customId } : {}),
 },
 });
 if (res.ok) {
 const j = (await res.json()) as { data?: { key?: string } };
 return j.data?.key ? { index, ok: true, key: j.data.key } : { index, ok: false, error: "NO_KEY" };
 }
 return { index, ok: false, error: `HTTP_${res.status}` };
 } catch {
 return { index, ok: false, error: "EXCEPTION" };
 }
 });
 // keys[] preserves the pre-existing contract: successful upload keys in
 // input order — downstream consumers (the client effect that attaches
 // photos to the store) only ever read this array.
 const keys = results.filter((r) => r.ok).map((r) => r.key!);
 ok = files.length > 0 && Boolean(itemId) && results.every((r) => r.ok);
 // results[] is new: per-file status so a future client can surface which
 // specific file(s) in a burst failed instead of an all-or-nothing toast.
 return { ok, keys, results, itemId, targetType, customId, defectKind };
 }

 return { ok };
}
