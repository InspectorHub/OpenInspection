import { HubUiProvider, MessageThread as HubMessageThread, type MessageThreadProps as HubMessageThreadProps } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";
import { useDisplayLocale, useDisplayTimeZone } from "~/hooks/useSessionContext";

export type { ThreadMessage } from "@core/hub-ui";

/**
 * Web adapter for the hub-ui message thread — THE chat thread, one component
 * for every portal. This app supplies the viewer's locale and time zone from
 * the session and the message dictionary; the package owns the thread.
 * `direction` is viewer-relative: the client portal flips the API payload's
 * inspector-relative direction before passing, so the package stays one
 * component across portals instead of growing a `viewer` switch.
 */
export type MessageThreadProps = Omit<HubMessageThreadProps, "locale" | "timeZone">;

export function MessageThread(props: MessageThreadProps) {
  const locale = useDisplayLocale();
  const timeZone = useDisplayTimeZone();
  return (
    <HubUiProvider messages={hubMessages}>
      <HubMessageThread {...props} locale={locale} timeZone={timeZone} />
    </HubUiProvider>
  );
}
