/**
 * SMS webhook router, split from server/api/sms.ts to keep that file under
 * the file-size cap.
 *
 * A vendor calls these; nobody opens them in a browser. Plain Hono,
 * signature-validated, never zod-validated, never in the BFF client.
 *   - POST /sms/inbound/:tenant — STOP/START/HELP on the company's own number.
 *   - POST /sms/status/:tenant, /compliance-status/:provider/:tenant,
 *     /email/:provider/:tenant — delegated to the lib modules named below.
 */
import { Hono, type Context } from 'hono';
import type { HonoConfig } from '../../types/hono';
import { eq } from 'drizzle-orm';
import { tenants, tenantConfigs, processedWebhookEvents } from '../../lib/db/schema';
import { getDrizzle } from '../../lib/route-helpers';
import { loadTenantSecrets } from '../../lib/secrets-cache';
import { resolveSmsBrand } from '../../lib/sms/brand-name';
import { normalizeE164 } from '../../lib/sms/phone';
import { subjectsForPhone } from '../../lib/sms/consent-subjects';
import { registerSmsStatusRoute, verifyInboundSignature } from '../../lib/sms/delivery-status';
import { registerComplianceStatusRoute } from '../../lib/sms/compliance-webhook';
import { registerEmailEventsRoute } from '../../lib/email/email-events';
import { SmsConsentService } from '../../services/sms-consent.service';

// STOP-set → revoke; START-set → grant; HELP-set → informational auto-reply
// (TCPA/CTIA + Twilio toll-free verification require HELP to respond); anything
// else is logged, not a state change.
const STOP_WORDS = new Set(['STOP', 'STOPALL', 'UNSUBSCRIBE', 'OPTOUT', 'CANCEL', 'END', 'REVOKE', 'QUIT']);
const START_WORDS = new Set(['START', 'UNSTOP', 'YES']);
const HELP_WORDS = new Set(['HELP', 'INFO']);

function escapeXml(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/**
 * Brand name for the HELP auto-reply: the company's name (the inbound route is
 * always company-scoped), else the operator's APP_NAME or the product default.
 */
async function helpReplyBrand(c: Context<HonoConfig>, tenantId: string): Promise<string> {
    const fallback = (c.env as { APP_NAME?: string }).APP_NAME?.trim() || 'Inspector Hub';
    return resolveSmsBrand(getDrizzle(c), tenantId, fallback);
}

// ─── Webhook router — a vendor calls these; nobody opens them in a browser ───
// The provider owns the body shape and the signature, so they mount at the top
// level, outside /api/* and its middleware. The platform shape is always Twilio.
export const smsWebhookRoutes = new Hono<HonoConfig>();
smsWebhookRoutes.post('/sms/inbound/:tenant', async (c) => {
    const slug = c.req.param('tenant');
    const db = getDrizzle(c);
    const tenant = await db.select({ id: tenants.id }).from(tenants).where(eq(tenants.slug, slug)).get();
    if (!tenant) return c.text('', 404);

    // Decrypt the tenant's own secrets once; the BYO provider chosen in tenant
    // config decides which secret verifies the inbound signature.
    let dec: Record<string, string | undefined> | null = null;
    try {
        dec = await loadTenantSecrets(
            c.env.DB, c.env.TENANT_CACHE, tenant.id, c.env.JWT_SECRET, c.env.JWT_SECRET_PREVIOUS,
        );
    } catch { /* no/undecryptable secrets — fall back below */ }

    const cfg = await db.select({ smsByoProvider: tenantConfigs.smsByoProvider })
        .from(tenantConfigs).where(eq(tenantConfigs.tenantId, tenant.id)).get();

    if (cfg?.smsByoProvider === 'telnyx') {
        // BYO Telnyx — verify the inbound webhook with the tenant's base64 Ed25519
        // PUBLIC key. Empty/missing key → handler verify fails closed (403).
        const telnyxPublicKey = dec?.['TELNYX_PUBLIC_KEY'] ?? '';
        return handleInbound(c, { provider: 'telnyx', secret: telnyxPublicKey, scopeTenantId: tenant.id });
    }

    // Twilio (default/null) — the tenant's OWN auth token (when self-configured);
    // fall back to the platform token for a standalone deploy that uses env creds.
    let authToken = c.env.TWILIO_AUTH_TOKEN ?? '';
    const own = dec?.['TWILIO_AUTH_TOKEN'];
    if (own) authToken = own;
    return handleInbound(c, { provider: 'twilio', secret: authToken, scopeTenantId: tenant.id });
});

// Delivery-status webhook (WH-2) — POST /sms/status/:tenant. Verify → dedup →
// parse → LWW upsert; in lib/sms/delivery-status (recordSentStatus re-exported).
registerSmsStatusRoute(smsWebhookRoutes);

// Compliance-status webhook (WH-4) — POST /compliance-status/:provider/:tenant.
// Receives provider brand/campaign/TFV status callbacks for managed provisioning.
// Implementation lives in lib/sms/compliance-webhook (keeps this file under size cap).
registerComplianceStatusRoute(smsWebhookRoutes);

// Email deliverability webhook (WH-3) — POST /email/:provider/:tenant. Verify →
// dedup → parse → append-only suppression insert for hard bounce / complaint.
// Implementation lives in lib/email/email-events (provider is a path segment).
registerEmailEventsRoute(smsWebhookRoutes);

/**
 * Inbound handler for a company's OWN number (the only inbound route). Verifies
 * the provider's inbound signature, extracts From/Body (Twilio form params, or
 * Telnyx JSON payload), then applies STOP/START to every subject of THAT company
 * holding the number — contacts AND staff `users` rows — via one consent tail.
 *
 * Consent is stored per company + recipient: a STOP revokes that company's
 * texting to that recipient (every message class, since the ledger has no class
 * column and the send gate reads the latest row), and a START resumes it for that
 * company alone. Nothing here ever writes another company's rows, even when the
 * same phone is on file there.
 *
 * Fail-closed: missing/invalid signature, missing key, out-of-tolerance
 * timestamp, or malformed body → 403/200-no-op BEFORE any side effect.
 */
async function handleInbound(
    c: Context<HonoConfig>,
    opts: { provider: 'twilio' | 'telnyx'; secret: string; scopeTenantId: string },
): Promise<Response> {
    const verified = await verifyInboundSignature(c, opts);
    if (!verified.ok) return c.text('', verified.status);
    const { rawBody, params } = verified;

    let from: string | null;
    let cmd: string;
    let isHelp: boolean;
    // The provider's own id for THIS inbound message (Twilio MessageSid, Telnyx event id).
    let messageId: string | null = null;

    if (opts.provider === 'telnyx') {
        // Parse defensively — a malformed/missing field is acknowledged (200) and
        // never throws. Telnyx does not consume TwiML; a plain 200 is correct.
        let parsed: unknown;
        try { parsed = JSON.parse(rawBody); } catch { return c.text('', 200); }
        const data = (parsed as { data?: { id?: unknown; event_type?: unknown; payload?: unknown } } | null)?.data;
        if (typeof data?.id === 'string' && data.id) messageId = data.id;
        // Only an inbound user reply carries a STOP/START/HELP command.
        if (data?.event_type !== 'message.received') return c.text('', 200);
        const payload = (data as { payload?: { from?: { phone_number?: unknown }; text?: unknown } }).payload;
        const fromRaw = payload?.from?.phone_number;
        const textRaw = payload?.text;
        from = normalizeE164(typeof fromRaw === 'string' ? fromRaw : '');
        cmd = (typeof textRaw === 'string' ? textRaw : '').trim().toUpperCase();
        isHelp = HELP_WORDS.has(cmd);
        // Telnyx HELP: no TwiML — acknowledge with an empty 200. (HELP auto-reply
        // copy is a Twilio/TwiML-specific affordance.)
        if (isHelp) return c.text('', 200);
    } else {
        from = normalizeE164(params.From ?? '');
        if (params.MessageSid) messageId = params.MessageSid;
        cmd = (params.Body ?? '').trim().toUpperCase();
        isHelp = HELP_WORDS.has(cmd);

        // HELP — respond with an informational TwiML message identifying the
        // program. Does not depend on matching a contact (Twilio expects HELP
        // answered regardless).
        if (isHelp) {
            const brand = await helpReplyBrand(c, opts.scopeTenantId);
            const msg = `${brand}: appointment & report text alerts. Message frequency varies by your inspection activity. Msg & data rates may apply. Reply STOP to unsubscribe.`;
            return c.text(`<Response><Message>${escapeXml(msg)}</Message></Response>`, 200, { 'Content-Type': 'text/xml' });
        }
    }

    const isRevoke = STOP_WORDS.has(cmd);
    const isGrant = START_WORDS.has(cmd);

    if (!from) return c.text('<Response/>', 200, { 'Content-Type': 'text/xml' });

    const db = getDrizzle(c);
    // A signed request can be delivered again (a provider retry, or a replay of a
    // captured one). Twilio signatures carry no timestamp, so a replayed START
    // would otherwise re-grant consent after a later STOP. The provider's message
    // id is applied once per company; the marker is written AFTER the consent rows
    // so a failure part-way is retried rather than lost, and re-applying a command
    // is idempotent.
    const replayKey = (isRevoke || isGrant) && messageId ? `sms-inbound:${opts.scopeTenantId}:${messageId}` : null;
    if (replayKey) {
        const seen = await db.select({ id: processedWebhookEvents.eventId }).from(processedWebhookEvents)
            .where(eq(processedWebhookEvents.eventId, replayKey)).get();
        if (seen) return c.text('<Response/>', 200, { 'Content-Type': 'text/xml' });
    }
    // EVERY subject of THIS company holding this number, in BOTH id spaces
    // (`lib/sms/consent-subjects`) — not the first one found. A staff member has
    // no contact row, so a contacts-only set left the loop below running zero
    // times while the provider still got its 200, and staff are texted on an
    // implied basis, which makes an honoured STOP their only way out. One person
    // can also be both a contact and a seat, and a half-applied opt-out is worse
    // than none.
    const matched = await subjectsForPhone(db, opts.scopeTenantId, from);

    const consentSvc = new SmsConsentService(c.env.DB);
    for (const row of matched) {
        if (isRevoke || isGrant) {
            // `capturedVia` stays 'admin' and it is the weakest word here: none
            // of the four capture methods names an inbound message. A fifth
            // value is its own change — the settings screen maps the four to
            // recipient-facing copy, so an unmapped one would fault that screen on a
            // START. What this row must get right is WHO it is about and WHICH
            // basis they were reachable under; both have columns.
            await consentSvc.record(row.tenantId, row.id, isRevoke ? 'revoked' : 'granted', 'admin', {
                recipientType: row.recipientType, subjectKind: row.kind,
            });
        }
        // NOTE: a non-command inbound body is acknowledged but NOT persisted as an
        // automation_logs row — that table's automation_id/inspection_id are NOT
        // NULL (and the no-FK-references rule forbids fabricating them), and an
        // inbound reply is tied to neither. Two-way conversation surfacing is
        // explicitly out of scope (spec §10); STOP/START consent sync is the only
        // in-scope inbound behavior, and it is handled above.
    }
    if (replayKey) {
        try {
            await db.insert(processedWebhookEvents).values({ eventId: replayKey, receivedAt: new Date() }).run();
        } catch { /* a concurrent duplicate already marked it */ }
    }
    return c.text('<Response/>', 200, { 'Content-Type': 'text/xml' });
}
