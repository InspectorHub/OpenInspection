/**
 * The per-tier comment proposals behind `EquipmentCheckGroup`: which
 * tiers propose a report comment, the checked state that survives in
 * the session entry, the confirmed-recall auto-add, and keeping a kept
 * comment in sync when a notice leaves its tier. Split from the panel
 * for the size ratchet; state and effects that are not proposal-shaped
 * stay in the group component.
 */
import { useEffect, useRef, type RefObject } from "react";
import type {
  EquipmentRecallNotice, EquipmentRecallResult,
} from "../../data-source-types";
import type { CustomDefect } from "../../shared/custom-defects";
import {
  buildEquipmentComment, chooseEquipmentCategory,
  equipmentCommentPrechecked, readEquipmentSession,
  type EquipmentCategoryLike, type EquipmentCheckSessionEntry,
} from "./equipment-check-logic";
import type { EquipmentCheckPanelProps } from "./equipment-check-types";
import type { FieldResources } from "../../field-resources";
import type { MadeAfterAnswer } from "./EquipmentCheckViews";

export interface EquipmentProposalsDeps {
  entry: EquipmentCheckSessionEntry | undefined;
  result: Extract<EquipmentRecallResult, { ok: true }> | undefined;
  tier: "recall" | "possible" | "none" | null;
  activeNotices: EquipmentRecallNotice[];
  levelOf: (notice: EquipmentRecallNotice) => string;
  brand: string;
  model: string;
  serial: string;
  confirmedMadeByYear: number | undefined;
  customDefects: CustomDefect[];
  defectCategories?: EquipmentCategoryLike[];
  readOnly: boolean;
  sessionKey: string;
  storeEntry: (key: string, next: EquipmentCheckSessionEntry) => void;
  autoAddedKeys: RefObject<Set<string>>;
  toggleLatch: (action: () => void) => void;
  onAddCustomDefect: EquipmentCheckPanelProps["onAddCustomDefect"];
  onUpdateCustomDefect: EquipmentCheckPanelProps["onUpdateCustomDefect"];
  onToggleCustomDefect: EquipmentCheckPanelProps["onToggleCustomDefect"];
  resource: FieldResources["equipmentCheck"];
  notMatch: Record<string, "recorded" | "failed" | "busy">;
  setNotMatch: (
    update: (prev: Record<string, "recorded" | "failed" | "busy">)
      => Record<string, "recorded" | "failed" | "busy">,
  ) => void;
  setMadeAfter: (
    update: (prev: Record<string, MadeAfterAnswer>)
      => Record<string, MadeAfterAnswer>,
  ) => void;
}

export function useEquipmentProposals(deps: EquipmentProposalsDeps) {
  const {
    entry, result, tier, activeNotices, levelOf, brand, model, serial,
    confirmedMadeByYear, customDefects, defectCategories, readOnly,
    sessionKey, storeEntry, autoAddedKeys, toggleLatch,
    onAddCustomDefect, onUpdateCustomDefect, onToggleCustomDefect,
    resource, notMatch, setNotMatch, setMadeAfter,
  } = deps;
type ProposalTier = "recall" | "possible" | "none";
type ProposalState = {
  commentId?: string; commentAdded?: boolean; commentDismissed?: boolean;
};
const proposalStateFor = (proposalTier: ProposalTier): ProposalState =>
  entry?.proposalByTier?.[proposalTier]
  ?? (entry && proposalTier === entry.result.tier
    ? {
        ...(entry.commentId !== undefined ? { commentId: entry.commentId } : {}),
        ...(entry.commentAdded !== undefined ? { commentAdded: entry.commentAdded } : {}),
        ...(entry.commentDismissed !== undefined
          ? { commentDismissed: entry.commentDismissed }
          : {}),
      }
    : {});
// Latest defects and removed notices, for async completions: a
// not-a-match request resolving after the inspector edited the kept
// comment (or removed another notice) must act on current state, not
// the state captured when the request started.
const customDefectsRef = useRef(customDefects);
customDefectsRef.current = customDefects;
const removedNoticeIds = useRef(new Map<string, Set<string>>());
// The last comment wording this hook wrote per tier: overlapping
// not-a-match completions each rewrite from the previous wording,
// which the captured proposal no longer matches.
const lastWrittenComment = useRef(new Map<string, string>());

function storeProposalState(proposalTier: ProposalTier, patch: ProposalState) {
  // Merge into the latest session entry: a recheck may have stored a
  // newer result/checkedDate since this closure captured `entry`, and
  // writing the captured entry back would restore the old conclusion.
  const latest = readEquipmentSession(sessionKey) ?? entry;
  if (!latest) return;
  const latestState = latest.proposalByTier?.[proposalTier]
    ?? (proposalTier === latest.result.tier
      ? {
          ...(latest.commentId !== undefined ? { commentId: latest.commentId } : {}),
          ...(latest.commentAdded !== undefined ? { commentAdded: latest.commentAdded } : {}),
          ...(latest.commentDismissed !== undefined
            ? { commentDismissed: latest.commentDismissed }
            : {}),
        }
      : {});
  const nextState = { ...latestState, ...patch };
  storeEntry(sessionKey, {
    ...latest,
    proposalByTier: { ...latest.proposalByTier, [proposalTier]: nextState },
    // The legacy fields mirror the result tier's proposal, so a recheck
    // that changes tier still remembers each tier's state separately.
    ...(proposalTier === latest.result.tier
      ? {
          commentId: nextState.commentId,
          commentAdded: nextState.commentAdded,
          commentDismissed: nextState.commentDismissed,
        }
      : {}),
  });
}

const buildTierProposal = (
  proposalTier: ProposalTier,
  notices: readonly EquipmentRecallNotice[],
) => (entry && result
  ? buildEquipmentComment({
      tier: proposalTier,
      brand,
      model,
      serial: serial || undefined,
      notices: proposalTier === "none" ? [] : notices,
      dataAsOf: result.dataAsOf,
      checkedDate: entry.checkedDate,
      ...(result.sources
        ? {
            sources: {
              cpsc: result.sources.cpsc.available,
              healthCanada: result.sources.healthCanada.available,
            },
          }
        : {}),
      ...(proposalTier === "possible" && confirmedMadeByYear !== undefined
        ? { confirmedMadeByYear }
        : {}),
    })
  : null);

// One proposal per tier present: a definite recall's comment quotes only
// definite notices, a possible recall beside it gets its own unchecked
// comment, and setting one aside never cancels the other.
const proposals = (["recall", "possible", "none"] as const).flatMap((proposalTier) => {
  if (!tier || !entry || !result) return [];
  const notices = activeNotices.filter((notice) => levelOf(notice) === proposalTier);
  if (proposalTier === "none" ? tier !== "none" || result.stale : notices.length === 0) {
    return [];
  }
  const proposal = buildTierProposal(proposalTier, notices);
  if (!proposal) return [];
  const state = proposalStateFor(proposalTier);
  const keptDefect = customDefects.find(
    (d) =>
      (state.commentId !== undefined && d.id === state.commentId) ||
      (d.title === proposal.title && (d.comment ?? "") === proposal.comment),
  );
  return [{
    tier: proposalTier,
    proposal,
    category: chooseEquipmentCategory(defectCategories, proposalTier),
    keptDefect,
    checked: keptDefect !== undefined && keptDefect.included !== false,
    state,
  }];
});
const canPropose = Boolean(onAddCustomDefect || onToggleCustomDefect);
const recallProposal = proposals.find((p) => p.tier === "recall");

// A confirmed recall starts checked: add its comment once, unless the
// inspector already unchecked it or the comment is already on the item.
useEffect(() => {
  if (!recallProposal?.category || !entry || readOnly || !onAddCustomDefect) return;
  if (!equipmentCommentPrechecked("recall")) return;
  if (recallProposal.state.commentAdded || recallProposal.state.commentDismissed) return;
  if (recallProposal.keptDefect) return;
  if (autoAddedKeys.current.has(sessionKey)) return;
  autoAddedKeys.current.add(sessionKey);
  onAddCustomDefect({
    title: recallProposal.proposal.title,
    comment: recallProposal.proposal.comment,
    category: recallProposal.category.id,
  });
  storeProposalState("recall", { commentAdded: true });
  // storeProposalState and the proposal are rebuilt each render; the
  // guards above (session entry + autoAddedKeys) make this once-only.
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [tier, sessionKey, readOnly, onAddCustomDefect, recallProposal?.keptDefect?.id]);

// Adopt the id of a defect this session added once it is visible, so
// unchecking still finds it after the inspector edits its wording.
const adoptable = proposals
  .filter((p) => p.state.commentAdded && !p.state.commentId && p.keptDefect)
  .map((p) => `${p.tier}:${p.keptDefect?.id}`)
  .join(",");
useEffect(() => {
  for (const p of proposals) {
    if (p.state.commentAdded && !p.state.commentId && p.keptDefect) {
      storeProposalState(p.tier, { commentId: p.keptDefect.id });
    }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [adoptable, sessionKey]);

// Two clicks in one frame meet the latch before customDefects can
// reflect the first add, so the comment is added once, not twice.
function toggleProposal(proposalTier: ProposalTier, checked: boolean) {
  toggleLatch(() => applyProposalToggle(proposalTier, checked));
}

function applyProposalToggle(proposalTier: ProposalTier, checked: boolean) {
  const current = proposals.find((p) => p.tier === proposalTier);
  if (!current?.category || !entry || readOnly) return;
  if (checked) {
    if (current.keptDefect) onToggleCustomDefect?.(current.keptDefect.id, true);
    else {
      onAddCustomDefect?.({
        title: current.proposal.title,
        comment: current.proposal.comment,
        category: current.category.id,
      });
    }
    storeProposalState(proposalTier, {
      commentAdded: true,
      commentDismissed: false,
      ...(current.keptDefect ? { commentId: current.keptDefect.id } : {}),
    });
  } else {
    if (current.keptDefect) onToggleCustomDefect?.(current.keptDefect.id, false);
    storeProposalState(proposalTier, {
      commentDismissed: true,
      ...(current.keptDefect ? { commentId: current.keptDefect.id } : {}),
    });
  }
}

/**
 * A notice leaving a tier (not-a-match, made-after-yes) or joining its
 * wording (made-after-no) must reach the comment already on the item:
 * toggle that tier's comment off when nothing of the tier remains, or
 * rewrite it without the notice — only when its wording is still the
 * proposal's own, never over the inspector's edits. Other tiers' comments
 * are not touched.
 */
function syncTierComment(
  proposalTier: ProposalTier,
  remaining: readonly EquipmentRecallNotice[],
  confirmedYear?: number,
) {
  const current = proposals.find((p) => p.tier === proposalTier);
  if (!current?.checked || !current.keptDefect || readOnly) return;
  // Re-read the kept defect: edits or exclusion since this closure was
  // built are the inspector's, and neither exclusion nor rewrite may
  // overwrite them.
  const keptNow = customDefectsRef.current.find((d) => d.id === current.keptDefect?.id);
  if (!keptNow || keptNow.included === false) return;
  const keptComment = keptNow.comment ?? "";
  if (keptComment !== current.proposal.comment
    && keptComment !== lastWrittenComment.current.get(
      JSON.stringify([sessionKey, proposalTier]))) return;
  if (remaining.length === 0) {
    applyProposalToggle(proposalTier, false);
    return;
  }
  if (!onUpdateCustomDefect || !entry || !result) return;
  const next = buildEquipmentComment({
    tier: proposalTier,
    brand,
    model,
    serial: serial || undefined,
    notices: remaining,
    dataAsOf: result.dataAsOf,
    checkedDate: entry.checkedDate,
    ...(result.sources
      ? {
          sources: {
            cpsc: result.sources.cpsc.available,
            healthCanada: result.sources.healthCanada.available,
          },
        }
      : {}),
    ...(proposalTier === "possible" && confirmedYear !== undefined
      ? { confirmedMadeByYear: confirmedYear }
      : {}),
  });
  if (next.comment === keptComment) return;
  lastWrittenComment.current.set(
    JSON.stringify([sessionKey, proposalTier]), next.comment);
  onUpdateCustomDefect({
    id: keptNow.id,
    title: next.title,
    comment: next.comment,
    category: keptNow.category,
    included: true,
  });
}

async function reportNotMatch(notice: EquipmentRecallNotice) {
  if (!resource?.reportNotMatch || notMatch[notice.id] === "busy") return;
  // Capture the session this report belongs to: a completion landing
  // after the equipment changed must not remove the notice from the
  // new session's proposal.
  const sessionAtStart = sessionKey;
  setNotMatch((prev) => ({ ...prev, [notice.id]: "busy" }));
  const recorded = await resource.reportNotMatch({
    noticeId: notice.id,
    brand,
    model,
    ...(serial ? { serial } : {}),
  }).catch(() => false);
  setNotMatch((prev) => ({
    ...prev,
    [notice.id]: recorded ? "recorded" : "failed",
  }));
  // A notice reported as not a match must not stay in the report
  // through its tier's proposal — and only that tier's: a definite
  // recall beside it keeps its comment exactly as it was.
  if (recorded) {
    // Concurrent removals accumulate: each completion filters out every
    // notice removed so far, never restoring another's.
    const removedForSession = removedNoticeIds.current.get(sessionAtStart)
      ?? new Set<string>();
    removedForSession.add(notice.id);
    removedNoticeIds.current.set(sessionAtStart, removedForSession);
    const noticeTier = levelOf(notice) === "recall" ? "recall" : "possible";
    syncTierComment(
      noticeTier,
      activeNotices.filter(
        (n) => !(removedNoticeIds.current.get(sessionAtStart)?.has(n.id))
          && levelOf(n) === noticeTier,
      ),
      confirmedMadeByYear,
    );
  }
}

function answerMadeAfter(notice: EquipmentRecallNotice, answer: MadeAfterAnswer) {
  // Positive serial evidence stands: made-after does not dismiss a
  // notice whose serial scope contains the recorded serial.
  if (answer === "yes" && notice.serialInScope) return;
  setMadeAfter((prev) => ({ ...prev, [notice.id]: answer }));
  const remaining = activeNotices.filter(
    (n) => n.id !== notice.id && levelOf(n) === "possible",
  );
  if (answer === "yes") {
    syncTierComment("possible", remaining, confirmedMadeByYear);
  } else if (answer === "no" && notice.scopeEndYear) {
    const confirmed = [confirmedMadeByYear, notice.scopeEndYear]
      .filter((y): y is number => y !== undefined)
      .sort((a, b) => a - b)[0];
    syncTierComment(
      "possible",
      activeNotices.filter((n) => levelOf(n) === "possible"),
      confirmed,
    );
  }
}

  return {
    proposals, canPropose, toggleProposal,
    reportNotMatch, answerMadeAfter,
  };
}
