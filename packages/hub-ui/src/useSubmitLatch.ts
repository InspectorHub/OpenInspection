import { useCallback, useEffect, useRef } from "react";
import type { FormEvent } from "react";

/**
 * Closes the same-frame window on a plain form whose submit the host owns.
 *
 * The host's in-flight state only flips after React renders, so two submits
 * dispatched in one frame both reach the handler while the state still reads
 * idle. The latch is a ref set synchronously inside the handler and released
 * when the host reports the submit settled (`submitting` back to false).
 *
 * The wrapped handler runs first, and the latch only closes when it left the
 * submit alive: a handler that rejected the submit with `preventDefault()`
 * never latches, so fixing a validation error and resubmitting is not
 * blocked. The latch preventDefaults every submit it lets through — the
 * package renders plain forms, and the host's port is the transport, never
 * a native post.
 */
export function useSubmitLatch(submitting: boolean) {
  const latched = useRef(false);
  const sawBusy = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (!submitting) {
      latched.current = false;
      sawBusy.current = false;
      clearTimeout(timer.current);
    } else {
      sawBusy.current = true;
    }
  }, [submitting]);

  useEffect(() => () => clearTimeout(timer.current), []);

  // The latch also opens one macrotask after it closes when the busy state
  // was never seen: an idle -> busy -> idle round trip that React batched
  // into one render would otherwise leave it closed for good. Two submits
  // in one task are still blocked.
  return useCallback(
    <E extends FormEvent<HTMLFormElement>>(next?: (event: E) => void) =>
      (event: E): void => {
        if (latched.current) {
          event.preventDefault();
          return;
        }
        next?.(event);
        if (event.defaultPrevented) return;
        event.preventDefault();
        latched.current = true;
        sawBusy.current = false;
        clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          if (!sawBusy.current) latched.current = false;
        }, 0);
      },
    [],
  );
}
