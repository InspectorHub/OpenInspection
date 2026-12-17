import type { ComponentProps } from "react";
import { HubUiProvider, QuotaExceededPanel as HubQuotaExceededPanel } from "@core/hub-ui";
import { useDisplayLocale, useDisplayTimeZone } from "~/hooks/useSessionContext";
import { hubMessages } from "~/components/hub-ui-messages";

/** Web adapter: supplies the viewer's locale/zone and the dictionary. */
export function QuotaExceededPanel(
  props: Omit<ComponentProps<typeof HubQuotaExceededPanel>, "locale" | "timeZone">,
) {
  const locale = useDisplayLocale();
  const timeZone = useDisplayTimeZone();
  return (
    <HubUiProvider messages={hubMessages}>
      <HubQuotaExceededPanel {...props} locale={locale} timeZone={timeZone} />
    </HubUiProvider>
  );
}
