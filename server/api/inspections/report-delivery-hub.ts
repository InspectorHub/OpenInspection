// Aggregate hub payload for GET /{id}/hub. Split out of ./report-delivery.ts at
// the 400-line ceiling: the wrapper there still owns the route registration and
// the 404, this builds the payload (tenant slug, pay link, lifecycle, held
// deposit, net received) with the finance gates applied.
// Behavior-preserving move: no logic changed, only the module boundary.
import type { Context } from 'hono';
import type { HonoConfig } from '../../types/hono';
import { eq } from 'drizzle-orm';
import { tenants } from '../../lib/db/schema';
import { capabilitiesFor } from '../../lib/middleware/require-capability';
import { redactMoney } from '../../lib/auth/money-redaction';
import { hubLifecycleFor } from '../../lib/inspection/hub-lifecycle';
import { getDrizzle } from '../../lib/route-helpers';
import { hubPayLink } from '../../lib/inspection/hub-pay-url';
import { getHeldDepositSummary, getNetReceivedCents } from '../../services/payment-ledger.service';

/** The hub payload, or null when the inspection does not exist in this tenant. */
export async function getHubPayload(c: Context<HonoConfig>, inspectionId: string, tenantId: string) {
    const id = inspectionId;

    // Tenant slug for building /report/:tenantSlug/:id links. Public/standalone
    // paths set requestedTenantSlug via tenant routing; saas AUTHENTICATED
    // requests resolve the tenant from the JWT and never set it — fall back
    // to a tenants.slug lookup by the verified tenantId.
    let tenantSlug = c.get('requestedTenantSlug') ?? '';
    if (!tenantSlug) {
        const row = await getDrizzle(c).select({ slug: tenants.slug })
            .from(tenants)
            .where(eq(tenants.id, tenantId))
            .get();
        tenantSlug = row?.slug ?? '';
    }

    const data = await c.var.services.inspection.getInspectionHub(id, tenantId, tenantSlug);
    if (!data) return null;

    // IA-95 — two kinds of money, projected field by field: price lines (`inspectionFees`), invoice block (`companyFinance`).
    const caps = await capabilitiesFor(c);
    // The pay link is a live credential: a caller without `companyFinance` is not shown the invoice, so none is minted.
    const payLink = caps.companyFinance ? await hubPayLink(c, tenantId, id, data.invoice) : { url: null, unavailable: null };
    const hub = { ...data, invoice: data.invoice ? { ...data.invoice, payUrl: payLink.url, payUrlUnavailable: payLink.unavailable } : null };
    const { invoice, ...rest } = hub;
    const lifecycle = await hubLifecycleFor(c, tenantId, data.inspection, caps); // yes/no and a status, never an amount
    // A paid booking deposit has no invoice to live on yet; show it so the owner can see it landed. Finance-gated like the invoice block.
    const held = caps.companyFinance ? await getHeldDepositSummary(getDrizzle(c), tenantId, id) : null;
    const heldDeposit = held ? { amountCents: held.cents, paidAt: held.paidAt.toISOString() } : null;
    // What the request-payment dialog and button need: the billed total minus this is what is still owed (same ledger the endpoint uses).
    const receivedCents = caps.companyFinance
        ? (data.invoice ? await getNetReceivedCents(getDrizzle(c), tenantId, data.invoice.id) : (held?.cents ?? 0))
        : undefined;
    return { ...redactMoney(rest, caps, 'inspectionFees'), invoice: redactMoney(invoice, caps, 'companyFinance'), ...(caps.companyFinance ? { heldDeposit, receivedCents } : {}), lifecycle };
}
