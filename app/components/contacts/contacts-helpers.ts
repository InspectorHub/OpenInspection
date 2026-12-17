/**
 * Shapes the contacts screens share. The definitions live in hub-ui now (the
 * contacts surfaces are shared with other hosts); this module re-exports them
 * and binds the kind labels to this app's message catalogue so existing
 * import sites are unchanged.
 */
import { kindLabel, ROLE_KINDS, type RoleKind } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

export type { Contact, RoleProfile, MessageTemplateOption } from "@core/hub-ui";

/**
 * What each contact-party kind is CALLED on the contacts screens, resolved at
 * call time so paraglide's locale scope is the request's, not module-load's.
 */
export const KIND_LABEL: Record<RoleKind, () => string> = Object.fromEntries(
  ROLE_KINDS.map((kind) => [kind, () => kindLabel(hubMessages, kind)]),
) as Record<RoleKind, () => string>;
