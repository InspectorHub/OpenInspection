/**
 * The 24-hour outbound cooling window.
 *
 * Platform-funded email to external recipients is unavailable for the first
 * 24 hours of a company's life. What this buys, stated honestly: it defeats
 * the signup -> blast -> abandon loop, which is cheap precisely because it is
 * instant. It does NOT stop a patient attacker; it converts an instant attack
 * into a delayed one. It is only a defence because the operator can review
 * new companies during the window before their mail goes out.
 *
 * TWO CONDITIONS, and neither of them is "this code lives in OI":
 *
 *   1. The DEPLOYMENT is SaaS. A self-hosted deployment sends on its
 *      operator's own credentials. That is not our reputation to protect and
 *      not our money, so there is nothing here to gate.
 *   2. The SEND is platform-funded. A tenant who configured their own SMTP /
 *      API key is in the same position as a self-hosted operator, and is
 *      exempt for the same reason — which is also what makes the escape hatch
 *      in the UI notice a real one rather than a consolation.
 *
 * INSIDE THE WINDOW a send is allowed when the request carries a fresh Turnstile
 * token (`HumanVerifier`). The window itself stays: it is the observation
 * period, and what it no longer does is stop a person who has just passed a
 * challenge. A request that cannot present a token is refused as before.
 *
 * WHY THE COST IS DELIVERABILITY, NOT SENDS. The sending domain's reputation
 * is shared by every company on the deployment. The damage from a throwaway
 * company's free emails is what it does to other customers' report email, not
 * the marginal cost of an SMTP call.
 *
 * ⚠️ There is deliberately NO SMS equivalent — see `../sms/managed-send-gate.ts`.
 */
import { drizzle } from 'drizzle-orm/d1';
import { eq } from 'drizzle-orm';
import { tenants } from '../db/schema';
import { Errors } from '../errors';
import { logger } from '../logger';
import type { DeploymentProfile } from '../deployment-profile';

export const COOLING_WINDOW_HOURS = 24;
export const COOLING_WINDOW_MS = COOLING_WINDOW_HOURS * 60 * 60 * 1000;

/**
 * The notification classes the window NEVER applies to, named one by one.
 *
 * These are the mails that deliver access to an account: block them and a
 * legitimate inspector who signs up on site is locked out of the product
 * rather than merely limited by it. `usage-quota-*` are on the list because
 * they are OUR message about OUR billing to the company owner — telling
 * someone they are about to lose the ability to create inspections is not
 * outbound marketing, and they are already sent on an unmetered service
 * (see `api/inspections/core.ts`), so this is belt and braces.
 *
 * DELIBERATELY ABSENT, and each for a reason worth stating:
 *   - `agent-invite`, `agent-login-link`, `client-portal-login` — these go to
 *     EXTERNAL parties and carry a sign-in link. A fresh throwaway company
 *     blasting 50 "click here to sign in" mails at harvested addresses is
 *     exactly the phishing-shaped payload this window exists to delay.
 *   - `admin-test-send` — its route takes an arbitrary `to` address, so it is
 *     an arbitrary-recipient send path wearing a diagnostic label.
 *
 * ⚠️ A TYPO HERE IS SILENT. A misspelled id simply never matches, the class
 * stays gated, and a new company cannot receive a password reset. Nothing
 * fails loudly. `tests/unit/email/outbound-cooling-window.spec.ts` checks
 * every entry against the class registry for exactly that reason.
 *
 * ── The second kind of entry, and why it is not the first ───────────────────
 * `subject-export-ready` and `subject-erasure-confirmed` are exempt for a
 * DIFFERENT reason, and the distinction is worth keeping visible because the
 * two look alike from inside this file.
 *
 * The four above are account mechanics: they hand someone the keys to a
 * product, and holding them turns a rate limit into a lockout. That is a
 * product argument, and a future reviewer could reasonably reweigh it.
 *
 * These two are not a product argument. They carry a statutory right — the
 * answer to an access or erasure request, whose deadline runs against the
 * controller from the moment the request arrives. An abuse control may delay
 * our own outbound; it may not spend a day of someone else's legal clock. The
 * hold survives review as an abuse control ON THAT CONDITION, so this is not a
 * concession made to the exemption list, it is the term the hold exists under.
 *
 * The case is real rather than hypothetical: a subject request against a
 * brand-new company lands inside the first 24 hours by construction, which is
 * precisely the interval this window covers.
 */
export const ACCOUNT_EMAIL_CLASSES: ReadonlySet<string> = new Set([
    // Account mechanics — blocking these locks a paying customer out.
    'password-reset',
    // The code that lets an owner with no password confirm a sensitive action; blocking it would lock them out of it.
    'step-up-code',
    'workspace-invitation',
    'usage-quota-warning',
    'usage-quota-reached',
    // Statutory rights — blocking these delays a deadline that is not ours.
    'subject-export-ready',
    'subject-erasure-confirmed',
]);

/**
 * `undefined` is NOT exempt. A tenant-written automation rule reaches the send
 * boundary with no class id (`automationClassId` returns undefined for it), and
 * automations are one of the four surfaces the cooling window gates. Treating "unnamed"
 * as "account email" would exempt the largest gated surface there is.
 */
export function isAccountEmailClass(classId: string | undefined): boolean {
    return classId !== undefined && ACCOUNT_EMAIL_CLASSES.has(classId);
}

/**
 * Both conditions from the header, in one place, with no I/O.
 *
 * Takes the DeploymentProfile rather than a mode string: the deployment
 * condition is read through the capability seam, never off the raw mode env
 * (OI #308 §6.1). A side effect worth having — `mode` is a union of two
 * literals, so the "undefined mode" case a raw string forced this
 * predicate to answer for cannot arise.
 */
export function coolingWindowApplies(input: {
    profile: Pick<DeploymentProfile, 'mode'>;
    platformFunded: boolean;
    /**
     * The send answers something its recipient just did: a booking made on a
     * public page that is already behind bot verification and a rate limit, or
     * a signature the recipient has just given. Holding it would leave the very
     * person who acted with no confirmation, and a new company's first customer
     * would see nothing at all.
     *
     * This is decided per CALL SITE, never per notification class. The same
     * class (a booking confirmation) is also produced by automation rules for
     * people who did nothing, and the recipient of that one did not ask for it.
     */
    recipientInitiated?: boolean | undefined;
}): boolean {
    return input.profile.mode === 'saas' && input.platformFunded && input.recipientInitiated !== true;
}

/** The instant the window closes, from the CORE `tenants.created_at` anchor. */
export function unlockAtMs(tenantCreatedAtMs: number): number {
    return tenantCreatedAtMs + COOLING_WINDOW_MS;
}

/**
 * The gate's shape at the send boundary. Same idiom as `suppression` and
 * `quota` on EmailBaseService: a small object the assembler either injects or
 * does not, so "off" is expressed by absence rather than by a branch inside
 * the transport.
 */
/**
 * Resolves true when the request in flight carries a Turnstile token that
 * Cloudflare accepts. Built per request (see `diMiddleware`) and memoised, so a
 * request that sends several messages pays for one verification, and a request
 * that never reaches a gated send pays for none.
 */
export type HumanVerifier = () => Promise<boolean>;

export interface OutboundCoolingPort {
    check(classId: string | undefined): Promise<void>;
}

/**
 * Reads the CORE anchor, `tenants.created_at` — stamped by the provisioning
 * sync (`server/portal/portal.provider.ts`) seconds after portal stamps its own
 * `approvedAt`, and, unlike `approvedAt`, present in the repository that has to
 * enforce the gate.
 *
 * FAIL-OPEN on an unreadable anchor, and that direction is chosen, not
 * inherited: this is an abuse speed bump, not a security control. Failing
 * closed on a D1 read error would take every company's outbound down on a blip
 * — which is precisely the outage the named error code exists to be
 * distinguishable from.
 *
 * `now` is injectable so a test can hold the clock still; production passes
 * nothing.
 */
export function buildOutboundCoolingWindow(
    db: D1Database,
    tenantId: string,
    now: () => number = Date.now,
    humanVerified?: HumanVerifier,
    /** Rides along on the refusal so a page that has no session context can still show the challenge. */
    turnstileSiteKey?: string | null,
): OutboundCoolingPort {
    return {
        async check(classId) {
            if (isAccountEmailClass(classId)) return;

            let createdAt: Date | null | undefined;
            try {
                const row = await drizzle(db)
                    .select({ createdAt: tenants.createdAt })
                    .from(tenants)
                    .where(eq(tenants.id, tenantId))
                    .get();
                createdAt = row?.createdAt;
            } catch {
                createdAt = undefined;
            }

            if (!createdAt) {
                // NO recipient/PII — the fact and the class only.
                logger.warn('[email] cooling-window anchor unreadable — allowing send', {
                    classId: classId ?? null,
                });
                return;
            }

            const unlock = unlockAtMs(createdAt.getTime());
            if (now() >= unlock) return;

            // Inside the window a person may still send, by proving they are one.
            // A request with no token (an API or MCP client, or a browser that
            // has not been through the challenge) falls through to the refusal,
            // whose code is what tells the web app to ask for the challenge.
            if (humanVerified && await humanVerified()) return;

            throw Errors.OutboundCoolingWindow({ unlockAtMs: unlock, windowHours: COOLING_WINDOW_HOURS, turnstileSiteKey: turnstileSiteKey ?? null });
        },
    };
}
