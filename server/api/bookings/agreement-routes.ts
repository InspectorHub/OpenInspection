// Public token-gated agreement route definitions for ./agreement.ts. Kept in
// their own file so agreement.ts stays under its size cap; the handlers and
// the registration order are in agreement.ts / ./agreement-read.ts.
import { createRoute, z } from '@hono/zod-openapi';
import { withMcpMetadata } from "../../lib/route-metadata-standards";
import { PublicAgreementBodySchema } from '../../lib/validations/agreement-public.schema';
import { DrawingSchema } from '../../lib/esign/drawing';

// Local aliases for the literal unions the DB columns are narrowed to in the
// JSON responses. Kept here (not exported from the router) so the public
// router type surface is unchanged; they only de-duplicate the inline casts.
export type EnvelopeStatus = 'pending' | 'sent' | 'viewed' | 'signed' | 'declined' | 'expired';
export type SignerRole = 'client' | 'co_client' | 'agent' | 'other';

/**
 * GET /api/public/agreements/:token — fetch agreement content + mark viewed
 */
export const getAgreementByTokenRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/agreements/:token',
    tags: ["bookings", "public"],
    summary: 'Get agreement for signing (public, token-gated)',
    request: { params: z.object({ token: z.string().min(1).describe('Signer link token from the signing link emailed to that signer.') }) },
    responses: {
        200: {
            content: {
                'application/json': {
                    // Track I-a — shape lives in validations so the public sign
                    // page can derive its type from it instead of hand-copying.
                    schema: z.object({
                        success: z.literal(true).describe('Always true on a 200'),
                        data: PublicAgreementBodySchema.describe('Agreement + signer context for the presented token'),
                    }),
                },
            },
            description: 'Agreement content',
        },
    },
    operationId: "listBookingAgreements",
    description: "Public, unauthenticated route gated by a signer's link token. Returns the agreement as presented to that signer: the pinned content snapshot (never the live template), agreement name, client name, the signer's name, role and status, signature progress across the envelope, and its completion policy. Returns 404 for an unknown token. Despite being a GET it writes: opening the agreement marks that signer as viewed (idempotent, and may roll the envelope status forward), pins the content snapshot on the first view of an unpinned request, and appends a signer.presented entry to the signing audit chain (best-effort; a failed append does not block the read)."
}, { scopes: ['read'], tier: 'extended' }));

/**
 * GET /api/public/checkout/:token — combined "Sign & pay" page data (Track I-a
 * Task 7). Resolves a SIGNER token (same tier-2 token the public sign page
 * uses) to the snapshot + envelope progress + the inspection's outstanding
 * invoice / payment state + tenant branding, so the page renders in one round
 * trip. No-auth surface: tokens are NEVER echoed back; only the minimum signer
 * context the signer themselves needs is exposed.
 */
export const getCheckoutByTokenRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/checkout/:token',
    tags: ["bookings", "public"],
    summary: 'Get combined sign & pay checkout context (public, token-gated)',
    request: { params: z.object({ token: z.string().min(1).describe('Signer public token from the checkout link') }).describe('Checkout token param') },
    responses: {
        200: {
            content: {
                'application/json': {
                    schema: z.object({
                        success: z.literal(true).describe('Whether the request succeeded'),
                        data: z.object({
                            signer: z.object({
                                name: z.string(),
                                role: z.enum(['client', 'co_client', 'agent', 'other']),
                                status: z.enum(['pending', 'sent', 'viewed', 'signed', 'declined', 'expired']),
                            }).describe('The signer resolved from the presented token'),
                            agreement: z.object({
                                name: z.string().describe('Agreement display name'),
                                content: z.string().describe('Pinned content snapshot served to the signer'),
                                contentHash: z.string().nullable().describe('SHA-256 hex of the snapshot'),
                            }).describe('Pinned agreement snapshot'),
                            envelope: z.object({
                                status: z.enum(['pending', 'sent', 'viewed', 'signed', 'declined', 'expired']).describe('Envelope aggregate status'),
                                completionPolicy: z.enum(['all', 'one']).describe('Envelope completion policy'),
                                progress: z.object({
                                    signed: z.number().int(),
                                    total: z.number().int(),
                                }).describe('Signature progress across the envelope'),
                            }).describe('Envelope status + progress'),
                            invoice: z.object({
                                id: z.string(),
                                amountCents: z.number().int(),
                                amountPaidCents: z.number().int().nullable().describe('Cumulative amount received in cents; null when no figure was recorded'),
                                balanceDueCents: z.number().int().describe('What the signer is still asked to pay: the total minus what the payment ledger has received, never below zero. The pay-intent route charges this same figure.'),
                                status: z.enum(['paid', 'partial', 'unpaid']),
                            }).nullable().describe('Latest invoice for the inspection, or null'),
                            payment: z.object({
                                required: z.boolean(),
                                paid: z.boolean(),
                            }).describe('Inspection payment gate state'),
                            inspection: z.object({
                                id: z.string(),
                                propertyAddress: z.string().nullable(),
                            }).describe('Minimal inspection context'),
                            branding: z.object({
                                companyName: z.string(),
                                primaryColor: z.string().nullable(),
                            }).describe('Tenant branding for the page chrome'),
                            portalToken: z.string().nullable().describe("IA-44 — the signer's own per-inspection portal token, so the completed checkout can hand off to the client Hub. Null for non-client signers."),
                        }).describe('Combined checkout context'),
                    }),
                },
            },
            description: 'Combined checkout context',
        },
    },
    operationId: "getBookingCheckout",
    description: "Combined sign & pay context for the public checkout page (GET /checkout/:token, bookings domain). Resolves a signer token to the agreement snapshot, envelope progress, outstanding invoice/payment state, and tenant branding."
}, { scopes: ['read'], tier: 'extended' }));

/**
 * POST /api/public/agreements/:token/sign — submit client signature
 */
export const signAgreementRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/agreements/:token/sign',
    tags: ["bookings", "public"],
    summary: 'Submit client signature (public, token-gated)',
    request: {
        params: z.object({ token: z.string().min(1).describe('Signer token from the personal signing link the signer was emailed') }),
        body: {
            content: {
                'application/json': {
                    schema: z.object({
                        signatureBase64: DrawingSchema.describe('The drawn signature as a base64-encoded image, optionally with a data:image/...;base64, prefix. It is stored on the signer record and a SHA-256 hash of the image bytes is written to the signing audit trail'),
                        onBehalfOf: z.string().max(200).optional().describe('Client name an authorized agent is signing on behalf of'),
                        onBehalfDisclaimer: z.string().max(2000).optional().describe('Authorized-agent disclaimer text shown at sign time'),
                    }).describe('The signature and, when signing for someone else, who for'),
                },
            },
        },
    },
    responses: {
        200: {
            content: {
                'application/json': {
                    schema: z.object({ success: z.literal(true) }),
                },
            },
            description: 'Signed',
        },
        503: { description: 'The signing record could not be written; the signature was not stored. Retry.' },
    },
    operationId: "createBookingAgreementsSign",
    description: "Record a remote signature for one signer of an agreement, identified by the token in their personal signing link. Public: the token is the only credential. The signature is refused with 400 unless the signing audit trail already shows this signer was presented this exact agreement text, which happens when they open it through the get-agreement route. It also writes a signer.signed entry to that trail with IP, country, user agent and a hash of the signature image, stores the signature, and fires the per-signature automation trigger. When this signature completes the envelope under its completion policy, the completion pipeline runs exactly once (audit entry, verification token, completion workflow, admin notification, completion automation and confirmation email). The signer is also emailed a receipt with a verification link, except when their signature completed the envelope and they are the envelope's client, who gets the completion email instead. The drawing must be valid base64 image data, otherwise 400. A signer who declined or whose request has expired (the signature is not accepted on an expired envelope) gets 409, and so does a signer whose signature is still being recorded by another request: the answer is then to try again in a moment, and nothing is written. An unknown token gets 404. Repeating the call for a signer whose signing was confirmed answers 200: the stored signature is kept, no further audit entry is written and the receipt is not sent again, but if an earlier attempt stopped before the envelope was rolled forward, the repeat completes it, once. If the audit entry cannot be written the signature is refused with 503 and nothing is stored, so the signer can retry.",
}, { scopes: ['write'], tier: 'extended' }));

/**
 * POST /api/public/agreements/:token/decline — client declines the agreement
 */
export const declineAgreementRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/agreements/:token/decline',
    tags: ["bookings", "public"],
    summary: 'Decline agreement (public, token-gated)',
    request: {
        params: z.object({ token: z.string().min(1).describe('Signer token from the personal signing link the signer was emailed') }),
        body: {
            content: {
                'application/json': {
                    schema: z.object({ reason: z.string().max(500).optional().describe('Why the signer is declining, up to 500 characters. Recorded in the signing audit trail, and kept on the envelope when this decline makes the whole envelope declined') }).describe('Optional reason for declining'),
                },
            },
        },
    },
    responses: {
        200: {
            content: { 'application/json': { schema: z.object({ success: z.literal(true) }) } },
            description: 'Declined',
        },
    },
    operationId: "declineBooking",
    description: "Decline an agreement as one signer, identified by the token in their personal signing link. Public: the token is the only credential. Marks that signer declined, writes a signer.declined entry (with reason, IP, country and user agent) to the signing audit trail, and recomputes the envelope status under its completion policy. The agreement-declined automation fires only when the whole envelope ends up declined. A signer who already signed or whose request expired gets 409, and so does a signer whose signature is still being recorded (a recording that stopped for more than two minutes no longer blocks a decline); declining again after a decline succeeds without further change to the signer's status. 404 for an unknown token."
}, { scopes: ['write'], tier: 'extended' }));
