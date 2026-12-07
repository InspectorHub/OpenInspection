// @vitest-environment happy-dom
/**
 * #488 — per-defect category picker at capture: the row offers the three
 * built-ins plus the tenant's configured categories; tapping one stores
 * the override, tapping the effective chip again clears it back to the
 * template's category.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { DefectFieldsRow } from './DefectFieldsRow';
import { m } from '../../i18n';

const CUSTOM_CATEGORIES = [
  { id: 'cat-structural', name: 'Structural', drivesSummary: true },
  { id: 'cat-cosmetic', name: 'Cosmetic', drivesSummary: false },
];

function renderRow(over: Partial<React.ComponentProps<typeof DefectFieldsRow>> = {}) {
  const onChange = vi.fn();
  const utils = render(
    <DefectFieldsRow
      cannedId="d1"
      value={{ location: null, trade: null, deadline: null, timeframe: null }}
      locationSuggestions={[]}
      onChange={onChange}
      categories={CUSTOM_CATEGORIES}
      defaultCategory="recommendation"
      {...over}
    />,
  );
  return { ...utils, onChange };
}

describe('DefectFieldsRow category picker (#488)', () => {
  it('offers the built-ins plus the tenant categories, with the template default effective', () => {
    const { unmount } = renderRow();
    try {
      expect(screen.getByRole('button', { name: /Safety/ })).toBeTruthy();
      expect(screen.getByRole('button', { name: /Recommendation/ })).toBeTruthy();
      expect(screen.getByRole('button', { name: /Maintenance/ })).toBeTruthy();
      expect(screen.getByRole('button', { name: /Structural/ })).toBeTruthy();
      expect(screen.getByRole('button', { name: /Cosmetic/ })).toBeTruthy();
      const rec = screen.getByRole('button', { name: /Recommendation/ });
      expect(rec.getAttribute('aria-pressed')).toBe('true');
      // No override yet, so the template is the effective category and
      // needs no "Template:" hint — that hint only names the fallback
      // once an override is set.
      expect(screen.queryByText(m.editor_defect_category_template({ category: 'Recommendation' }))).toBeNull();
    } finally {
      unmount();
      cleanup();
    }
  });

  it('tapping a chip stores the override; tapping the effective chip clears it', () => {
    const { onChange, unmount } = renderRow();
    try {
      fireEvent.click(screen.getByRole('button', { name: /Safety/ }));
      expect(onChange).toHaveBeenCalledWith('d1', { category: 'safety' });
      fireEvent.click(screen.getByRole('button', { name: /Recommendation/ }));
      expect(onChange).toHaveBeenCalledWith('d1', { category: null });
    } finally {
      unmount();
      cleanup();
    }
  });

  it('an override is the effective chip and the template is named', () => {
    const { unmount } = renderRow({ value: { location: null, category: 'safety' } });
    try {
      expect(screen.getByRole('button', { name: /Safety/ }).getAttribute('aria-pressed')).toBe('true');
      expect(screen.getByRole('button', { name: /Recommendation/ }).getAttribute('aria-pressed')).toBe('false');
      // The hint names the template fallback the override replaces.
      expect(screen.getByText(/Template: Recommendation/)).toBeTruthy();
    } finally {
      unmount();
      cleanup();
    }
  });

  it('a driving category carries the In summary badge', () => {
    const { unmount } = renderRow();
    try {
      const safety = screen.getByRole('button', { name: /Safety/ });
      expect(safety.textContent).toContain(m.editor_customdefect_category_in_summary());
      const maintenance = screen.getByRole('button', { name: /Maintenance/ });
      expect(maintenance.textContent).not.toContain(m.editor_customdefect_category_in_summary());
    } finally {
      unmount();
      cleanup();
    }
  });
});

describe('DefectFieldsRow timing disclosure + location chips (#486)', () => {
  it('Deadline/Timeframe hide behind Add timing, and open when values are set', () => {
    const { unmount } = renderRow();
    try {
      expect(screen.queryByText(m.editor_defect_deadline_label())).toBeNull();
      expect(screen.queryByText(m.editor_defect_timeframe_label())).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: m.editor_defect_timing_add() }));
      expect(screen.getByText(m.editor_defect_deadline_label())).toBeTruthy();
      expect(screen.getByText(m.editor_defect_timeframe_label())).toBeTruthy();
      expect(screen.getByRole('button', { name: m.editor_defect_timing_hide() })).toBeTruthy();
    } finally {
      unmount();
      cleanup();
    }
    const second = renderRow({ value: { location: null, deadline: 'immediate', timeframe: null } });
    try {
      expect(screen.getByText(m.editor_defect_deadline_label())).toBeTruthy();
    } finally {
      second.unmount();
      cleanup();
    }
  });

  it('a location chip fills the location in one tap', () => {
    const { onChange, unmount } = renderRow({ locationSuggestions: ['Attic', 'Crawlspace', 'Front'] });
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Attic' }));
      expect(onChange).toHaveBeenCalledWith('d1', { location: 'Attic' });
      // At most six chips: the seventh suggestion never renders.
      const many = renderRow({ locationSuggestions: ['A', 'B', 'C', 'D', 'E', 'F', 'G'] });
      try {
        expect(screen.queryByRole('button', { name: 'G' })).toBeNull();
        expect(screen.getByRole('button', { name: 'F' })).toBeTruthy();
      } finally {
        many.unmount();
        cleanup();
      }
    } finally {
      unmount();
      cleanup();
    }
  });
});
