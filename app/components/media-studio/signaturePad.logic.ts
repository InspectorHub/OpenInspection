/**
 * Pure logic for the signature pad. The implementation lives with the pad
 * in hub-ui, shared by every signing surface; this module keeps the
 * established import path for the media-studio tests.
 */
export {
  initialSignatureState,
  signatureReducer,
  strokeWidth,
  type SignatureAction,
  type SignatureState,
  type Stroke,
  type StrokePoint,
} from "@core/hub-ui";
