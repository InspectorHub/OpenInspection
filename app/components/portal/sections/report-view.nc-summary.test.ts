// #479 — the NC summary page mount in <ReportView>, and #556 — the generic
// summary page mount alongside it.
//
// The page is a separate FIRST page, not a filter view: it mounts after the
// filter chips and before `data-report-body` (so it precedes the TOC, which
// lives inside the body), renders regardless of filter state, and shows only
// in the English half for the NC variant. The generic variant renders in
// both halves — it carries no legal text. Raw-source assertions — the same
// harness as the other ReportView behavior specs — so reverting the mount
// fails a specific check.
import { describe, it, expect } from 'vitest';

async function source(): Promise<string> {
  const mods = await Promise.all([
    import('~/components/portal/sections/ReportView?raw'),
    import('~/components/portal/sections/report/SummaryPage?raw'),
  ]);
  return mods.map((m) => (m as unknown as { default: string }).default).join('\n');
}

async function pageSource(): Promise<string> {
  const mod = await import('~/components/portal/sections/report/SummaryPage?raw');
  return (mod as unknown as { default: string }).default;
}

describe('ReportView summary page mount (#479 NC, #556 generic)', () => {
  it('mounts the NC variant after the filter chips and before the report body', async () => {
    const src = await source();
    const mount = src.indexOf('<SummaryPage sections={data.sections} variant="nc"');
    expect(mount).toBeGreaterThan(-1);
    expect(mount).toBeGreaterThan(src.indexOf('<ReportFilterChips'));
    // `<div data-report-body` (the element), not the explanatory comment above
    // it, which also names the boundary.
    expect(mount).toBeLessThan(src.indexOf('<div data-report-body'));
  });

  it('gates the NC variant on the template opt-in alone, English half only', async () => {
    const src = await source();
    expect(src).toContain('data.ncSummary?.enabled && !showingTranslation');
    // No statutory-form proxy on the mount: no NC form exists in the registry,
    // so requiring it would make the page unreachable for NC inspectors.
    expect(src).not.toMatch(/ncSummary\?\.enabled && .*statutory/);
  });

  it('passes the report sections and the company statement to the NC variant, nothing else', async () => {
    const src = await source();
    expect(src).toContain('<SummaryPage sections={data.sections} variant="nc" statement={data.ncSummary.statement} />');
  });

  it('mounts the generic variant after the filter chips and before the report body', async () => {
    const src = await source();
    const mount = src.indexOf('<SummaryPage sections={data.sections} variant="generic"');
    expect(mount).toBeGreaterThan(-1);
    expect(mount).toBeGreaterThan(src.indexOf('<ReportFilterChips'));
    expect(mount).toBeLessThan(src.indexOf('<div data-report-body'));
  });

  it('gates the generic variant on its own opt-in, in both halves, and NC wins when both are on', async () => {
    const src = await source();
    expect(src).toContain('!data.ncSummary?.enabled && data.summaryPage?.enabled');
    // The generic mount carries no `!showingTranslation`: it has no legal
    // text, so the courtesy-translation half renders it too.
    const genericMount = src.slice(src.indexOf('<SummaryPage sections={data.sections} variant="generic"'));
    expect(genericMount.slice(0, 200)).not.toContain('showingTranslation');
    // NC takes precedence: the generic mount is suppressed while ncSummary
    // is enabled, even in the translation half where the NC page is hidden.
    expect(src).not.toMatch(/summaryPage\?\.enabled && !showingTranslation/);
  });

  it('the page itself carries no TOC entry and breaks after itself in print', async () => {
    const src = await pageSource();
    expect(src).not.toContain('ReportToc');
    expect(src).toContain('PRINT_PAGE_BREAK_AFTER_CLASS');
  });

  it('the page is one component with two variants, and the citation and statement render only for the NC variant', async () => {
    const src = await pageSource();
    expect(src).toContain('SummaryPageVariant = "nc" | "generic"');
    // Citation + statement live inside the NC-only branch; the component
    // test proves the generic variant renders neither.
    expect(src).toContain('{isNc && (');
    expect(src.indexOf('report_view_nc_citation')).toBeGreaterThan(src.indexOf('{isNc && ('));
  });
});
