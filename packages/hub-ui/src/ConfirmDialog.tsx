import type { ComponentProps } from "react";
import { ConfirmDialog as SharedConfirmDialog } from "@inspectorhub/shared-ui";
import { useHubMessages } from "./messages";

/**
 * The shared confirm dialog with this package's dictionary supplying the
 * default button labels, so hub surfaces never ship untranslated chrome.
 */
export function ConfirmDialog(
  props: Omit<ComponentProps<typeof SharedConfirmDialog>, "defaultConfirmLabel" | "defaultCancelLabel">,
) {
  const messages = useHubMessages();
  return (
    <SharedConfirmDialog
      {...props}
      defaultConfirmLabel={messages.common_delete()}
      defaultCancelLabel={messages.common_cancel()}
    />
  );
}
