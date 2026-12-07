/*
 * The phone stack's position in the URL (#489).
 *
 * The phone layout is a stack — inspection → section → item, one screen at
 * a time. This hook keeps that position in the query string
 * (`?section=<id>` / `?section=<id>&item=<id>`, see `phone-position.ts`),
 * so a reload (or a camera trip that backgrounds the browser, or a
 * low-memory page discard) lands where the inspector was, and the system
 * back button walks up a level instead of leaving the inspection.
 *
 * Forward steps down the stack push a history entry; every other move
 * (back up, sideways, restore) replaces the URL in place, so the back
 * stack never fills with rating advances or section hops.
 *
 * The AppBar back button (`phoneGoBack`) moves the state directly, one
 * level up — it never pops history. The mount's opening is not a step the
 * inspector took, so it replaces the URL instead of pushing an entry for
 * it; popping that entry would land on the plain editor URL (no position)
 * and skip the section level entirely. The browser back button still pops
 * entries the inspector pushed by tapping down the stack, and the popstate
 * handler below applies the position it lands on.
 *
 * Phone only: desktop and tablet keep their rails and never touch the URL.
 *
 * Mount order matters: the layout band starts as the server's remembered
 * band and the browser corrects it right after mount, so `isPhone` is
 * false on the first render. The restore below therefore runs when the
 * phone band first appears, not on mount: by then the resume hook
 * (useItemStepping) has opened the first / last item, and the restore
 * wins over it when the URL names a position — and seeds `prev` from the
 * resume default when the URL names none, so the first sync replaces the
 * URL instead of pushing a history entry for an opening the inspector
 * never navigated to.
 */
import { useCallback, useEffect, useRef } from "react";
import type { useInspectionState } from "../hooks/useInspection";
import { placeToOpen, readLastPlace } from "../hooks/useEditorResume";
import {
  parsePhonePosition,
  buildPhonePositionSearch,
  samePhonePosition,
  isForwardPhoneStep,
  type PhonePosition,
} from "./phone-position";

const NO_POSITION: PhonePosition = { sectionId: null, itemId: null };

export function usePhonePositionUrl(ctx: {
  isPhone: boolean;
  inspectionId: string;
  state: ReturnType<typeof useInspectionState>;
  phoneSectionId: string | null;
  setPhoneSectionId: (id: string | null) => void;
}) {
  const { isPhone, inspectionId, state, phoneSectionId, setPhoneSectionId } = ctx;
  const prevRef = useRef<PhonePosition>(NO_POSITION);
  const restoredRef = useRef(false);
  // The position the restore effect applied, until the state catches up
  // with it (the sync effect's first run still sees the pre-restore state).
  const appliedRef = useRef<PhonePosition | null>(null);
  // The popstate handler reads the state through this ref and subscribes
  // ONCE (below): the state object is a fresh identity on every render,
  // and re-subscribing the listener on every render left it unregistered
  // in the gap between the cleanup and the next setup — a system back
  // press landing in that gap never reached the stack at all.
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  });

  // Restore once, when the phone band first appears: the URL is the
  // position the inspector was at before the reload / camera trip /
  // discard. An unknown section or item (a template edit since) reads as
  // the inspection level, never a crash.
  useEffect(() => {
    if (!isPhone || typeof window === "undefined" || restoredRef.current) return;
    const position = parsePhonePosition(window.location.search);
    const sectionIdx = position.sectionId
      ? state.sections.findIndex((s) => s.id === position.sectionId)
      : -1;
    if (sectionIdx >= 0) {
      const section = state.sections[sectionIdx];
      const itemOk = position.itemId
        ? (section.items ?? []).some((it) => it.id === position.itemId)
        : false;
      const applied: PhonePosition = { sectionId: section.id, itemId: itemOk ? position.itemId : null };
      state.setCurrentSectionIdx(sectionIdx);
      setPhoneSectionId(section.id);
      state.setActiveItemId(applied.itemId);
      prevRef.current = applied;
      appliedRef.current = applied;
    } else {
      // No URL position: seed `prev` from the place the resume hook
      // opened, so syncing it in writes the URL, not a history entry.
      const place = placeToOpen(state.sections, readLastPlace(inspectionId));
      prevRef.current = place ? { sectionId: place.sectionId, itemId: place.itemId } : NO_POSITION;
    }
    restoredRef.current = true;
    // Runs once, when the phone band first appears: the sections are the
    // loader's snapshot, stable for the session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPhone]);

  // Keep the URL on the position. Forward steps push (so back walks up);
  // everything else replaces (so advances and restores leave no trail).
  useEffect(() => {
    if (!isPhone || typeof window === "undefined" || !restoredRef.current) return;
    // The restore just applied a position the state has not caught up with
    // yet (this run still sees the pre-restore render): wait for the
    // re-render instead of clobbering the URL it restores.
    if (appliedRef.current && state.activeItemId === null && phoneSectionId === null) return;
    appliedRef.current = null;
    // An item opened from anywhere else (the Items drawer, the stepper)
    // belongs to its section: adopt the section first, then sync the URL.
    if (state.activeItemId && state.currentSection && phoneSectionId !== state.currentSection.id) {
      setPhoneSectionId(state.currentSection.id);
      return;
    }
    const desired: PhonePosition = state.activeItemId && state.currentSection
      ? { sectionId: state.currentSection.id, itemId: state.activeItemId }
      : phoneSectionId
        ? { sectionId: phoneSectionId, itemId: null }
        : NO_POSITION;
    const current = parsePhonePosition(window.location.search);
    if (samePhonePosition(current, desired)) {
      // Already where the URL says: nothing to write, and `prev` is left
      // alone — the mount commit's first run still sees the pre-resume
      // state, and adopting its empty position here would clobber the
      // `prev` the restore effect seeded from the resume default.
      return;
    }
    const url = buildPhonePositionSearch(window.location.search, desired);
    // An empty search builds to "": passing "" to pushState/replaceState
    // resolves against the document URL — query included — so the section
    // param would survive a trip back to the inspection level. The
    // pathname is the position-less URL.
    const target = url || window.location.pathname;
    if (isForwardPhoneStep(prevRef.current, desired)) {
      window.history.pushState(null, "", target);
    } else {
      window.history.replaceState(null, "", target);
    }
    prevRef.current = desired;
  }, [isPhone, phoneSectionId, state.activeItemId, state.currentSection, setPhoneSectionId]);

  // The system back button: apply the URL it landed on. Subscribes once
  // (the state arrives through stateRef): re-subscribing on every render
  // left the listener unregistered in the cleanup/setup gap, and a back
  // press landing there never reached the stack.
  useEffect(() => {
    if (!isPhone || typeof window === "undefined") return;
    const onPopState = () => {
      const st = stateRef.current;
      const position = parsePhonePosition(window.location.search);
      const sectionIdx = position.sectionId
        ? st.sections.findIndex((s) => s.id === position.sectionId)
        : -1;
      if (sectionIdx >= 0) {
        const section = st.sections[sectionIdx];
        const itemOk = position.itemId
          ? (section.items ?? []).some((it) => it.id === position.itemId)
          : false;
        st.setCurrentSectionIdx(sectionIdx);
        setPhoneSectionId(section.id);
        st.setActiveItemId(itemOk ? position.itemId : null);
        prevRef.current = { sectionId: section.id, itemId: itemOk ? position.itemId : null };
      } else {
        st.setActiveItemId(null);
        setPhoneSectionId(null);
        prevRef.current = NO_POSITION;
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [isPhone, setPhoneSectionId]);

  /**
   * The AppBar back button on a phone. True when it handled the press
   * (item → section, section → inspection); false at the inspection level,
   * where the caller falls through to leaving the editor.
   *
   * It moves the state directly and lets the sync effect replace the URL:
   * popping history here would land on whatever entry sits below the
   * current one, and the mount's opening (a replace, not a push) leaves
   * the plain editor URL below — popping to it would skip the section
   * level entirely.
   */
  const phoneGoBack = useCallback((): boolean => {
    if (!isPhone) return false;
    if (state.activeItemId) {
      if (state.currentSection) setPhoneSectionId(state.currentSection.id);
      state.setActiveItemId(null);
      return true;
    }
    if (phoneSectionId) {
      setPhoneSectionId(null);
      return true;
    }
    return false;
  }, [isPhone, state, phoneSectionId, setPhoneSectionId]);

  return { phoneGoBack };
}
