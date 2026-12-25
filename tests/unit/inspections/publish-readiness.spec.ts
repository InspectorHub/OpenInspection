import { describe, it, expect } from 'vitest';
import { computePublishReadinessFromState, resolveRequireDefectFields } from '../../../server/services/inspection.service';

// Track H (IA-7) — two-level inheritance: override (NULL = inherit) beats
// the tenant default; both unset → loose.
describe('resolveRequireDefectFields', () => {
    it('override wins over tenant default', () => {
        expect(resolveRequireDefectFields('both', 'none')).toBe('both');
        expect(resolveRequireDefectFields('none', 'both')).toBe('none');
    });
    it('null/undefined override inherits the tenant default', () => {
        expect(resolveRequireDefectFields(null, 'location')).toBe('location');
        expect(resolveRequireDefectFields(undefined, 'trade')).toBe('trade');
    });
    it('both unset → none (loose)', () => {
        expect(resolveRequireDefectFields(null, null)).toBe('none');
        expect(resolveRequireDefectFields(undefined, undefined)).toBe('none');
    });
});

describe('computePublishReadinessFromState', () => {
    const schema = {
        sections: [{
            id: 'sec1', title: 'Roof', items: [{
                id: 'item1', label: 'Roof Covering', type: 'rich',
                tabs: { information: [], limitations: [], defects: [
                    { id: 'rd1', title: 'Missing shingles', category: 'safety', location: '', comment: 'Repair at {{location}} by {{trade}}.', photos: [], default: false },
                ] },
            }],
        }],
    } as any;

    it('returns ready=true when all included defects have location + trade', () => {
        const results = {
            item1: { tabs: { defects: [{
                cannedId: 'rd1', included: true,
                location: 'SE corner', trade: 'licensed-roofer',
            }] } },
        };
        const r = computePublishReadinessFromState(schema, results);
        expect(r.ready).toBe(true);
        expect(r.blockingDefects).toHaveLength(0);
    });

    it('blocks when location is missing on an included defect', () => {
        const results = {
            item1: { tabs: { defects: [{
                cannedId: 'rd1', included: true, trade: 'licensed-roofer',
            }] } },
        };
        const r = computePublishReadinessFromState(schema, results);
        expect(r.ready).toBe(false);
        expect(r.blockingDefects).toHaveLength(1);
        expect(r.blockingDefects[0].missing).toEqual(['location']);
    });

    it('blocks when trade is missing', () => {
        const results = {
            item1: { tabs: { defects: [{
                cannedId: 'rd1', included: true, location: 'SE corner',
            }] } },
        };
        const r = computePublishReadinessFromState(schema, results);
        expect(r.ready).toBe(false);
        expect(r.blockingDefects[0].missing).toEqual(['trade']);
    });

    it('ignores non-included defects', () => {
        const results = {
            item1: { tabs: { defects: [{
                cannedId: 'rd1', included: false,
            }] } },
        };
        const r = computePublishReadinessFromState(schema, results);
        expect(r.ready).toBe(true);
    });

    // Track H (IA-7) — configurable requirement matrix. Token-free comment so
    // only the FIELD policy is exercised (unresolved tokens always block and
    // would mask the requirement behavior).
    describe('requirement matrix (IA-7)', () => {
        const tokenFreeSchema = {
            sections: [{
                id: 'sec1', title: 'Roof', items: [{
                    id: 'item1', label: 'Roof Covering', type: 'rich',
                    tabs: { information: [], limitations: [], defects: [
                        { id: 'rd1', title: 'Missing shingles', category: 'safety', location: '', comment: 'Repair promptly.', photos: [], default: false },
                    ] },
                }],
            }],
        } as any;
        // Included defect with BOTH fields empty.
        const bothMissing = {
            item1: { tabs: { defects: [{ cannedId: 'rd1', included: true }] } },
        };

        it("'none' — gaps warn, never block", () => {
            const r = computePublishReadinessFromState(tokenFreeSchema, bothMissing, 'none');
            expect(r.ready).toBe(true);
            expect(r.blockingDefects).toHaveLength(0);
            expect(r.warningDefects).toHaveLength(1);
            expect(r.warningDefects[0].missing).toEqual(['location', 'trade']);
        });

        it("'location' — missing location blocks; trade-only gap warns", () => {
            const r1 = computePublishReadinessFromState(tokenFreeSchema, bothMissing, 'location');
            expect(r1.ready).toBe(false);
            expect(r1.blockingDefects).toHaveLength(1);

            const tradeOnlyGap = {
                item1: { tabs: { defects: [{ cannedId: 'rd1', included: true, location: 'attic' }] } },
            };
            const r2 = computePublishReadinessFromState(tokenFreeSchema, tradeOnlyGap, 'location');
            expect(r2.ready).toBe(true);
            expect(r2.warningDefects).toHaveLength(1);
            expect(r2.warningDefects[0].missing).toEqual(['trade']);
        });

        it("'trade' — missing trade blocks; location-only gap warns", () => {
            const tradeGap = {
                item1: { tabs: { defects: [{ cannedId: 'rd1', included: true, location: 'attic' }] } },
            };
            const r1 = computePublishReadinessFromState(tokenFreeSchema, tradeGap, 'trade');
            expect(r1.ready).toBe(false);
            expect(r1.blockingDefects[0].missing).toEqual(['trade']);

            const locationGap = {
                item1: { tabs: { defects: [{ cannedId: 'rd1', included: true, trade: 'licensed-roofer' }] } },
            };
            const r2 = computePublishReadinessFromState(tokenFreeSchema, locationGap, 'trade');
            expect(r2.ready).toBe(true);
            expect(r2.warningDefects[0].missing).toEqual(['location']);
        });

        it("'both' (default) — any gap blocks, warnings stay empty", () => {
            const r = computePublishReadinessFromState(tokenFreeSchema, bothMissing);
            expect(r.ready).toBe(false);
            expect(r.blockingDefects).toHaveLength(1);
            expect(r.warningDefects).toHaveLength(0);
        });

        it("unresolved tokens block even under 'none'", () => {
            const r = computePublishReadinessFromState(schema, bothMissing, 'none');
            expect(r.ready).toBe(false);
            expect(r.blockingDefects).toHaveLength(1);
            expect(r.blockingDefects[0].unresolvedTokens).toEqual(['location', 'trade']);
        });

        it('complete defect produces neither blocks nor warnings under any requirement', () => {
            const complete = {
                item1: { tabs: { defects: [{ cannedId: 'rd1', included: true, location: 'attic', trade: 'licensed-roofer' }] } },
            };
            for (const req of ['none', 'location', 'trade', 'both'] as const) {
                const r = computePublishReadinessFromState(tokenFreeSchema, complete, req);
                expect(r.ready).toBe(true);
                expect(r.blockingDefects).toHaveLength(0);
                expect(r.warningDefects).toHaveLength(0);
            }
        });
    });

    it('accepts template default location as a fallback when state.location is empty', () => {
        const schemaWithDefault = {
            sections: [{
                id: 'sec1', title: 'Roof', items: [{
                    id: 'item1', label: 'Roof Covering', type: 'rich',
                    tabs: { information: [], limitations: [], defects: [
                        { id: 'rd1', title: 'X', category: 'safety', location: 'pre-filled', comment: 'X', photos: [], default: false },
                    ] },
                }],
            }],
        } as any;
        const results = {
            item1: { tabs: { defects: [{
                cannedId: 'rd1', included: true, trade: 'licensed-roofer',
            }] } },
        };
        const r = computePublishReadinessFromState(schemaWithDefault, results);
        expect(r.ready).toBe(true);
    });

    // Rating-model scheme v11.6, §4 — the summary check, computed from the
    // same schema + results as the defect gate. One derivation, shared by
    // the editor gate modal and the Hub publish modal.
    describe('summaryCheck', () => {
        const levels = [
            { id: 'sat', label: 'Satisfactory', severity: 'good' },
            { id: 'monitor', label: 'Monitor', severity: 'marginal', pausesAdvance: true },
            { id: 'defect', label: 'Defect', severity: 'significant', isDefect: true },
        ] as const;
        const categories = [
            { id: 'safety', name: 'Safety', drivesSummary: true },
            { id: 'maintenance', name: 'Maintenance', drivesSummary: false },
        ] as const;
        const summaryInput = { levels, categories };

        it('is absent when the caller passes no summary input', () => {
            const r = computePublishReadinessFromState(schema, {});
            expect(r.summaryCheck).toBeUndefined();
        });

        it('lists a defect-rated item with no defect comment as pending', () => {
            const r = computePublishReadinessFromState(schema, { item1: { rating: 'defect' } }, 'both', summaryInput);
            expect(r.summaryCheck?.pendingCount).toBe(1);
            expect(r.summaryCheck?.pending[0]).toMatchObject({ itemId: 'item1', sectionId: 'sec1', kind: 'no-comment' });
            expect(r.summaryCheck?.ignoredCount).toBe(0);
        });

        it('clears a defect-rated item with an included driving defect', () => {
            const results = {
                item1: {
                    rating: 'defect',
                    tabs: { defects: [{ cannedId: 'rd1', included: true, location: 'attic', trade: 'licensed-roofer' }] },
                },
            };
            const r = computePublishReadinessFromState(schema, results, 'both', summaryInput);
            expect(r.summaryCheck?.pendingCount).toBe(0);
            expect(r.summaryCheck?.ignoredCount).toBe(0);
        });

        it('lists a defect-rated item whose only defect does not drive the summary as a category row', () => {
            const results = {
                item1: {
                    rating: 'defect',
                    customComments: { defects: [{ category: 'maintenance', included: true }] },
                },
            };
            const r = computePublishReadinessFromState(schema, results, 'both', summaryInput);
            expect(r.summaryCheck?.pendingCount).toBe(1);
            expect(r.summaryCheck?.pending[0]).toMatchObject({ kind: 'category', categoryName: 'maintenance' });
        });

        it('moves an ignored defect prompt to the ignored list', () => {
            const results = { item1: { rating: 'defect', defectPromptDismissed: true } };
            const r = computePublishReadinessFromState(schema, results, 'both', summaryInput);
            expect(r.summaryCheck?.pendingCount).toBe(0);
            expect(r.summaryCheck?.ignoredCount).toBe(1);
            expect(r.summaryCheck?.ignored[0]).toMatchObject({ kind: 'no-comment' });
        });

        it('lists a monitor-rated item with a monitor ignore as an ignored monitor row', () => {
            const results = { item1: { rating: 'monitor', monitorPauseDismissed: true } };
            const r = computePublishReadinessFromState(schema, results, 'both', summaryInput);
            expect(r.summaryCheck?.pendingCount).toBe(0);
            expect(r.summaryCheck?.ignoredCount).toBe(1);
            expect(r.summaryCheck?.ignored[0]).toMatchObject({ kind: 'monitor' });
        });

        it('treats a keyword-defect orphan value as defect-rated', () => {
            const results = { item1: { rating: 'Poor' } };
            const r = computePublishReadinessFromState(schema, results, 'both', summaryInput);
            expect(r.summaryCheck?.pendingCount).toBe(1);
            expect(r.summaryCheck?.pending[0].kind).toBe('no-comment');
        });
    });

    // The live results map is keyed by composite findingKey
    // (`_default:<section>:<item>`) — the stored inspection_results row is
    // written that way by the results service and the Yjs projection. The
    // readiness function used to look entries up by bare item id, so in the
    // live path the canned-defect gate never blocked and the summary check
    // never saw a rating, while bare-id unit fixtures kept passing. These
    // tests feed the real keying (plus mixed legacy rows) so the wiring
    // cannot regress unnoticed again.
    describe('composite finding keys (live results shape)', () => {
        const levels = [
            { id: 'sat', label: 'Satisfactory', severity: 'good' },
            { id: 'monitor', label: 'Monitor', severity: 'marginal', pausesAdvance: true },
            { id: 'defect', label: 'Defect', severity: 'significant', isDefect: true },
        ] as const;
        const categories = [
            { id: 'safety', name: 'Safety', drivesSummary: true },
            { id: 'maintenance', name: 'Maintenance', drivesSummary: false },
            { id: 'recommendation', name: 'Recommendation', drivesSummary: false },
        ] as const;
        const summaryInput = { levels, categories };
        const key = '_default:sec1:item1';

        it('summary check reads a composite-keyed rating', () => {
            const r = computePublishReadinessFromState(schema, { [key]: { rating: 'defect' } }, 'both', summaryInput);
            expect(r.summaryCheck?.pendingCount).toBe(1);
            expect(r.summaryCheck?.pending[0]).toMatchObject({ itemId: 'item1', sectionId: 'sec1', kind: 'no-comment' });
        });

        it('summary check still reads a bare-id legacy row', () => {
            const r = computePublishReadinessFromState(schema, { item1: { rating: 'defect' } }, 'both', summaryInput);
            expect(r.summaryCheck?.pendingCount).toBe(1);
        });

        it('composite key wins over a stale bare-id entry', () => {
            const results = { [key]: { rating: 'defect' }, item1: { rating: 'sat' } };
            const r = computePublishReadinessFromState(schema, results, 'both', summaryInput);
            expect(r.summaryCheck?.pendingCount).toBe(1);
        });

        it('blocking gate reads composite-keyed defect state', () => {
            const results = { [key]: { tabs: { defects: [{ cannedId: 'rd1', included: true }] } } };
            const r = computePublishReadinessFromState(schema, results);
            expect(r.ready).toBe(false);
            expect(r.blockingDefects).toHaveLength(1);
            expect(r.blockingDefects[0].missing).toEqual(['location', 'trade']);
        });

        it('a custom comment with a driving category clears pending', () => {
            const results = {
                [key]: {
                    rating: 'defect',
                    customComments: { defects: [{ id: 'c1', category: 'safety', included: true }] },
                },
            };
            const r = computePublishReadinessFromState(schema, results, 'both', summaryInput);
            expect(r.summaryCheck?.pendingCount).toBe(0);
            expect(r.summaryCheck?.ignoredCount).toBe(0);
        });

        it('a custom comment with a non-driving category stays pending as a category row', () => {
            const results = {
                [key]: {
                    rating: 'defect',
                    customComments: { defects: [{ id: 'c1', category: 'recommendation', included: true }] },
                },
            };
            const r = computePublishReadinessFromState(schema, results, 'both', summaryInput);
            expect(r.summaryCheck?.pendingCount).toBe(1);
            expect(r.summaryCheck?.pending[0]).toMatchObject({ kind: 'category', categoryName: 'recommendation' });
        });

        it('composite-keyed included driving defect clears pending and does not block', () => {
            const results = {
                [key]: {
                    rating: 'defect',
                    tabs: { defects: [{ cannedId: 'rd1', included: true, location: 'attic', trade: 'licensed-roofer' }] },
                },
            };
            const r = computePublishReadinessFromState(schema, results, 'both', summaryInput);
            expect(r.summaryCheck?.pendingCount).toBe(0);
            expect(r.ready).toBe(true);
            expect(r.blockingDefects).toHaveLength(0);
        });
    });
});

describe('computePublishReadinessFromState — default comment scope', () => {
    const gatedSchema = {
        ratingSystem: { levels: [
            { id: 'S', label: 'Satisfactory', severity: 'good', isDefect: false },
            { id: 'D', label: 'Defect', severity: 'significant', isDefect: true },
        ] },
        sections: [{
            id: 'sec1', title: 'Roof', items: [{
                id: 'item1', label: 'Roof Covering', type: 'rich',
                tabs: { information: [], limitations: [], defects: [
                    { id: 'rd1', title: 'Missing shingles', category: 'safety', location: '', comment: 'Repair promptly.', photos: [], default: true, defaultWhen: 'when-satisfactory' },
                ] },
            }],
        }],
    } as any;

    it('a when-satisfactory default defect does not block an unrated or defect-rated item', () => {
        expect(computePublishReadinessFromState(gatedSchema, {}).ready).toBe(true);
        const defectRated = { '_default:sec1:item1': { rating: 'D' } };
        expect(computePublishReadinessFromState(gatedSchema, defectRated).ready).toBe(true);
    });

    it('the same defect blocks once the item is rated satisfactory', () => {
        const good = { '_default:sec1:item1': { rating: 'S' } };
        const r = computePublishReadinessFromState(gatedSchema, good);
        expect(r.ready).toBe(false);
        expect(r.blockingDefects).toHaveLength(1);
    });
});
