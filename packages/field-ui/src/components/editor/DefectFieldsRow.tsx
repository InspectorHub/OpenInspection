import { useMemo, useState } from 'react';
import {
    DEFECT_TRADE_OPTIONS, DEFECT_DEADLINE_OPTIONS, DEFECT_TIMEFRAME_OPTIONS,
    type DefectTrade, type DefectDeadline, type DefectTimeframe,
} from '../../shared/defect-fields';
import { BUILT_IN_DEFECT_CATEGORIES } from '../../shared/custom-defects';
import { Pill } from '@core/shared-ui';
import { m } from '../../i18n';

export interface DefectFieldsValue {
    location?: string | null;
    trade?: DefectTrade | null;
    deadline?: DefectDeadline | null;
    timeframe?: DefectTimeframe | null;
    /** #488 — per-defect category override: the template's category until
     *  the inspector picks another one at capture. Null = follow the template. */
    category?: string | null;
}

export interface DefectFieldsRowProps {
    cannedId: string;
    value: DefectFieldsValue;
    /** Prior location strings used in this inspection — drives autocomplete via <datalist>. */
    locationSuggestions: string[];
    onChange: (cannedId: string, patch: Partial<DefectFieldsValue>) => void;
    /** Marks the location input as visually required when the publish gate flagged it. */
    locationRequired?: boolean;
    /** Marks the trade select as visually required when the publish gate flagged it. */
    tradeRequired?: boolean;
    /** Tenant's configured defect categories (id + name), offered alongside
     *  the three built-ins — the same list the custom-defect form offers. */
    categories?: Array<{ id: string; name: string; drivesSummary?: boolean }>;
    /** The template entry's category: the chip the row falls back to. */
    defaultCategory?: string;
}

/** Mirrors CustomDefectForm's rule: a listed row drives unless it says otherwise; an unlisted value drives only when it is Safety. */
function optionDrivesSummary(value: string, categories: DefectFieldsRowProps['categories']): boolean {
    const row = (categories ?? []).find(
        (c) => c.id === value || c.name.trim().toLowerCase() === value.trim().toLowerCase(),
    );
    if (row) return row.drivesSummary ?? true;
    return value === 'safety';
}

const DATALIST_ID = 'defect-location-suggestions';

export function DefectFieldsRow({
    cannedId, value, locationSuggestions, onChange, locationRequired, tradeRequired,
    categories, defaultCategory,
}: DefectFieldsRowProps) {
    const dedupedSuggestions = useMemo(
        () => Array.from(new Set(locationSuggestions.filter(s => s.length > 0))),
        [locationSuggestions],
    );
    // #488 — the category picker: the three built-ins (localised titles) plus
    // the tenant's configured categories, minus the built-ins by name so
    // nothing shows up twice. The effective category is the override when
    // one is set, else the template's; tapping the effective chip clears
    // the override back to the template.
    const categoryOptions = useMemo(() => ([
        { value: 'safety', title: m.editor_customdefect_category_safety() },
        { value: 'recommendation', title: m.editor_customdefect_category_recommendation() },
        { value: 'maintenance', title: m.editor_customdefect_category_maintenance() },
        ...(categories ?? [])
            .filter((c) => !BUILT_IN_DEFECT_CATEGORIES.includes(c.name.trim().toLowerCase() as (typeof BUILT_IN_DEFECT_CATEGORIES)[number]))
            .map((c) => ({ value: c.id, title: c.name })),
    ]), [categories]);
    const effectiveCategory = value.category ?? defaultCategory ?? null;
    const defaultTitle = categoryOptions.find((o) => o.value === defaultCategory)?.title ?? defaultCategory ?? null;
    // #486 — Deadline/Timeframe hide behind an "Add timing" disclosure:
    // they are not part of how most inspectors report, and on a phone they
    // are two extra selects per defect. Open by default when values exist,
    // so a set timing never hides.
    const [timingOpen, setTimingOpen] = useState(() => Boolean(value.deadline || value.timeframe));
    // #486 — one-tap location: the prior locations in this inspection as
    // chips (at most six), so a repeat location is one tap, not typing.
    const locationChips = useMemo(() => dedupedSuggestions.slice(0, 6), [dedupedSuggestions]);

    return (
        <div className="mt-2 grid grid-cols-12 gap-2 text-[11px]" data-defect-id={cannedId}>
            {/* #488 — per-defect category, picked at capture. */}
            <div className="col-span-12">
                <span className="block font-bold uppercase tracking-[0.1em] text-ih-fg-4 mb-0.5">
                    {m.editor_defect_category_label()}
                    {value.category && defaultTitle && (
                        <span className="normal-case font-normal tracking-normal"> · {m.editor_defect_category_template({ category: defaultTitle })}</span>
                    )}
                </span>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label={m.editor_defect_category_label()}>
                    {categoryOptions.map((o) => {
                        const selected = effectiveCategory === o.value;
                        const drives = optionDrivesSummary(o.value, categories);
                        return (
                            <button
                                key={o.value}
                                type="button"
                                aria-pressed={selected}
                                onClick={() => onChange(cannedId, { category: selected ? null : o.value })}
                                className={`min-h-11 px-3 rounded-full border text-[12px] font-bold flex items-center gap-1.5 touch-manipulation ${selected
                                    ? 'bg-ih-primary-tint border-ih-primary text-ih-primary-text'
                                    : 'border-ih-border-strong bg-ih-bg-card text-ih-fg-2'}`}
                            >
                                {o.title}
                                {drives && <Pill tone="neutral">{m.editor_customdefect_category_in_summary()}</Pill>}
                            </button>
                        );
                    })}
                </div>
            </div>
            {/* Location text */}
            <div className="col-span-12 md:col-span-5">
                <label className="block font-bold uppercase tracking-[0.1em] text-ih-fg-4 mb-0.5">
                    {m.editor_defect_location_label()} {locationRequired && <span className="text-ih-bad-fg">*</span>}
                </label>
                <input
                    type="text"
                    list={DATALIST_ID}
                    value={value.location ?? ''}
                    onChange={e => onChange(cannedId, { location: e.target.value || null })}
                    placeholder={m.editor_defect_location_placeholder()}
                    className={`w-full px-2 h-11 rounded border bg-ih-bg-app text-ih-fg-1 ${
                        locationRequired && !value.location ? 'border-ih-bad' : 'border-ih-border'
                    }`}
                />
                <datalist id={DATALIST_ID}>
                    {dedupedSuggestions.map(s => <option key={s} value={s} />)}
                </datalist>
                {locationChips.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-1.5">
                        {locationChips.map((s) => (
                            <button
                                key={s}
                                type="button"
                                onClick={() => onChange(cannedId, { location: s })}
                                className={`min-h-11 px-3 rounded-full border text-[12px] font-bold touch-manipulation ${value.location === s
                                    ? 'bg-ih-primary-tint border-ih-primary text-ih-primary-text'
                                    : 'border-ih-border-strong bg-ih-bg-card text-ih-fg-2'}`}
                            >
                                {s}
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {/* Trade select */}
            <div className="col-span-12 md:col-span-3">
                <label className="block font-bold uppercase tracking-[0.1em] text-ih-fg-4 mb-0.5">
                    {m.editor_defect_trade_label()} {tradeRequired && <span className="text-ih-bad-fg">*</span>}
                </label>
                <select
                    value={value.trade ?? ''}
                    onChange={e => onChange(cannedId, { trade: (e.target.value || null) as DefectTrade | null })}
                    className={`w-full px-2 h-11 rounded border bg-ih-bg-app text-ih-fg-1 ${
                        tradeRequired && !value.trade ? 'border-ih-bad' : 'border-ih-border'
                    }`}
                >
                    <option value="">{m.editor_defect_trade_select_placeholder()}</option>
                    {DEFECT_TRADE_OPTIONS.map(o => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                </select>
            </div>

            {/* #486 — timing hides behind a disclosure; the two selects
                only show once the inspector asks for them (or set them). */}
            <div className="col-span-12">
                <button
                    type="button"
                    aria-expanded={timingOpen}
                    onClick={() => setTimingOpen((o) => !o)}
                    className="min-h-11 px-2 text-[12px] font-bold text-ih-fg-2 touch-manipulation"
                >
                    {timingOpen ? m.editor_defect_timing_hide() : m.editor_defect_timing_add()}
                </button>
                {timingOpen && (
                    <div className="grid grid-cols-12 gap-2">
                        {/* Deadline select */}
                        <div className="col-span-6 md:col-span-2">
                            <label className="block font-bold uppercase tracking-[0.1em] text-ih-fg-4 mb-0.5">{m.editor_defect_deadline_label()}</label>
                            <select
                                value={value.deadline ?? ''}
                                onChange={e => onChange(cannedId, { deadline: (e.target.value || null) as DefectDeadline | null })}
                                className="w-full px-2 h-11 rounded border border-ih-border bg-ih-bg-app text-ih-fg-1"
                            >
                                <option value="">—</option>
                                {DEFECT_DEADLINE_OPTIONS.map(o => (
                                    <option key={o.value} value={o.value}>{o.label}</option>
                                ))}
                            </select>
                        </div>

                        {/* Timeframe select */}
                        <div className="col-span-6 md:col-span-2">
                            <label className="block font-bold uppercase tracking-[0.1em] text-ih-fg-4 mb-0.5">{m.editor_defect_timeframe_label()}</label>
                            <select
                                value={value.timeframe ?? ''}
                                onChange={e => onChange(cannedId, { timeframe: (e.target.value || null) as DefectTimeframe | null })}
                                className="w-full px-2 h-11 rounded border border-ih-border bg-ih-bg-app text-ih-fg-1"
                            >
                                <option value="">—</option>
                                {DEFECT_TIMEFRAME_OPTIONS.map(o => (
                                    <option key={o.value} value={o.value}>{o.label}</option>
                                ))}
                            </select>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
