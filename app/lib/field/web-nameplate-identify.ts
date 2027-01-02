/**
 * The web host's `resources.nameplateIdentify`: equipment nameplate reading
 * over the BFF resource route `/resources/nameplate-identify` (the
 * `aiAssist` pattern — the browser talks to the resource route, the route
 * relays to `POST /api/ai/nameplate-read` with the server-held session).
 *
 * It never throws and it fails closed. A read is answered `ok: true` only
 * when the reply carries at least one plate whose every field decodes:
 * a transcription the confirmation sheet would render half-read is worse
 * than a failure sentence, because the inspector confirms what is shown.
 * Photo bytes never travel through here; photo keys do, and the server
 * resolves them inside the caller's tenant + inspection folder.
 */
import type {
    NameplateIdentifyInput, NameplateIdentifyResult,
} from "@core/field-ui/data-source-types";
import type { FieldResources } from "@core/field-ui/data-source";
import type {
    NameplateConfidence, NameplateFieldKey, NameplateFieldReading, PlateReading,
} from "@core/field-ui/shared/nameplate";

export const NAMEPLATE_IDENTIFY_ROUTE = "/resources/nameplate-identify";

/** The sentence shown when the route cannot explain its failure. */
export const NAMEPLATE_IDENTIFY_UNAVAILABLE = "Nameplate reading is unavailable right now.";

type NameplateIdentify = NonNullable<FieldResources["nameplateIdentify"]>;

const FIELD_KEYS: NameplateFieldKey[] = [
    "brand", "model", "serial", "equipmentType", "fuel",
    "capacity", "voltage", "refrigerant", "fdNumber",
];
const CONFIDENCES: NameplateConfidence[] = ["high", "medium", "low"];

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmpty(value: unknown): string | undefined {
    return typeof value === "string" && value.length > 0 ? value : undefined;
}

function confidence(value: unknown): NameplateConfidence | null {
    return CONFIDENCES.find((c) => c === value) ?? null;
}

function decodeField(value: unknown): NameplateFieldReading | null {
    if (!isRecord(value)) return null;
    const text = nonEmpty(value.value);
    const conf = confidence(value.confidence);
    if (!text || !conf) return null;
    const uncertain: NameplateFieldReading["uncertain"] = [];
    if (value.uncertain !== undefined) {
        if (!Array.isArray(value.uncertain)) return null;
        for (const raw of value.uncertain) {
            if (!isRecord(raw)) return null;
            const { index, read, alternatives } = raw;
            if (typeof index !== "number" || !Number.isInteger(index)
                || index < 0 || index >= text.length) return null;
            if (typeof read !== "string" || read.length !== 1) return null;
            if (!Array.isArray(alternatives)
                || alternatives.some((a) => typeof a !== "string" || a.length !== 1)) return null;
            uncertain.push({ index, read, alternatives: alternatives as string[] });
        }
    }
    return { value: text, confidence: conf, ...(uncertain.length > 0 ? { uncertain } : {}) };
}

function decodePlate(value: unknown): PlateReading | null {
    if (!isRecord(value)) return null;
    const plateId = nonEmpty(value.plateId);
    if (!plateId || !Array.isArray(value.photoIds)
        || value.photoIds.some((id) => typeof id !== "string" || id.length === 0)) return null;
    if (!isRecord(value.fields) || !Array.isArray(value.extra)) return null;
    const fields: PlateReading["fields"] = {};
    for (const key of FIELD_KEYS) {
        if (value.fields[key] === undefined) continue;
        const field = decodeField(value.fields[key]);
        if (!field) return null;
        fields[key] = field;
    }
    const extra: PlateReading["extra"] = [];
    for (const raw of value.extra) {
        if (!isRecord(raw)) return null;
        const label = nonEmpty(raw.label);
        const text = nonEmpty(raw.value);
        const conf = confidence(raw.confidence);
        if (!label || !text || !conf) return null;
        extra.push({ label, value: text, confidence: conf });
    }
    let printedDate: PlateReading["printedDate"];
    if (value.printedDate !== undefined) {
        const raw = value.printedDate;
        if (!isRecord(raw)) return null;
        const conf = confidence(raw.confidence);
        const rawText = nonEmpty(raw.raw);
        if (typeof raw.year !== "number" || !Number.isInteger(raw.year)
            || raw.year < 1900 || raw.year > 2100 || !conf || !rawText) return null;
        if (raw.month !== undefined
            && (typeof raw.month !== "number" || !Number.isInteger(raw.month)
                || raw.month < 1 || raw.month > 12)) return null;
        printedDate = {
            year: raw.year,
            ...(raw.month !== undefined ? { month: raw.month } : {}),
            raw: rawText,
            confidence: conf,
        };
    }
    // A printed-date-only plate is still a reading.
    if (Object.keys(fields).length === 0 && extra.length === 0 && !printedDate) return null;
    return {
        plateId,
        photoIds: value.photoIds as string[],
        fields,
        extra,
        ...(printedDate ? { printedDate } : {}),
    };
}

function decode(body: unknown): NameplateIdentifyResult {
    if (!isRecord(body)) return { ok: false, error: NAMEPLATE_IDENTIFY_UNAVAILABLE };
    if (body.ok !== true) {
        const reason = body.reason === "vision_unsupported" || body.reason === "no_plate" || body.reason === "failed"
            ? body.reason : undefined;
        return {
            ok: false,
            error: nonEmpty(body.error) ?? NAMEPLATE_IDENTIFY_UNAVAILABLE,
            ...(reason ? { reason } : {}),
        };
    }
    const readAt = nonEmpty(body.readAt);
    if (!readAt || !Array.isArray(body.plates) || body.plates.length === 0) {
        return { ok: false, error: NAMEPLATE_IDENTIFY_UNAVAILABLE };
    }
    const plates: PlateReading[] = [];
    for (const raw of body.plates) {
        const plate = decodePlate(raw);
        if (!plate) return { ok: false, error: NAMEPLATE_IDENTIFY_UNAVAILABLE };
        plates.push(plate);
    }
    return { ok: true, plates, readAt };
}

export function createWebNameplateIdentify(
    fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): NameplateIdentify {
    return {
        async run(input: NameplateIdentifyInput): Promise<NameplateIdentifyResult> {
            try {
                // busy-controls-allow: the caller (NameplateIdentifyPanel) holds the same-frame guard (one read in flight per panel); this sends exactly the request it asked for
                const res = await fetchImpl(NAMEPLATE_IDENTIFY_ROUTE, {
                    method: "POST",
                    credentials: "include",
                    headers: { accept: "application/json", "content-type": "application/json" },
                    body: JSON.stringify({
                        inspectionId: input.inspectionId,
                        itemId: input.itemId,
                        photoKeys: input.photoIds,
                        mode: input.mode,
                    }),
                });
                if (res.redirected) return { ok: false, error: "Session expired" };
                const isJson = res.headers.get("content-type")?.toLowerCase().includes("json") === true;
                const body: unknown = isJson ? await res.json().catch(() => null) : null;
                if (!res.ok) {
                    return {
                        ok: false,
                        error: (isRecord(body) ? nonEmpty(body.error) : undefined)
                            ?? NAMEPLATE_IDENTIFY_UNAVAILABLE,
                    };
                }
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
