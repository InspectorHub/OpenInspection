/**
 * The inspector-portal action (intent dispatch), extracted from
 * app/routes/inspector-portal.tsx so the route file stays under the
 * file-size cap. The route keeps a thin `action` wrapper. Behavior unchanged.
 */
import { requireToken } from "~/lib/session.server";
import { createApi } from "~/lib/api-client.server";
import { deleteInspectionViaApi } from "~/lib/inspection-delete.server";
import {
  toActionResult,
  sendReportActionResult,
  deliveryActionResult,
  handlePersonAdd,
  handlePersonRemove,
  handlePersonResetAccess,
  handlePersonMakePrimary,
  handleReportLinkExpiry,
  handleSearchContacts,
  handleSendAgreement,
  handleInspectorSign,
  handleLoadAgreement,
  handleSignAgreement,
  reinspectionDay,
} from "~/lib/inspector-portal-actions";
import {
  handleSaveOrder,
  handleServiceAdd,
  handleServicePrice,
  handleServiceRemove,
  handleUnlockReport,
  handleRelockReport,
  handleReportDelete,
  handleReportTranslation,
} from "~/lib/inspection-order-actions";
import {
  handleSaveSettings,
  handleSetCover,
  handleUploadCover,
  handleCropCover,
} from "~/lib/inspection-settings-actions";
import { handleVisitAdd, handleVisitStatus } from "~/lib/inspection-visits";
import { m } from "~/paraglide/messages";
import type { LoadContext } from "~/lib/load-context";

export async function handleHubAction({ request, params, context }: { request: Request; params: { id: string }; context: LoadContext }) {
  const token = await requireToken(context, request);
  const id = params.id;
  const formData = await request.formData();
  const intent = formData.get("intent");
  const api = createApi(context, { token });

  // `complete` is not on the typed client (like submit/return/unpublish).
  // One helper for both callers — the publish branch's "Mark complete and
  // publish" and the lifecycle button's own intent — so the untyped cast
  // lives in one place, not one per branch.
  const completeEndpoint = () =>
    (
      api.inspections[":id"] as unknown as {
        complete: { $post: (args: { param: { id: string } }) => Promise<Response> };
      }
    ).complete.$post({ param: { id } });

  // IA-65 — signing requests live on the inspection now; both intents keep
  // their bodies in inspector-portal-actions beside the People intents.
  if (intent === "delete") return deleteInspectionViaApi(api, id);
  if (intent === "send-agreement") return handleSendAgreement(api, id, formData);
  if (intent === "inspector-sign") return handleInspectorSign(api, formData);
  if (intent === "load-agreement") return handleLoadAgreement(api, id);
  if (intent === "sign-agreement") return handleSignAgreement(api, id, formData);

  // IA-87 + settings merge — the order facts. `save-order` is one intent behind
  // the schedule modal, the order-details modal, the base-price modal and the
  // two delivery-gate switches: they all PATCH the same row.
  if (intent === "save-order") return handleSaveOrder(api, id, formData);

  // #529 — the report settings (template, required defect fields, appearance
  // profile, cover photo) moved here from the report editor's settings sheet.
  // Same PATCH row, own allow-list: see inspection-settings-actions.
  if (intent === "save-settings") return handleSaveSettings(api, id, formData);
  if (intent === "set-cover") return handleSetCover(api, id, formData);
  if (intent === "upload-cover") return handleUploadCover(api, id, formData);
  if (intent === "crop-cover") return handleCropCover(api, id, formData);
  if (intent === "service-add") return handleServiceAdd(api, id, formData);
  if (intent === "service-price") return handleServicePrice(api, id, formData);
  if (intent === "service-remove") return handleServiceRemove(api, id, formData);
  if (intent === "report-delete") return handleReportDelete(api, id, formData);
  if (intent === "report-translation") return handleReportTranslation(api, id, formData);
  if (intent === "unlock-report") return handleUnlockReport(api, id, formData);
  if (intent === "relock-report") return handleRelockReport(api, id);

  // The visits that make up the job. Both endpoints already existed with no
  // caller — `inspection_events` shipped with an API, an automation trigger per
  // transition, and no frontend at all, which is why production holds no rows.
  if (intent === "visit-add") return handleVisitAdd(api, id, formData);
  if (intent === "visit-status") return handleVisitStatus(api, formData);

  if (intent === "request-payment") {
    const res = await api.invoices["request-payment"].$post({
      json: { inspectionId: id },
    });
    return toActionResult(res, "request-payment", m.inspections_hub_error_request_payment());
  }

  if (intent === "attest-sms") {
    // Track L (E) — inspector attestation that the client agreed to receive texts.
    const res = await api.smsAdmin.sms.attest.$post({ json: { inspectionId: id } });
    return toActionResult(res, "attest-sms", m.inspections_hub_error_attest_sms());
  }

  if (intent === "publish") {
    // #506 — "Mark complete and publish": fire complete first — idempotent and
    // non-blocking, so a failure there never stops the publish that follows.
    // Mirrors the editor action, which does the same before its publish.
    if (formData.get("markComplete") === "true") {
      await completeEndpoint().catch(() => undefined);
    }
    // #506 — AUTO-SIGN IS SET HERE, AND AWAITED, because the publish handler
    // decides whether to sign by re-reading the inspection row. Mirrors the
    // editor action: the checkbox used to fire alongside the publish, so the
    // two raced. Unlike the editor, the hub modal's box is an ordinary
    // unchecked-by-default checkbox, so an unticked publish sends no field
    // at all — the PATCH therefore always runs, writing the box's state
    // (ticked or not) rather than only its "on" case, so unticking means
    // "do not sign". A refused write stops the publish: it would otherwise
    // sign (or not) by the OLD flag.
    const savedAutoSign = await api.inspections[":id"].$patch({
      param: { id },
      json: { autoSignOnPublish: formData.get("autoSignOnPublish") === "on" },
    });
    if (!savedAutoSign.ok) {
      return await toActionResult(
        savedAutoSign,
        "publish",
        "Couldn't save the signing preference, so the report was not published.",
      );
    }
    // theme: the editor's PublishModal posts no `theme`, so it rides the
    // schema default ('modern'). We send the same value explicitly here —
    // the hub deliberately renders NO theme picker (YAGNI), matching the
    // editor's effective tenant default.
    // summary: IA-40 — for an amendment (a re-publish, versionNumber > 1) the
    // inspector describes what changed; the server records it on the frozen
    // report_versions row (snapshotOnPublish already accepts it). Empty → omit
    // so a first publish rides the server default.
    const summary = String(formData.get("summary") ?? "").trim();
    const translateTo = String(formData.get("translateTo") ?? "").trim();
    const res = await api.inspections[":id"].publish.$post({
      param: { id },
      json: {
        theme: "modern",
        // #506 — the gate checkboxes are gone from the modal: the server
        // ignores requireSignature/requirePayment on publish (they are
        // accepted but not used), and the gates are set by GateToggle on
        // the hub card. Posting them here would revive a dead control.
        ...(summary ? { summary } : {}),
        // #484 — the republish notice choice, mirroring the editor's
        // PublishModal: only the modal's amendment checkbox posts this, and
        // only when ticked. The server honours it on amendments only (a
        // first publish, and a republish after a retract, ignore it), so
        // omitting it when unticked rides the default false.
        ...(formData.get("notifyClient") === "on" ? { notifyClient: true } : {}),
        // #23 — a LOCALE or nothing. Absent is the default and means no; a
        // failure to produce one never fails the publish.
        ...(translateTo ? { translateTo } : {}),
      },
    });
    // F79 — nothing about WHO was emailed travels back, because this form does
    // not know. Delivery is the workspace's automation rules' decision; the one
    // choice the publisher has is `notifyClient` on an amendment, which only
    // decides whether the `report.amended` rules fire at all. `PublishNotice`
    // confirms the publish and names that authority, which is all either side
    // can honestly say.
    return await toActionResult(res, "publish", m.inspections_hub_error_publish());
  }

  if (intent === "submit") {
    const submitApi = api.inspections[":id"] as unknown as {
      submit: { $post: (args: { param: { id: string } }) => Promise<Response> };
    };
    const res = await submitApi.submit.$post({ param: { id } });
    return toActionResult(res, "submit", m.inspections_hub_error_submit());
  }

  if (intent === "return") {
    const returnApi = api.inspections[":id"] as unknown as {
      return: { $post: (args: { param: { id: string } }) => Promise<Response> };
    };
    const res = await returnApi.return.$post({ param: { id } });
    return toActionResult(res, "return", m.inspections_hub_error_return());
  }

  if (intent === "unpublish") {
    const unpublishApi = api.inspections[":id"] as unknown as {
      unpublish: { $post: (args: { param: { id: string } }) => Promise<Response> };
    };
    const res = await unpublishApi.unpublish.$post({ param: { id } });
    return toActionResult(res, "unpublish", m.inspections_hub_error_unpublish());
  }

  if (intent === "complete") {
    const res = await completeEndpoint();
    return toActionResult(res, "complete", m.inspections_hub_lifecycle_error());
  }

  if (intent === "create-reinspection") {
    // #119 Task 6 — carry the checked baseline items forward into a new
    // re-inspection. The form submits one `selectedItemIds` value per checked
    // box; the endpoint 400s if the baseline isn't published.
    const selectedItemIds = formData
      .getAll("selectedItemIds")
      .map((v) => String(v))
      .filter((v) => v.length > 0);
    if (selectedItemIds.length === 0) {
      return {
        ok: false,
        intent: "create-reinspection" as const,
        error: m.inspections_hub_error_reinspect_no_items(),
        newId: undefined,
      };
    }
    const res = await api.inspections[":id"].reinspect.$post({
      param: { id },
      json: { selectedItemIds, ...reinspectionDay(formData) },
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      return {
        ok: false,
        intent: "create-reinspection" as const,
        error: err?.error?.message ?? m.inspections_hub_error_reinspect(),
        newId: undefined,
      };
    }
    const created = (await res.json()) as { data?: { id?: string } };
    return {
      ok: true,
      intent: "create-reinspection" as const,
      error: undefined,
      newId: created.data?.id,
    };
  }

  // Plan 1B Task 5 — People editor intents. Handlers live in
  // inspector-portal-actions.ts (same extraction convention as toActionResult
  // above) — person-add's inline-create-then-link path and search-contacts'
  // response mapping are long enough to keep this dispatcher scannable.
  if (intent === "person-add") return handlePersonAdd(api, id, formData);
  if (intent === "person-remove") return handlePersonRemove(api, id, formData);
  // IA-36 — the report-link verbs that live on the People card.
  if (intent === "person-reset-access") return handlePersonResetAccess(api, id, formData);
  if (intent === "person-make-primary") return handlePersonMakePrimary(api, id, formData);
  if (intent === "report-link-expiry") return handleReportLinkExpiry(api, id, formData);
  if (intent === "search-contacts") return handleSearchContacts(api, formData);

  // Spec 2 Task 7 — "Send report" modal. Recipients/channels arrive as JSON
  // strings (SendReportModal's hidden fields) mirroring the endpoint's own
  // body shape (server/lib/validations/send-report.schema.ts).
  if (intent === "send-report") {
    const recipients = JSON.parse(String(formData.get("recipients") ?? "[]"));
    const channels = JSON.parse(String(formData.get("channels") ?? '["email"]'));
    const res = await api.inspections[":id"]["send-report-pdf"].$post({
      param: { id },
      json: { recipients, channels },
    });
    return sendReportActionResult(res);
  }

  // Communication A3.4 — manual SMS via the shared TCPA core. Recipients are
  // contactId+roleKey only (no free-typed numbers).
  if (intent === "send-sms") {
    const recipients = JSON.parse(String(formData.get("recipients") ?? "[]"));
    const res = await api.inspections[":id"]["send-sms"].$post({
      param: { id },
      json: { recipients },
    });
    return deliveryActionResult(res, "send-sms", m.inspections_hub_error_send_sms());
  }

  return { ok: false, intent: undefined, error: m.inspections_hub_error_unknown_action() };
}
