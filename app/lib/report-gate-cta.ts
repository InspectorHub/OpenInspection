/**
 * #507 — the held report's way forward, from the server's own gate
 * endpoint (`GET /api/public/report-gate/:tenant/:id`).
 *
 * The held state used to have no CTA on purpose: the hub overview already
 * renders the gate notice with the next step, and a button built from this
 * surface's thinner data would have been a second authority for the same
 * question. But a client arriving from an emailed report link lands on
 * ReportView, not the overview — they were told the report is held and
 * given no way forward at the moment they are most motivated to pay/sign.
 *
 * This does NOT build a second authority: the CTA comes from
 * `getReportGate`, the server's own gate payload — the exact action it
 * computed for this gate (the recipient's own sign link, the combined
 * Sign & pay checkout, the invoice pay page, or the portal overview when
 * no signer link can be reconstructed). The component renders that URL;
 * it computes nothing. Null when the report is not gated or the gate
 * cannot be resolved, and the caller falls back to the portal overview
 * link, which names the gate inline.
 */
import type { createApi } from "~/lib/api-client.server";

export interface ReportGateCta {
    actionUrl: string;
    actionLabel: string;
}

export async function loadReportGateCta(
    api: ReturnType<typeof createApi>,
    tenant: string,
    inspectionId: string,
    token?: string,
): Promise<ReportGateCta | null> {
    try {
        const res = await api.publicReport["report-gate"][":tenant"][":id"].$get({
            param: { tenant, id: inspectionId },
            query: { token: token || undefined },
        });
        if (!res.ok) return null;
        const body = (await res.json().catch(() => null)) as {
            data?: { actionUrl?: string; actionLabel?: string } | null;
        } | null;
        const gate = body?.data;
        if (!gate?.actionUrl || !gate?.actionLabel) return null;
        return { actionUrl: gate.actionUrl, actionLabel: gate.actionLabel };
    } catch {
        return null;
    }
}

/**
 * The portal overview link the held page falls back to when the gate
 * payload cannot be resolved. Carries the reader's token so an emailed-link
 * arrival lands authenticated; a hub-session reader needs none (the session
 * cookie authenticates). The overview names the gate and its next step
 * inline, so it is the right target when the specific step is unknown.
 */
export function portalOverviewHref(tenant: string, inspectionId: string, token?: string): string {
    const base = `/portal/${tenant}/i/${inspectionId}?section=overview`;
    return token ? `${base}&token=${encodeURIComponent(token)}` : base;
}
