// @vitest-environment happy-dom
/**
 * Mobile list rating beside Speed Mode: the checklist top switches between
 * the two, the choice is remembered in the tenant inspection prefs (the
 * same store Clone last reads), and a rating tapped in the list is the
 * same write Speed Mode makes — same `setRating` call, same Undo toast
 * restoring the exact previous value, same defect pause expanding under
 * the row instead of being bypassed. Desktop and read-only reports keep
 * the plain list.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { m } from "../i18n";
import { readResultMap, setRating as bindingSetRating } from "../collab/results-binding";
import { createEmptyEditorData, createFakePrefs, type FakePrefs } from "../testing/fake-data-source";
import type { EditorData } from "../data-source";
import { mountForRatings, type RatingMount } from "./FieldEditor.rating.fixtures";
import { renderToString } from "react-dom/server";
import { SyncedDraft } from "./FieldEditor.inline-rating";
import { EMPTY_DEFECT_DRAFT } from "../components/editor/SpeedModeInlineArea";

const ratingCalls = vi.hoisted(() => [] as unknown[][]);
vi.mock("../collab/collab-findings-api", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../collab/collab-findings-api")>();
  return {
    ...mod,
    buildCollabFindingsApi: (...args: Parameters<typeof mod.buildCollabFindingsApi>) => {
      const api = mod.buildCollabFindingsApi(...args);
      return {
        ...api,
        setRating: (...a: Parameters<typeof api.setRating>) => {
          ratingCalls.push(a);
          api.setRating(...a);
        },
      };
    },
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "mediaDevices");
  ratingCalls.length = 0;
  window.history.replaceState(null, "", "/");
});

const DATA: EditorData = createEmptyEditorData({
  inspection: { id: "insp-1", propertyAddress: "1 Main St", propertyType: "single_family" },
  resultId: "res-1",
  schema: {
    sections: [
      {
        id: "s1",
        title: "Roofing",
        items: [
          { id: "i1", label: "Flashing condition", type: "rich" },
          { id: "i2", label: "Gutter condition", type: "rich" },
        ],
      },
      {
        id: "s2",
        title: "Attic",
        items: [{ id: "i3", label: "Insulation depth", type: "rich" }],
      },
    ],
  },
  ratingLevels: [
    { id: "ok", label: "Satisfactory", color: "#0a0", severity: "good" },
    { id: "mon", label: "Monitor", color: "#aa0", severity: "marginal", pausesAdvance: true },
    { id: "def", label: "Defect", color: "#a00", severity: "significant", isDefect: true, pausesAdvance: true },
  ],
});

function mountPhone(prefs: FakePrefs = createFakePrefs()): RatingMount & { prefs: FakePrefs } {
  const h = mountForRatings(390, { data: DATA, resources: { prefs } });
  return { ...h, prefs };
}

/** The phone opens on the first item; Back walks up to the section checklist. */
async function openChecklist() {
  fireEvent.click(await screen.findByRole("button", { name: m.common_back() }));
  await screen.findByRole("radiogroup", { name: m.editor_rating_mode_aria() });
}

const modeGroup = () => screen.getByRole("radiogroup", { name: m.editor_rating_mode_aria() });
const listGroup = (label: string) => screen.getByRole("radiogroup", { name: m.editor_inline_rating_aria({ label }) });
const docEntry = (h: RatingMount, section: string, id: string) => readResultMap(h.doc())[`_default:${section}:${id}`];

async function switchToListRating() {
  fireEvent.click(within(modeGroup()).getByRole("radio", { name: m.editor_rating_mode_list() }));
  await screen.findByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) });
}

describe("SyncedDraft server snapshot", () => {
  it("renderToString uses the stable empty draft instead of throwing for a missing getServerSnapshot", () => {
    const seen: unknown[] = [];
    const html = renderToString(
      <SyncedDraft draftKey="u1:s1:i1" draftsRef={{ current: {} }} listenersRef={{ current: new Set() }}>
        {(draft) => {
          seen.push(draft);
          return <span>{draft.title || "empty"}</span>;
        }}
      </SyncedDraft>,
    );
    expect(html).toContain("empty");
    expect(seen[0]).toBe(EMPTY_DEFECT_DRAFT);
  });
});

describe("mobile list rating", () => {
  it("defaults to Speed Mode: plain checklist, no inline radios, existing entry untouched", async () => {
    mountPhone();
    await openChecklist();
    expect(within(modeGroup()).getByRole("radio", { name: m.editor_rating_mode_speed() }).getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) })).toBeNull();
    expect(screen.getAllByText("Flashing condition").length).toBeGreaterThan(0);
  });

  it("switching to List rating shows the rows and remembers the choice in prefs", async () => {
    const h = mountPhone();
    await openChecklist();
    await switchToListRating();
    expect(within(modeGroup()).getByRole("radio", { name: m.editor_rating_mode_list() }).getAttribute("aria-checked")).toBe("true");
    await waitFor(() => expect(h.prefs.patches).toContainEqual({ mobileRatingMode: "inline" }));
    expect((await h.prefs.load()).mobileRatingMode).toBe("inline");
  });

  it("a remembered inline preference opens in list rating without switching", async () => {
    mountPhone(createFakePrefs({ mobileRatingMode: "inline" }));
    await openChecklist();
    expect(await screen.findByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) })).toBeTruthy();
  });

  it("rating in the list is the same write Speed Mode makes, and Undo restores the unrated state", async () => {
    const h = mountPhone();
    await openChecklist();
    await switchToListRating();
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Satisfactory" }));
    await waitFor(() => expect(ratingCalls).toEqual([["s1", "i1", "ok"]]));
    expect(docEntry(h, "s1", "i1")).toEqual({ rating: "ok" });
    // Still on the checklist: rating did not open the item.
    expect(screen.getByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Gutter condition" }) })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: m.common_undo() }));
    await waitFor(() => expect(ratingCalls).toEqual([["s1", "i1", "ok"], ["s1", "i1", null]]));
    expect(docEntry(h, "s1", "i1")?.rating ?? null).toBeNull();
  });

  it("Undo after a re-rate restores the exact previous rating, not just unrated", async () => {
    const h = mountPhone(createFakePrefs({ mobileRatingMode: "inline" }));
    await openChecklist();
    await screen.findByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) });
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Satisfactory" }));
    await waitFor(() => expect(docEntry(h, "s1", "i1")?.rating).toBe("ok"));
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Monitor" }));
    await waitFor(() => expect(docEntry(h, "s1", "i1")?.rating).toBe("mon"));
    fireEvent.click(await screen.findByRole("button", { name: m.common_undo() }));
    await waitFor(() => expect(docEntry(h, "s1", "i1")?.rating).toBe("ok"));
  });

  it("a defect rating expands the defect prompt under the row; Ignore persists and collapses it", async () => {
    const h = mountPhone(createFakePrefs({ mobileRatingMode: "inline" }));
    await openChecklist();
    await screen.findByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) });
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Defect" }));
    // The same inline defect area Speed Mode pauses on, under this row.
    const stack = screen.getByTestId("phone-stack");
    expect(await within(stack).findByTestId("speedmode-inline-area")).toBeTruthy();
    expect(within(stack).getByText(m.editor_speedmode_inline_defect_heading())).toBeTruthy();
    expect(docEntry(h, "s1", "i1")?.rating).toBe("def");
    fireEvent.click(within(stack).getByRole("button", { name: m.editor_defect_prompt_ignore() }));
    await waitFor(() => expect(within(stack).queryByTestId("speedmode-inline-area")).toBeNull());
    expect(docEntry(h, "s1", "i1")?.defectPromptDismissed).toBe(true);
    // Ignored means ignored: rating away and back to Defect does not reopen it.
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Satisfactory" }));
    await waitFor(() => expect(docEntry(h, "s1", "i1")?.rating).toBe("ok"));
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Defect" }));
    await waitFor(() => expect(docEntry(h, "s1", "i1")?.rating).toBe("def"));
    expect(within(stack).queryByTestId("speedmode-inline-area")).toBeNull();
  });

  it("Continue collapses the defect prompt and Up next has moved to the next unrated item", async () => {
    mountPhone(createFakePrefs({ mobileRatingMode: "inline" }));
    await openChecklist();
    await screen.findByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) });
    expect(screen.getByRole("button", { name: new RegExp(m.editor_inline_up_next_item({ label: "Flashing condition" })) })).toBeTruthy();
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Defect" }));
    const stack = screen.getByTestId("phone-stack");
    expect(await within(stack).findByTestId("speedmode-inline-area")).toBeTruthy();
    fireEvent.click(within(stack).getByRole("button", { name: m.common_continue() }));
    await waitFor(() => expect(within(stack).queryByTestId("speedmode-inline-area")).toBeNull());
    expect(screen.getByRole("button", { name: new RegExp(m.editor_inline_up_next_item({ label: "Gutter condition" })) })).toBeTruthy();
  });

  it("a monitor rating pauses for notes under the row, like Speed Mode; Continue collapses it", async () => {
    const h = mountPhone(createFakePrefs({ mobileRatingMode: "inline" }));
    await openChecklist();
    await screen.findByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) });
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Monitor" }));
    const stack = screen.getByTestId("phone-stack");
    expect(await within(stack).findByTestId("speedmode-inline-area")).toBeTruthy();
    expect(within(stack).getByText(m.editor_speedmode_inline_monitor_heading())).toBeTruthy();
    expect(docEntry(h, "s1", "i1")?.rating).toBe("mon");
    fireEvent.click(within(stack).getByRole("button", { name: m.common_continue() }));
    await waitFor(() => expect(within(stack).queryByTestId("speedmode-inline-area")).toBeNull());
  });

  it("any row can be rated out of order; Up next stays on the first unrated item", async () => {
    const h = mountPhone(createFakePrefs({ mobileRatingMode: "inline" }));
    await openChecklist();
    await screen.findByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Gutter condition" }) });
    fireEvent.click(within(listGroup("Gutter condition")).getByRole("radio", { name: "Satisfactory" }));
    await waitFor(() => expect(docEntry(h, "s1", "i2")?.rating).toBe("ok"));
    expect(screen.getByRole("button", { name: new RegExp(m.editor_inline_up_next_item({ label: "Flashing condition" })) })).toBeTruthy();
  });

  it("rating away from Defect with a defect note shows the leave-defect prompt under the row", async () => {
    const h = mountPhone(createFakePrefs({ mobileRatingMode: "inline" }));
    await openChecklist();
    await screen.findByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) });
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Defect" }));
    const stack = screen.getByTestId("phone-stack");
    const area = await within(stack).findByTestId("speedmode-inline-area");
    // Add a defect note through the pause form (Safety by default in this flow).
    const expand = within(area).queryByRole("button", { name: m.editor_speedmode_inline_add_defect_note() });
    if (expand) fireEvent.click(expand);
    fireEvent.change(within(area).getByPlaceholderText(m.editor_customdefect_title_placeholder()), { target: { value: "Flashing lifted" } });
    fireEvent.click(within(area).getByRole("button", { name: m.editor_customdefect_add() }));
    await waitFor(() => expect(docEntry(h, "s1", "i1")?.customComments).toBeTruthy());
    fireEvent.click(within(stack).getByRole("button", { name: m.common_continue() }));
    await waitFor(() => expect(within(stack).queryByTestId("speedmode-inline-area")).toBeNull());
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Satisfactory" }));
    expect(await within(stack).findByTestId("inline-leave-prompt")).toBeTruthy();
    fireEvent.click(within(stack).getByRole("button", { name: m.editor_leave_defect_keep() }));
    await waitFor(() => expect(within(stack).queryByTestId("inline-leave-prompt")).toBeNull());
    expect(docEntry(h, "s1", "i1")?.rating).toBe("ok");
  });

  it("rating from the Items drawer keeps Undo inside the drawer, above its sheet", async () => {
    const h = mountPhone(createFakePrefs({ mobileRatingMode: "inline" }));
    // The phone opens on the first item; the bottom bar opens the Items drawer.
    fireEvent.click(await screen.findByRole("button", { name: m.editor_mobile_drawer_items() }));
    const drawer = await screen.findByRole("dialog", { name: m.editor_route_drawer_items() });
    const group = await within(drawer).findByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) });
    fireEvent.click(within(group).getByRole("radio", { name: "Satisfactory" }));
    const undo = await within(drawer).findByRole("button", { name: m.common_undo() });
    fireEvent.click(undo);
    await waitFor(() => expect(docEntry(h, "s1", "i1")?.rating ?? null).toBeNull());
  });

  it("switching to Speed Mode opens Speed Mode and remembers the choice", async () => {
    const h = mountPhone(createFakePrefs({ mobileRatingMode: "inline" }));
    await openChecklist();
    await screen.findByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) });
    fireEvent.click(within(modeGroup()).getByRole("radio", { name: m.editor_rating_mode_speed() }));
    expect(await screen.findByRole("dialog", { name: m.editor_speedmode_aria_label() })).toBeTruthy();
    await waitFor(() => expect(h.prefs.patches).toContainEqual({ mobileRatingMode: "speed" }));
    // Exiting returns to the plain checklist in Speed Mode.
    fireEvent.click(screen.getByRole("button", { name: m.editor_speedmode_exit() }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: m.editor_speedmode_aria_label() })).toBeNull());
    expect(screen.queryByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) })).toBeNull();
  });

  it("finishing a section offers the next section (layered Next), which opens its checklist", async () => {
    mountPhone(createFakePrefs({ mobileRatingMode: "inline" }));
    await openChecklist();
    await screen.findByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) });
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Satisfactory" }));
    fireEvent.click(within(listGroup("Gutter condition")).getByRole("radio", { name: "Satisfactory" }));
    const next = await screen.findByRole("button", {
      name: new RegExp(m.editor_inline_next_section({ section: "Attic", count: 1 })),
    });
    fireEvent.click(next);
    expect(await screen.findByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Insulation depth" }) })).toBeTruthy();
  });

  it("switching mode while the preference save fails (offline) keeps the chosen mode for the session and says the save failed", async () => {
    const prefs = createFakePrefs();
    prefs.failPatch("offline");
    const h = mountPhone(prefs);
    await openChecklist();
    await switchToListRating();
    // The save failed and the stored preference rolled back, but the
    // inspector in the field keeps rating in the mode they chose; the
    // failure is announced, not silent.
    await waitFor(() => expect(h.fake.notifications.some((n) => n.message === m.editor_route_save_failed())).toBe(true));
    expect(screen.getByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) })).toBeTruthy();
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Satisfactory" }));
    await waitFor(() => expect(docEntry(h, "s1", "i1")?.rating).toBe("ok"));
  });

  it("desktop has no mode switch and no inline radios, even with the inline preference stored", async () => {
    mountForRatings(1280, { data: DATA, resources: { prefs: createFakePrefs({ mobileRatingMode: "inline" }) } });
    await screen.findAllByText("Flashing condition");
    expect(screen.queryByRole("radiogroup", { name: m.editor_rating_mode_aria() })).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) })).toBeNull();
  });

  it("a read-only report cannot be rated from the list: no switch, no radios", async () => {
    mountForRatings(390, { data: DATA, resources: { prefs: createFakePrefs({ mobileRatingMode: "inline" }) }, readOnly: true });
    fireEvent.click(await screen.findByRole("button", { name: m.common_back() }));
    await screen.findAllByText("Flashing condition");
    expect(screen.queryByRole("radiogroup", { name: m.editor_rating_mode_aria() })).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) })).toBeNull();
  });

  it("Undo does not overwrite a newer rating recorded after the toast appeared", async () => {
    const h = mountPhone(createFakePrefs({ mobileRatingMode: "inline" }));
    await openChecklist();
    await screen.findByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) });
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Satisfactory" }));
    await waitFor(() => expect(docEntry(h, "s1", "i1")?.rating).toBe("ok"));
    // Another writer records Defect for the same finding while Undo is up.
    bindingSetRating(h.doc(), "s1", "i1", "def", null);
    await waitFor(() => expect(docEntry(h, "s1", "i1")?.rating).toBe("def"));
    fireEvent.click(await screen.findByRole("button", { name: m.common_undo() }));
    // The snapshot Undo must not clear the newer rating.
    await waitFor(() => expect(docEntry(h, "s1", "i1")?.rating).toBe("def"));
  });

  const draftTitle = (root: HTMLElement) =>
    within(root).getByPlaceholderText(m.editor_customdefect_title_placeholder()) as HTMLInputElement;
  const draftNarrative = (root: HTMLElement) =>
    within(root).getByPlaceholderText(m.editor_customdefect_narrative_placeholder()) as HTMLTextAreaElement;

  it("an unsubmitted defect draft survives rating another row and is restored on return", async () => {
    mountPhone(createFakePrefs({ mobileRatingMode: "inline" }));
    await openChecklist();
    await screen.findByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) });
    const stack = screen.getByTestId("phone-stack");
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Defect" }));
    const area = await within(stack).findByTestId("speedmode-inline-area");
    fireEvent.change(draftTitle(area), { target: { value: "Flashing lifted" } });
    fireEvent.change(draftNarrative(area), { target: { value: "Nails backed out" } });
    // Rating the next row Defect replaces the open pause; the draft must
    // not be silently lost with the unmounted form.
    fireEvent.click(within(listGroup("Gutter condition")).getByRole("radio", { name: "Defect" }));
    const gutterArea = await within(stack).findByTestId("speedmode-inline-area");
    expect(draftTitle(gutterArea).value).toBe("");
    // Back to the first row (away and back reopens its pause): restored.
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Satisfactory" }));
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Defect" }));
    const restored = await within(stack).findByTestId("speedmode-inline-area");
    expect(draftTitle(restored).value).toBe("Flashing lifted");
    expect(draftNarrative(restored).value).toBe("Nails backed out");
  });

  it("the defect draft is shared across modes: typed in the list, restored in Speed Mode, and back", async () => {
    mountPhone(createFakePrefs({ mobileRatingMode: "inline" }));
    await openChecklist();
    await screen.findByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) });
    const stack = screen.getByTestId("phone-stack");
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Defect" }));
    const area = await within(stack).findByTestId("speedmode-inline-area");
    fireEvent.change(draftTitle(area), { target: { value: "Flashing lifted" } });
    // Undo puts the item back in Speed Mode's queue with its draft kept.
    fireEvent.click(await screen.findByRole("button", { name: m.common_undo() }));
    fireEvent.click(within(modeGroup()).getByRole("radio", { name: m.editor_rating_mode_speed() }));
    const dialog = await screen.findByRole("dialog", { name: m.editor_speedmode_aria_label() });
    fireEvent.click(within(dialog).getByRole("button", { name: /^Defect/ }));
    const speedArea = await within(dialog).findByTestId("speedmode-inline-area");
    expect(draftTitle(speedArea).value).toBe("Flashing lifted");
    fireEvent.change(draftTitle(speedArea), { target: { value: "Flashing lifted, seam open" } });
    fireEvent.click(within(dialog).getByRole("button", { name: m.common_continue() }));
    fireEvent.click(within(dialog).getByRole("button", { name: m.editor_speedmode_exit() }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: m.editor_speedmode_aria_label() })).toBeNull());
    // Back in the list, the same draft (with the Speed Mode edit) returns.
    fireEvent.click(within(modeGroup()).getByRole("radio", { name: m.editor_rating_mode_list() }));
    await screen.findByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) });
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Satisfactory" }));
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Defect" }));
    const restored = await within(stack).findByTestId("speedmode-inline-area");
    expect(draftTitle(restored).value).toBe("Flashing lifted, seam open");
  });

  it("the defect draft survives a unit switch, without leaking into the other unit", async () => {
    const unitData = createEmptyEditorData({
      ...DATA,
      inspection: { ...DATA.inspection, propertyType: "commercial" },
      units: [
        { id: "u1", name: "Unit 1", kind: "unit", type: "unit", parentUnitId: null, sortOrder: 1 },
        { id: "u2", name: "Unit 2", kind: "unit", type: "unit", parentUnitId: null, sortOrder: 2 },
      ],
      unitInspectionMode: "per_unit",
    });
    mountForRatings(834, { data: unitData, resources: { prefs: createFakePrefs({ mobileRatingMode: "inline" }) } });
    await screen.findByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) });
    const stack = screen.getByTestId("tablet-list-pane");
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Defect" }));
    const area = await within(stack).findByTestId("speedmode-inline-area");
    fireEvent.change(draftTitle(area), { target: { value: "Common flashing lifted" } });
    // Switch scope to Unit 1: the pause closes, and the same item's pause
    // there starts empty — the common draft is not Unit 1's to submit.
    fireEvent.click(within(stack).getByRole("button", { name: new RegExp(m.editor_scope_common()) }));
    fireEvent.click(await screen.findByText("Unit 1"));
    await waitFor(() => expect(within(stack).queryByTestId("speedmode-inline-area")).toBeNull());
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Defect" }));
    const unitArea = await within(stack).findByTestId("speedmode-inline-area");
    expect(draftTitle(unitArea).value).toBe("");
    fireEvent.click(within(stack).getByRole("button", { name: m.common_continue() }));
    // Back to the common scope: the draft is still there on return.
    fireEvent.click(within(stack).getByRole("button", { name: /Unit 1/ }));
    fireEvent.click(await screen.findByText(m.editor_scope_common()));
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Satisfactory" }));
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Defect" }));
    const restored = await within(stack).findByTestId("speedmode-inline-area");
    expect(draftTitle(restored).value).toBe("Common flashing lifted");
  });

  it("switching into Speed Mode dismisses the leave-defect prompt instead of reviving it on return", async () => {
    // One section, two items, so rating both empties Speed Mode's queue.
    mountForRatings(390, {
      data: createEmptyEditorData({
        ...DATA,
        schema: { sections: [{ id: "s1", title: "Roofing", items: DATA.schema.sections[0].items }] },
      }),
      resources: { prefs: createFakePrefs({ mobileRatingMode: "inline" }) },
    });
    await openChecklist();
    await screen.findByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) });
    const stack = screen.getByTestId("phone-stack");
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Defect" }));
    const area = await within(stack).findByTestId("speedmode-inline-area");
    fireEvent.change(draftTitle(area), { target: { value: "Flashing lifted" } });
    fireEvent.click(within(area).getByRole("button", { name: m.editor_customdefect_add() }));
    fireEvent.click(within(stack).getByRole("button", { name: m.common_continue() }));
    await waitFor(() => expect(within(stack).queryByTestId("speedmode-inline-area")).toBeNull());
    fireEvent.click(within(listGroup("Gutter condition")).getByRole("radio", { name: "Satisfactory" }));
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Satisfactory" }));
    expect(await within(stack).findByTestId("inline-leave-prompt")).toBeTruthy();
    // Everything is rated, so choosing Speed Mode opens no overlay (its
    // queue is empty) — the checklist just flips presentation. The prompt
    // must be dismissed by the switch, not parked behind it to revive
    // when the inspector switches back to the list.
    fireEvent.click(within(modeGroup()).getByRole("radio", { name: m.editor_rating_mode_speed() }));
    expect(screen.queryByRole("dialog", { name: m.editor_speedmode_aria_label() })).toBeNull();
    fireEvent.click(within(modeGroup()).getByRole("radio", { name: m.editor_rating_mode_list() }));
    await screen.findByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) });
    expect(within(stack).queryByTestId("inline-leave-prompt")).toBeNull();
  });

  it("monitor notes typed after sync and confirmed with Continue land in the originating unit only", async () => {
    const unitData = createEmptyEditorData({
      ...DATA,
      inspection: { ...DATA.inspection, propertyType: "commercial" },
      units: [
        { id: "u1", name: "Unit 1", kind: "unit", type: "unit", parentUnitId: null, sortOrder: 1 },
        { id: "u2", name: "Unit 2", kind: "unit", type: "unit", parentUnitId: null, sortOrder: 2 },
      ],
      unitInspectionMode: "per_unit",
    });
    const h = mountForRatings(834, { data: unitData, resources: { prefs: createFakePrefs({ mobileRatingMode: "inline" }) } });
    await screen.findByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) });
    const stack = screen.getByTestId("tablet-list-pane");
    // Rate inside Unit 1 (the originating unit for the notes).
    fireEvent.click(within(stack).getByRole("button", { name: new RegExp(m.editor_scope_common()) }));
    fireEvent.click(await screen.findByText("Unit 1"));
    fireEvent.click(within(listGroup("Flashing condition")).getByRole("radio", { name: "Monitor" }));
    const area = await within(stack).findByTestId("speedmode-inline-area");
    fireEvent.change(within(area).getByTestId("speedmode-notes"), { target: { value: "Watch the flashing" } });
    fireEvent.click(within(stack).getByRole("button", { name: m.common_continue() }));
    await waitFor(() => expect(within(stack).queryByTestId("speedmode-inline-area")).toBeNull());
    const results = readResultMap(h.doc());
    expect(results["u1:s1:i1"]?.notes).toBe("Watch the flashing");
    expect(results["u2:s1:i1"]?.notes).toBeUndefined();
    expect(results["_default:s1:i1"]?.notes).toBeUndefined();
  });
});
