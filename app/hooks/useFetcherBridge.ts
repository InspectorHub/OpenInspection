import { useEffect, useRef } from "react";

/**
 * Turn a fetcher into the promise port the package wizard calls: run the
 * submit/load, resolve with the fetcher's data once it settles back to idle.
 * A run whose fetcher never leaves idle (a mocked fetcher in tests) simply
 * never resolves, and the wizard keeps its previous answer — the same
 * contract a dataless fetcher gave the components this replaced.
 */
export function useFetcherBridge<T>(fetcher: { state: string; data: T | undefined }) {
  const pending = useRef<{ resolve: (data: T | undefined) => void; sawBusy: boolean } | null>(null);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  useEffect(() => {
    const current = pending.current;
    if (!current) return;
    if (fetcher.state !== "idle") {
      current.sawBusy = true;
      return;
    }
    if (current.sawBusy) {
      pending.current = null;
      current.resolve(fetcher.data);
    }
  }, [fetcher.state, fetcher.data]);

  return (run: () => boolean | void): Promise<T | undefined> =>
    new Promise((resolve) => {
      const started = run();
      if (started === false) {
        resolve(undefined);
        return;
      }
      const current = { resolve, sawBusy: false };
      pending.current = current;
      // A fetcher that is already idle WITH data one macrotask after the run
      // started has answered without a busy phase this hook could observe
      // (a synchronous transport, or a test double). A real fetcher is
      // submitting by then, and the settle effect above resolves it.
      setTimeout(() => {
        if (pending.current === current && fetcherRef.current.state === "idle" && fetcherRef.current.data !== undefined) {
          pending.current = null;
          resolve(fetcherRef.current.data);
        }
      }, 0);
    });
}

