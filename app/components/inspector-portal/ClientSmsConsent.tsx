import type { useFetcher } from "react-router";
import { ClientSmsConsent as PackageClientSmsConsent, HubUiProvider } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";
import type { action } from "~/routes/inspector-portal";

/**
 * Web adapter: the consent card lives in @inspectorhub/hub-ui; the route's
 * fetcher (shared with the send flow's attesting state) stays here.
 */
export function ClientSmsConsent({
  consent,
  fetcher,
  attesting,
}: {
  consent: "granted" | "revoked" | "none";
  fetcher: ReturnType<typeof useFetcher<typeof action>>;
  attesting: boolean;
}) {
  const error =
    fetcher.data?.intent === "attest-sms" && !fetcher.data.ok ? fetcher.data.error : undefined;
  return (
    <HubUiProvider messages={hubMessages}>
      <PackageClientSmsConsent
        consent={consent}
        attesting={attesting}
        error={error}
        onAttest={() => {
          // busy-controls-allow: the package form's submit latch closes the same-frame window before this fires
          fetcher.submit({ intent: "attest-sms" }, { method: "post" });
        }}
      />
    </HubUiProvider>
  );
}
