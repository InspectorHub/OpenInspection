import type { ComponentProps } from "react";
import { useFetcher } from "react-router";
import { HubUiProvider, OrderDetailsCard as PackageOrderDetailsCard } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";
import { saveOrderError, useHubSubmitPort } from "~/components/hub-ui-submit";
import { useFetcherBridge } from "~/hooks/useFetcherBridge";

type Props = Omit<ComponentProps<typeof PackageOrderDetailsCard>, "savePort" | "searchReferrers">;

interface SearchResult {
  intent: "search-contacts";
  contacts: Array<{ id: string; name: string; email: string | null }>;
}

/**
 * Web adapter: the order-details card lives in @inspectorhub/hub-ui; this
 * side owns the guarded save-order submit and bridges the referrer
 * typeahead to the route's search-contacts intent (a plain read — the
 * package debounces, nothing to double-submit).
 */
export function OrderDetailsCard(props: Props) {
  const { port } = useHubSubmitPort(saveOrderError);
  const searchFetcher = useFetcher<SearchResult>();
  const bridgeSearch = useFetcherBridge(searchFetcher);
  return (
    <HubUiProvider messages={hubMessages}>
      <PackageOrderDetailsCard
        {...props}
        savePort={port}
        searchReferrers={async (query) => {
          const data = await bridgeSearch(() => {
            // busy-controls-allow: read, not a mutation — the referrer typeahead search, debounced in the package
            void searchFetcher.submit(
              { intent: "search-contacts", search: query },
              { method: "post" },
            );
          });
          return data?.contacts;
        }}
      />
    </HubUiProvider>
  );
}
