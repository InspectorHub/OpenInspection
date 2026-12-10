// @vitest-environment happy-dom
/**
 * #50 / #51 — the two refusal-side gaps in the publish dialog.
 *
 * #50: a readiness check that could not run may fall through to publish, but the
 * skip must be visible. #51: the refusal that names stuck uploads must offer a
 * route to them — and must NOT grow a "publish anyway" escape hatch.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PublishModal, type PublishModalProps } from './PublishModal';
import { FieldDataSourceProvider } from '../../context';
import { createEmptyEditorData, createFakeDataSource } from '../../testing/fake-data-source';

const fake = createFakeDataSource({ data: createEmptyEditorData() });
function PM(props: PublishModalProps) {
  return (
    <FieldDataSourceProvider dataSource={fake}>
      <PublishModal {...props} />
    </FieldDataSourceProvider>
  );
}

const props: PublishModalProps = {
  open: true,
  inspectionId: 'insp-1',
  progress: { rated: 10, total: 10, pct: 100 },
  status: 'completed',
  publishError: null,
  isSubmitting: false,
  onClose: () => {},
  onPublish: () => {},
  autoSign: false,
  onAutoSignToggle: () => {},
  isAmendment: false,
};

describe('PublishModal — #50 readiness check unavailable', () => {
  it('says the check could not run rather than silently skipping it', () => {
    render(<PM {...props} readinessUnavailable />);
    expect(screen.getByText(/could not check for missing items/i)).toBeTruthy();
  });

  it('says nothing when the check actually ran', () => {
    render(<PM {...props} readinessUnavailable={false} />);
    expect(screen.queryByText(/could not check for missing items/i)).toBeNull();
  });
});

describe('PublishModal — #51 waiting-uploads shortcut', () => {
  it('stays hidden unless the publish was refused', () => {
    render(<PM {...props} onViewWaitingUploads={() => {}} />);
    expect(screen.queryByRole('button', { name: /view waiting uploads/i })).toBeNull();
  });

  it('stays hidden when the host has no work-list route', () => {
    render(<PM {...props} publishError="Waiting uploads" />);
    expect(screen.queryByRole('button', { name: /view waiting uploads/i })).toBeNull();
  });

  it('closes the dialog and opens the work list when chosen', () => {
    const onClose = vi.fn();
    const onViewWaitingUploads = vi.fn();
    render(<PM {...props} publishError="Waiting uploads" onClose={onClose} onViewWaitingUploads={onViewWaitingUploads} />);
    screen.getByRole('button', { name: /view waiting uploads/i }).click();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onViewWaitingUploads).toHaveBeenCalledTimes(1);
  });

  it('never grows a publish-anyway escape hatch', () => {
    render(<PM {...props} publishError="Waiting uploads" onViewWaitingUploads={() => {}} />);
    expect(screen.queryByRole('button', { name: /publish anyway/i })).toBeNull();
  });
});
