import { useCallback, useRef } from 'react';
import type { CommandData, FieldCommand } from '../commands';
import { isIgnored, useFieldDataSource } from '../context';
import type { FieldRunResult } from '../context';
import { m } from '../i18n';
import { useLatestWinsCommand } from './useLatestWinsCommand';

/**
 * The structure editor's write channel: newest-wins (see `useLatestWinsCommand`), and a refused write is
 * reported to the user. The host's own sentence is shown when it sent one (for example "Structure saved, but
 * live sync did not converge"), else a generic one. A request a newer edit superseded reports nothing: the
 * newer one answers for the document.
 */
export function useRestructureSubmit(inspectionId: string) {
  const { submit } = useLatestWinsCommand(inspectionId);
  const { notify } = useFieldDataSource();
  // awaitFinal waiters share the final write's result object; report a
  // given refusal once, however many superseded callers awaited it.
  const reported = useRef(new WeakSet<object>());
  return useCallback(
    async <C extends FieldCommand>(
      cmd: C, opts?: { awaitFinal?: boolean },
    ): Promise<FieldRunResult<CommandData<C>>> => {
      const result = await submit(cmd, opts);
      if (!isIgnored(result) && !result.ok && !reported.current.has(result)) {
        reported.current.add(result);
        notify(result.error || m.editor_structure_save_failed(), 'error');
      }
      return result;
    },
    [submit, notify],
  );
}
