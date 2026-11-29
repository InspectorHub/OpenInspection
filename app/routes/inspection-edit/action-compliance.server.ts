import type { createApi } from "~/lib/api-client.server";
import { refusalMessage } from "./action-errors.server";

/**
 * Commercial PCA Phase M Task 10 — Compliance panel mutations. All ride the
 * BFF relay through the Task 6 compliance API. Same contract as
 * `handleStatutoryIntent`: `null` means "not one of mine".
 *
 * Split out of ./action.server.ts so that file stays under its size cap.
 * Handler bodies are byte-identical to the original (only `params.id` became
 * the `id` argument).
 */
type Api = ReturnType<typeof createApi>;

export type ComplianceActionResult = {
  ok: boolean;
  intent: string;
  scope?: string;
  results?: unknown;
  role?: string;
  status?: string;
  documentKey?: string;
  error?: string;
};

export async function handleComplianceIntent(
  intent: string,
  formData: FormData,
  api: Api,
  id: string,
): Promise<ComplianceActionResult | null> {
 // Commercial PCA Phase M Task 10 — Compliance panel mutations. All ride the
 // BFF relay (no raw client fetch to /api/...) through the Task 6 compliance
 // API. Mirrors the save-pca-narrative / save-property-facts shape: relay
 // through createApi, return { ok: res.ok, intent }.
 if (intent === "compliance-signoff") {
  const role = String(formData.get("role") ?? "");
  const personId = String(formData.get("personId") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const license = String(formData.get("license") ?? "").trim() || null;
  const dualRole = formData.get("dualRole") === "true";
  if ((role !== "field_observer" && role !== "pcr_reviewer")) {
   return { ok: false as const, intent: "compliance-signoff" };
  }
  const res = await api.inspections[":id"].compliance.signoff.$post({
   param: { id: id },
   json: { role, ...(personId ? { personId } : {}), ...(name ? { name } : {}), license, dualRole },
  });
  return { ok: res.ok, intent: "compliance-signoff", role, ...(res.ok ? {} : { error: await refusalMessage(res, "The sign-off could not be recorded.") }) };
 }

 if (intent === "compliance-remove-signoff") {
  const role = String(formData.get("role") ?? "");
  if (role !== "field_observer" && role !== "pcr_reviewer") {
   return { ok: false as const, intent: "compliance-remove-signoff" };
  }
  const res = await api.inspections[":id"].compliance.signoff[":role"].$delete({
   param: { id: id, role },
  });
  return { ok: res.ok, intent: "compliance-remove-signoff", role };
 }

 if (intent === "compliance-doc-review-seed") {
  // Not one of the Task 10 brief's five listed intents, but required so the
  // checklist is reachable at all — nothing else in the app calls
  // seedDocumentReview, so an inspector with an empty checklist would
  // otherwise have no way to populate it.
  const res = await api.inspections[":id"].compliance["doc-review"].seed.$post({
   param: { id: id },
  });
  return { ok: res.ok, intent: "compliance-doc-review-seed" };
 }

 if (intent === "compliance-doc-review") {
  const documentKey = String(formData.get("documentKey") ?? "");
  if (!documentKey) return { ok: false as const, intent: "compliance-doc-review" };
  const res = await api.inspections[":id"].compliance["doc-review"][":documentKey"].$patch({
   param: { id: id, documentKey },
   json: {
    requested: formData.get("requested") === "true",
    received: formData.get("received") === "true",
    reviewed: formData.get("reviewed") === "true",
    na: formData.get("na") === "true",
    notes: String(formData.get("notes") ?? "") || null,
   },
  });
  return { ok: res.ok, intent: "compliance-doc-review", documentKey };
 }

 if (intent === "compliance-psq") {
  let responses: Record<string, unknown> = {};
  try {
   responses = JSON.parse(String(formData.get("responses") ?? "{}"));
  } catch {
   /* malformed payload — send the empty object rather than throwing */
  }
  const res = await api.inspections[":id"].compliance.psq.$put({
   param: { id: id },
   json: { responses },
  });
  return { ok: res.ok, intent: "compliance-psq" };
 }

 if (intent === "compliance-psq-status") {
  const status = String(formData.get("status") ?? "");
  if (status !== "sent" && status !== "received" && status !== "declined") {
   return { ok: false as const, intent: "compliance-psq-status" };
  }
  const reason = formData.get("reason");
  const res = await api.inspections[":id"].compliance.psq.status.$post({
   param: { id: id },
   json: { status, ...(reason ? { reason: String(reason) } : {}) },
  });
  return { ok: res.ok, intent: "compliance-psq-status", status };
 }

  return null;
}
