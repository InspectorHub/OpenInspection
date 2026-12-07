/**
 * The interrupted import, still here after a reload (#516).
 *
 * Resuming sends only the inspections that had not settled when the page
 * went away — what was already imported stays imported, and nothing is sent
 * again. Discarding drops the saved package; the original file can still be
 * imported from scratch, and the import is idempotent, so nothing is lost
 * either way.
 */
import { Button, Card } from "@core/shared-ui";
import type { InProgressImport } from "~/lib/offline-package-in-progress";
import { m } from "~/paraglide/messages";

export function InProgressImportCard({
    inProgress,
    onResume,
    onDiscard,
}: {
    inProgress: InProgressImport;
    onResume: () => void;
    onDiscard: () => void;
}) {
    const done = inProgress.imported.length + inProgress.heldBack.length;
    return (
        <Card className="p-5 space-y-3" data-testid="offline-package-in-progress">
            <div>
                <h2 className="text-[15px] font-bold text-ih-fg-1">{m.offline_import_resume_heading()}</h2>
                <p className="text-[13px] text-ih-fg-3 mt-0.5">
                    {m.offline_import_resume_body({ done, total: inProgress.total })}
                </p>
            </div>
            <div className="flex flex-wrap gap-2">
                <Button variant="primary" onClick={onResume}>{m.offline_import_resume_button()}</Button>
                <Button variant="secondary" onClick={onDiscard}>{m.offline_import_leftover_discard()}</Button>
            </div>
        </Card>
    );
}
