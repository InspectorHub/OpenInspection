import { createContext, useContext, type ReactNode } from "react";
import type { HubMessagesFirstHalf } from "./hub-messages";
import type { HubMessagesSecondHalf } from "./hub-messages-rest";

/** Every user-facing string the hub surfaces render; see hub-messages.ts. */
export interface HubMessages extends HubMessagesFirstHalf, HubMessagesSecondHalf {}
export type { HubMessagesSecondHalf } from "./hub-messages-rest";

const HubMessagesContext = createContext<HubMessages | null>(null);

export function HubUiProvider({ messages, children }: { messages: HubMessages; children: ReactNode }) {
  return <HubMessagesContext.Provider value={messages}>{children}</HubMessagesContext.Provider>;
}

/** The injected dictionary. Throws outside `HubUiProvider` — a surface rendered
 *  without words is a wiring bug, and failing loudly beats blank labels. */
export function useHubMessages(): HubMessages {
  const messages = useContext(HubMessagesContext);
  if (!messages) throw new Error("hub-ui: render inside <HubUiProvider messages={...}>.");
  return messages;
}
