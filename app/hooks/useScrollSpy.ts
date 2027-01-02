import { useEffect, useState } from "react";

/**
 * Tracks which section id is "current" within a scroll container: the
 * section occupying the largest share of the visible viewport. The old
 * activation-line rule (last section whose top passed `topOffset`) kept
 * the previous tab lit while the next section already filled the screen
 * below a short tail of its predecessor — the highlighted tab named a
 * section the reader had effectively left. One exception: a section
 * whose top sits in the anchor window (at the viewport top, within
 * `topOffset`) is the section a nav jump just landed on — a short
 * section there occupies less of the screen than its taller neighbour
 * below, and largest-share alone would light the neighbour's tab for
 * the section the reader explicitly chose. `topOffset` also breaks the
 * no-section-visible case (a gap between sections): the last section
 * whose top passed the line. `getRoot` sets the viewport reference
 * (the window when it returns null); the scroll listener is always a
 * capture-phase window listener so it fires regardless of which element
 * scrolls (scroll events don't bubble). Returns the first id until a
 * scroll settles, or null when there are no ids.
 */
export function useScrollSpy(
  ids: string[],
  opts: { getRoot: () => HTMLElement | null; topOffset: number },
): string | null {
  const { getRoot, topOffset } = opts;
  const [active, setActive] = useState<string | null>(ids[0] ?? null);
  const key = ids.join("|");

  useEffect(() => {
    if (ids.length === 0) {
      setActive(null);
      return;
    }
    const root = getRoot();

    function compute() {
      const rootRect = root?.getBoundingClientRect();
      const viewTop = rootRect ? rootRect.top : 0;
      const viewBottom = rootRect ? rootRect.bottom : window.innerHeight;
      let current = ids[0];
      let bestVisible = 0;
      let lastPassed = ids[0];
      let anchored: string | null = null;
      for (const id of ids) {
        const el = document.getElementById(id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        const top = rect.top - viewTop;
        if (top <= topOffset) lastPassed = id;
        // Anchored only when the section actually intersects the
        // viewport: a top inside the anchor window but below the
        // viewport bottom (topOffset taller than the viewport) is not
        // the section being read.
        if (top >= 0 && top <= topOffset
          && rect.bottom > viewTop && rect.top < viewBottom) anchored = id;
        const visible = Math.min(rect.bottom, viewBottom) - Math.max(rect.top, viewTop);
        if (visible > bestVisible) {
          bestVisible = visible;
          current = id;
        }
      }
      setActive(anchored ?? (bestVisible > 0 ? current : lastPassed));
    }

    compute();
    // capture:true catches scroll from any scroller (events don't bubble).
    window.addEventListener("scroll", compute, { passive: true, capture: true });
    return () => window.removeEventListener("scroll", compute, { capture: true } as EventListenerOptions);
  }, [key, getRoot, topOffset]);

  return active;
}
