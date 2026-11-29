// Per-recipient delivery for POST /{id}/send-report-pdf. Split out of
// ./report-delivery.ts at the 400-line ceiling: the route resolves the published
// PDF target and renders once, then this delivers it to every recipient (role-keyed
// portal link, role template when one is named, text-only fallback when the render
// failed) and records each outcome in the manual-send ledger.
// Behavior-preserving move: no logic changed, only the module boundary. The wrapper
// in ./report-delivery.ts still owns the request validation + PDF render.
import type { Context } from 'hono';
import type { HonoConfig } from '../../types/hono';
import type { drizzle } from 'drizzle-orm/d1';
import { eq, and } from 'drizzle-orm';
import { contacts } from '../../lib/db/schema';
import { getBaseUrl } from '../../lib/url';
import { buildPortalUrl } from '../../lib/portal-urls';
import { AppError } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { auditFromContext } from '../../lib/audit';
import { noteReportDelivered } from './report-send-guards';
import { makeManualSendLogger } from '../../services/automation/manual-log';
import { resolveRoleEmailTemplate } from '../../lib/people/role-template';
import { interpolate, interpolateHtml } from '../../services/automation/shared';
import { formatScheduledDate, type ScheduledDateDisplay } from '../../lib/inspection/scheduled-date-display';
import type { ResolvedSignature } from '../../lib/signature-helpers';

export interface ReportPdfDeliveryInput {
    db: ReturnType<typeof drizzle>;
    tenantId: string;
    inspectionId: string;
    recipients: Array<{ contactId?: string | undefined; email?: string | undefined; roleKey: string }>;
    address: string;
    tenantSlug: string;
    companyName: string;
    display: ScheduledDateDisplay;
    clientName: string | null;
    inspectionDate: string | null;
    sigInspector: ResolvedSignature | undefined;
    sigHost: string;
    /** The rendered PDF, or null when rendering failed (text-only fallback). */
    pdf: ArrayBuffer | null;
}

export async function deliverReportPdf(
    c: Context<HonoConfig>,
    input: ReportPdfDeliveryInput,
): Promise<{
    sentTo: string[];
    skipped: Array<{ recipient: string; reason: string; outcome: 'skipped' | 'failed' }>;
}> {
    const { db, tenantId, inspectionId: id, recipients, address, tenantSlug, companyName, display, clientName, inspectionDate, sigInspector, sigHost, pdf } = input;
    const sentTo: string[] = [];
    const skipped: Array<{ recipient: string; reason: string; outcome: 'skipped' | 'failed' }> = [];

    // A2.2 — manual sends land in the SAME ledger the automations write,
    // with `automation_id IS NULL` as the manual marker; one factory call =
    // one shared sendAt = one Outbox notice for the whole batch.
    const logManualSend = makeManualSendLogger(db, tenantId, id);

    for (const recipient of recipients) {
        const recipientLabel = recipient.contactId ?? recipient.email ?? 'unknown';
        try {
            // Resolve the recipient's email: an explicit one-off email wins;
            // otherwise look up the contact (tenant-scoped).
            let recipientEmail = recipient.email ?? null;
            if (!recipientEmail && recipient.contactId) {
                const contactRow = await db.select({ email: contacts.email }).from(contacts)
                    .where(and(eq(contacts.id, recipient.contactId), eq(contacts.tenantId, tenantId)))
                    .get();
                recipientEmail = contactRow?.email ?? null;
            }
            if (!recipientEmail) {
                const reason = 'No email on file for this recipient';
                skipped.push({ recipient: recipientLabel, reason, outcome: 'skipped' });
                await logManualSend({ recipient: recipientLabel, contactId: recipient.contactId ?? null, roleKey: recipient.roleKey, status: 'skipped', error: reason });
                continue;
            }

            // linkUrl: per-recipient TOKENIZED report link, keyed by their
            // role profile. The report viewer is gated (token / session /
            // owner-preview); a plain URL 404s "Report not found" for a
            // no-login recipient. issueToken is idempotent per (inspection,
            // recipient), so re-sends reuse the same stable link.
            // issueToken validates roleKey against the tenant's active
            // contact_role_profiles and throws BadRequest for an unknown
            // key — caught below so one bad role doesn't sink the batch.
            const reportToken = await c.var.services.portalAccess.issueToken({
                tenantId, inspectionId: id, recipientEmail, role: recipient.roleKey,
            });
            // linkUrl now lands the no-login recipient on the unified
            // portal hub (overview) carrying the persistent portalAccess token.
            const linkUrl = buildPortalUrl(getBaseUrl(c), tenantSlug, id, reportToken);

            // The role's own email template, when it names one. Every
            // recipient of a manual send used to get identical copy — see
            // resolveRoleEmailTemplate for why this is scoped to the manual
            // path and not offered as a general mechanism.
            const roleTemplate = await resolveRoleEmailTemplate(db, c.env.DB, tenantId, recipient.roleKey);
            if (roleTemplate) {
                const vars: Record<string, string> = {
                    client_name:      clientName ?? '',
                    property_address: address,
                    scheduled_date:   formatScheduledDate(inspectionDate, display),
                    report_url:       linkUrl,
                    company_name:     companyName,
                    role_label:       roleTemplate.roleLabel,
                };
                // The PDF rides along, exactly as it does on the default
                // path. The first version of this branch omitted it, so a
                // recipient whose role named a template got a link-only
                // email while everyone else got the attachment — after the
                // render cost had already been paid once for the batch.
                // Choosing different WORDING must not change what is
                // ENCLOSED.
                await c.var.services.email.sendEmail(
                    [recipientEmail],
                    interpolate(roleTemplate.subject, vars),
                    interpolateHtml(roleTemplate.body, vars),
                    pdf ? [{ filename: `${address.replace(/[^a-z0-9]+/gi, '-')}-report.pdf`, content: pdf }] : undefined,
                    // Same class as the two branches below: only the WORDING
                    // differs, chosen by role. A different template is not a
                    // different thing to have a preference about.
                    { inspector: sigInspector, classId: pdf ? 'report-ready-pdf' : 'report-ready' },
                );
            } else if (pdf) {
                await c.var.services.email.sendInspectionReportPdf(recipientEmail, address, linkUrl, pdf, sigInspector, sigHost);
            } else {
                await c.var.services.email.sendReportReady(recipientEmail, address, linkUrl, sigInspector, sigHost);
            }
            noteReportDelivered(c, recipientEmail);
            auditFromContext(c, 'inspection.send_pdf', 'inspection', {
                entityId: id,
                metadata: { recipient: recipientEmail, roleKey: recipient.roleKey },
            });
            sentTo.push(recipientEmail);
            await logManualSend({ recipient: recipientEmail, contactId: recipient.contactId ?? null, roleKey: recipient.roleKey, status: 'sent' });
        } catch (err) {
            // Platform-level refusals (cooling window, quota exhausted, domain
            // unverified, address suppressed) apply to ALL recipients — abort
            // the batch and let the route return a 4xx so the caller knows why
            // nothing was sent, rather than silently counting every recipient
            // as a per-recipient skip.
            if (err instanceof AppError) throw err;
            logger.error('[send-report-pdf] recipient send failed', { inspectionId: id, recipient: recipientLabel }, err instanceof Error ? err : undefined);
            const reason = err instanceof Error ? err.message : 'Send failed';
            skipped.push({ recipient: recipientLabel, reason, outcome: 'failed' });
            await logManualSend({ recipient: recipientLabel, contactId: recipient.contactId ?? null, roleKey: recipient.roleKey, status: 'failed', error: reason });
        }
    }
    return { sentTo, skipped };
}
