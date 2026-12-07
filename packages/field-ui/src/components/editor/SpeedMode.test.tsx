// @vitest-environment happy-dom
/** Speed Mode sits on the shared layer stack: Escape exits it, and only the top layer answers. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, screen, cleanup } from '@testing-library/react';
import { SpeedMode } from './SpeedMode';
import { useLayer } from '@core/shared-ui';
import { m } from "../../i18n";

const base = {
  item: { id: 'i1', label: 'Flashing', type: 'rich' },
  sectionTitle: 'Roof',
  result: {},
  onRating: () => {},
  onPrev: () => {},
  onNext: () => {},
  currentIndex: 0,
  totalCount: 3,
};

beforeEach(() => localStorage.setItem("oi:speedmode-coached", "1"));
afterEach(cleanup);

function Above({ onEscape }: { onEscape: () => void }) {
  useLayer(true, { onEscape });
  return null;
}

describe('SpeedMode layer', () => {
  it('Escape exits Speed Mode', () => {
    const onExit = vi.fn();
    render(<SpeedMode {...base} onExit={onExit} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('a layer opened above it takes Escape; Speed Mode stays', () => {
    const onExit = vi.fn();
    const onTop = vi.fn();
    const { rerender } = render(<SpeedMode {...base} onExit={onExit} />);
    rerender(<><SpeedMode {...base} onExit={onExit} /><Above onEscape={onTop} /></>);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onTop).toHaveBeenCalledTimes(1);
    expect(onExit).not.toHaveBeenCalled();
  });

  it('the root is the modal dialog; the coach mark is a status, not a nested dialog', () => {
    localStorage.clear();
    const { container, getByTestId } = render(<SpeedMode {...base} onExit={() => {}} />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.getAttribute('role')).toBe('dialog');
    expect(root.getAttribute('aria-modal')).toBe('true');
    expect(root.querySelector(':scope > [data-testid="speedmode-coach"]')?.getAttribute('role') ?? getByTestId('speedmode-coach').getAttribute('role')).toBe('status');
  });
});

/**
 * Rating-model scheme v11.6, §3 — the pause: rating a defect or monitor
 * level stops the queue and expands the inline area in place, with three
 * exits. The keyboard never moves focus in here.
 */
const PAUSE_LEVELS = [
  { id: "ok", label: "Satisfactory", abbreviation: "SAT", severity: "good" },
  { id: "mon", label: "Monitor", abbreviation: "MON", severity: "marginal" },
  { id: "def", label: "Defect", abbreviation: "DEF", severity: "significant" },
];

function pausedProps(over: Partial<React.ComponentProps<typeof SpeedMode>> = {}): React.ComponentProps<typeof SpeedMode> {
  return {
    ...base,
    onExit: () => {},
    ratingLevels: PAUSE_LEVELS,
    paused: { itemId: "i1", kind: "defect" as const, formOpen: true },
    onContinue: vi.fn(),
    onSkip: vi.fn(),
    onIgnore: vi.fn(),
    onCollapseForm: vi.fn(),
    onExpandForm: vi.fn(),
    onAddCustomDefect: vi.fn(),
    onToggleCustomDefect: vi.fn(),
    onAddDefectPhoto: vi.fn(),
    onNotesChange: vi.fn(),
    onNotesCommit: vi.fn(),
    ...over,
  };
}

describe('SpeedMode pause', () => {
  it('a Defect pause expands the inline defect area with the three exits and a photo entry', () => {
    const props = pausedProps();
    render(<SpeedMode {...props} />);
    expect(screen.getByTestId('speedmode-inline-area')).toBeTruthy();
    expect(screen.getByRole('button', { name: m.common_continue() })).toBeTruthy();
    expect(screen.getByRole('button', { name: m.editor_speedmode_skip() })).toBeTruthy();
    expect(screen.getByRole('button', { name: m.editor_defect_prompt_ignore() })).toBeTruthy();
    // The defect form (title input) is the note entry; the photo entry
    // lands on the defect row once the note is added (next test).
    expect(screen.getByLabelText(m.editor_customdefect_title_aria())).toBeTruthy();
    expect(screen.getByRole('button', { name: m.editor_customdefect_add() })).toBeTruthy();
  });

  it('a custom defect row carries its photo entry', () => {
    const props = pausedProps({
      customDefects: [{ id: 'cd1', title: 'Flashing torn', comment: 'At the valley', included: true, category: 'safety', photos: [] }],
    });
    render(<SpeedMode {...props} />);
    expect(screen.getByText('Flashing torn')).toBeTruthy();
    expect(screen.getByRole('button', { name: m.editor_item_add_defect_photo_aria() })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: m.editor_item_add_defect_photo_aria() }));
    expect(props.onAddDefectPhoto).toHaveBeenCalledWith({ kind: 'custom', id: 'cd1' });
  });

  it('submitting the inline defect form writes the note', () => {
    const props = pausedProps();
    render(<SpeedMode {...props} />);
    fireEvent.change(screen.getByLabelText(m.editor_customdefect_title_aria()), { target: { value: 'Flashing torn' } });
    fireEvent.change(screen.getByLabelText(m.editor_customdefect_narrative_aria()), { target: { value: 'At the valley' } });
    fireEvent.click(screen.getByRole('button', { name: m.editor_customdefect_add() }));
    expect(props.onAddCustomDefect).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Flashing torn', comment: 'At the valley' }),
    );
  });

  it('[Ignore] hides once a defect comment already exists', () => {
    render(<SpeedMode {...pausedProps({ hasDefectComment: true })} />);
    expect(screen.queryByRole('button', { name: m.editor_defect_prompt_ignore() })).toBeNull();
    expect(screen.getByRole('button', { name: m.common_continue() })).toBeTruthy();
  });

  it('Escape collapses the form only: no advance, no exit', () => {
    const props = pausedProps();
    render(<SpeedMode {...props} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(props.onCollapseForm).toHaveBeenCalledTimes(1);
    expect(props.onContinue).not.toHaveBeenCalled();
    expect(props.onSkip).not.toHaveBeenCalled();
  });

  it('a collapsed pause keeps the exits and offers to re-open the form', () => {
    const props = pausedProps({ paused: { itemId: 'i1', kind: 'defect' as const, formOpen: false } });
    render(<SpeedMode {...props} />);
    expect(screen.queryByLabelText(m.editor_customdefect_title_aria())).toBeNull();
    expect(screen.getByText(m.editor_speedmode_inline_paused_defect())).toBeTruthy();
    expect(screen.getByRole('button', { name: m.common_continue() })).toBeTruthy();
    expect(screen.getByRole('button', { name: m.editor_speedmode_skip() })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: m.editor_speedmode_inline_add_defect_note() }));
    expect(props.onExpandForm).toHaveBeenCalledTimes(1);
  });

  it('Enter advances while paused (the default button), not the editor', () => {
    const props = pausedProps();
    const { container } = render(<SpeedMode {...props} />);
    fireEvent.keyDown(container.firstElementChild as HTMLElement, { key: 'Enter' });
    expect(props.onContinue).toHaveBeenCalledTimes(1);
  });

  it('a note added from the Defect pause defaults to Safety', () => {
    // User decision 2026-12-06 — the inline form only exists for the
    // Defect pause, i.e. the Defect-prompt flow, so its category defaults
    // to Safety (only `safety` drives the summary among the seeds) and
    // the note clears the item's pending state.
    const props = pausedProps();
    render(<SpeedMode {...props} />);
    fireEvent.change(screen.getByLabelText(m.editor_customdefect_title_aria()), { target: { value: 'Loose flashing' } });
    fireEvent.click(screen.getByRole('button', { name: m.editor_customdefect_add() }));
    expect(props.onAddCustomDefect).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Loose flashing', category: 'safety' }),
    );
  });

  it('the inline area follows the current rating: Defect → Monitor swaps to notes', () => {
    const props = pausedProps();
    const { rerender } = render(<SpeedMode {...props} />);
    expect(screen.getByLabelText(m.editor_customdefect_title_aria())).toBeTruthy();
    rerender(<SpeedMode {...props} paused={{ itemId: 'i1', kind: 'monitor' as const, formOpen: true }} />);
    expect(screen.queryByLabelText(m.editor_customdefect_title_aria())).toBeNull();
    expect(screen.getByTestId('speedmode-notes')).toBeTruthy();
    // Leaving the item collapses the area.
    rerender(<SpeedMode {...props} paused={null} />);
    expect(screen.queryByTestId('speedmode-inline-area')).toBeNull();
  });

  it('the leave-defect prompt shows in the inline area with both actions', () => {
    const props = pausedProps({
      paused: { itemId: 'i1', kind: 'monitor' as const, formOpen: true },
      leavePrompt: true,
      onKeepDefectComment: vi.fn(),
      onExcludeDefectComment: vi.fn(),
    });
    render(<SpeedMode {...props} />);
    expect(screen.getByTestId('speedmode-leave-prompt')).toBeTruthy();
    expect(screen.getByText(m.editor_leave_defect_text())).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: m.editor_leave_defect_keep() }));
    expect(props.onKeepDefectComment).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: m.editor_leave_defect_exclude() }));
    expect(props.onExcludeDefectComment).toHaveBeenCalledTimes(1);
  });

  it('a Monitor pause expands the notes area, not the defect form', () => {
    const props = pausedProps({
      paused: { itemId: 'i1', kind: 'monitor' as const, formOpen: true },
      result: { rating: 'mon', notes: 'Watch this' },
    });
    render(<SpeedMode {...props} />);
    expect(screen.getByTestId('speedmode-notes')).toBeTruthy();
    expect((screen.getByTestId('speedmode-notes') as HTMLTextAreaElement).value).toBe('Watch this');
    fireEvent.change(screen.getByTestId('speedmode-notes'), { target: { value: 'Watch this closely' } });
    expect(props.onNotesChange).toHaveBeenCalledWith('Watch this closely');
  });

  it('a custom item shows its own words in a group-distinct button row', () => {
    const props = pausedProps({
      paused: null,
      isCustom: true,
      ratingLevels: [
        { id: 'Good', label: 'Good', abbreviation: 'GOO', severity: 'good' },
        { id: 'Needs Repair', label: 'Needs Repair', abbreviation: 'NEE', severity: 'significant' },
      ],
    });
    render(<SpeedMode {...props} />);
    // The tiles show the custom words' abbreviations, not the standard's.
    expect(screen.getByText('GOO')).toBeTruthy();
    expect(screen.getByText('NEE')).toBeTruthy();
    expect(screen.getByTestId('speedmode-custom-badge')).toBeTruthy();
    const tile = screen.getByText('NEE').closest('button');
    expect(tile).not.toBeNull();
    expect(tile?.closest('div[class*="border-ih-primary"]')).not.toBeNull();
  });

  it('CONTROL - a standard item shows no custom distinction', () => {
    render(<SpeedMode {...pausedProps({ paused: null })} />);
    expect(screen.queryByTestId('speedmode-custom-badge')).toBeNull();
  });

  it('the summary count slot renders inside Speed Mode', () => {
    const props = pausedProps({ summaryBar: <button type="button">3 to fix · 0 ignored</button> });
    render(<SpeedMode {...props} />);
    expect(screen.getByRole('button', { name: '3 to fix · 0 ignored' })).toBeTruthy();
  });
});

/** #493 — Speed Mode takes notes, defects and photos: one tap drops into
 * the item editor at the item, where all three live. */
describe('SpeedMode add note / photo (#493)', () => {
  it('the button calls onJumpTo with the item section and id', () => {
    const onJumpTo = vi.fn();
    render(<SpeedMode {...base} onExit={() => {}} onJumpTo={onJumpTo} sectionId="s1" />);
    fireEvent.click(screen.getByRole('button', { name: m.editor_speedmode_add_note_photo() }));
    expect(onJumpTo).toHaveBeenCalledTimes(1);
    expect(onJumpTo).toHaveBeenCalledWith('s1', 'i1');
  });

  it('no button without a section to jump to', () => {
    render(<SpeedMode {...base} onExit={() => {}} onJumpTo={vi.fn()} />);
    expect(screen.queryByRole('button', { name: m.editor_speedmode_add_note_photo() })).toBeNull();
  });
});
