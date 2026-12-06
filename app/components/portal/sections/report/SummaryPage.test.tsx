// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { SummaryPage } from './SummaryPage';
import { NcSummaryPage, NC_SUMMARY_DEFAULT_STATEMENT } from './NcSummaryPage';
import type { ReportSection } from './types';

// #556 — the generic summary page: the same first page as the NC page
// (#479) — same driving-defect list, same all-clear state — but no citation
// and no statement. The NC variant is unchanged; the wrapper still renders
// it, and the constant is still the verbatim statute text.

function sectionsWith(defects: Array<Record<string, unknown>>): ReportSection[] {
  return [
    {
      id: 's1',
      title: 'Roof',
      defectCount: 1,
      items: [
        {
          id: 'roof-covering',
          label: 'Roof covering',
          rating: 'Defect',
          ratingColor: '#ef4444',
          ratingLabel: 'Defect',
          severityBucket: 'defect',
          notes: null,
          photos: [],
          resolvedTabs: {
            defects: defects.map((d, i) => ({
              id: `d${i + 1}`,
              title: 'Damaged shingles',
              included: true,
              effectiveComment: 'Flashing torn',
              effectiveCategory: 'Safety',
              ...d,
            })),
          },
        },
      ],
    },
  ] as ReportSection[];
}

describe('SummaryPage generic variant', () => {
  it('renders the heading and the driving defect, grouped by section', () => {
    const { getByTestId, getByText } = render(
      <SummaryPage sections={sectionsWith([{}])} variant="generic" />,
    );
    expect(getByTestId('summary-page')).toBeTruthy();
    expect(getByText('Summary')).toBeTruthy();
    expect(getByText('Roof covering')).toBeTruthy();
    expect(getByText('Flashing torn')).toBeTruthy();
    expect(getByText('Safety')).toBeTruthy();
    expect(getByText('Roof')).toBeTruthy();
  });

  it('carries no citation and no statement', () => {
    const { queryByText } = render(
      <SummaryPage sections={sectionsWith([{}])} variant="generic" />,
    );
    expect(queryByText('North Carolina — G.S. 143-151.58(a1)')).toBeNull();
    expect(queryByText(NC_SUMMARY_DEFAULT_STATEMENT)).toBeNull();
    expect(queryByText('This summary page is not the entire report.', { exact: false })).toBeNull();
  });

  it('lists only included driving defects', () => {
    const { queryByText } = render(
      <SummaryPage
        sections={sectionsWith([
          { effectiveComment: 'Driving defect' },
          { included: false, effectiveComment: 'Excluded defect' },
          { drivesSummary: false, effectiveComment: 'Non-driving defect' },
        ])}
        variant="generic"
      />,
    );
    expect(queryByText('Driving defect')).toBeTruthy();
    expect(queryByText('Excluded defect')).toBeNull();
    expect(queryByText('Non-driving defect')).toBeNull();
  });

  it('renders the all-clear line when there are no driving defects', () => {
    const { getByTestId, queryByText } = render(
      <SummaryPage sections={sectionsWith([{ included: false, effectiveComment: 'Excluded' }])} variant="generic" />,
    );
    expect(getByTestId('summary-page-all-clear')).toBeTruthy();
    expect(queryByText('No defects to list in this summary.')).toBeTruthy();
  });

  it('starts the body on a fresh page in print', () => {
    const { getByTestId } = render(
      <SummaryPage sections={sectionsWith([{}])} variant="generic" />,
    );
    expect(getByTestId('summary-page').className).toContain('print:break-after-page');
  });
});

describe('SummaryPage NC variant via the NcSummaryPage wrapper', () => {
  it('is unchanged: citation, verbatim statement and the same defect list', () => {
    const { getByTestId, getByText } = render(
      <NcSummaryPage sections={sectionsWith([{}])} statement={null} />,
    );
    expect(getByTestId('nc-summary-page')).toBeTruthy();
    expect(getByText('Summary')).toBeTruthy();
    expect(getByText('North Carolina — G.S. 143-151.58(a1)')).toBeTruthy();
    expect(getByText(NC_SUMMARY_DEFAULT_STATEMENT)).toBeTruthy();
    expect(getByText('Flashing torn')).toBeTruthy();
  });
});
