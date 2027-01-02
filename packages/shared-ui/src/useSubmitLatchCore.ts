import { useCallback, useEffect, useRef } from "react";
import type { FormEvent } from "react";

/**
 * The one submit-latch core behind the app and hub-ui `useSubmitLatch`
 * wrappers (which differ only in where the busy signal comes from and
 * whether the latch itself preventDefaults).
 *
 * Closes the same-frame window on a plain form: the host's in-flight state
 * only flips after React renders, so two submits dispatched in one frame
 * both reach the handler while the state still reads idle. The latch is a
 * ref set synchronously inside the handler and released when `busy` returns
 * to false.
 *
 * The wrapped handler runs first, and the latch only closes when it left the
 * submit alive: a handler that rejected the submit with `preventDefault()`
 * never latches, so fixing a validation error and resubmitting is not
 * blocked. With `preventDefaultAfter`, the latch then preventDefaults every
 * submit it lets through (plain forms whose host port is the transport).
 */
export function useSubmitLatchCore(busy: boolean, preventDefaultAfter = false) {
  const latched = useRef(false);
  const sawBusy = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const busyRef = useRef(busy);

  // Commit phase only: writing the ref during render would leak a
  // suspended or cancelled render's busy value into the latch, and the
  // effect below would never run to correct it if busy settles back to
  // the committed value.
  useEffect(() => {
    busyRef.current = busy;
    if (!busy) {
      latched.current = false;
      sawBusy.current = false;
      clearTimeout(timer.current);
    } else {
      sawBusy.current = true;
    }
  }, [busy]);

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
        if (preventDefaultAfter) event.preventDefault();
        latched.current = true;
        // Already busy at submit time: the in-flight round trip owns the
        // release, so the macrotask reopen must not fire.
        sawBusy.current = busyRef.current;
        clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          if (!sawBusy.current) latched.current = false;
        }, 0);
      },
    [preventDefaultAfter],
  );
}
