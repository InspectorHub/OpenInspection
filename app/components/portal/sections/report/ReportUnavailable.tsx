/**
 * <ReportUnavailable> — what the reader sees instead of a report.
 *
 * Three outcomes, one place, because choosing between them is the whole logic:
 *
 *  1. Not published yet — the report exists but the inspector has not released
 *     it. Nothing is wrong; say so plainly.
 *
 *  2. IA-36 ⑨ — "we took this link offline" (410) and "this link names
 *     nothing" (404) render the SAME page on purpose.
 *
 *     The reader cannot act on the difference and we cannot always tell them
 *     the truth anyway: rotating a link overwrites its row in place, so a
 *     recipient holding the superseded URL is indistinguishable from someone
 *     who mistyped one — both arrive as 404. Splitting the copy would mean
 *     confidently telling a legitimate client "no such report" when we in fact
 *     replaced their link ten minutes ago.
 *
 *     So the page states both possibilities and names the recovery path. The
 *     wire keeps 410 and 404 distinct — support and the audit trail need to
 *     know which happened even when the reader doesn't.
 *
 *  3. Anything else — a generic load failure.
 *
 * The caller renders this INSTEAD of the report, never alongside it.
 */
import { m } from "~/paraglide/messages";
import { ErrorState } from "~/components/ErrorState";
import { portalOverviewHref } from "~/lib/report-gate-cta";
import type { TenantBrand } from "~/lib/brand";

export interface ReportUnavailableProps {
  /** The loader's error string (non-null, or the report would have rendered). */
  error: string;
  notPublished: boolean;
  /**
   * The report is finished and published, and the workspace is holding it for a
   * signed agreement or an outstanding payment. Checked BEFORE `notPublished`
   * below, because the two are different facts and this one is the actionable
   * half: telling a client who owes money that their inspector has not finished
   * sends them to the wrong person.
   */
  reportHeld?: boolean;
  /**
   * #507 — the held report's way forward, from the server's own gate
   * payload (`getReportGate`): the exact CTA for this gate. Null when the
   * gate could not be resolved; the held page then links to the portal
   * overview instead.
   */
  reportGate?: { actionUrl: string; actionLabel: string } | null;
  /** Tenant slug + inspection id, for the portal-overview fallback link. */
  tenant?: string;
  inspectionId?: string;
  /** The reader's portal token (?token=), carried onto the overview link so
   * an emailed-link arrival lands authenticated. */
  token?: string;
  /** The link was real but has expired or been revoked (API 410). */
  linkInactive?: boolean;
  brand: TenantBrand;
}

export function ReportUnavailable({ error, notPublished, reportHeld, reportGate, tenant, inspectionId, token, linkInactive, brand }: ReportUnavailableProps) {
  if (reportHeld) {
    // #507 — there IS a CTA now, and it is not a second authority: the URL
    // comes from the server's own gate payload (the same gate the overview's
    // lock notice reads), never from this component's thinner data. A client
    // arriving from an emailed report link lands here, not on the overview —
    // this is the moment they are most motivated to pay/sign, and every
    // extra step (find the portal, find the overview, find the pay tile)
    // is a lost payment or a phone call. Without a resolved gate the link
    // falls back to the overview, which names the gate and its next step.
    const overviewHref =
      tenant && inspectionId ? portalOverviewHref(tenant, inspectionId, token) : null;
    const action = reportGate
      ? { label: reportGate.actionLabel, href: reportGate.actionUrl }
      : overviewHref
        ? { label: m.report_view_held_action(), href: overviewHref }
        : undefined;
    return (
      <ErrorState
        title={m.report_view_held_title()}
        message={m.report_view_held_message()}
        action={action}
      />
    );
  }
  if (notPublished) {
    return (
      <ErrorState
        title={m.report_view_not_published_title()}
        message={m.report_view_not_published_message()}
      />
    );
  }
  const notFound = error === "Report not found";
  if (notFound || linkInactive) {
    // Name the company and give a channel. "Ask your inspector" is not
    // actionable to someone who received one email months ago and no longer
    // remembers who sent it.
    const company = brand?.companyName;
    return (
      <ErrorState
        title={m.report_link_inactive_title()}
        message={
          company
            ? m.report_link_inactive_message_company({ company })
            : m.report_link_inactive_message()
        }
        contacts={{
          email: brand?.supportEmail,
          phone: brand?.companyPhone,
        }}
      />
    );
  }
  return (
    <ErrorState
      title={m.report_view_unavailable_title()}
      message={m.report_view_load_error()}
    />
  );
}
