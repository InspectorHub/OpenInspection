// @vitest-environment happy-dom
/**
 * #486 — toggling a defect ON with no location stored prefills it from
 * another included defect on the same item.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { CannedCommentTabs } from './CannedCommentTabs';

const d1 = {
  id: 'd1', title: 'Roof shingles lifted', category: 'safety',
  location: '', comment: 'Shingles lifted.', photos: [], default: false,
};
const d2 = {
  id: 'd2', title: 'Flashing loose', category: 'safety',
  location: '', comment: 'Flashing loose.', photos: [], default: false,
};

function renderTabs(over: Record<string, unknown> = {}) {
  const onToggleCanned = vi.fn();
  const onDefectFields = vi.fn();
  const utils = render(
    <CannedCommentTabs
      visibleTabs={[{ id: 'defects', label: 'Defects' }]}
      activeTab="defects"
      onChangeTab={() => {}}
      rawTabEntries={[d1, d2]}
      currentTabEntries={[d1, d2]}
      includedSet={new Set(['d2'])}
      defectQuery=""
      onDefectQueryChange={() => {}}
      resultAttributes={{}}
      onToggleCanned={onToggleCanned}
      defectStates={new Map([['d2', { location: 'Attic' }]])}
      locationSuggestions={['Attic']}
      onDefectFields={onDefectFields}
      missingFields={new Map()}
      requiredDefectFields={{ location: false, trade: false }}
      defectPhotoChip={() => null}
      cannedDefectPhotoCount={() => 0}
      libraryMatches={[]}
      onInsertFromLibrary={() => {}}
      customDefects={[]}
      onToggleCustomDefect={() => {}}
      onAddCustomDefect={undefined}
      customFormOpen={false}
      onOpenCustomForm={() => {}}
      customTitle=""
      customComment=""
      customCategory="recommendation"
      customTrade=""
      saveToLibrary={false}
      showSaveToLibrary={false}
      onCustomTitleChange={() => {}}
      onCustomCommentChange={() => {}}
      onCustomCategoryChange={() => {}}
      onCustomTradeChange={() => {}}
      onSaveToLibraryChange={() => {}}
      onCancelCustomForm={() => {}}
      onSubmitCustomDefect={() => {}}
      {...over}
    />,
  );
  return { ...utils, onToggleCanned, onDefectFields };
}

describe('CannedCommentTabs location prefill (#486)', () => {
  it('toggling a defect ON prefills its location from an included defect on the item', () => {
    const { onToggleCanned, onDefectFields, unmount } = renderTabs();
    try {
      const checkboxes = screen.getAllByRole('checkbox');
      // d1 is the first row (not included); d2 is included.
      fireEvent.click(checkboxes[0]);
      expect(onToggleCanned).toHaveBeenCalledWith('defects', 'd1', true);
      expect(onDefectFields).toHaveBeenCalledWith('d1', { location: 'Attic' });
    } finally {
      unmount();
      cleanup();
    }
  });

  it('no prefill when the defect already has a location, or when toggling OFF', () => {
    const { onDefectFields, unmount } = renderTabs({
      defectStates: new Map([['d1', { location: 'Roof' }], ['d2', { location: 'Attic' }]]),
      includedSet: new Set(['d1', 'd2']),
    });
    try {
      const checkboxes = screen.getAllByRole('checkbox');
      fireEvent.click(checkboxes[0]); // d1 ON -> OFF
      expect(onDefectFields).not.toHaveBeenCalled();
    } finally {
      unmount();
      cleanup();
    }
  });

  it('no prefill when no other included defect has a location', () => {
    const { onDefectFields, unmount } = renderTabs({
      defectStates: new Map([['d2', { location: null }]]),
    });
    try {
      const checkboxes = screen.getAllByRole('checkbox');
      fireEvent.click(checkboxes[0]);
      expect(onDefectFields).not.toHaveBeenCalled();
    } finally {
      unmount();
      cleanup();
    }
  });
});
