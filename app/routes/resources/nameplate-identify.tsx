/**
 * BFF resource route for nameplate reading (the `ai-assist` pattern).
 *
 * The browser cannot call `/api/ai/nameplate-read` directly (the JWT is a
 * server-held cookie relayed by the loader/action), so the editor's
 * `resources.nameplateIdentify` posts here and this route relays to the
 * API. Photo bytes never pass through either hop from the client: the
 * request names stored photo keys, and the API resolves them inside the
 * caller's tenant + inspection folder before anything is sent to the
 * workspace's own AI provider.
 *
 * Both directions are schema-validated, never cast: a malformed request
 * body (null included) is a generic failure rather than a throw or a
 * silently filtered photo list, and a malformed plate payload from the
 * API is a generic failure rather than unchecked data reaching the
 * confirmation sheet.
 */
import { z } from "zod";
import type { Route } from "./+types/nameplate-identify";
import { getToken } from "~/lib/session.server";
import { createApi } from "~/lib/api-client.server";
import type { NameplateIdentifyResult } from "@core/field-ui/data-source-types";

const GENERIC_FAILURE = "Nameplate reading is unavailable right now.";

const RequestBodySchema = z.object({
    inspectionId: z.string().trim().min(1).max(128),
    itemId: z.string().trim().min(1).max(128),
    photoKeys: z.array(z.string().trim().min(1).max(512)).min(1).max(8),
    mode: z.enum(["batch", "single"]),
}).refine((body) => body.mode !== "single" || body.photoKeys.length === 1);

const ConfidenceSchema = z.enum(["high", "medium", "low"]);
const FieldReadingSchema = z.object({
    value: z.string(),
    confidence: ConfidenceSchema,
    uncertain: z.array(z.object({
        index: z.number().int().min(0),
        read: z.string().length(1),
        alternatives: z.array(z.string().length(1)),
    })).optional(),
});
const PlateSchema = z.object({
    plateId: z.string(),
    photoIds: z.array(z.string()),
    fields: z.object({
        brand: FieldReadingSchema.optional(),
        model: FieldReadingSchema.optional(),
        serial: FieldReadingSchema.optional(),
        equipmentType: FieldReadingSchema.optional(),
        fuel: FieldReadingSchema.optional(),
        capacity: FieldReadingSchema.optional(),
        voltage: FieldReadingSchema.optional(),
        refrigerant: FieldReadingSchema.optional(),
        fdNumber: FieldReadingSchema.optional(),
    }),
    extra: z.array(z.object({
        label: z.string(),
        value: z.string(),
        confidence: ConfidenceSchema,
    })),
    printedDate: z.object({
        year: z.number().int(),
        month: z.number().int().min(1).max(12).optional(),
        raw: z.string(),
        confidence: ConfidenceSchema,
    }).optional(),
});
const ResponseSchema = z.object({
    data: z.object({
        ok: z.boolean(),
        plates: z.array(PlateSchema).optional(),
        error: z.string().nullable().optional(),
        reason: z.enum(["vision_unsupported", "no_plate", "failed"])
            .nullable().optional(),
        readAt: z.string().optional(),
    }),
});

async function apiErrorMessage(res: { json: () => Promise<unknown> }): Promise<string> {
    const parsed = z.object({
        error: z.object({ message: z.string() }).optional(),
    }).safeParse(await res.json().catch(() => null));
    const message = parsed.success ? parsed.data.error?.message : undefined;
    return message?.trim() ? message : GENERIC_FAILURE;
}

export async function action({ request, context }: Route.ActionArgs): Promise<NameplateIdentifyResult> {
    const token = await getToken(context, request);
    if (!token) return { ok: false, error: GENERIC_FAILURE };

    const body = RequestBodySchema.safeParse(
        await request.json().catch(() => null),
    );
    if (!body.success) return { ok: false, error: GENERIC_FAILURE };
    const { inspectionId, itemId, photoKeys, mode } = body.data;

    const api = createApi(context, { token });
    try {
        const res = await api.ai["nameplate-read"].$post(
            { json: { inspectionId, itemId, photoKeys, mode } },
            { headers: { "x-token-relay": "1" } },
        );
        if (!res.ok) return { ok: false, error: await apiErrorMessage(res) };
        const payload = ResponseSchema.safeParse(
            await res.json().catch(() => null),
        );
        if (!payload.success) return { ok: false, error: GENERIC_FAILURE };
        const data = payload.data.data;
        if (!data.ok || !data.plates || data.plates.length === 0 || !data.readAt) {
            return {
                ok: false,
                error: data.error ? data.error : GENERIC_FAILURE,
                ...(data.reason ? { reason: data.reason } : {}),
            };
        }
        return { ok: true, plates: data.plates, readAt: data.readAt };
    } catch {
        return { ok: false, error: GENERIC_FAILURE };
    }
}
