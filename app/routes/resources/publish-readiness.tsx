/**
 * Track H — BFF resource route for the publish pre-flight check (C-12).
 * The editor's publish button needs a FRESH readiness verdict at click time
 * (loader data could be minutes stale), so this stays an on-demand call —
 * but through the token relay instead of a raw client fetch on /api.
 *
 * GET /resources/publish-readiness?id=<inspectionId>
 */
import type { Route } from "./+types/publish-readiness";
import { getToken } from "~/lib/session.server";
import { createApi } from "~/lib/api-client.server";

export async function loader({ request, context }: Route.LoaderArgs) {
    const token = await getToken(context, request);
    const id = new URL(request.url).searchParams.get("id") ?? "";
    const reportId = new URL(request.url).searchParams.get("reportId") ?? undefined;
    if (!token || !id) return { readiness: null };
    const api = createApi(context, { token });
    try {
        const [res, recallRes] = await Promise.all([
            api.inspections[":id"]["publish-readiness"].$get(
                { param: { id }, query: reportId ? { reportId } : {} },
                { headers: { "x-token-relay": "1" } },
            ),
            // Equipment recall readiness is a non-blocking prompt beside
            // the publish gate; its failure must not sink the gate itself,
            // so it answers null and the section simply does not render.
            api.equipment["recall-readiness"].$get(
                { query: { inspectionId: id } },
                { headers: { "x-token-relay": "1" } },
            ).catch(() => null),
        ]);
        if (!res.ok) return { readiness: null };
        const readiness = (await res.json()) as Record<string, unknown>;
        if (recallRes?.ok) {
            const body = (await recallRes.json().catch(() => null)) as
                { data?: unknown } | null;
            if (body?.data && typeof body.data === "object") {
                readiness.recallCheck = body.data;
            }
        }
        return { readiness };
    } catch {
        return { readiness: null };
    }
}
