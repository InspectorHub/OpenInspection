import { Icon, Button, Modal } from '@core/shared-ui';
import type { PublishReadiness, PublishBlockingDefect } from '../../shared/types';
import type { SummaryCheckRow } from '../../shared/summary-check';
import { SummaryChecklist } from './SummaryChecklist';
import { m } from '../../i18n';

export interface PublishGateModalProps {
    open: boolean;
    readiness: PublishReadiness | null;
    onClose: () => void;
    onJump: (b: PublishBlockingDefect) => void;
    /** IA-7 warning mode — called by "Publish anyway" when nothing blocks
     *  but soft gaps exist. Omitting it hides the button. */
    onProceed?: () => void;
    /** Rating-model scheme v11.6, §4 — NC inspections (the loader's
     *  statutory determination) render the summary section in warning style
     *  with the statute citation; the list still never blocks publishing. */
    summaryNc?: boolean;
    /** Rating-model scheme v11.6, §4 — jump from a summary-check row to its
     *  item. Omitting it hides the section's jump buttons. */
    onJumpToSummaryItem?: (row: SummaryCheckRow) => void;
    /** Rating-model scheme v11.6, §4 — resolves a summary row's section id
     *  to its title for the row's breadcrumb. */
    summarySectionTitle?: (sectionId: string) => string;
}

function DefectList({ entries, onJump, tone }: {
    entries: PublishBlockingDefect[];
    onJump: (b: PublishBlockingDefect) => void;
    tone: 'blocking' | 'warning';
}) {
    return (
        <ul className="divide-y divide-ih-border">
            {entries.map((b, i) => (
                <li key={i} className="px-5 py-3 flex items-start gap-3 hover:bg-ih-bg-muted">
                    <span
                        aria-hidden="true"
                        className={`mt-1 inline-block w-2 h-2 rounded-full shrink-0 ${tone === 'blocking' ? 'bg-ih-bad-fg' : 'bg-ih-watch-fg'}`}
                    />
                    <div className="flex-1 min-w-0">
                        <div className="text-[11px] uppercase tracking-[0.1em] text-ih-fg-3">
                            {b.sectionTitle} &rsaquo; {b.itemLabel}
                        </div>
                        <div className="text-[13px] font-bold">{b.cannedTitle}</div>
                        <div className="mt-1 text-[12px] text-ih-fg-3">
                            {m.editor_gate_missing()}{b.missing.length === 0 ? <em>{m.editor_gate_none()}</em> : b.missing.join(', ')}
                            {b.unresolvedTokens.length > 0 && (
                                <>{m.editor_gate_unresolved()}{b.unresolvedTokens.map(t => `{{${t}}}`).join(', ')}</>
                            )}
                        </div>
                    </div>
                    <Button
                        variant="primary"
                        size="sm"
                        onClick={() => onJump(b)}
                    >
                        {m.editor_gate_jump()} <Icon name="arrowR" size={13} />
                    </Button>
                </li>
            ))}
        </ul>
    );
}


/**
 * The equipment recall-check section of the publish gate: unchecked
 * equipment and duplicate serials, stated plainly, never blocking. Shared
 * by the gate modal and the hub publish dialog, so the prompt the editor
 * shows cannot be bypassed by publishing from the hub.
 */
export function RecallCheckSection({ recall }: {
    recall: NonNullable<PublishReadiness['recallCheck']>;
}) {
    const recallUnchecked = recall.unchecked.length;
    if (recallUnchecked === 0 && recall.duplicateSerials.length === 0) return null;
    // Same item label can repeat across units and equipment groups;
    // the row names which one it means.
    const itemName = (item: { itemLabel: string; group?: string; unitId?: string }) => [
        item.itemLabel,
        ...(item.group ? [item.group] : []),
        ...(item.unitId && item.unitId !== '_default' ? [item.unitId] : []),
    ].join(' · ');
    return (
        <div data-testid="publish-gate-recall">
            <div className="px-5 py-2 bg-ih-watch-bg text-ih-watch-fg text-[11px] font-bold uppercase tracking-[0.1em] border-y border-ih-border">
                {m.editor_gate_recall_banner()}
            </div>
            {recallUnchecked > 0 && (
                <p className="px-5 py-3 text-[13px] text-ih-fg-2">
                    {recallUnchecked === 1
                        ? m.editor_gate_recall_unchecked_one({
                            count: recallUnchecked, total: recall.equipmentCount,
                        })
                        : m.editor_gate_recall_unchecked_other({
                            count: recallUnchecked, total: recall.equipmentCount,
                        })}
                </p>
            )}
            <ul className="divide-y divide-ih-border">
                {recall.unchecked.map((item) => (
                    <li key={JSON.stringify([item.unitId ?? '', item.sectionId, item.itemId, item.group ?? ''])} className="px-5 py-3">
                        <div className="text-[13px] font-bold">{itemName(item)}</div>
                        <div className="mt-1 text-[12px] text-ih-fg-3">
                            {item.brand} {item.model} · {item.reason === 'input_changed'
                                ? (item.lastCheck
                                    ? m.editor_gate_recall_input_changed_last({
                                        date: item.lastCheck.checkedAt.slice(0, 10),
                                    })
                                    : m.editor_gate_recall_input_changed())
                                : m.editor_gate_recall_never_checked()}
                        </div>
                    </li>
                ))}
                {recall.duplicateSerials.map((group) => (
                    <li key={group.serial} className="px-5 py-3 text-[13px] text-ih-fg-2">
                        {group.items.length === 1
                            ? m.editor_gate_recall_duplicate_one({
                                serial: group.serial, count: group.items.length,
                            })
                            : m.editor_gate_recall_duplicate_other({
                                serial: group.serial, count: group.items.length,
                            })}
                        <div className="mt-1 text-[12px] text-ih-fg-3">
                            {group.items.map((item) => itemName(item)).join(', ')}
                        </div>
                    </li>
                ))}
            </ul>
        </div>
    );
}

export function PublishGateModal({ open, readiness, onClose, onJump, onProceed, summaryNc, onJumpToSummaryItem, summarySectionTitle }: PublishGateModalProps) {
    if (!open || !readiness) return null;
    const warnings = readiness.warningDefects ?? [];
    const blocking = readiness.blockingDefects;
    // Rating-model scheme v11.6, §4 — the summary check rides the same soft
    // gate: pending summary items open this modal like warnings, and
    // "Publish anyway" publishes past them. Ignored items alone never open
    // it — they are visible in the section, not a reason to stop.
    const summary = readiness.summaryCheck ?? null;
    const summaryPending = summary?.pending.length ?? 0;
    const summaryIgnored = summary?.ignored.length ?? 0;
    const hasSummaryRows = summaryPending > 0 || summaryIgnored > 0;
    // Equipment recall readiness: unchecked equipment and duplicate
    // serials prompt in the same soft gate; they never block publishing.
    const recall = readiness.recallCheck ?? null;
    const recallUnchecked = recall?.unchecked.length ?? 0;
    const recallDuplicates = recall?.duplicateSerials.length ?? 0;
    const hasRecallRows = recallUnchecked > 0 || recallDuplicates > 0;
    // IA-7: ready + warnings = soft gate ("Publish anyway" allowed);
    // !ready = hard gate, warnings (if any) listed beneath the blockers.
    const warningOnly = readiness.ready && warnings.length > 0;
    const summaryOnly = readiness.ready && warnings.length === 0 && summaryPending > 0;
    const recallOnly = readiness.ready && warnings.length === 0
        && summaryPending === 0 && hasRecallRows;
    const softOnly = warningOnly || summaryOnly || recallOnly;
    if (readiness.ready && warnings.length === 0 && summaryPending === 0 && !hasRecallRows) return null;
    const title = recallOnly
        ? (recallUnchecked === 0
            ? m.editor_gate_recall_title_duplicate()
            : recallUnchecked === 1
                ? m.editor_gate_recall_title_one({ count: recallUnchecked })
                : m.editor_gate_recall_title_other({ count: recallUnchecked }))
        : summaryOnly
        ? (summaryPending === 1 ? m.editor_gate_summary_title_one({ count: summaryPending }) : m.editor_gate_summary_title_other({ count: summaryPending }))
        : warningOnly
            ? (warnings.length === 1 ? m.editor_gate_warn_title_one({ count: warnings.length }) : m.editor_gate_warn_title_other({ count: warnings.length }))
            : (blocking.length === 1 ? m.editor_gate_block_title_one({ count: blocking.length }) : m.editor_gate_block_title_other({ count: blocking.length }));
    // Shared Modal owns Escape, Tab trap, scroll lock and focus return; the close
    // button and the footer both route to the same onClose.
    return (
        <Modal
            open
            onClose={onClose}
            title={title}
            size="xl"
            footer={(
                <>
                    <Button variant="ghost" size="sm" onClick={onClose}>
                        {softOnly ? m.common_cancel() : m.common_close()}
                    </Button>
                    {softOnly && onProceed && (
                        <Button
                            variant="primary"
                            size="sm"
                            onClick={onProceed}
                            data-testid="publish-anyway"
                        >
                            {m.editor_gate_publish_anyway()}
                        </Button>
                    )}
                </>
            )}
        >
            <div className="-m-4">
                {blocking.length > 0 && <DefectList entries={blocking} onJump={onJump} tone="blocking" />}
                {warnings.length > 0 && (
                    <>
                        <div className="px-5 py-2 bg-ih-watch-bg text-ih-watch-fg text-[11px] font-bold uppercase tracking-[0.1em] border-y border-ih-border">
                            {m.editor_gate_warnings_banner()}
                        </div>
                        <DefectList entries={warnings} onJump={onJump} tone="warning" />
                    </>
                )}
                {hasSummaryRows && summary && onJumpToSummaryItem && (
                    <SummaryChecklist
                        summary={summary}
                        nc={summaryNc}
                        onJump={onJumpToSummaryItem}
                        sectionTitle={summarySectionTitle}
                        testIdPrefix="publish-gate-summary"
                    />
                )}
                {hasRecallRows && recall && <RecallCheckSection recall={recall} />}
            </div>
        </Modal>
    );
}
