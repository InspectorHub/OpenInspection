import { useSubmitLatchCore } from "@core/shared-ui";

/**
 * Closes the same-frame window on a plain form whose submit the host owns.
 * The core lives in shared-ui; this wrapper supplies the host's `submitting`
 * signal and preventDefaults every submit it lets through — the package
 * renders plain forms, and the host's port is the transport, never a native
 * post.
 */
export function useSubmitLatch(submitting: boolean) {
  return useSubmitLatchCore(submitting, true);
}
