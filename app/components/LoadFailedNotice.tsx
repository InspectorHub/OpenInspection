import { HubUiProvider, LoadFailedNotice as HubLoadFailedNotice } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

/** Web adapter: supplies the message dictionary; the package owns the notice. */
export function LoadFailedNotice({ what }: { what?: string }) {
  return (
    <HubUiProvider messages={hubMessages}>
      <HubLoadFailedNotice what={what} />
    </HubUiProvider>
  );
}
