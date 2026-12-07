/**
 * Pure helpers for the Stripe bring-your-own-keys payment flow.
 *
 * Deliberately free of any SDK import so the money-handling logic
 * (amount mapping, payable guards, webhook metadata extraction) is fully
 * unit-testable in Node without touching Stripe or the Worker runtime.
 */

/** The minimal invoice shape the payment flow needs. */
export interface PayableInvoice {
    id: string;
    amountCents: number;
    /**
     * What is still owed (total minus net received, from the payment ledger).
     * This, not `amountCents`, is what the card is charged: a deposit or a
     * partial payment already received must not be collected a second time.
     */
    outstandingCents: number;
    inspectionId?: string | null;
    /** Derived status from InvoiceService.getStatus ('draft'|'sent'|'paid'|'partial'). */
    status?: string;
    paidAt?: unknown;
}

export interface PaymentIntentParams {
    /** Amount in the currency's smallest unit (cents for USD). */
    amount: number;
    currency: string;
    metadata: Record<string, string>;
    description: string;
}

/**
 * WHAT THE MONEY IS FOR, stamped on the intent and read back off the webhook.
 *
 * This exists because `metadata.invoiceId` was doing two jobs: naming the
 * invoice AND being the signal that a settlement is ours to act on. A booking
 * deposit is taken before any invoice exists, so under that rule its webhook
 * read as "nothing to do" — the handler logged `received`, ACKed, and the
 * deposit row was never written. Money in Stripe, nothing in the ledger, and
 * no surface anywhere saying so.
 *
 * So the KIND is the discriminator and the id follows from it. A future intent
 * that is neither adds an arm here, and the webhook's switch stops compiling
 * until it is handled — which is the property `invoiceId`-or-nothing could not
 * offer.
 *
 * Intents minted before this field existed carry no `kind`; they are read as
 * `invoice`, which is what they all were.
 */
// Not exported: consumers narrow on `settled.purpose.kind` structurally, and an
// exported name nothing imports is dead surface the knip gate is right to flag.
type PaymentPurpose =
    | { kind: 'invoice'; invoiceId: string }
    | { kind: 'deposit'; inspectionId: string };

/** Raised when an invoice cannot be charged (already paid, or no positive amount). */
export class InvoiceNotPayableError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'InvoiceNotPayableError';
    }
}

/**
 * Builds the Stripe PaymentIntent params for an invoice. Throws
 * InvoiceNotPayableError when the invoice is already settled or has no
 * positive amount, so the caller never creates a charge for $0 or a
 * double-payment.
 */
export function buildPaymentIntentParams(
    invoice: PayableInvoice,
    ctx: { tenantId: string; currency?: string; descriptionPrefix?: string },
): PaymentIntentParams {
    if (invoice.status === 'paid' || invoice.paidAt) {
        throw new InvoiceNotPayableError('Invoice already paid');
    }
    if (invoice.status === 'void') {
        throw new InvoiceNotPayableError('Invoice is void');
    }
    if (!Number.isInteger(invoice.amountCents) || invoice.amountCents <= 0) {
        throw new InvoiceNotPayableError('Invoice has no payable amount');
    }
    if (!Number.isInteger(invoice.outstandingCents) || invoice.outstandingCents <= 0) {
        throw new InvoiceNotPayableError('Nothing is outstanding on this invoice');
    }

    const metadata: Record<string, string> = {
        kind: 'invoice',
        invoiceId: invoice.id,
        tenantId: ctx.tenantId,
    };
    if (invoice.inspectionId) metadata.inspectionId = invoice.inspectionId;

    return {
        amount: invoice.outstandingCents,
        currency: (ctx.currency ?? 'usd').toLowerCase(),
        metadata,
        description: `${ctx.descriptionPrefix ?? 'Invoice'} ${invoice.id}`,
    };
}

/** Raised when there is nothing to collect up front, or it is already collected. */
export class DepositNotPayableError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'DepositNotPayableError';
    }
}

/**
 * Builds the PaymentIntent params for a booking DEPOSIT — money against an
 * order, before any invoice exists.
 *
 * Not a variant of `buildPaymentIntentParams`: that function's whole job is to
 * refuse to charge without a payable invoice, and loosening it so a deposit
 * could pass would remove the guard for every real invoice too. Two callers,
 * two guards, one webhook that can tell them apart.
 *
 * `outstandingCents` is what is still owed of the deposit, not the deposit
 * itself: a booker who abandoned the card form and came back must not be
 * charged the whole amount twice.
 */
export function buildDepositIntentParams(
    order: { inspectionId: string; outstandingCents: number },
    ctx: { tenantId: string; currency?: string; descriptionPrefix?: string },
): PaymentIntentParams {
    if (!Number.isInteger(order.outstandingCents) || order.outstandingCents <= 0) {
        throw new DepositNotPayableError('No deposit is outstanding on this booking');
    }
    return {
        amount: order.outstandingCents,
        currency: (ctx.currency ?? 'usd').toLowerCase(),
        metadata: {
            kind: 'deposit',
            inspectionId: order.inspectionId,
            tenantId: ctx.tenantId,
        },
        description: `${ctx.descriptionPrefix ?? 'Booking deposit'} ${order.inspectionId}`,
    };
}

/**
 * Builds the PaymentIntent params for a booking deposit that is collected
 * BEFORE the booking exists (issue #509).
 *
 * There is no inspection yet, so there is no `inspectionId` to stamp — the
 * draft token is the binding instead. The booking submission carries the same
 * token, and the server verifies it against the intent's metadata before it
 * creates any row, so an intent minted for one draft cannot pay for another
 * booking. `kind` is `deposit-pending`, not `deposit`: a `payment_intent.
 * succeeded` event for this kind has no inspection to attach a ledger row to,
 * and the webhook must not mistake it for one — the kind flips to `deposit`
 * (with the inspection id) when the booking is created, before capture.
 */
export function buildDepositDraftIntentParams(
    draft: { draftToken: string; amountCents: number },
    ctx: { tenantId: string; currency?: string; descriptionPrefix?: string },
): PaymentIntentParams {
    if (!Number.isInteger(draft.amountCents) || draft.amountCents <= 0) {
        throw new DepositNotPayableError('No deposit is outstanding on this booking');
    }
    if (!draft.draftToken || draft.draftToken.length > 100) {
        throw new DepositNotPayableError('A booking draft token is required to hold a deposit');
    }
    return {
        amount: draft.amountCents,
        currency: (ctx.currency ?? 'usd').toLowerCase(),
        metadata: {
            kind: 'deposit-pending',
            draftToken: draft.draftToken,
            tenantId: ctx.tenantId,
        },
        description: `${ctx.descriptionPrefix ?? 'Booking deposit hold'} ${draft.draftToken}`,
    };
}

/** Raised when a presented deposit hold is not the one this booking owes. */
export class DepositPreauthMismatchError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'DepositPreauthMismatchError';
    }
}

/** The fields of a Stripe PaymentIntent the pre-booking verification reads. */
export interface DepositPreauthIntentLike {
    id: string;
    status: string;
    amount: number;
    currency: string;
    metadata: Record<string, string> | null;
}

/**
 * Verifies a card hold presented with a booking submission, against the
 * deposit the server just computed for that booking. Pure, so the money
 * decision is unit-testable without Stripe.
 *
 * Checks the hold is a live authorization (`requires_capture` — a manual-
 * capture intent whose funds are reserved, not moved), for exactly this
 * tenant, this draft and this amount, in this currency. Anything else is a
 * different booking's hold, a stale amount, or an intent that already ended,
 * and the booking must not be created on it. A `succeeded` intent is NOT
 * accepted here: that is the crash-window replay, handled by the caller
 * (which looks the booking up from the intent's metadata instead).
 */
export function verifyDepositPreauthIntent(
    intent: DepositPreauthIntentLike,
    expected: { tenantId: string; draftToken: string; amountCents: number; currency: string },
): void {
    if (intent.status !== 'requires_capture') {
        throw new DepositPreauthMismatchError(`Deposit hold is ${intent.status}, not authorized`);
    }
    const md = intent.metadata ?? {};
    if (md.kind !== 'deposit-pending') {
        throw new DepositPreauthMismatchError('Deposit hold is not a pre-booking hold');
    }
    if (md.tenantId !== expected.tenantId) {
        throw new DepositPreauthMismatchError('Deposit hold belongs to another company');
    }
    if (md.draftToken !== expected.draftToken) {
        throw new DepositPreauthMismatchError('Deposit hold belongs to another booking draft');
    }
    if (intent.amount !== expected.amountCents) {
        throw new DepositPreauthMismatchError('Deposit hold amount does not match the deposit owed');
    }
    if (intent.currency.toLowerCase() !== expected.currency.toLowerCase()) {
        throw new DepositPreauthMismatchError('Deposit hold currency does not match the deposit owed');
    }
}

/**
 * The subset of a Stripe.Event we read in the webhook. `data.object` is typed
 * `unknown` because the real Stripe.Event is a wide discriminated union whose
 * object shape varies per event type — we narrow to the metadata bag inside.
 */
export interface StripeEventLike {
    type: string;
    data: { object: unknown };
}

/**
 * A settlement we recognise. `tenantId` and the amount are common to both
 * arms; `purpose` says which ledger row it becomes.
 *
 * `amountCents` is read off the EVENT, not off our own record: for a deposit
 * there is no invoice to look the figure up on, and for a partial card payment
 * the amount that settled is the amount Stripe says settled. `providerRef` is
 * the intent id — the idempotency key a redelivery collides on.
 */
export interface SettledPayment {
    tenantId: string;
    purpose: PaymentPurpose;
    /** The intent id. Null only if Stripe sent an object without one. */
    providerRef: string | null;
    /** What actually settled, in the smallest currency unit. */
    amountCents: number;
    /** Present on both arms when known; the deposit arm always has it. */
    inspectionId: string | null;
}

/**
 * Extracts the settlement from a Stripe webhook event, or null when there is
 * nothing for us to act on — a non-success event, an intent minted by
 * something other than this app, or metadata we cannot make sense of. The
 * handler treats null as "log it and ACK".
 *
 * NULL IS NOT A SAFE DEFAULT HERE, which is why the parsing is explicit rather
 * than a chain of `??`. Returning null for a settlement that IS ours means the
 * money moved and no row records it, and the only trace is a `received` line
 * in a log nobody reads. That is exactly what happened to deposits before
 * `kind` existed.
 */
export function extractSettledPayment(event: StripeEventLike): SettledPayment | null {
    if (event.type !== 'payment_intent.succeeded') return null;
    const obj = event.data?.object as {
        id?: string;
        amount_received?: number;
        amount?: number;
        metadata?: Record<string, string> | null;
    } | undefined;
    const md = obj?.metadata ?? null;
    if (!md) return null;
    const tenantId = md.tenantId;
    if (!tenantId) return null;

    // Absent `kind` means an intent minted before the field existed, and every
    // one of those was an invoice payment.
    const kind = md.kind ?? 'invoice';
    const inspectionId = md.inspectionId ?? null;
    // `amount_received` is what settled; `amount` is what was asked for. They
    // differ on a partial capture, and the ledger records what arrived.
    const amountCents = Number(obj?.amount_received ?? obj?.amount ?? 0);
    const providerRef = obj?.id ?? null;

    if (kind === 'deposit') {
        if (!inspectionId) return null;
        return { tenantId, purpose: { kind: 'deposit', inspectionId }, providerRef, amountCents, inspectionId };
    }
    if (kind === 'invoice') {
        if (!md.invoiceId) return null;
        return { tenantId, purpose: { kind: 'invoice', invoiceId: md.invoiceId }, providerRef, amountCents, inspectionId };
    }
    // A kind this build does not know about. Refusing it is right — guessing
    // would post money against the wrong thing — but it must not be silent.
    return null;
}
