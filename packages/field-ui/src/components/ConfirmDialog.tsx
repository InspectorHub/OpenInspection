import type { ComponentProps } from "react";
import { ConfirmDialog as SharedConfirmDialog } from "@core/shared-ui";
import { m } from "../i18n";

/**
 * The confirm dialog lives in shared-ui now (the hub surfaces need it too);
 * this wrapper supplies the editor catalogue's default button labels so every
 * existing call site keeps its translated Cancel/Delete without passing them.
 */
export function ConfirmDialog(
  props: Omit<ComponentProps<typeof SharedConfirmDialog>, "defaultConfirmLabel" | "defaultCancelLabel">,
) {
  return (
    <SharedConfirmDialog
      {...props}
      defaultConfirmLabel={m.common_delete()}
      defaultCancelLabel={m.common_cancel()}
    />
  );
}
