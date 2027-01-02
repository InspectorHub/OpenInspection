import { useNavigation } from "react-router";
import { useSubmitLatchCore } from "@core/shared-ui";

/**
 * Closes the same-frame window on a plain React Router `<Form>`.
 *
 * The latch core lives in shared-ui. This wrapper supplies the busy signal:
 * `navigation.state` for a router form, or a fetcher's `state` for a form
 * posted through a fetcher (which never moves `navigation.state`). Unlike
 * the hub-ui wrapper it does not preventDefault a submit it lets through —
 * React Router owns the post.
 */
export function useSubmitLatch(fetcherState?: string) {
    const navigation = useNavigation();
    const state = fetcherState ?? navigation.state;
    return useSubmitLatchCore(state !== "idle");
}
