import { useCallback, useState } from 'react';
import { isIgnored, useFieldCommand, useFieldDataSource } from '../context';
import { m } from '../i18n';

export interface PublishFlowOptions {
  /**
   * Asks the host to confirm a person is present (a human check) before the publish goes out.
   * Resolving false abandons the publish: nothing is sent and no state changes. Required on purpose: pass
   * `useFieldEnsureHuman()`, which is fail-closed, so the check cannot be left out by omission.
   */
  confirmHuman: () => Promise<boolean>;
  /**
   * The publish also marks the on-site work complete. Called BEFORE the request, because the editor's
   * inspection copy is frozen at mount and the status badge has to move without a reload. Not called for
   * a publish that is about to be dropped (another publish is still in flight).
   */
  onMarkedComplete: () => void;
  /**
   * #49 — undo the local status patch made by `onMarkedComplete` when the publish is refused.
   * The editor's inspection copy is frozen at mount, so without this the header keeps saying
   * Completed while the report was never published. Optional: hosts that never mark complete
   * have nothing to undo.
   */
  onMarkedCompleteReverted?: () => void;
  /** The publish succeeded: close the dialog. The flow itself reloads the editor data. */
  onPublished: () => void;
  /** Finish fieldwork succeeded: patch the status locally. The flow itself reloads the editor data. */
  onFieldworkFinished: () => void;
}

/** What the publish dialog collects besides the auto-sign flag. */
export interface PublishExtras {
  /** The revision reason, already trimmed; absent for a first publish or a blank box. */
  summary?: string;
  /** Republish only: true when the inspector chose to notify the client of the update. Absent means no. */
  notifyClient?: boolean;
  /** #506 — the courtesy-translation opt-in (#23): the locale to produce. Absent means none. Same power the hub modal has. */
  translateTo?: string;
}

export interface PublishFlow {
  publish(markComplete: boolean, extras: PublishExtras, autoSign: boolean): Promise<void>;
  /** True while a publish is out. */
  publishing: boolean;
  /** After a publish the server answered as unchanged: the version still current. Null for a real publish or before any. */
  unchangedSinceVersion: number | null;
  /** The report address the last successful publish answered with, for the receipt's View report. Null before any, or when the answer carried none. */
  publishedReportUrl: string | null;
  /** The sentence the dialog shows when the last publish was refused, or null. */
  publishError: string | null;
  clearPublishError(): void;
  finishFieldwork(): Promise<void>;
  /** The sentence for the last refused "Finish fieldwork", or null. Cleared when the next attempt starts. */
  finishError: string | null;
  /** True while "Finish fieldwork" is out. */
  finishing: boolean;
}

/**
 * The two lifecycle writes of the editor header: publish and "Finish fieldwork".
 *
 * Each has its own `useFieldCommand`, so marking the work complete never waits behind (or swallows) a
 * publish and vice versa; within one, a second call in the same frame is dropped by the command's own
 * guard and does nothing: no error, no dialog change, no status patch. A dropped call is checked FIRST
 * (`isIgnored`) because the first request is still running and will land on its own.
 *
 * Both reload the editor data on success, as the route did when it revalidated. A refused publish keeps the
 * dialog open, shows the server's reason (or a generic sentence when it gave none), and reverts the local
 * Completed patch made before the request (#49); a refused "Finish fieldwork" is reported through
 * `finishError` for the host to show.
 */
export function usePublishFlow(inspectionId: string, options: PublishFlowOptions): PublishFlow {
  const dataSource = useFieldDataSource();
  const publishCmd = useFieldCommand(inspectionId);
  const completeCmd = useFieldCommand(inspectionId);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [finishError, setFinishError] = useState<string | null>(null);
  const [unchangedSinceVersion, setUnchangedSinceVersion] = useState<number | null>(null);
  const [publishedReportUrl, setPublishedReportUrl] = useState<string | null>(null);
  const clearPublishError = useCallback(() => setPublishError(null), []);

  async function publish(markComplete: boolean, extras: PublishExtras, autoSign: boolean): Promise<void> {
    if (publishCmd.isBusy()) return;
    if (!(await options.confirmHuman())) return;
    setPublishError(null);
    setUnchangedSinceVersion(null);
    setPublishedReportUrl(null);
    if (markComplete && !publishCmd.isBusy()) options.onMarkedComplete();
    // The auto-sign choice rides ALONG WITH the publish, never beside it: the handler re-reads the
    // inspection to decide whether to sign, so a separate write could land after that read and publish unsigned.
    const result = await publishCmd.run({
      type: 'publish',
      autoSignOnPublish: autoSign,
      ...(markComplete ? { markComplete: true } : {}),
      ...(extras.summary ? { summary: extras.summary } : {}),
      ...(extras.notifyClient ? { notifyClient: true } : {}),
      ...(extras.translateTo ? { translateTo: extras.translateTo } : {}),
    });
    if (isIgnored(result)) return;
    if (result.ok) {
      setPublishError(null);
      // Set in the same batch as the dialog closing, so the receipt that opens as it closes already knows.
      setUnchangedSinceVersion(result.data?.unchangedSinceVersion ?? null);
      setPublishedReportUrl(result.data?.reportUrl ?? null);
      options.onPublished();
      dataSource.reload();
    } else {
      // #49 — the Completed patch was made before the request so the badge could move without a
      // reload. A refusal has to undo it, or the header says Completed while nothing was published.
      if (markComplete) options.onMarkedCompleteReverted?.();
      setPublishError(result.error ?? m.editor_publish_failed());
    }
  }

  async function finishFieldwork(): Promise<void> {
    // Read the guard before touching state: a repeat that will be dropped must not wipe a standing error.
    if (completeCmd.isBusy()) return;
    setFinishError(null);
    const result = await completeCmd.run({ type: 'complete' });
    if (isIgnored(result)) return;
    if (result.ok) {
      options.onFieldworkFinished();
      dataSource.reload();
    } else {
      setFinishError(result.error ?? m.editor_finish_fieldwork_error());
    }
  }

  return {
    publish,
    publishing: publishCmd.busy,
    unchangedSinceVersion,
    publishedReportUrl,
    publishError,
    clearPublishError,
    finishFieldwork,
    finishError,
    finishing: completeCmd.busy,
  };
}
