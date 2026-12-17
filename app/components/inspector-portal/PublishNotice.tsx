import { HubUiProvider, PublishNotice as PackagePublishNotice } from "@core/hub-ui";
import type { PublishNoticeChoice } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

export type { PublishNoticeChoice };

export function PublishNotice(props: { show: boolean; notice?: PublishNoticeChoice | null }) {
  return (
    <HubUiProvider messages={hubMessages}>
      <PackagePublishNotice {...props} />
    </HubUiProvider>
  );
}
