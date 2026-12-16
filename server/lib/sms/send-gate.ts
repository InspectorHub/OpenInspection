/**
 * Why this message is being sent — and therefore which gates it is exempt from.
 *
 * - `notification` — a real message to a real recipient. Every gate applies.
 * - `test` — an operator sending to a number they control, to check that SMS
 *   works at all. Exempt from the EXPRESS-CONSENT requirement only, and only
 *   because there is no contact to hold consent: nothing exists to consult, so
 *   requiring it would mean no test send could ever succeed.
 *
 *   `test` is NOT exempt from revocation. Honoring STOP does not depend on the
 *   basis the first message was sent under, and it does not care that this one
 *   is a test — a tenant testing against a number that texted STOP should be
 *   told so, not quietly sent to.
 */
type SmsPurpose = 'notification' | 'test';

export type SmsGateOutcome =
    | { allowed: true; smsMode: string; companyPhone: string | null; reviewUrl: string | null; companyName: string | null }
    | { allowed: false; reason: string };

/**
 * The one gate chain every outbound SMS passes through.
 *
 * There used to be three copies: the real send path (`sendOneSms`), the
 * template test send, and the settings "test connection" send. They did not
 * BYPASS the gates — that would be the obvious bug and it is not the one that
 * was present. They each carried their own copy of the chain, and a copy only
 * has the gates someone remembered to add to it.
 *
 * That is not theoretical. When the STOP-revocation check was added, it landed
 * in exactly one of the three. Nobody skipped a step; the other two simply were
 * not there to receive it. A copied chain does this every time, and it would
 * have done it again for the next gate.
 *
 * So the chain lives here once, and a caller declares its `purpose` instead of
 * declaring nothing and being exempt from whatever was not copied. The
 * exemptions are stated below, in one place, where they can be argued with.
 *
 * WHAT STAYS WITH THE CALLER: writing `automation_logs` rows, resolving the
 * body template, and the provider call itself. This function decides whether
 * the send may happen; it does not perform it.
 */
import { and, eq, desc, sql } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { smsConsentLog, tenantConfigs } from '../db/schema';
import { subjectsForPhone, subjectKindOf } from './consent-subjects';
import { managedSendAllowed, type ManagedSendGateEnv } from './managed-send-gate';
import { requiresExpressSmsConsent } from './consent-basis';
import type { RoleKind } from '../people/role-kinds';
import type { PlanQuotaGuard } from '../../features/plan-quota/guard';
import { logger } from '../logger';
import { isPreferenceMuted, type PreferenceSubject } from '../notifications/preference-port';
import { categoryOf } from '../notifications/classes';
import { marketingVarsIn } from './marketing-content';
import { rulesFor, jurisdictionKey, type Jurisdiction, type MessagingRule } from './messaging-rules';

export interface SmsGateArgs {
    // Callers pass tenant-scoped drizzle handles with different schema maps;
    // this only touches a handful of tables by name.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    db: DrizzleD1Database<any>;
    tenantId: string;
    /** Destination number, in whatever shape the caller holds it. */
    to: string;
    purpose: SmsPurpose;
    /**
     * The SUBJECT this message is addressed to, when one is known.
     *
     * The name is historical and the id is not always a contact: for a staff or
     * inspector recipient the automation recipient resolver puts a `users` id
     * here. Which space it belongs to is resolved rather than assumed — see
     * `subjectKindOf` — because the two are read by different queries.
     *
     * A notification knows it (stamped on the log at enqueue). A test send does
     * not, so revocation falls back to matching the NUMBER — which is the same
     * match the inbound STOP webhook makes when it records the revocation, and
     * therefore finds the same rows.
     */
    contactId?: string | null;
    /** Consent basis for the recipient. Only consulted when `purpose` is `notification`. */
    roleKind?: RoleKind;
    /**
     * REQUIRED. An absent env reads as a standalone deployment, which would let a
     * hosted company on a retired sender mode through. Pass the worker env (a test
     * of a self-hosted path passes `{}` on purpose).
     */
    env: ManagedSendGateEnv;
    /**
     * WHAT is being sent — a `NOTIFICATION_CLASSES` id.
     *
     * Without it this gate cannot consult the recipient's own preference, and
     * the screen grows a text switch that writes a row nothing reads. Absent ⇒
     * the send is UNCLASSIFIED and therefore never muted (`isSuppressible`
     * fails closed), which is the right answer for an admin test send.
     *
     * A preference can only ever NARROW what consent already allows (§3.3):
     * it is checked AFTER consent, never instead of it, so muting a class can
     * never turn an un-consented number into a sendable one.
     *
     * A class id the registry does not know is REFUSED, not defaulted. See the
     * marketing block below for why an unknown class cannot be assumed
     * transactional.
     */
    classId?: string | undefined;
    /**
     * The body about to be sent, BEFORE `{{var}}` interpolation.
     *
     * REQUIRED, and deliberately so. This gate's marketing check only fires on
     * what it is given, so an optional argument would make every future call
     * site a silent bypass — the caller that forgets it would be the caller
     * that sends the marketing text. Required makes forgetting a build error.
     *
     * A caller with no template still passes what it will actually send: the
     * settings test-connection sends a fixed diagnostic sentence and hands that
     * sentence over. `''` is accepted and means "nothing to inspect", but it
     * has to be written down at the call site rather than arrived at by
     * omission.
     */
    bodyTemplate: string;
    /**
     * WHERE the recipient is, when the caller can state it as a fact.
     *
     * OPTIONAL, and unlike `bodyTemplate` that is not a compromise. A body is
     * something every caller HAS — omitting it is forgetfulness, which is why it
     * is required and why `gate -- sms-gate-args` watches it. A jurisdiction is a
     * fact about the recipient that nothing in this system currently holds:
     * there is no explicit recipient timezone, no verified address, and
     * deriving it from the area code is forbidden — the only signal the
     * destination number carries. `+1` cannot even separate the US from Canada.
     *
     * So absent means "not established", and the rules are not consulted. It
     * does NOT mean "no rules apply": the checks that run without it (revocation,
     * express consent, the marketing content and class blocks) are the ones that
     * hold today, and every one of them refuses in the same direction the
     * jurisdiction rules would. When a caller CAN state a jurisdiction, the rules
     * become binding and an unstudied one is a refusal.
     *
     * Consulted only together with `classId`: a rule is keyed on what the
     * message IS, and an unclassified send has no answer to that.
     */
    jurisdiction?: Jurisdiction | undefined;
    /** Absent ⇒ no quota enforcement (standalone, BYO, or a non-quota deployment). */
    quota?: { guard: PlanQuotaGuard; tier: string } | undefined;
}

/** Latest consent action for a contact, or null when it has no ledger. */
async function latestConsent(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    db: DrizzleD1Database<any>,
    tenantId: string,
    subjectId: string,
): Promise<'granted' | 'revoked' | null> {
    // Keyed on `subject_id`, not `contact_id`, so a STAFF revocation (a `users`
    // subject, whose `contact_id` is null) is honoured by the same lookup. The
    // two agree for every contact row — the backfill set subject_id from
    // contact_id — so this widens the gate without changing any existing answer.
    const row = await db.select({ action: smsConsentLog.action }).from(smsConsentLog)
        .where(and(eq(smsConsentLog.tenantId, tenantId), eq(smsConsentLog.subjectId, subjectId)))
        // Insertion order breaks a same-millisecond tie: a STOP and a START recorded
        // in the same millisecond otherwise resolve arbitrarily, and for a consent
        // ledger "which one is latest" must never be a coin toss.
        .orderBy(desc(smsConsentLog.createdAt), desc(sql`rowid`)).limit(1).get();
    return (row?.action as 'granted' | 'revoked' | undefined) ?? null;
}

/**
 * WHO this send is about, in the id space each subject actually lives in.
 *
 * Both halves are shared with the inbound STOP webhook (`consent-subjects.ts`)
 * rather than reimplemented: the webhook RECORDS the revocation this function
 * READS, and a matcher that disagreed with it would look for the revocation
 * under a subject it was never written against.
 *
 * The preference lookup below needs the KIND as well as the id, and it is asked
 * rather than assumed. For a staff or inspector recipient the caller's
 * `contactId` holds a `users` id, while the staff notifications screen stores
 * those rows as `subject_kind = 'user'` — labelling every id `contact` meant the
 * write path and the read path named different things, so no staff row could
 * ever match. That is a DISAGREEMENT rather than a live silence: today the only
 * class that is both staff-audience and SMS-capable is one the recipient is
 * told is always sent, and `isPreferenceMuted` returns before any lookup for
 * those. The screen already renders and stores an SMS switch for every optional
 * class it shows, so a mute can be recorded now that would be read wrongly the
 * moment such a class exists.
 */
async function consultableSubjects(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    db: DrizzleD1Database<any>,
    tenantId: string,
    contactId: string | null | undefined,
    to: string,
): Promise<PreferenceSubject[]> {
    if (!contactId) return subjectsForPhone(db, tenantId, to);
    return [{ kind: await subjectKindOf(db, tenantId, contactId), id: contactId }];
}

export async function smsSendGate(args: SmsGateArgs): Promise<SmsGateOutcome> {
    const { db, tenantId, to, purpose, contactId, roleKind, env, quota, classId, bodyTemplate, jurisdiction } = args;

    // A tenant with no config row is 'platform' — the same default all three
    // chains already used. Wrapped rather than `.catch()`-chained because some
    // drizzle handles return a thenable-only builder from `.get()`.
    let cfg: { smsMode: string; companyPhone: string | null; reviewUrl: string | null; companyName: string | null } | null | undefined;
    try {
        cfg = await db.select({
            smsMode:      tenantConfigs.smsMode,
            companyPhone: tenantConfigs.companyPhone,
            reviewUrl:    tenantConfigs.reviewUrl,
            // Read here rather than by a second query in the caller: this is
            // the one place that already holds the tenant's config row, and the
            // sender-identity record the send path writes needs the brand a
            // recipient actually sees.
            companyName:  tenantConfigs.companyName,
        }).from(tenantConfigs).where(eq(tenantConfigs.tenantId, tenantId)).get();
    } catch { cfg = null; }
    const smsMode = cfg?.smsMode ?? 'platform';

    // ── Consent. Two DIFFERENT rules, and conflating them is what let a revoked
    // agent keep receiving texts.
    //
    // REVOCATION BINDS EVERYONE. It does not depend on the basis the first
    // message was sent under — it is the one CTIA rule that is universal, and
    // both published documents warrant it (ToS: STOP is honored "for all
    // outbound recipients"; privacy notice: business counterparties keep STOP
    // available).
    //
    // EXPRESS CONSENT is required only of consumers (client kind). Agents,
    // other business counterparties and staff are implied (D5 + A3.2); the
    // absence of a granted row is not a reason to withhold from them.
    const consultable = await consultableSubjects(db, tenantId, contactId, to);
    for (const { id } of consultable) {
        if (await latestConsent(db, tenantId, id) === 'revoked') {
            // Distinct reason string: "opted out" and "never opted in" are
            // different facts, and the Outbox / inbox reason maps read them.
            return { allowed: false, reason: 'sms opt-out' };
        }
    }
    if (purpose === 'notification' && requiresExpressSmsConsent(roleKind ?? 'client')) {
        // No identifiable contact means nothing to check consent against, and a
        // consumer fails closed.
        if (!contactId) return { allowed: false, reason: 'no sms consent' };
        if (await latestConsent(db, tenantId, contactId) !== 'granted') {
            return { allowed: false, reason: 'no sms consent' };
        }
    }

    // ── Marketing may not ride a transactional consent.
    //
    // The consent we hold was captured under a disclosure describing
    // appointment and report updates. A review request is promotional, which
    // changes which consent the message needs, so the rule is to refuse
    // marketing on this channel outright until a separate marketing-SMS consent
    // exists. It is decided HERE and not in the template editor because a
    // tenant can write any body they like: the compliance decision must not be
    // left to the content author.
    //
    // WHY BOTH CHECKS. The class check sees anything carrying a seeded class
    // id. It cannot see a tenant-authored template, which has no class by
    // construction — the content check is the half that can. Neither subsumes
    // the other.
    //
    // WHY HERE — after revocation and consent, before the preference lookup.
    // Placed after the preference check instead, a muted-but-consented
    // recipient would decide the question consent should have decided: the
    // refusal would come back as "recipient switched this off" and the fact
    // that we may not send this content AT ALL would never be recorded. A
    // message that may not be sent must not have its reason chosen by whether
    // someone happened to mute the class.
    //
    // The type says this cannot be absent, and that is the primary defence —
    // an omitting call site does not compile. The runtime check is here for the
    // callers a type cannot reach (an `as any` handle, a spec, a JS consumer of
    // the built worker): absence must be a REFUSAL, never a skipped check.
    if (typeof bodyTemplate !== 'string') {
        logger.error('[sms-gate] called with no message body; refusing', { tenantId, classId });
        return { allowed: false, reason: 'sms gate called with no message body' };
    }
    const marketing = marketingVarsIn(bodyTemplate);
    if (marketing.length > 0) {
        return { allowed: false, reason: `marketing content on sms: ${marketing.join(', ')}` };
    }
    if (classId) {
        const category = categoryOf(classId);
        // Undefined is NOT 'transactional'. `categoryOf` returns it for an id
        // outside the registry — a typo, or a class deleted while a caller
        // still names it — and a caller that cannot say what it is sending must
        // not be able to send it on a consent that was never given for it.
        // There is deliberately no default here.
        if (category === undefined) {
            logger.warn('[sms-gate] refusing an unknown notification class', { tenantId, classId });
            return { allowed: false, reason: `unknown notification class on sms: ${classId}` };
        }
        if (category === 'marketing') {
            return { allowed: false, reason: 'marketing class on sms' };
        }
    }

    // ── The jurisdiction's rules, where the caller can state the jurisdiction.
    //
    // WHY HERE — with consent, above the preference lookup, for the same reason
    // the marketing block is here: these are questions about whether the message
    // may be sent AT ALL, and a refusal that came back as "recipient switched
    // this off" would record the wrong fact about the wrong actor.
    //
    // WHAT IT ENFORCES is only what this function can honestly decide, and the
    // register says so per requirement (`enforced_by`) with
    // `GATE_ENFORCED_REQUIREMENTS` above as the executable half:
    //
    //   consent_standard — a rule demanding a signed telemarketing authorization
    //     is refused, because the consent this product captures is a disclosure
    //     about appointment and report updates and is not that agreement.
    //   quiet_hours — a rule that ATTACHES is refused, because we hold no rung of
    //     the evidence ladder (explicit recipient timezone → verified
    //     address → other reliable signal → conservative fallback) and area-code
    //     inference is forbidden as the local-time fact. We cannot show a send is
    //     inside the window, so we do not send. `unknown` refuses for the
    //     stronger reason: nobody has read the authority yet.
    //
    // `identification` and `unsubscribe` are NOT enforced here and are not
    // pretended to be — this function never sees the composed body and does not
    // own the inbound path. They are enforced elsewhere and the register names
    // where.
    if (jurisdiction && classId) {
        let rule: MessagingRule;
        try {
            rule = rulesFor(classId, jurisdiction);
        } catch (err) {
            // An unstudied jurisdiction is a refusal, never a fallback to a rule
            // proven somewhere else.
            logger.warn('[sms-gate] no messaging rule for this jurisdiction; refusing', {
                tenantId, classId, jurisdiction: jurisdictionKey(jurisdiction),
                reason: err instanceof Error ? err.message : String(err),
            });
            return { allowed: false, reason: `no messaging rule for ${jurisdictionKey(jurisdiction)}` };
        }
        if (rule.consent_standard === 'express_written') {
            return {
                allowed: false,
                reason: `express written consent required in ${jurisdictionKey(jurisdiction)}`,
            };
        }
        if (rule.quiet_hours !== 'not_applicable') {
            // Two different facts, two different reasons: one says the rule
            // applies and we cannot place the recipient in time, the other says
            // we have not established whether the rule applies at all.
            return {
                allowed: false,
                reason: rule.quiet_hours === 'unknown'
                    ? `quiet-hours rule not established for ${jurisdictionKey(jurisdiction)}`
                    : 'quiet hours apply and recipient local time is not established',
            };
        }
    }

    // ── The recipient's own preference, AFTER consent and BEFORE quota.
    //
    // After consent because a preference narrows what consent allows and must
    // never widen it. Before quota because a text nobody wanted must not spend
    // the tenant's allowance — the same ordering the email boundary uses.
    if (classId && consultable.length > 0) {
        // Each subject carries the id space it was found in — see `subjectKindOf`
        // for why guessing one made the staff rows unmatchable.
        const muted = await isPreferenceMuted(
            db, tenantId, classId, 'sms', consultable,
        ).catch(() => false); // Fail OPEN: a failed lookup must not silence a send.
        if (muted) return { allowed: false, reason: 'recipient switched this off' };
    }

    const gate = await managedSendAllowed(db, env, tenantId, smsMode);
    if (!gate.allowed) {
        logger.info('[sms-gate] blocked by managed compliance gate', { tenantId, reason: gate.reason });
        return { allowed: false, reason: gate.reason ?? 'managed_not_approved' };
    }

    // 'own' is BYO and uncapped. THROWS on exhaustion (402) rather than
    // returning — every caller already surfaces that as an error response, and
    // a quota block is not the same kind of answer as "this recipient opted
    // out".
    const effectiveMode = gate.resolvedMode ?? smsMode;
    if (quota && effectiveMode !== 'own') {
        await quota.guard.checkMessagingQuota(tenantId, quota.tier, 'sms');
    }

    return {
        allowed: true,
        smsMode: effectiveMode,
        companyPhone: cfg?.companyPhone ?? null,
        reviewUrl: cfg?.reviewUrl ?? null,
        companyName: cfg?.companyName ?? null,
    };
}
