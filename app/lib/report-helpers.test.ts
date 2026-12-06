import { describe, it, expect } from 'vitest';
import { formatEpochMs, formatUnixSeconds, itemDrivesSummary, ncSummaryDefects } from './report-helpers';

// IA-66 — "Defects Only" filter + "Add to repair request" checkbox must agree,
// and both must honour the tenant's per-category drivesSummary switch (not a
// severityBucket regex that never matched custom categories).
describe('itemDrivesSummary', () => {
  const item = (defects: Array<{ drivesSummary?: boolean }>) =>
    ({ severityBucket: 'defect', resolvedTabs: { defects } }) as never;

  it('is true when any included defect drives the summary', () => {
    expect(itemDrivesSummary(item([{ drivesSummary: true }]))).toBe(true);
    expect(itemDrivesSummary(item([{ drivesSummary: false }, { drivesSummary: true }]))).toBe(true);
  });
  it('treats an unset drivesSummary as true (server default)', () => {
    expect(itemDrivesSummary(item([{}]))).toBe(true);
  });
  it('is false when every defect category is switched off', () => {
    expect(itemDrivesSummary(item([{ drivesSummary: false }]))).toBe(false);
  });
  it('is false for an item with no defects', () => {
    expect(itemDrivesSummary(item([]))).toBe(false);
    expect(itemDrivesSummary({ severityBucket: 'satisfactory' } as never)).toBe(false);
  });
});

describe('report-helpers timezone', () => {
  it('formatEpochMs renders in the supplied tenant tz', () => {
    // 2026-01-01T04:00:00Z is still Dec 31 in New York (EST -05:00)
    expect(formatEpochMs(Date.parse('2026-01-01T04:00:00Z'), 'America/New_York')).toContain('Dec 31');
    expect(formatEpochMs(Date.parse('2026-01-01T04:00:00Z'), 'UTC')).toContain('Jan 1');
  });
  it('formatEpochMs defaults to UTC when no tz given', () => {
    expect(formatEpochMs(Date.parse('2026-01-01T04:00:00Z'))).toContain('Jan 1');
  });
  it('formatUnixSeconds honors the tenant tz (no longer hardcoded UTC)', () => {
    const sec = Date.parse('2026-01-01T04:00:00Z') / 1000;
    expect(formatUnixSeconds(sec, 'America/New_York')).toContain('Dec 31');
    expect(formatUnixSeconds(sec, 'UTC')).toContain('Jan 1');
  });
  it('returns empty string on null/invalid', () => {
    expect(formatEpochMs(null)).toBe('');
    expect(formatEpochMs(undefined)).toBe('');
  });
});

// #479 — the NC summary page lists included defects whose category drives
// the summary, in report order. Excluded defects, non-driving categories and
// comment-less entries never reach the page.
describe('ncSummaryDefects', () => {
  const sections = (defects: Array<Record<string, unknown>>) => [
    {
      id: 's1',
      title: 'Roof',
      items: [
        {
          id: 'roof-covering',
          label: 'Roof covering',
          resolvedTabs: { defects },
        },
      ],
    },
  ];

  it('lists an included driving defect with item label, comment and category', () => {
    const out = ncSummaryDefects(sections([
      { included: true, drivesSummary: true, effectiveComment: 'Flashing torn', effectiveCategory: 'Safety', categoryColor: '#ef4444' },
    ]));
    expect(out).toEqual([
      { sectionId: 's1', sectionTitle: 'Roof', itemId: 'roof-covering', itemLabel: 'Roof covering', comment: 'Flashing torn', category: 'Safety', categoryColor: '#ef4444' },
    ]);
  });

  it('drops an excluded defect', () => {
    const out = ncSummaryDefects(sections([
      { included: false, drivesSummary: true, effectiveComment: 'Flashing torn', effectiveCategory: 'Safety' },
    ]));
    expect(out).toEqual([]);
  });

  it('drops a defect whose category does not drive the summary', () => {
    const out = ncSummaryDefects(sections([
      { included: true, drivesSummary: false, effectiveComment: 'Cosmetic scuff', effectiveCategory: 'Cosmetic' },
    ]));
    expect(out).toEqual([]);
  });

  it('treats an unknown category as driving (server default)', () => {
    const out = ncSummaryDefects(sections([
      { included: true, effectiveComment: 'Flashing torn', effectiveCategory: 'Custom category' },
    ]));
    expect(out).toHaveLength(1);
    expect(out[0].comment).toBe('Flashing torn');
  });

  it('drops a defect with no comment text (nothing to describe)', () => {
    const out = ncSummaryDefects(sections([
      { included: true, drivesSummary: true, effectiveComment: '   ', effectiveCategory: 'Safety' },
      { included: true, drivesSummary: true, effectiveCategory: 'Safety' },
    ]));
    expect(out).toEqual([]);
  });

  it('keeps report order across sections and items', () => {
    const out = ncSummaryDefects([
      { id: 's1', title: 'Roof', items: [{ id: 'i1', label: 'Covering', resolvedTabs: { defects: [{ included: true, drivesSummary: true, effectiveComment: 'First' }] } }] },
      { id: 's2', title: 'Plumbing', items: [{ id: 'i2', label: 'Water heater', resolvedTabs: { defects: [{ included: true, drivesSummary: true, effectiveComment: 'Second' }] } }] },
    ]);
    expect(out.map((d) => d.comment)).toEqual(['First', 'Second']);
    expect(out[1].sectionTitle).toBe('Plumbing');
  });
});
