// @vitest-environment happy-dom
/** The publish gate is a real dialog on the shared stack: named, and Escape closes it. */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PublishGateModal } from './PublishGateModal';
import type { PublishReadiness } from '../../shared/types';

const defect = {
  sectionTitle: 'Roof', itemLabel: 'Flashing', cannedTitle: 'Loose flashing',
  missing: ['photo'], unresolvedTokens: [],
};
const readiness = { ready: false, blockingDefects: [defect], warningDefects: [] } as unknown as PublishReadiness;

describe('PublishGateModal', () => {
  it('opens as a named dialog and Escape calls onClose', () => {
    const onClose = vi.fn();
    render(<PublishGateModal open readiness={readiness} onClose={onClose} onJump={() => {}} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-labelledby')).toBeTruthy();
    expect(dialog.textContent).toContain('Loose flashing');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders nothing when ready with no warnings', () => {
    const ready = { ready: true, blockingDefects: [], warningDefects: [] } as unknown as PublishReadiness;
    render(<PublishGateModal open readiness={ready} onClose={() => {}} onJump={() => {}} />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  // Rating-model scheme v11.6, §4 — the summary check rides the same soft
  // gate: pending items open the modal like warnings, "Publish anyway"
  // publishes past them, and a row's button jumps to its item.
  const summaryReadiness = {
    ready: true,
    blockingDefects: [],
    warningDefects: [],
    summaryCheck: {
      pending: [{ itemId: 'item1', sectionId: 'sec1', label: 'Roof Covering', kind: 'no-comment' }],
      ignored: [{ itemId: 'item2', sectionId: 'sec1', label: 'Flashing', kind: 'monitor' }],
      pendingCount: 1,
      ignoredCount: 1,
    },
  } as unknown as PublishReadiness;

  it('opens for pending summary items with a summary title and Publish anyway', () => {
    render(<PublishGateModal open readiness={summaryReadiness} onClose={() => {}} onJump={() => {}} onProceed={() => {}} onJumpToSummaryItem={() => {}} />);
    expect(screen.getByRole('dialog').textContent).toContain('Summary check');
    expect(screen.getByTestId('publish-gate-summary')).toBeTruthy();
    expect(screen.getByText('Roof Covering')).toBeTruthy();
    expect(screen.getByTestId('publish-anyway')).toBeTruthy();
  });

  it('jumps from a summary row to its item', () => {
    const onJumpToSummaryItem = vi.fn();
    render(<PublishGateModal open readiness={summaryReadiness} onClose={() => {}} onJump={() => {}} onJumpToSummaryItem={onJumpToSummaryItem} />);
    // The kind line and the button share the wording — the button is the
    // one with the button role.
    fireEvent.click(screen.getByRole('button', { name: /Add a defect note/ }));
    expect(onJumpToSummaryItem).toHaveBeenCalledTimes(1);
    expect(onJumpToSummaryItem).toHaveBeenCalledWith(
      expect.objectContaining({ itemId: 'item1', sectionId: 'sec1' }),
    );
  });

  it('keeps ignored summary items behind an expandable row', () => {
    render(<PublishGateModal open readiness={summaryReadiness} onClose={() => {}} onJump={() => {}} onJumpToSummaryItem={() => {}} />);
    expect(screen.queryByText('Flashing')).toBeNull();
    fireEvent.click(screen.getByTestId('publish-gate-summary-ignored-toggle'));
    expect(screen.getByText('Flashing')).toBeTruthy();
  });

  // Equipment recall readiness rides the same soft gate: unchecked
  // equipment prompts with Publish anyway, never a hard block.
  const recallReadiness = {
    ready: true,
    blockingDefects: [],
    warningDefects: [],
    recallCheck: {
      equipmentCount: 2,
      checkedCount: 1,
      unchecked: [{
        sectionId: 'sec1', itemId: 'wh1', itemLabel: 'Water Heater',
        brand: 'Rheem', model: 'PROG40', reason: 'never_checked',
      }],
      duplicateSerials: [{
        serial: 'ABC123', sameEquipment: false,
        items: [
          { sectionId: 'sec1', itemId: 'wh1', itemLabel: 'Water Heater' },
          { sectionId: 'sec2', itemId: 'f1', itemLabel: 'Furnace' },
        ],
      }],
    },
  } as unknown as PublishReadiness;

  it('opens for unchecked equipment with a recall title and Publish anyway', () => {
    const onProceed = vi.fn();
    render(<PublishGateModal open readiness={recallReadiness} onClose={() => {}} onJump={() => {}} onProceed={onProceed} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Recall check');
    expect(screen.getByTestId('publish-gate-recall')).toBeTruthy();
    expect(dialog.textContent).toContain('1 equipment item out of 2 has not been checked');
    expect(dialog.textContent).toContain('Rheem PROG40');
    expect(dialog.textContent).toContain('ABC123');
    fireEvent.click(screen.getByTestId('publish-anyway'));
    expect(onProceed).toHaveBeenCalledTimes(1);
  });

  it('renders the NC citation in warning style for a statutory inspection', () => {
    render(<PublishGateModal open readiness={summaryReadiness} onClose={() => {}} onJump={() => {}} summaryNc onJumpToSummaryItem={() => {}} />);
    expect(screen.getByText('North Carolina — G.S. 143-151.58(a1)')).toBeTruthy();
  });
});
