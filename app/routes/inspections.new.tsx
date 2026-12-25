import { useLoaderData, useNavigate, useRevalidator } from "react-router";
import type { Route } from "./+types/inspections.new";
import { requireToken } from "~/lib/session.server";
import { createApi } from "~/lib/api-client.server";
import { NewInspectionWizard, type WizardTeamMember } from "~/components/NewInspectionWizard";
import { useSessionContext } from "~/hooks/useSessionContext";
import { QuotaBanner } from "~/components/QuotaBanner";
import type { TemplateOption, ServiceOption } from "~/lib/dashboard-schema";
import { m } from "~/paraglide/messages";

export function meta() {
  return [{ title: m.inspections_new_meta_title() }];
}

type QuotaTriple = { inspections: number; sms: number; email: number };

/* ------------------------------------------------------------------ */
/*  Loader                                                             */
/* ------------------------------------------------------------------ */

// The dedicated /inspections/new page (formerly a modal mounted from
// /inspections). It loads only the data the wizard consumes — templates +
// services (B-6 picker / B-8 service linking), scheduling-role team members
// (B-21 Team step), and the free-tier usage summary (at-open quota gate) —
// each best-effort so a single failure degrades gracefully instead of
// breaking the page. The wizard itself still POSTs intent:"create" and
// intent:"search-agents" to the /inspections action (its fetchers target that
// route explicitly), so this route needs no action of its own.
export async function loader({ request, context }: Route.LoaderArgs) {
  const token = await requireToken(context, request);
  // #500 — a deep link from the calendar (`/inspections/new?date=YYYY-MM-DD`)
  // seeds the wizard's schedule date with the day just tapped. A malformed
  // value is ignored, never trusted into the form.
  const dateParam = new URL(request.url).searchParams.get("date") ?? "";
  const initialDate = /^\d{4}-\d{2}-\d{2}$/.test(dateParam) && !Number.isNaN(Date.parse(`${dateParam}T12:00:00`))
    ? dateParam
    : null;
  const empty = {
    templates: [] as TemplateOption[],
    services: [] as ServiceOption[],
    teamMembers: [] as WizardTeamMember[],
    quotaCaps: null as QuotaTriple | null,
    quotaUsage: null as QuotaTriple | null,
    resetsAt: null as string | null,
    initialDate,
    // #502 — a failed fetch used to arrive as an empty list, which the wizard
    // read as "nothing exists" and stranded the inspector on step 1 with a
    // disabled Next and no explanation. The flags keep the two apart so the
    // wizard can say the load failed and offer a retry.
    templatesFailed: false,
    servicesFailed: false,
  };
  try {
    const api = createApi(context, { token });
    const [templatesRes, servicesRes, membersRes, usageRes] = await Promise.all([
      api.inspections.templates.$get({ query: { page: "1", pageSize: "100" } }).catch(() => null),
      api.services.index.$get().catch(() => null),
      api.inspections.inspectors.$get().catch(() => null),
      api.usage.summary.$get().catch(() => null),
    ]);

    // A null (fetch threw) or non-ok response is a FAILED load, not an empty
    // workspace: an empty array is a real answer only when the call succeeded.
    const templatesFailed = !templatesRes || !templatesRes.ok;
    const servicesFailed = !servicesRes || !servicesRes.ok;

    let templates: TemplateOption[] = [];
    if (templatesRes && templatesRes.ok) {
      const tj = (await templatesRes.json()) as { data?: TemplateOption[] };
      // `retiredAt` rides along: a template nobody may start on any more stays
      // in the picker, disabled, with the reason it left. One that simply
      // vanished would read as a lost permission or a broken product.
      templates = (tj.data ?? []).map((t) => ({
        id: t.id,
        name: t.name,
        itemCount: t.itemCount,
        retiredAt: t.retiredAt ?? null,
        retiredReason: t.retiredReason ?? null,
        // Rides along for picker ORDER, not for availability: the wizard leads
        // with a general template unless this workspace's own state is known.
        // See `app/lib/template-order.ts`.
        jurisdiction: t.jurisdiction ?? null,
        createdAt: t.createdAt ?? null,
      }));
    }

    let services: ServiceOption[] = [];
    if (servicesRes && servicesRes.ok) {
      const sj = (await servicesRes.json()) as { data?: ServiceOption[] };
      services = (sj.data ?? []).map((s) => ({ id: s.id, name: s.name, price: s.price }));
    }

    // B-21 team step — the assignee list the schedule routes use, so it is open to office staff too. Someone
    // who may not reassign gets 403 → null → []; the team step is hidden for them. Already limited to field roles.
    let teamMembers: WizardTeamMember[] = [];
    if (membersRes?.ok) {
      const mb = (await membersRes.json()) as { data?: Array<{ id: string; email: string; name?: string | null }> };
      teamMembers = (mb.data ?? []).map((m) => ({ id: m.id, name: m.name ?? m.email }));
    }

    let quotaCaps: QuotaTriple | null = null;
    let quotaUsage: QuotaTriple | null = null;
    let resetsAt: string | null = null;
    if (usageRes && usageRes.ok) {
      const ub = (await usageRes.json().catch(() => ({}))) as {
        data?: { caps?: QuotaTriple | null; usage?: Partial<QuotaTriple>; period?: { resetsAt?: string } | null };
      };
      quotaCaps = ub.data?.caps ?? null;
      resetsAt = ub.data?.period?.resetsAt ?? null;
      if (quotaCaps) {
        quotaUsage = {
          inspections: ub.data?.usage?.inspections ?? 0,
          sms: ub.data?.usage?.sms ?? 0,
          email: ub.data?.usage?.email ?? 0,
        };
      }
    }

    return { templates, services, teamMembers, quotaCaps, quotaUsage, resetsAt, initialDate, templatesFailed, servicesFailed };
  } catch {
    // Nothing loaded at all — say so rather than presenting empty lists as a
    // real answer. The flags travel with the empty payload, as above.
    return { ...empty, templatesFailed: true, servicesFailed: true };
  }
}

/* ------------------------------------------------------------------ */
/*  Page component                                                     */
/* ------------------------------------------------------------------ */

export default function NewInspectionRoute() {
  const { templates, services, teamMembers, quotaCaps, quotaUsage, resetsAt, initialDate, templatesFailed, servicesFailed } = useLoaderData<typeof loader>();
  const sessionCtx = useSessionContext();
  const navigate = useNavigate();
  // #502 — the retry for a failed templates/services load re-runs this loader
  // (the wizard keeps its filled state: it owns that state, the loader owns
  // the catalogs). The button disables while the revalidation is in flight.
  const revalidator = useRevalidator();

  // Free-tier at-open quota gate — identical derivation to the former
  // /inspections mount. `caps` is null for standalone and paid-saas tenants,
  // so this stays undefined (normal wizard) for both. An `inspections` cap of
  // 0 is the "unlimited" sentinel and never gates.
  const billingUrl = sessionCtx?.branding?.portalBaseUrl
    ? `${sessionCtx.branding.portalBaseUrl}/billing`
    : undefined;
  const quotaExceededAtOpen: string | null | undefined =
    quotaCaps && quotaUsage && quotaCaps.inspections > 0 && quotaUsage.inspections >= quotaCaps.inspections
      ? billingUrl ?? null
      : undefined;

  // Near the cap (but not at it: the wizard shows its own panel then) a plain note says where the month stands.
  const nearCapNote = quotaCaps && quotaUsage && quotaExceededAtOpen === undefined && (
    <QuotaBanner metric="inspections" used={quotaUsage.inspections} cap={quotaCaps.inspections} resetsAt={resetsAt} />
  );

  return (
    <>
      {nearCapNote}
      <NewInspectionWizard
        open
        onClose={() => navigate("/inspections")}
        templates={templates}
        services={services}
        teamMembers={teamMembers}
        templatesFailed={templatesFailed}
        servicesFailed={servicesFailed}
        onRetryLoad={() => revalidator.revalidate()}
        retryingLoad={revalidator.state !== "idle"}
        quotaExceededAtOpen={quotaExceededAtOpen}
        quotaAllowance={quotaCaps ? { cap: quotaCaps.inspections, resetsAt } : undefined}
        initialDate={initialDate ?? undefined}
      />
    </>
  );
}
