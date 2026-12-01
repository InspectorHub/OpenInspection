// Fake-custom cleanup dialog (rating-model scheme v11.6, §9) — on save, when
// the standard's level labels changed, items whose words now match the NEW
// standard are listed: following the standard is the same words with less
// machinery, so the owner is asked whether to restore follow. Restoring
// clears the marker and sets the words to the standard labels; keeping
// leaves the marker in place. The choice is per save, not remembered —
// "Keep custom" today does not silence the question on the next save, so an
// owner who genuinely wants the marker can still say so every time.
import { useState } from "react";
import { Button, Modal } from "@core/shared-ui";
import { m } from "~/paraglide/messages";

export interface CleanupCandidate {
  itemId: string;
  label: string;
  sectionTitle: string;
}

export function FakeCustomCleanupDialog({
  open,
  candidates,
  onSave,
  onCancel,
}: {
  open: boolean;
  candidates: CleanupCandidate[];
  /** Proceeds with the save; `restoredItemIds` are the rows the owner chose
   *  to restore to follow. Rows not in the set keep their custom marker. */
  onSave: (restoredItemIds: ReadonlySet<string>) => void;
  /** Closes without saving; the next save re-asks, because the choice was
   *  not recorded. */
  onCancel: () => void;
}) {
  // Default: restore every row — the words are identical to the standard,
  // so following it changes nothing the inspector sees.
  const [restore, setRestore] = useState<ReadonlySet<string>>(
    () => new Set(candidates.map((c) => c.itemId)),
  );
  const setRow = (itemId: string, restoreIt: boolean) => {
    setRestore((prev) => {
      const next = new Set(prev);
      if (restoreIt) next.add(itemId);
      else next.delete(itemId);
      return next;
    });
  };
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={m.templates_edit_cleanup_title()}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onCancel}>{m.common_cancel()}</Button>
          <Button variant="primary" onClick={() => onSave(restore)}>{m.common_save()}</Button>
        </div>
      }
    >
      <p className="text-[13px] text-ih-fg-2">
        {m.templates_edit_cleanup_body({ count: candidates.length })}
      </p>
      <div className="mt-3 flex justify-end">
        <Button variant="ghost" size="sm" onClick={() => setRestore(new Set(candidates.map((c) => c.itemId)))}>
          {m.templates_edit_cleanup_restore_all()}
        </Button>
      </div>
      <ul className="mt-2 space-y-2">
        {candidates.map((c) => {
          const restoring = restore.has(c.itemId);
          return (
            <li key={c.itemId} className="rounded-md border border-ih-border bg-ih-bg-app p-3 space-y-2">
              <p className="text-[13px] font-bold text-ih-fg-1">{c.label}</p>
              <p className="text-[11px] text-ih-fg-3">{c.sectionTitle}</p>
              <div className="flex gap-2">
                <Button
                  variant={restoring ? "primary" : "secondary"}
                  size="sm"
                  aria-pressed={restoring}
                  onClick={() => setRow(c.itemId, true)}
                >
                  {m.templates_edit_cleanup_restore()}
                </Button>
                <Button
                  variant={!restoring ? "primary" : "secondary"}
                  size="sm"
                  aria-pressed={!restoring}
                  onClick={() => setRow(c.itemId, false)}
                >
                  {m.templates_edit_cleanup_keep()}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
