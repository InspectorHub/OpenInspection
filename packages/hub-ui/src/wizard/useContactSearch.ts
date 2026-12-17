import { useRef, useState } from "react";
import { useAnchoredDropdown } from "./useAnchoredDropdown";

/**
 * A debounced Contacts typeahead. The People step runs two of these — the
 * agent and the client — and they were written the same way twice: set the
 * text, open the dropdown at two characters, clear the pending timer, search
 * 300 ms later. Written twice, the second copy is the one that misses the
 * next fix.
 *
 * The search itself is the host's port (`search`): each instance must search
 * independently, so a shared transport that cancels its own in-flight
 * request would blank the other field's results. A search that resolves
 * `undefined` (or rejects) leaves the previous results standing, exactly as
 * a fetcher whose data never arrived did.
 */
export interface ContactSearchController<T> {
  /** Undefined until a search has answered. */
  results: T[] | undefined;
  loading: boolean;
  dropdownOpen: boolean;
  setDropdownOpen: (open: boolean) => void;
  onQueryChange: (value: string) => void;
  anchorRef: ReturnType<typeof useAnchoredDropdown<HTMLInputElement>>["anchorRef"];
  dropdownStyle: ReturnType<typeof useAnchoredDropdown<HTMLInputElement>>["style"];
}

export function useContactSearch<T>(
  search: (query: string) => Promise<T[] | undefined>,
  /** Called with every keystroke, before the debounce — the caller owns the text. */
  onText: (value: string) => void,
): ContactSearchController<T> {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [results, setResults] = useState<T[] | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  // Only the latest search may land: a slow answer to an earlier query must
  // not overwrite the suggestions for the text now in the field.
  const searchSeq = useRef(0);
  // The suggestion list is portaled out of the wizard's scrolling body, so it
  // has to be told where the field is. `anchorRef` goes on the input.
  const { anchorRef, style } = useAnchoredDropdown<HTMLInputElement>(dropdownOpen);

  function onQueryChange(value: string) {
    onText(value);
    const q = value.trim();
    setDropdownOpen(q.length >= 2);
    if (timer.current) clearTimeout(timer.current);
    if (q.length >= 2) {
      timer.current = setTimeout(() => {
        const seq = ++searchSeq.current;
        setLoading(true);
        search(q).then(
          (found) => {
            if (searchSeq.current !== seq) return;
            setLoading(false);
            if (found !== undefined) setResults(found);
          },
          () => {
            if (searchSeq.current === seq) setLoading(false);
          },
        );
      }, 300);
    }
  }

  return { results, loading, dropdownOpen, setDropdownOpen, onQueryChange, anchorRef, dropdownStyle: style };
}
