import { HubUiProvider, AllowanceResetNote as HubAllowanceResetNote } from "@core/hub-ui";
import { useDisplayLocale, useDisplayTimeZone } from "~/hooks/useSessionContext";
import { hubMessages } from "~/components/hub-ui-messages";

/** Web adapter: supplies the viewer's locale/zone and the message dictionary. */
export function AllowanceResetNote({ resetsAt, className }: { resetsAt: string; className?: string }) {
  const locale = useDisplayLocale();
  const timeZone = useDisplayTimeZone();
  return (
    <HubUiProvider messages={hubMessages}>
      <HubAllowanceResetNote resetsAt={resetsAt} className={className} locale={locale} timeZone={timeZone} />
    </HubUiProvider>
  );
}
