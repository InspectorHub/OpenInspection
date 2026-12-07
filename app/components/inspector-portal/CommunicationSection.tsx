/**
 * <CommunicationSection> — the hub card answering "what has been said, and
 * what did we send" (Communication design §2/§3.3, plan A1.3).
 *
 * TWO blocks with two deliberately different grammars, never interleaved:
 * **Messages** (people talking — a chat thread) above, **Outbox** (the record
 * of what the platform sent) below. The contrast IS the information; the
 * earlier merged draft read as one undifferentiated list.
 *
 * Loading: the card renders its summary line from the hub aggregate's counts
 * (zero extra round trips); both block bodies load on expand via useFetcher,
 * mirroring EntityAuditTrail. The deferral is about loader latency — the hub
 * loader already makes five sequential round trips — NOT bundle size: per
 * IA-91 a lazily-fetched chunk still counts toward the Worker upload, so
 * deferring buys nothing there.
 *
 * Outbox auto-expands when needsAttention > 0 — a failure must never hide
 * behind a disclosure.
 *
 * The Outbox opens with <ReportDeliveryList> (OI #271): the per-recipient
 * answer to "did the report reach them, and did they open it", above the ledger
 * rather than merged into it. LIA condition 6 wants "opened" paired with
 * delivery status, and the rows below are where the reason for a failure
 * lives — see `docs/compliance/report-view-lia.md` §3.4(a) before making that
 * list look like a dashboard.
 *
 * Polling (design §3.14): one payload reload every 45s while the tab is
 * visible, stopped on visibilitychange, plus an immediate revalidate after a
 * send. Every poll is a Worker request and a D1 read and Workers Free meters
 * both — a background tab must cost nothing.
 */
import { useCallback, useEffect, useState } from "react";
import { useFetcher } from "react-router";
import { Card } from "@core/shared-ui";
import { useGuardedSubmit } from "~/hooks/useGuardedSubmit";
import { useEnsureHuman } from "~/components/OutboundVerification";
import { VerificationCancelledError } from "~/lib/verification-cancelled";
import { m } from "~/paraglide/messages";
import { useDisplayLocale, useDisplayTimeZone } from "~/hooks/useSessionContext";
import { BlockHeading } from "./BlockHeading";
import { OutboxList } from "./OutboxList";
import { ReportDeliveryList } from "./ReportDeliveryList";
import { MessageThread, type ThreadMessage } from "~/components/messaging/MessageThread";
import { groupDeliveries, type DeliveryRow } from "~/lib/communication-view";
import type { CommunicationPayload } from "~/routes/resources/inspection-communication";

export interface CommunicationCounts {
    delivered: number;
    needsAttention: number;
    unread: number;
    rulesActive: number;
}

export interface ThreadOption {
    contactId: string;
    name: string;
    roleLabel: string | null;
}

const RESOURCE = "/resources/inspection-communication";
const POLL_MS = 45_000;

export function CommunicationSection({
    inspectionId,
    counts,
    reportPublished,
    threadOptions,
    onGetConsent,
}: {
    inspectionId: string;
    counts: CommunicationCounts;
    /** Distinguishes the three Outbox empty states — they look identical and mean opposites. */
    reportPublished: boolean;
    /** People on this inspection an inspector may message (compose picker). */
    threadOptions: ThreadOption[];
    onGetConsent?: () => void;
}) {
    const timeZone = useDisplayTimeZone();
    const locale = useDisplayLocale();
    const [messagesOpen, setMessagesOpen] = useState(false);
    // A failure must never hide behind a disclosure.
    const [outboxOpen, setOutboxOpen] = useState(counts.needsAttention > 0);
    const payload = useFetcher<CommunicationPayload>();
    // #106 - a send delivers a real message to a real person.
    // MessageThread owns the pending affordance here: it holds its own `sending`
    // state, disables Send while `onSend` is awaited, and refuses a second press
    // before that resolves.
    const ensureHuman = useEnsureHuman();
    // submit-guard-allow-no-busy: the composer disables its own Send button.
    const { fetcher: send, submit: submitSend } = useGuardedSubmit<{ ok: boolean }>();
    // Resend posts to the PAGE action's send-report intent (BFF — the browser
    // never calls /api directly), so a failed manual row re-sends to exactly
    // that one recipient with the role it was originally addressed under.
    const { fetcher: resend, submit: submitResend, busy: resending } =
        useGuardedSubmit<{ ok: boolean }>();
    const [recipientId, setRecipientId] = useState<string>("");
    // Optimistic bubbles: rendered immediately, dropped once the reload lands.
    const [pendingSends, setPendingSends] = useState<ThreadMessage[]>([]);

    const loaded = payload.data != null;
    // Opening the merged Messages view marks the whole inspection read — every
    // thread is visible at once there, so per-inspection is honest. A poll with
    // the block closed must NOT clear anything, hence the flag.
    const messagesOpenRef = messagesOpen;
    const load = useCallback(() => {
        const markRead = messagesOpenRef ? "&markRead=1" : "";
        payload.load(`${RESOURCE}?inspectionId=${encodeURIComponent(inspectionId)}${markRead}`);
        // payload is a stable fetcher instance; depending on it re-arms the poll every render.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [inspectionId, messagesOpenRef]);

    const anyOpen = messagesOpen || outboxOpen;

    // First open loads; the poll keeps whatever is open fresh while the tab is
    // visible. Cleared the moment both blocks close or the tab hides.
    useEffect(() => {
        if (!anyOpen) return;
        if (!loaded) load();
        let timer: ReturnType<typeof setInterval> | null = null;
        const start = () => { if (!timer) timer = setInterval(load, POLL_MS); };
        const stop = () => { if (timer) { clearInterval(timer); timer = null; } };
        const onVisibility = () => (document.hidden ? stop() : start());
        start();
        document.addEventListener("visibilitychange", onVisibility);
        return () => { stop(); document.removeEventListener("visibilitychange", onVisibility); };
    }, [anyOpen, loaded, load]);

    // A completed send: drop the optimistic bubbles and pull the real rows.
    const sendState = send.state;
    useEffect(() => {
        if (sendState === "idle" && send.data) {
            setPendingSends([]);
            load();
        }

    }, [sendState, send.data, load]);

    // A completed resend: refresh so the new ledger row replaces the failed one's story.
    const resendState = resend.state;
    useEffect(() => {
        if (resendState === "idle" && resend.data) load();
    }, [resendState, resend.data, load]);

    async function handleResend(row: DeliveryRow) {
        // Channel-faithful: the resend rides the row's OWN channel so it reaches
        // the same provider that failed. Email → send-report; SMS → send-sms.
        // An email endpoint must never be the fallback for an SMS failure.
        if (!row.roleKey) return;
        if (row.channel === "sms") {
            if (!row.recipientContactId) return;
            submitResend(
                {
                    intent: "send-sms",
                    recipients: JSON.stringify([{ contactId: row.recipientContactId, roleKey: row.roleKey }]),
                },
                { method: "post" },
            );
            return;
        }
        if (row.channel !== "email") return;
        if (!(await ensureHuman())) return;
        const recipient = row.recipientContactId
            ? { contactId: row.recipientContactId, roleKey: row.roleKey }
            : { email: row.recipient, roleKey: row.roleKey };
        submitResend(
            { intent: "send-report", recipients: JSON.stringify([recipient]), channels: JSON.stringify([row.channel]) },
            { method: "post" },
        );
    }

    const messages = payload.data?.messages ?? [];
    const deliveries = payload.data?.deliveries ?? [];
    const groups = groupDeliveries(deliveries);

    // Compose default: the most recent inbound message's contact, else the
    // first person on the inspection.
    const lastInbound = [...messages].reverse().find((mrow) => mrow.direction === "in");
    const effectiveRecipient = recipientId || lastInbound?.contactId || threadOptions[0]?.contactId || "";

    async function handleSend(body: string) {
        // Throw (not return) on cancel so MessageThread keeps the draft text.
        if (!(await ensureHuman())) throw new VerificationCancelledError();
        if (!effectiveRecipient) throw new Error("no recipient");
        // The optimistic bubble goes up only for a call the guard accepted -
        // otherwise the thread would show a message nothing had been sent for.
        if (!submitSend({ inspectionId, body, contactId: effectiveRecipient }, { method: "post", action: RESOURCE })) {
            return;
        }
        setPendingSends((prev) => [...prev, {
            id: `pending-${Date.now()}`,
            direction: "out",
            contactId: effectiveRecipient,
            fromRole: "inspector",
            fromName: null,
            body,
            attachments: [],
            createdAt: Date.now(),
            pending: true,
        }]);
    }

    const summary = m.comm_summary_line({
        delivered: counts.delivered,
        unread: counts.unread,
        attention: counts.needsAttention,
    });

    const outboxEmpty = counts.rulesActive === 0
        ? m.comm_outbox_empty_no_rules()
        : !reportPublished
            ? m.comm_outbox_empty_unpublished()
            : m.comm_outbox_empty_nothing_yet();

    return (
        // #505 — the anchor the post-publish banner links to: the Outbox
        // below is the per-recipient delivery record, the answer to "does
        // my client have it yet".
        <Card className="p-5" id="hub-communication">
            <BlockHeading
                title={m.comm_block_title()}
                pill={counts.needsAttention > 0 ? { tone: "warning", label: m.comm_pill_attention({ count: counts.needsAttention }) } : undefined}
            />
            <p className="text-[12px] text-ih-fg-3 mb-3">{summary}</p>

            {/* ── Messages — people talking ─────────────────────────────── */}
            <button
                type="button"
                onClick={() => setMessagesOpen((v) => !v)}
                aria-expanded={messagesOpen}
                className="w-full flex items-center justify-between gap-2 py-2 text-left"
            >
                <span className="text-[12px] font-extrabold uppercase tracking-[0.12em] text-ih-fg-3">
                    {m.comm_messages_heading()}
                    {counts.unread > 0 && (
                        <span className="ml-2 inline-flex items-center h-4 px-1.5 rounded-full bg-ih-primary text-ih-primary-fg text-[10px] tabular-nums align-middle">
                            {counts.unread}
                        </span>
                    )}
                </span>
                <svg className={`w-3 h-3 text-ih-fg-4 transition-transform ${messagesOpen ? "rotate-180" : ""}`} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                    <path d="M3 4.5 6 7.5 9 4.5" />
                </svg>
            </button>
            {messagesOpen && (
                <div className="pb-3">
                    {payload.state === "loading" && !loaded ? (
                        <p className="text-[12px] text-ih-fg-3 py-4 text-center">{m.comm_loading()}</p>
                    ) : (
                        <MessageThread
                            messages={[...messages, ...pendingSends]}
                            showAuthorRole
                            attachmentHref={(attId) => `/api/inspections/${encodeURIComponent(inspectionId)}/messages/attachments/${encodeURIComponent(attId)}`}
                            onSend={handleSend}
                            emptyTitle={m.comm_messages_empty_title()}
                            emptyBody={m.comm_messages_empty_body()}
                            composeExtra={threadOptions.length > 0 ? (
                                <div className="mb-2 flex items-center gap-2">
                                    <span className="text-[11px] font-bold text-ih-fg-3 uppercase tracking-[0.1em]">{m.comm_compose_to()}</span>
                                    <select
                                        value={effectiveRecipient}
                                        onChange={(e) => setRecipientId(e.target.value)}
                                        aria-label={m.comm_compose_to_aria()}
                                        className="h-7 px-2 rounded-lg border border-ih-border bg-ih-bg-card text-[16px] text-ih-fg-1 outline-none focus:border-ih-primary"
                                    >
                                        {threadOptions.map((o) => (
                                            <option key={o.contactId} value={o.contactId}>
                                                {o.roleLabel ? `${o.name} — ${o.roleLabel}` : o.name}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            ) : undefined}
                        />
                    )}
                </div>
            )}

            {/* ── Outbox — the record of what the platform sent ─────────── */}
            <div className="border-t border-ih-border">
                <button
                    type="button"
                    onClick={() => setOutboxOpen((v) => !v)}
                    aria-expanded={outboxOpen}
                    className="w-full flex items-center justify-between gap-2 py-2 text-left"
                >
                    <span className="text-[12px] font-extrabold uppercase tracking-[0.12em] text-ih-fg-3">
                        {m.comm_outbox_heading()}
                    </span>
                    <svg className={`w-3 h-3 text-ih-fg-4 transition-transform ${outboxOpen ? "rotate-180" : ""}`} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                        <path d="M3 4.5 6 7.5 9 4.5" />
                    </svg>
                </button>
                {outboxOpen && (
                    payload.state === "loading" && !loaded ? (
                        <p className="text-[12px] text-ih-fg-3 py-4 text-center">{m.comm_loading()}</p>
                    ) : (
                        <>
                            {/* OI #271 — "did the report reach them, and did they
                                open it?", at the head of the block an inspector
                                opens to ask it. Deliberately ABOVE the ledger and
                                not merged into it: LIA condition 6 wants "opened"
                                paired with delivery status, and the rows below are
                                where the reason for a failure lives. It rides this
                                payload, so the answer costs no extra round trip. */}
                            <ReportDeliveryList
                                rows={payload.data?.reportLinks ?? []}
                                timeZone={timeZone}
                                locale={locale}
                            />
                            {groups.length > 0 ? (
                                <OutboxList groups={groups} onGetConsent={onGetConsent} onResend={handleResend} resending={resending} />
                            ) : (
                                <p className="text-[12px] text-ih-fg-3 py-4 text-center">{outboxEmpty}</p>
                            )}
                        </>
                    )
                )}
            </div>
        </Card>
    );
}
