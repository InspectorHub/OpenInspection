/**
 * The photo source the inspector used last, remembered for the session
 * (#494). The add tile goes straight to it — camera or library — instead
 * of costing a chooser tap per shot; a long-press on the tile still opens
 * the chooser. Session storage, not local: a new visit starts undecided
 * (the chooser), and the choice never leaves the device.
 *
 * Burst is not a source here: it opens its own overlay, not an input.
 */
export type PhotoSourceChoice = 'camera' | 'library';

const KEY = 'oi:photo-source';

export function readPhotoSource(): PhotoSourceChoice | null {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(KEY);
    return raw === 'camera' || raw === 'library' ? raw : null;
  } catch {
    return null;
  }
}

export function rememberPhotoSource(source: PhotoSourceChoice): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(KEY, source);
  } catch {
    // Private mode or a full store: the fast path just does not engage.
  }
}

export function forgetPhotoSource(): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing to forget through.
  }
}
