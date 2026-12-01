// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import React from 'react';
import { BatchActionBar } from './BatchActionBar';

/**
 * BatchActionBar — verifies the consolidated batch-mode control bar renders
 * all expected controls (count, Select all, Clear, rating buttons, Exit)
 * without needing a full DOM or browser environment.
 */

function render(props: Parameters<typeof BatchActionBar>[0]): string {
  return renderToStaticMarkup(React.createElement(BatchActionBar, props));
}

const baseProps = {
  count: 3,
  ratingLevels: [{ id: 'level-a' }, { id: 'level-b' }],
  getRatingColor: (id: string) => (id === 'level-a' ? '#e74c3c' : '#f39c12'),
  onSelectAll: vi.fn(),
  onClear: vi.fn(),
  onSetRating: vi.fn(),
  onExit: vi.fn(),
};

describe('BatchActionBar', () => {
  it('shows the selected count', () => {
    const html = render(baseProps);
    expect(html).toContain('3 selected');
  });

  it('includes a data-testid for the count', () => {
    const html = render(baseProps);
    expect(html).toContain('data-testid="batch-count"');
  });

  it('renders a Select all control', () => {
    const html = render(baseProps);
    expect(html.toLowerCase()).toContain('select all');
  });

  it('renders a Clear control', () => {
    const html = render(baseProps);
    expect(html.toLowerCase()).toContain('clear');
  });

  it('renders an Exit control', () => {
    const html = render(baseProps);
    // The exit/cancel button should be present
    expect(html.toLowerCase()).toMatch(/exit|cancel/);
  });

  it('renders one rating button per level', () => {
    const html = render(baseProps);
    // Two rating levels → two radiogroup tiles (RatingSegment renders
    // role="radio" per option; the former data-rating-id attribute was an
    // implementation detail of the pre-migration hand-rolled tiles).
    const matches = [...html.matchAll(/role="radio"/g)];
    expect(matches).toHaveLength(2);
  });

  it('applies the dynamic rating color via inline style', () => {
    const html = render(baseProps);
    expect(html).toContain('#e74c3c');
    expect(html).toContain('#f39c12');
  });
});

/**
 * Rating-model scheme v11.6, §2 — the batch buttons show only the shared
 * levels, each in its most severe tone, and a level that counts as defect
 * for any selected item confirms first.
 */
import { render as rtlRender, fireEvent, screen, cleanup } from '@testing-library/react';
import { m } from '../../i18n';

afterEach(cleanup);

function interactiveProps(over: Partial<Parameters<typeof BatchActionBar>[0]> = {}) {
  return {
    count: 3,
    ratingLevels: [
      { id: 'ok', label: 'Satisfactory', severity: 'good', defectCount: 0 },
      { id: 'def', label: 'Defect', severity: 'significant', isDefect: true, defectCount: 2 },
    ],
    getRatingColor: () => '',
    onSelectAll: vi.fn(),
    onClear: vi.fn(),
    onSetRating: vi.fn(),
    onExit: vi.fn(),
    ...over,
  };
}

describe('BatchActionBar defect confirm and intersection', () => {
  it('a defect-counted level confirms with the per-item count, not the selected total', () => {
    const props = interactiveProps();
    rtlRender(React.createElement(BatchActionBar, props));
    fireEvent.click(screen.getByRole('radio', { name: '2' }));
    expect(screen.getByText(m.editor_batch_defect_confirm_title())).toBeTruthy();
    expect(screen.getByText(m.editor_batch_defect_confirm_message({ defectCount: 2, selected: 3 }))).toBeTruthy();
    expect(props.onSetRating).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: m.editor_batch_defect_confirm_apply() }));
    expect(props.onSetRating).toHaveBeenCalledWith('def');
  });

  it('cancelling the confirm applies nothing', () => {
    const props = interactiveProps();
    rtlRender(React.createElement(BatchActionBar, props));
    fireEvent.click(screen.getByRole('radio', { name: '2' }));
    fireEvent.click(screen.getByRole('button', { name: m.common_cancel() }));
    expect(props.onSetRating).not.toHaveBeenCalled();
  });

  it('a non-defect level applies with no confirm', () => {
    const props = interactiveProps();
    rtlRender(React.createElement(BatchActionBar, props));
    fireEvent.click(screen.getByRole('radio', { name: '1' }));
    expect(screen.queryByText(m.editor_batch_defect_confirm_title())).toBeNull();
    expect(props.onSetRating).toHaveBeenCalledWith('ok');
  });

  it('a custom defect word renders in the bad tone when it has no data colour', () => {
    const html = render(interactiveProps());
    expect(html).toContain('bg-ih-bad-bg');
  });

  it('CONTROL - a level with a data colour keeps the inline style, not the tone', () => {
    const html = render(interactiveProps({ getRatingColor: (id: string) => (id === 'def' ? '#e74c3c' : '') }));
    expect(html).toContain('#e74c3c');
  });

  it('an empty intersection disables the tiles and states the reason', () => {
    const props = interactiveProps({ ratingLevels: [], emptyReason: m.editor_batch_no_shared() });
    rtlRender(React.createElement(BatchActionBar, props));
    expect(screen.getByTestId('batch-empty-reason')).toBeTruthy();
    expect(screen.getByTestId('batch-empty-reason').textContent).toBe(m.editor_batch_no_shared());
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
  });

  it('levels passed with an empty reason render inert, not clickable', () => {
    const props = interactiveProps({ emptyReason: m.editor_batch_no_shared() });
    rtlRender(React.createElement(BatchActionBar, props));
    const tiles = screen.getAllByRole('radio');
    expect(tiles).toHaveLength(2);
    for (const tile of tiles) expect((tile as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(tiles[0]);
    expect(props.onSetRating).not.toHaveBeenCalled();
  });

  it('a smaller intersection shows the shared-only note', () => {
    const props = interactiveProps({ ratingNote: m.editor_batch_shared_only({ count: 2 }) });
    rtlRender(React.createElement(BatchActionBar, props));
    expect(screen.getByTestId('batch-rating-note').textContent).toBe(
      m.editor_batch_shared_only({ count: 2 }),
    );
  });
});
