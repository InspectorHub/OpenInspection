import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AiRefusalReason } from './ai/refusal-reason';
import type { MoneyBucket } from './auth/money-redaction';

/**
 * Standard error codes for consistent API responses.
 * These codes are machine-readable for the frontend.
 */
export enum ErrorCode {
    BAD_REQUEST = 'bad_request',
    UNAUTHORIZED = 'unauthorized',
    FORBIDDEN = 'forbidden',
    NOT_FOUND = 'not_found',
    VALIDATION_ERROR = 'validation_error',
    CONFLICT = 'conflict',
    UNPROCESSABLE_ENTITY = 'unprocessable_entity',
    // Recording a payment larger than the outstanding balance without the
    // caller's explicit overpayment confirmation. Its own code, not the
    // generic 422, because the client's next step is a question ("record it
    // anyway?"), and a localized client must be able to tell that refusal
    // apart from every other 422 without reading the English message.
    OVERPAYMENT_UNCONFIRMED = 'overpayment_unconfirmed',
    RATE_LIMITED = 'rate_limited',
    SEAT_LIMIT_REACHED = 'seat_limit_reached',
    INTERNAL_ERROR = 'internal_error',
    SERVICE_UNAVAILABLE = 'service_unavailable',
    // Sprint 1 Sub-spec A Task 6 — distinct code for missing AI key so the
    // client can surface a clear "open AI settings" path instead of a
    // generic 503.
    AI_NOT_CONFIGURED = 'ai_not_configured',
    TENANT_SUSPENDED = 'tenant_suspended',
    // Free-tier usage-quota exhaustion (inspections / sms / email). Contract:
    // payload carries metric/used/cap/billingPortalUrl — see Errors.QuotaExhausted.
    QUOTA_EXHAUSTED = 'QUOTA_EXHAUSTED',
    // Commercial PCA Phase M — sign-off / PSQ writes require the inspection's
    // report_tier to already be 'full_pca' (Phase T elevation). Distinct code
    // so the editor can surface a "elevate to Full PCA first" prompt instead
    // of a generic conflict.
    TIER_NOT_FULL_PCA = 'TIER_NOT_FULL_PCA',
    // Portal #98 §3.2 — the first-24-hours cooling window on platform-funded
    // outbound email. A distinct code, not a generic 403, for two readers: the
    // UI renders the "what still works + BYO escape hatch" copy off it, and an
    // operator reading logs can tell a deliberate refusal from a provider outage.
    OUTBOUND_COOLING_WINDOW = 'OUTBOUND_COOLING_WINDOW',
    // An authenticated agent has no acceptance of the agent terms in force. A
    // code of its own, not a 401 or a 403, because the three answer different
    // questions and the client has to tell them apart: 401 says "sign in", 403
    // says "you may not do this at all", and this one says "you are signed in,
    // your account is fine, and there is one document to read first". Collapsing
    // it into either of the others would send the agent back to a login page
    // they just came from, or to a dead end with no action available.
    AGENT_TERMS_REQUIRED = 'AGENT_TERMS_REQUIRED',
    // Email delivery failed at the provider level for a transient or
    // unclassified reason (provider 5xx, rate-limit, network error). Distinct
    // from SERVICE_UNAVAILABLE (which means OUR infrastructure is down) — this
    // code means a specific outbound send attempt was rejected by the email
    // provider. Surfaces to the caller so the UI can say "delivery failed, try
    // resending" rather than a generic error.
    EMAIL_DELIVERY_FAILED = 'EMAIL_DELIVERY_FAILED',
    // The recipient's address is on the provider's suppression list (hard bounce
    // or complaint history). 422 rather than 403: the request itself is valid,
    // but this specific recipient cannot be reached right now. The client should
    // offer "update the email address" as the resolution path rather than
    // retrying to the same address.
    EMAIL_RECIPIENT_SUPPRESSED = 'EMAIL_RECIPIENT_SUPPRESSED',
    // The sender domain used in the `from` field is not verified with the email
    // provider, or the API key is scoped to test sends only. Operator action
    // required: verify the domain in email provider settings.
    EMAIL_SENDER_DOMAIN = 'EMAIL_SENDER_DOMAIN',
    // The email provider's request-rate limit was hit and did not clear within
    // the short inline retry. Nothing is wrong with the message or the account;
    // trying again in a few seconds is the right response.
    EMAIL_RATE_LIMITED = 'EMAIL_RATE_LIMITED',
    // A native app build below the operator's minimum supported version called
    // a route that is not sync, upload or import. 426 rather than 400/403: the
    // request is fine, the client binary is what must change.
    CLIENT_UPGRADE_REQUIRED = 'CLIENT_UPGRADE_REQUIRED',
    // A create named an id that already belongs to a record this caller cannot
    // see. Distinct from CONFLICT so a client that mints its own ids can tell
    // "pick another id" from every other 409.
    ID_CONFLICT = 'ID_CONFLICT',
    // A create named an id that belongs to an inspection this company deleted (409). The id was minted by the
    // client, and replaying the create would bring the deleted inspection back. Nothing was written.
    // `details.inspectionId` names it. Distinct from ID_CONFLICT: picking another id is not the answer.
    INSPECTION_ID_DELETED = 'INSPECTION_ID_DELETED',
    // A write to report content (findings, notes, photos, units, ...) reached a report that is PUBLISHED (409). The
    // published copy is what clients read and it may not change silently: the inspector chooses "Edit and
    // republish" first. Nothing was written, so a client that holds the edit (an offline phone) keeps it and asks
    // the person. `details.inspectionId` names the inspection. Distinct from CONFLICT so that 409 can be told apart.
    REPORT_PUBLISHED = 'REPORT_PUBLISHED',
    // A write reached an inspection restored from a data package. Such a record
    // is an immutable copy: no content write may change it. `details.inspectionId`
    // names it; no row content is ever included. Distinct from REPORT_PUBLISHED
    // so the two 409 reasons can be told apart.
    IMPORTED_INSPECTION_READ_ONLY = 'IMPORTED_INSPECTION_READ_ONLY',
    // An offline package would create an inspection that an earlier import of the
    // same package already created and that has since been deleted. Importing it
    // again would bring the deleted inspection back, so the whole package is
    // refused. `details.inspectionId` names the inspection.
    PACKAGE_INSPECTION_DELETED = 'PACKAGE_INSPECTION_DELETED',
    // An offline package is larger than this deployment's import limits (too many
    // inspections, queued writes, photos or entries: 422; too many bytes: 413).
    // Nothing was written. `details` names the limit and carries the limits a
    // client needs to split the package into parts that fit.
    PACKAGE_TOO_LARGE = 'PACKAGE_TOO_LARGE',
    // An offline package was exported longer ago than the import accepts (422).
    // Nothing was written. `details.maxAgeDays` carries the limit.
    PACKAGE_EXPIRED = 'PACKAGE_EXPIRED',
    // An offline package claims to have been exported more than a day in the
    // future (422): the device clock is wrong, and a package dated ahead would
    // never age out. Nothing was written. `details.maxFutureSkewDays` carries the limit.
    PACKAGE_FROM_THE_FUTURE = 'PACKAGE_FROM_THE_FUTURE',
    // Removing a team member who still has open inspections assigned to them. The
    // caller must say what becomes of those inspections (reassign or unassign);
    // `details.openInspections` carries the count so a UI can prompt.
    MEMBER_HAS_OPEN_INSPECTIONS = 'MEMBER_HAS_OPEN_INSPECTIONS',
    // A write would set or change a money field and the caller lacks the
    // capability that governs it. `details.field` names the first field refused and
    // `details.capability` the capability it needs (`inspectionFees` or `companyFinance`).
    FINANCIAL_REQUIRED = 'FINANCIAL_REQUIRED',
    // A manager tried to give a team member a capability the manager does not hold
    // themselves. `details.capabilities` lists the ones refused. Only an owner can
    // grant beyond their own set.
    CAPABILITY_CEILING = 'CAPABILITY_CEILING',
    // A manager tried to give a role above manager (that is, owner). `details.role`
    // names it.
    ROLE_CEILING = 'ROLE_CEILING',
    // A manager tried to change their own permission overrides.
    SELF_PERMISSION_CHANGE = 'SELF_PERMISSION_CHANGE',
    // A photo upload whose bytes are not a jpeg, png or heic image (400). A code of its own so a client can
    // tell this refusal from every other 400 without reading the message.
    UNSUPPORTED_PHOTO_TYPE = 'UNSUPPORTED_PHOTO_TYPE',
    // A photo upload over the photo size ceiling (413). A code of its own so a client can tell the server's own
    // size refusal from a 413 raised by a proxy or edge limit in front of it.
    PHOTO_TOO_LARGE = 'PHOTO_TOO_LARGE',
    // E-1 tenant data package: a job slot is held by another device (409, details.holder + details.leaseExpiresAt),
    // the job's lease has lapsed and must be resumed (409), or a data-job credential failed verification (401).
    JOB_LEASE_HELD = 'JOB_LEASE_HELD',
    JOB_LEASE_EXPIRED = 'JOB_LEASE_EXPIRED',
    JOB_TOKEN_INVALID = 'JOB_TOKEN_INVALID',
}

/**
 * Custom application error class that carries an HTTP status code
 * and a machine-readable error code.
 */
export class AppError extends Error {
    constructor(
        public status: ContentfulStatusCode,
        public code: ErrorCode,
        public message: string,
        public details?: unknown
    ) {
        super(message);
        this.name = 'AppError';
    }
}

/**
 * Factory for common errors.
 */
export const Errors = {
    BadRequest: (msg: string, details?: unknown) => new AppError(400, ErrorCode.BAD_REQUEST, msg, details),
    UnsupportedPhotoType: (msg: string) => new AppError(400, ErrorCode.UNSUPPORTED_PHOTO_TYPE, msg),
    PhotoTooLarge: (msg: string) => new AppError(413, ErrorCode.PHOTO_TOO_LARGE, msg),
    Unauthorized: (msg: string = 'Unauthorized access') => new AppError(401, ErrorCode.UNAUTHORIZED, msg),
    Forbidden: (msg: string = 'Action forbidden', details?: unknown) => new AppError(403, ErrorCode.FORBIDDEN, msg, details),
    FinancialRequired: (field: string, capability: MoneyBucket) =>
        new AppError(403, ErrorCode.FINANCIAL_REQUIRED, `Changing '${field}' requires the '${capability}' capability`, { field, capability }),
    CapabilityCeiling: (capabilities: readonly string[]) =>
        new AppError(403, ErrorCode.CAPABILITY_CEILING, 'Only an owner can grant a permission you do not have yourself.', { capabilities }),
    RoleCeiling: (role: string) =>
        new AppError(
            403,
            ErrorCode.ROLE_CEILING,
            role === 'agent'
                ? 'Agents are not team members: they are given access to an inspection, not a role on the team.'
                : 'Only an owner can grant that role.',
            { role },
        ),
    SelfPermissionChange: () =>
        new AppError(403, ErrorCode.SELF_PERMISSION_CHANGE, 'You cannot change your own permissions. Ask an owner.'),
    NotFound: (msg: string = 'Resource not found') => new AppError(404, ErrorCode.NOT_FOUND, msg),
    Validation: (details: unknown) => new AppError(400, ErrorCode.VALIDATION_ERROR, 'Validation failed', details),
    PayloadTooLarge: (msg: string) => new AppError(413, ErrorCode.BAD_REQUEST, msg),
    Conflict: (msg: string, details?: unknown) => new AppError(409, ErrorCode.CONFLICT, msg, details),
    JobLeaseHeld: (holder: string, leaseExpiresAt: number) =>
        new AppError(409, ErrorCode.JOB_LEASE_HELD, 'A data job is already active for this company.', { holder, leaseExpiresAt }),
    JobLeaseExpired: (msg: string = 'This job lease has expired. Resume the job to continue.') =>
        new AppError(409, ErrorCode.JOB_LEASE_EXPIRED, msg),
    JobTokenInvalid: () =>
        new AppError(401, ErrorCode.JOB_TOKEN_INVALID, 'The data job credential is invalid or expired.'),
    // `inspectionIds` is set when several were refused at once (an offline package); `inspectionId` is the first.
    ReportPublished: (inspectionId: string, inspectionIds: readonly string[] = [inspectionId]) =>
        new AppError(409, ErrorCode.REPORT_PUBLISHED, 'Report is published. Update and republish?', { inspectionId, inspectionIds }),
    ImportedInspectionReadOnly: (inspectionId: string) =>
        new AppError(409, ErrorCode.IMPORTED_INSPECTION_READ_ONLY, 'This inspection was restored from a data package and cannot be changed. Copy it as a new inspection to edit.', { inspectionId }),
    UnprocessableEntity: (msg: string, details?: unknown) =>
        new AppError(422, ErrorCode.UNPROCESSABLE_ENTITY, msg, details),
    OverpaymentUnconfirmed: (msg: string) =>
        new AppError(422, ErrorCode.OVERPAYMENT_UNCONFIRMED, msg),
    RateLimited: (msg: string = 'Too many attempts. Please try again later.') => new AppError(429, ErrorCode.RATE_LIMITED, msg),
    // `needed` is optional so the single-seat message stays exactly what it
    // was; a bulk caller supplies it and gets a sentence with both numbers,
    // because "seat limit reached" gives an operator staging twelve invites
    // nothing to act on.
    SeatLimitReached: (details: { used: number; max: number; billingPortalUrl: string | null; needed?: number }) =>
        new AppError(
            402,
            ErrorCode.SEAT_LIMIT_REACHED,
            details.needed === undefined
                ? 'Your team has reached its seat limit. Upgrade your plan to invite more members.'
                : `This import needs ${details.needed} seats and ${Math.max(0, details.max - details.used)} are available. ` +
                  'Upgrade your plan, or import fewer people.',
            details,
        ),
    Internal: (msg: string = 'Internal server error') => new AppError(500, ErrorCode.INTERNAL_ERROR, msg),
    MemberHasOpenInspections: (openInspections: number) =>
        new AppError(
            409,
            ErrorCode.MEMBER_HAS_OPEN_INSPECTIONS,
            `This member still has ${openInspections} open inspection${openInspections === 1 ? '' : 's'}. Choose another team member to take them over, or leave them unassigned.`,
            { openInspections },
        ),
    ServiceUnavailable: (msg: string, details?: unknown) => new AppError(503, ErrorCode.SERVICE_UNAVAILABLE, msg, details),
    /**
     * The one shape for "this AI call cannot run" — 503 + AI_NOT_CONFIGURED,
     * unchanged. `reason` is optional and rides in `details` so a client can
     * pick the right message and the right action without a second code.
     * See `lib/ai/refusal-reason.ts` for why seven situations share one shape.
     */
    AINotConfigured: (msg: string = 'AI is not configured. Set an API key in Settings.', reason?: AiRefusalReason) =>
        new AppError(503, ErrorCode.AI_NOT_CONFIGURED, msg, reason ? { reason } : undefined),
    TenantSuspended: (msg: string = 'This workspace has been suspended. Existing content remains accessible in read-only mode. Contact your administrator to restore full access.') =>
        new AppError(403, ErrorCode.TENANT_SUSPENDED, msg),
    // `period` ('YYYY-MM', UTC) and `resetsAt` (ISO instant) are present for the allowances that renew monthly
    // (inspections, built-in email) and absent for the ones that do not.
    QuotaExhausted: (details: { metric: string; used: number; cap: number; billingPortalUrl: string | null; period?: string; resetsAt?: string }) =>
        new AppError(
            402,
            ErrorCode.QUOTA_EXHAUSTED,
            details.period && details.resetsAt
                ? `Free plan limit reached: ${details.used}/${details.cap} ${details.metric} this month. The allowance renews at 00:00 UTC on ${details.resetsAt.slice(0, 10)}.`
                : `Free plan limit reached: ${details.used}/${details.cap} ${details.metric}. Subscribe to continue.`,
            details,
        ),
    // Same code and status as a spent allowance, because a client already handles that, but the
    // message says what is true: the Free plan has no allowance of this kind to spend.
    PlatformSmsNotInPlan: (details: { billingPortalUrl: string | null }) =>
        new AppError(
            402,
            ErrorCode.QUOTA_EXHAUSTED,
            'Your company is on the Free plan, which does not include text messages sent on a number registered for you. '
            + 'To send texts, connect your own Twilio or Telnyx account in Settings > Integrations > SMS, or subscribe to a paid plan.',
            { metric: 'sms', used: 0, cap: 0, billingPortalUrl: details.billingPortalUrl },
        ),
    TierNotFullPca: (msg: string = 'This action requires the inspection report tier to be full_pca.') =>
        new AppError(409, ErrorCode.TIER_NOT_FULL_PCA, msg),
    // 403 rather than 402/429 deliberately: this is not a quota and not a rate
    // limit, it is a permission that has not vested yet. The CODE, not the
    // status, is what distinguishes it.
    OutboundCoolingWindow: (details: { unlockAtMs: number; windowHours: number; turnstileSiteKey?: string | null }) =>
        new AppError(
            403,
            ErrorCode.OUTBOUND_COOLING_WINDOW,
            `New companies must confirm they are a person before sending client email on the shared sender during the first ${details.windowHours} hours. Do it in the web app, or connect your own email provider to remove the check entirely.`,
            details,
        ),
    /**
     * 428 Precondition Required — the request must satisfy a precondition the
     * caller can meet, and the body says which one.
     *
     * 428 rather than 401/403: the session is valid and the account is in good
     * standing, so neither of those is true. It is also unused anywhere else in
     * this API, so a 428 on an agent route means this and nothing else — checked
     * before adopting it, because a status shared with a second meaning is a
     * status a client cannot branch on.
     *
     * `details.acceptPath` is in the payload rather than assumed by the client:
     * the page that collects the acceptance is this deployment's, and a client
     * hard-coding the path would have to be redeployed to follow it.
     */
    AgentTermsRequired: (details: {
        /**
         * Which fact stopped the request. Only the two refusing states can reach
         * here — `NOT_IN_FORCE` and `ACCEPTED` both pass the gate, and the type
         * says so rather than leaving it to a comment.
         */
        state: 'REQUIRED' | 'UNREADABLE';
        /** What the agent can do about it. An outage is not their move to make. */
        reason: 'never_accepted' | 'superseded' | 'unreadable';
        acceptPath: string;
        requiredVersion: string | null;
    }) =>
        new AppError(
            428,
            ErrorCode.AGENT_TERMS_REQUIRED,
            'The agent terms in force have not been accepted on this account.',
            details,
        ),
    /**
     * 502 — a specific outbound email send failed at the provider level for a
     * transient or unclassified reason. The caller may retry; the user should
     * see "delivery failed, try resending" rather than a generic server error.
     *
     * `recipient` is the email address that failed. It is included in `details`
     * (not the message) so log sinks that strip PII from the message field can
     * do so without losing the machine-readable fact.
     */
    EmailDeliveryFailed: (details: { recipient: string; providerError: string }) =>
        new AppError(
            502,
            ErrorCode.EMAIL_DELIVERY_FAILED,
            'Email delivery failed. Please check the address and try again.',
            details,
        ),
    /**
     * 422 — the recipient's address is on the provider's suppression list.
     * 422 rather than 403: the request is structurally valid, but this specific
     * address cannot be reached until the block clears (up to 14 days for an
     * automatic Resend block). The UI should offer "update the email address"
     * as the primary resolution path.
     *
     * Writing the address to `email_suppressions` happens in `performSend`
     * before this error is thrown, so the send-path gate will skip it on the
     * next attempt without hitting the provider again.
     */
    EmailRecipientSuppressed: (details: { recipient: string }) =>
        new AppError(
            422,
            ErrorCode.EMAIL_RECIPIENT_SUPPRESSED,
            'This email address cannot receive mail right now. Update the address and try again.',
            details,
        ),
    /**
     * 422 — the sender domain in the `from` field is not verified with the
     * email provider, or the API key is scoped to test sends only. Operator
     * action required: verify the domain in Settings → Email.
     */
    EmailSenderDomain: (details?: { hint?: string }) =>
        new AppError(
            422,
            ErrorCode.EMAIL_SENDER_DOMAIN,
            'Email could not be sent: the sender domain is not verified. Go to Settings → Email to fix this.',
            details,
        ),
    /** 429: the provider is rate limiting sends right now. `retryAfterSeconds` is its hint, when it gave one. */
    EmailRateLimited: (retryAfterSeconds?: number) =>
        new AppError(
            429,
            ErrorCode.EMAIL_RATE_LIMITED,
            'Email delivery is busy right now. Please try again shortly.',
            retryAfterSeconds !== undefined ? { retryAfterSeconds } : undefined,
        ),
};
