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
 */
import type { Route } from "./+types/nameplate-identify";
import { getToken } from "~/lib/session.server";
import { createApi } from "~/lib/api-client.server";
import type { NameplateIdentifyResult } from "@core/field-ui/data-source-types";

const GENERIC_FAILURE = "Nameplate reading is unavailable right now.";

async function apiErrorMessage(res: { json: () => Promise<unknown> }): Promise<string> {
    try {
        const body = (await res.json()) as { error?: { message?: string } };
        const message = body?.error?.message;
        return typeof message === "string" && message.trim() ? message : GENERIC_FAILURE;
    } catch {
        return GENERIC_FAILURE;
    }
}

interface NameplateReadBody {
    inspectionId?: unknown;
    itemId?: unknown;
    photoKeys?: unknown;
    mode?: unknown;
}

export async function action({ request, context }: Route.ActionArgs): Promise<NameplateIdentifyResult> {
    const token = await getToken(context, request);
    if (!token) return { ok: false, error: GENERIC_FAILURE };

    let body: NameplateReadBody;
    try {
        body = (await request.json()) as NameplateReadBody;
    } catch {
        return { ok: false, error: GENERIC_FAILURE };
    }
    const inspectionId = typeof body.inspectionId === "string" ? body.inspectionId.trim() : "";
    const itemId = typeof body.itemId === "string" ? body.itemId.trim() : "";
    const photoKeys = Array.isArray(body.photoKeys)
        ? body.photoKeys.filter((k): k is string => typeof k === "string" && k.length > 0)
        : [];
    const mode = body.mode === "single" ? "single" as const : "batch" as const;
    if (!inspectionId || !itemId || photoKeys.length === 0 || photoKeys.length > 8) {
        return { ok: false, error: GENERIC_FAILURE };
    }

    const api = createApi(context, { token });
    try {
        const res = await api.ai["nameplate-read"].$post(
            { json: { inspectionId, itemId, photoKeys, mode } },
            { headers: { "x-token-relay": "1" } },
        );
        if (!res.ok) return { ok: false, error: await apiErrorMessage(res) };
        const payload = (await res.json()) as {
            data?: {
                ok?: boolean;
                plates?: unknown;
                error?: string | null;
                reason?: string | null;
                readAt?: string;
            };
        };
        const data = payload.data;
        if (!data?.ok || !Array.isArray(data.plates) || data.plates.length === 0 || !data.readAt) {
            const reason = data?.reason === "vision_unsupported" || data?.reason === "no_plate" || data?.reason === "failed"
                ? data.reason : undefined;
            return {
                ok: false,
                error: typeof data?.error === "string" && data.error ? data.error : GENERIC_FAILURE,
                ...(reason ? { reason } : {}),
            };
        }
        return {
            ok: true,
            plates: data.plates as Extract<NameplateIdentifyResult, { ok: true }>["plates"],
            readAt: data.readAt,
        };
    } catch {
        return { ok: false, error: GENERIC_FAILURE };
    }
}
