// #479 — the NC summary page mount in <ReportView>.
//
// The page is a separate FIRST page, not a filter view: it mounts after the
// filter chips and before `data-report-body` (so it precedes the TOC, which
// lives inside the body), renders regardless of filter state, and shows only
// in the English half. Raw-source assertions — the same harness as the other
// ReportView behavior specs — so reverting the mount fails a specific check.
import { describe, it, expect } from 'vitest';

async function source(): Promise<string> {
  const mods = await Promise.all([
    import('~/components/portal/sections/ReportView?raw'),
    import('~/components/portal/sections/report/NcSummaryPage?raw'),
  ]);
  return mods.map((m) => (m as unknown as { default: string }).default).join('\n');
}

async function pageSource(): Promise<string> {
  const mod = await import('~/components/portal/sections/report/NcSummaryPage?raw');
  return (mod as unknown as { default: string }).default;
}

describe('ReportView NC summary page mount (#479)', () => {
  it('mounts <NcSummaryPage> after the filter chips and before the report body', async () => {
    const src = await source();
    const mount = src.indexOf('<NcSummaryPage');
    expect(mount).toBeGreaterThan(-1);
    expect(mount).toBeGreaterThan(src.indexOf('<ReportFilterChips'));
    // `<div data-report-body` (the element), not the explanatory comment above
    // it, which also names the boundary.
    expect(mount).toBeLessThan(src.indexOf('<div data-report-body'));
  });

  it('gates the page on the template opt-in alone, English half only', async () => {
    const src = await source();
    expect(src).toContain('data.ncSummary?.enabled && !showingTranslation');
    // No statutory-form proxy on the mount: no NC form exists in the registry,
    // so requiring it would make the page unreachable for NC inspectors.
    expect(src).not.toMatch(/ncSummary\?\.enabled && .*statutory/);
  });

  it('passes the report sections and the company statement, nothing else', async () => {
    const src = await source();
    expect(src).toContain('<NcSummaryPage sections={data.sections} statement={data.ncSummary.statement} />');
  });

  it('the page itself carries no TOC entry and breaks after itself in print', async () => {
    const src = await pageSource();
    expect(src).not.toContain('ReportToc');
    expect(src).toContain('PRINT_PAGE_BREAK_AFTER_CLASS');
  });
});
