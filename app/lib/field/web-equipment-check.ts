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
  EquipmentRecallInput,
  EquipmentRecallNotice,
  EquipmentRecallResult,
} from "@core/field-ui/data-source-types";
import type { FieldResources } from "@core/field-ui/data-source";

export const EQUIPMENT_CHECK_ROUTE = "/api/equipment/recall-check";

/** The sentence for a failure the reply cannot explain; used when it carries none. */
export const EQUIPMENT_CHECK_UNAVAILABLE = "The recall check is unavailable right now.";

type EquipmentCheck = NonNullable<FieldResources["equipmentCheck"]>;

const TIERS = ["recall", "possible", "none", "quiet", "unavailable"] as const;
const MATCHES = ["model", "model_family", "brand"] as const;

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
  return {
    id,
    number,
    title,
    date,
    ...(hazard ? { hazard } : {}),
    ...(remedy ? { remedy } : {}),
    url,
    match,
  };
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
  return {
    ok: true,
    tier,
    dataAsOf: payload.dataAsOf,
    stale: payload.stale,
    notices,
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
  };
}
