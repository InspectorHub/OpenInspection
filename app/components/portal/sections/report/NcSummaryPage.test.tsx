// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { NcSummaryPage, NC_SUMMARY_DEFAULT_STATEMENT } from './NcSummaryPage';
import type { ReportSection } from './types';

// #479 — the NC summary page (G.S. 143-151.58(a1)): first page of the report,
// built only from included driving defects, with the verbatim statute text
// when the company has not configured its own wording.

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

describe('NcSummaryPage', () => {
  it('renders the heading, citation and the driving defect, grouped by section', () => {
    const { getByTestId, getByText } = render(
      <NcSummaryPage sections={sectionsWith([{}])} statement={null} />,
    );
    expect(getByTestId('nc-summary-page')).toBeTruthy();
    expect(getByText('Summary')).toBeTruthy();
    expect(getByText('North Carolina — G.S. 143-151.58(a1)')).toBeTruthy();
    expect(getByText('Roof covering')).toBeTruthy();
    expect(getByText('Flashing torn')).toBeTruthy();
    expect(getByText('Safety')).toBeTruthy();
    expect(getByText('Roof')).toBeTruthy();
  });

  it('renders the verbatim statute text when no statement is configured', () => {
    const { getByText } = render(
      <NcSummaryPage sections={sectionsWith([{}])} statement={null} />,
    );
    expect(getByText(NC_SUMMARY_DEFAULT_STATEMENT)).toBeTruthy();
    expect(NC_SUMMARY_DEFAULT_STATEMENT).toContain('This summary page is not the entire report.');
    expect(NC_SUMMARY_DEFAULT_STATEMENT).toContain('contact your North Carolina real estate agent or an attorney.');
  });

  it('renders the company statement verbatim when configured', () => {
    const custom = 'Our company summary wording, exactly as written.';
    const { getByText, queryByText } = render(
      <NcSummaryPage sections={sectionsWith([{}])} statement={custom} />,
    );
    expect(getByText(custom)).toBeTruthy();
    expect(queryByText(NC_SUMMARY_DEFAULT_STATEMENT)).toBeNull();
  });

  it('lists only included driving defects', () => {
    const { queryByText } = render(
      <NcSummaryPage
        sections={sectionsWith([
          { effectiveComment: 'Driving defect' },
          { included: false, effectiveComment: 'Excluded defect' },
          { drivesSummary: false, effectiveComment: 'Non-driving defect' },
        ])}
        statement={null}
      />,
    );
    expect(queryByText('Driving defect')).toBeTruthy();
    expect(queryByText('Excluded defect')).toBeNull();
    expect(queryByText('Non-driving defect')).toBeNull();
  });

  it('renders the all-clear line when there are no driving defects', () => {
    const { getByTestId, queryByText } = render(
      <NcSummaryPage sections={sectionsWith([{ included: false, effectiveComment: 'Excluded' }])} statement={null} />,
    );
    expect(getByTestId('nc-summary-page-all-clear')).toBeTruthy();
    expect(queryByText('No defects to list in this summary.')).toBeTruthy();
  });

  it('starts the body on a fresh page in print', () => {
    const { getByTestId } = render(
      <NcSummaryPage sections={sectionsWith([{}])} statement={null} />,
    );
    expect(getByTestId('nc-summary-page').className).toContain('print:break-after-page');
  });
});
