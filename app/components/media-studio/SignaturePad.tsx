import { forwardRef } from "react";
import {
  HubUiProvider,
  SignaturePad as HubSignaturePad,
  type SignaturePadHandle,
  type SignaturePadProps,
} from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

export type { SignaturePadHandle };

/**
 * The signature canvas, shared with the in-person agreement signing
 * surface through hub-ui; this wrapper only supplies the dictionary.
 */
export const SignaturePad = forwardRef<SignaturePadHandle, SignaturePadProps>(function SignaturePad(
  props,
  ref,
) {
  return (
    <HubUiProvider messages={hubMessages}>
      <HubSignaturePad ref={ref} {...props} />
    </HubUiProvider>
  );
});
