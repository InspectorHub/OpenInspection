import type { HubSubmitPort } from "@core/hub-ui";
import { useGuardedSubmit } from "~/hooks/useGuardedSubmit";

interface HubActionResult {
  intent?: string;
  ok?: boolean;
  error?: string;
}

/**
 * Builds a hub-ui submit port on this app's guarded fetcher: posts the
 * payload to the current route's action, refusing a second in-flight call.
 * `matchError` narrows the settled result to the failure this surface owns —
 * other intents sharing the route action must not surface here. Each call
 * site gets its own guard, so surfaces that must not abort each other call
 * this separately.
 */
export function useHubSubmitPort(
  matchError: (data: HubActionResult) => string | undefined,
): { port: HubSubmitPort; fetcher: ReturnType<typeof useGuardedSubmit<HubActionResult>>["fetcher"] } {
  const { fetcher, submit, busy } = useGuardedSubmit<HubActionResult>();
  const error = fetcher.state === "idle" && fetcher.data ? matchError(fetcher.data) : undefined;
  return {
    fetcher,
    port: {
      submit: (payload) => submit(payload, { method: "post" }),
      submitting: busy,
      error,
    },
  };
}

/** The save-order failure, for the cards that write order fields. */
export function saveOrderError(data: HubActionResult): string | undefined {
  return data.intent === "save-order" && !data.ok ? data.error : undefined;
}
