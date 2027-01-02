import type { ItemChoice } from "./template-schema";
import type { SummaryCheckResult } from "./summary-check";

export interface PublishBlockingDefect {
    sectionId:    string;
    sectionTitle: string;
    itemId:       string;
    itemLabel:    string;
    cannedId:     string;
    cannedTitle:  string;
    missing:      Array<'location' | 'trade'>;
    unresolvedTokens: string[];
}

export interface PublishReadiness {
    ready: boolean;
    blockingDefects: PublishBlockingDefect[];
    /** Track H (IA-7) — gaps below the tenant's required threshold: shown as
     *  yellow warnings, never block. Optional so stale server responses
     *  (pre-split) still type-check. */
    warningDefects?: PublishBlockingDefect[];
    /** Rating-model scheme v11.6, §4 — the summary check, computed by the
     *  readiness endpoint from the same schema + results the defect gate
     *  reads: defect-rated items with no included driving defect comment
     *  (pending) and ignored ones. Optional so stale server responses
     *  (pre-summary-check) still type-check; absent means "not computed",
     *  never "clean". */
    summaryCheck?: SummaryCheckResult;
    /** Equipment recall-check readiness: recorded equipment (brand+model)
     *  never checked, or changed since its last check, plus serials recorded
     *  on more than one item. A non-blocking publish prompt, like the
     *  summary check. Optional: absent means the host did not compute it,
     *  never that everything was checked. */
    recallCheck?: {
        equipmentCount: number;
        checkedCount: number;
        unchecked: Array<{
            unitId?: string;
            unitLabel?: string;
            sectionId: string;
            itemId: string;
            group?: string;
            itemLabel: string;
            brand: string;
            model: string;
            reason: 'never_checked' | 'input_changed';
            lastCheck?: { checkedAt: string };
        }>;
        duplicateSerials: Array<{
            serial: string;
            sameEquipment: boolean;
            items: Array<{ unitId?: string; unitLabel?: string; sectionId: string; itemId: string; group?: string; itemLabel: string }>;
        }>;
    };
}

export interface ItemAttribute {
    id: string;
    name: string;
    type: 'boolean' | 'text' | 'number' | 'select' | 'multi_select' | 'date';
    /** Bare string = value and label are the same word. The pair carries the
     *  wording an authority's form prints beside a box whose stored token is
     *  not readable prose. Read them with `choiceValue` / `choiceLabel` from
     *  `server/lib/template-choices` — the VALUE is what gets stored. */
    choices?: ItemChoice[];
    unit?: string;
    required?: boolean;
}
