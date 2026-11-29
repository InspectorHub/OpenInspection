import type { Route } from "./+types/inspections";
import { requireToken } from "~/lib/session.server";
import { createApi } from "~/lib/api-client.server";
import { loadChecklistInputs } from "~/lib/dashboard-setup.server";
import { emptyDashboard } from "~/lib/dashboard-buckets";
import { m } from "~/paraglide/messages";
import type { Inspection, Tag, DashboardData } from "~/lib/dashboard-schema";

export function meta() {
  return [{ title: m.inspections_list_meta_title() }];
}


/* ------------------------------------------------------------------ */
/*  Loader                                                             */
/* ------------------------------------------------------------------ */

export async function loader({ request, context }: Route.LoaderArgs) {
  const token = await requireToken(context, request);
  try {
    const api = createApi(context, { token });
    // What the dashboard renders: the buckets, the tag filter, the caller's
    // onboarding state and the usage banner. The New Inspection wizard is its
    // own route (/inspections/new) and loads its template, service and member
    // lists itself, so this loader no longer fetches them.
    // meRes: best-effort fetch for onboardingState.checklistDismissed (IA-12).
    // The TODO(C-10) cast is the house pattern for this seam — hono/client collapses
    // the typed union; assertion is localized here and does not affect safety.
    const meGet = api.auth.me.$get as unknown as (args?: unknown) => Promise<Response>;
    // The checklist's own inputs start with the first wave so they overlap it. A
    // dismissed checklist still shows its progress in one collapsed row, so they
    // are read either way. Never rejects (best-effort, bounded).
    const checklistP = loadChecklistInputs(api);
    const [dashRes, tagsRes, meRes, usageRes] = await Promise.all([
      api.inspections.dashboard.$get(),
      api.tags.index.$get().catch(() => null),
      meGet().catch(() => null),
      // Free-tier quota banner — best-effort, same pattern as the other
      // Promise.all entries above. `caps` comes back null for non-free
      // tenants and for standalone deploys, so QuotaBanner renders nothing.
      api.usage.summary.$get().catch(() => null),
    ]);
    const json = dashRes.ok ? ((await dashRes.json()) as Record<string, unknown>) : {};
    const d = (json.data ?? {}) as unknown as DashboardData | undefined;
    let tags: Tag[] = [];
    if (tagsRes && tagsRes.ok) {
      const tj = (await tagsRes.json()) as Record<string, unknown>;
      tags = (tj.data ?? []) as Tag[];
    }
    // IA-12: read checklistDismissed from onboardingState. Best-effort: if the
    // call fails we show the checklist (safe default — the user can dismiss again).
    let checklistDismissed = false;
    if (meRes && meRes.ok) {
      const meBody = (await meRes.json().catch(() => ({}))) as {
        data?: { user?: { onboardingState?: Record<string, boolean> | null } };
      };
      checklistDismissed = meBody.data?.user?.onboardingState?.checklistDismissed === true;
    }
    const checklist = await checklistP;
    let quotaCaps: { inspections: number; email: number } | null = null;
    let quotaUsage: { inspections: number; email: number } | null = null;
    let quotaResetsAt: string | null = null;
    if (usageRes && usageRes.ok) {
      const ub = (await usageRes.json().catch(() => ({}))) as {
        data?: {
          caps?: { inspections: number; email: number } | null;
          usage?: { inspections?: number; sms?: number; email?: number };
          period?: { resetsAt?: string } | null;
        };
      };
      quotaCaps = ub.data?.caps ?? null; quotaResetsAt = ub.data?.period?.resetsAt ?? null;
      if (quotaCaps) {
        quotaUsage = {
          inspections: ub.data?.usage?.inspections ?? 0,
          email: ub.data?.usage?.email ?? 0,
        };
      }
    }
    return {
      buckets: {
        needsAttention: d?.needsAttention ?? [],
        today: d?.today ?? [],
        thisWeek: d?.thisWeek ?? [],
        later: d?.later ?? [],
        recentReports: d?.recentReports ?? [],
        cancelled: d?.cancelled ?? [],
      } satisfies Record<string, Inspection[]>,
      conciergePending: d?.conciergePending ?? 0,
      greeting: m.inspections_list_greeting_morning(),
      tags,
      checklistDismissed,
      // Raw counts/flags for the onboarding checklist.
      ...checklist,
      quotaCaps,
      quotaUsage,
      quotaResetsAt,
      loadFailed: false,
    };
  } catch {
    return emptyDashboard(true);
  }
}

