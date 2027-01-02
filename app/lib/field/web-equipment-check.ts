/**
 * The web host's `resources.equipmentCheck`: the equipment recall check over
 * `POST /api/equipment/recall-check` (same-origin, so the HttpOnly session
 * cookie rides along).
 *
 * It never throws and it fails closed, like `web-ai-assist.ts`. A reply is
 * answered `ok: true` only when its JSON has the full result shape — a known
 * tier, a data date or null, a stale flag, and notices that each carry the
 * fields the panel prints. A notice's number, date and url are nullable in
 * the API contract (a synced notice may carry none of them), so null there
 * is a complete answer, not a malformed one. Anything else (a bad status, a session-expiry
 * page, a malformed notice) is `{ ok: false, error }`: a half-read recall
 * conclusion is worse than none, because the inspector may quote it.
 */
import type {
  EquipmentRecallFeedbackInput,
  EquipmentRecallInput,
  EquipmentRecallNotice,
  EquipmentRecallReason,
  EquipmentRecallResult,
} from "@core/field-ui/data-source-types";
import type { FieldResources } from "@core/field-ui/data-source";

export const EQUIPMENT_CHECK_ROUTE = "/api/equipment/recall-check";
export const EQUIPMENT_FEEDBACK_ROUTE = "/api/equipment/recall-feedback";

/** The sentence for a failure the reply cannot explain; used when it carries none. */
export const EQUIPMENT_CHECK_UNAVAILABLE = "The recall check is unavailable right now.";

type EquipmentCheck = NonNullable<FieldResources["equipmentCheck"]>;

const TIERS = ["recall", "possible", "none", "quiet", "unavailable"] as const;
const MATCHES = ["model", "model_family", "brand"] as const;
const LEVELS = ["recall", "possible", "quiet"] as const;
const REASONS: readonly EquipmentRecallReason[] = [
  "serial_out_of_range", "made_after_notice", "made_before_notice",
  "fuel_mismatch", "type_mismatch", "equipment_type_unknown",
  "model_family", "brand_same_type",
  "serial_unknown", "manufacture_year_unknown", "scope_undecidable",
  "manufacture_out_of_scope",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * A nullable notice field: a non-empty string, or null when the source
 * carries none (absent and empty read the same). `undefined` marks a
 * wrong-typed value, which fails the whole reply closed.
 */
function nullableText(value: unknown): string | null | undefined {
  if (value === null || value === undefined || value === "") return null;
  return typeof value === "string" ? value : undefined;
}

function decodeNotice(value: unknown): EquipmentRecallNotice | null {
  if (!isRecord(value)) return null;
  const id = nonEmpty(value.id);
  const number = nullableText(value.number);
  const title = nonEmpty(value.title);
  const date = nullableText(value.date);
  const url = nullableText(value.url);
  const match = MATCHES.find((m) => m === value.match);
  if (!id || number === undefined || !title || date === undefined || url === undefined || !match) {
    return null;
  }
  const hazard = nonEmpty(value.hazard);
  const remedy = nonEmpty(value.remedy);
  // Level/reason/scope end year are additive: absent on an older reply is
  // fine, present but unreadable fails the reply closed like any other
  // field the panel prints.
  const level = value.level === undefined
    ? undefined : LEVELS.find((l) => l === value.level);
  if (value.level !== undefined && !level) return null;
  const reason = value.reason === undefined
    ? undefined : REASONS.find((r) => r === value.reason);
  if (value.reason !== undefined && !reason) return null;
  const scopeEndYear = value.scopeEndYear === undefined
    ? undefined
    : typeof value.scopeEndYear === "number" && Number.isInteger(value.scopeEndYear)
      ? value.scopeEndYear : null;
  if (scopeEndYear === null) return null;
  const source = value.source === undefined
    ? undefined
    : value.source === "health_canada" || value.source === "cpsc"
      ? value.source : null;
  if (source === null) return null;
  if (value.serialInScope !== undefined && typeof value.serialInScope !== "boolean") {
    return null;
  }
  return {
    id,
    number,
    title,
    date,
    ...(hazard ? { hazard } : {}),
    ...(remedy ? { remedy } : {}),
    url,
    match,
    ...(level ? { level } : {}),
    ...(reason ? { reason } : {}),
    ...(scopeEndYear !== undefined ? { scopeEndYear } : {}),
    ...(source ? { source } : {}),
    ...(value.serialInScope === true ? { serialInScope: true } : {}),
  };
}

function decodeSources(value: unknown): EquipmentRecallResult extends { ok: true }
  ? NonNullable<Extract<EquipmentRecallResult, { ok: true }>["sources"]> | undefined
  : never {
  if (!isRecord(value)) return undefined as never;
  const one = (entry: unknown) => isRecord(entry)
    && typeof entry.available === "boolean"
    && (entry.dataAsOf === null || typeof entry.dataAsOf === "string")
    ? { available: entry.available, dataAsOf: entry.dataAsOf as string | null }
    : undefined;
  const cpsc = one(value.cpsc);
  const healthCanada = one(value.healthCanada);
  return (cpsc && healthCanada ? { cpsc, healthCanada } : undefined) as never;
}

function decode(body: unknown): EquipmentRecallResult {
  // The API answers the result directly; a `{ data }` envelope is accepted so
  // the host does not break if the route adopts the house envelope later.
  const payload = isRecord(body) && isRecord(body.data) && !("tier" in body) ? body.data : body;
  if (!isRecord(payload)) return { ok: false, error: EQUIPMENT_CHECK_UNAVAILABLE };
  // The route answers the house envelope { success, data }; a bare
  // { ok: true, ... } result is also accepted. Anything else fails closed.
  const envelopeOk = isRecord(body) && body.success === true && payload === body.data;
  if (payload.ok !== true && !envelopeOk) {
    return { ok: false, error: nonEmpty(payload.error) ?? EQUIPMENT_CHECK_UNAVAILABLE };
  }
  const tier = TIERS.find((t) => t === payload.tier);
  if (!tier || typeof payload.stale !== "boolean" || !Array.isArray(payload.notices)) {
    return { ok: false, error: EQUIPMENT_CHECK_UNAVAILABLE };
  }
  if (payload.dataAsOf !== null && typeof payload.dataAsOf !== "string") {
    return { ok: false, error: EQUIPMENT_CHECK_UNAVAILABLE };
  }
  const notices: EquipmentRecallNotice[] = [];
  for (const raw of payload.notices) {
    const notice = decodeNotice(raw);
    if (!notice) return { ok: false, error: EQUIPMENT_CHECK_UNAVAILABLE };
    notices.push(notice);
  }
  const sources = decodeSources(payload.sources);
  // A present-but-malformed sources block must not silently drop the
  // incomplete-coverage warning and present a partial search as whole.
  if (payload.sources !== undefined && !sources) {
    return { ok: false, error: EQUIPMENT_CHECK_UNAVAILABLE };
  }
  return {
    ok: true,
    tier,
    dataAsOf: payload.dataAsOf,
    stale: payload.stale,
    notices,
    ...(sources ? { sources } : {}),
    ...(typeof payload.attribution === "string" || payload.attribution === null
      ? { attribution: payload.attribution } : {}),
  };
}

export function createWebEquipmentCheck(
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): EquipmentCheck {
  return {
    async run(input: EquipmentRecallInput): Promise<EquipmentRecallResult> {
      try {
        // busy-controls-allow: the caller (EquipmentCheckPanel) holds the same-frame guard (one request in flight per panel); this sends exactly the request it asked for
        const res = await fetchImpl(EQUIPMENT_CHECK_ROUTE, {
          method: "POST",
          credentials: "include",
          headers: { accept: "application/json", "content-type": "application/json" },
          body: JSON.stringify(input),
        });
        if (res.redirected) return { ok: false, error: "Session expired" };
        const isJson = res.headers.get("content-type")?.toLowerCase().includes("json") === true;
        const body: unknown = isJson ? await res.json().catch(() => null) : null;
        if (!res.ok) {
          return {
            ok: false,
            error:
              (isRecord(body) ? nonEmpty(body.error) : undefined) ?? EQUIPMENT_CHECK_UNAVAILABLE,
          };
        }
        // A 200 that is not JSON is the sign-in page a session expiry redirects to.
        if (!isJson) return { ok: false, error: "Session expired" };
        return decode(body);
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error && err.message ? err.message : "Network error",
        };
      }
    },
    async reportNotMatch(input: EquipmentRecallFeedbackInput): Promise<boolean> {
      try {
        // busy-controls-allow: the panel latches one report per notice; this sends exactly the report it asked for
        const res = await fetchImpl(EQUIPMENT_FEEDBACK_ROUTE, {
          method: "POST",
          credentials: "include",
          headers: { accept: "application/json", "content-type": "application/json" },
          body: JSON.stringify(input),
        });
        if (!res.ok || res.redirected) return false;
        const body: unknown = await res.json().catch(() => null);
        return isRecord(body) && body.success === true
          && isRecord(body.data) && body.data.recorded === true;
      } catch {
        return false;
      }
    },
  };
}
