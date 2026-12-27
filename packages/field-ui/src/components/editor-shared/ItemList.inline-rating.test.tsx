// @vitest-environment happy-dom
/**
 * Mobile list rating: the checklist rows carry the rating levels inline
 * (one radiogroup per rich item), the mode switch sits at the top of the
 * list, and "Up next" marks the first unrated item the list is showing.
 * Without the `mobileRating` prop (desktop, author mode, an older host)
 * the list is exactly what it was.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ItemList, type MobileRatingListProps } from "./ItemList";
import { m } from "../../i18n";

afterEach(cleanup);

const LEVELS = [
  { id: "ok", label: "Satisfactory", abbreviation: "SAT", severity: "good" },
  { id: "mon", label: "Monitor", abbreviation: "MON", severity: "marginal", pausesAdvance: true },
  { id: "def", label: "Defect", abbreviation: "DEF", severity: "significant", isDefect: true },
  { id: "long", label: "Requires Further Evaluation By A Licensed Professional", abbreviation: "RFE", severity: "marginal" },
];

const ITEMS = [
  { id: "i1", label: "Flashing condition", type: "rich" },
  { id: "i2", label: "Roof age", type: "number" },
  {
    id: "i3",
    label: "Chimney cap",
    type: "rich",
    ratingOptions: ["Pass", "Fail"],
    ratingCustom: { defectOptions: ["Fail"] },
  },
];

function mobileRating(over: Partial<MobileRatingListProps> = {}): MobileRatingListProps {
  return {
    mode: "inline",
    onModeChange: vi.fn(),
    levels: LEVELS,
    onRate: vi.fn(),
    ...over,
  };
}

function renderList(over: Partial<MobileRatingListProps> = {}, results: Record<string, Record<string, unknown>> = {}) {
  const mr = mobileRating(over);
  const utils = render(
    <ItemList
      mode="fill"
      items={ITEMS}
      sectionId="s1"
      activeItemId={null}
      onSelect={vi.fn()}
      results={results}
      fullWidth
      mobileRating={mr}
    />,
  );
  return { ...utils, mr };
}

describe("mobile list rating", () => {
  it("shows the mode switch at the top, with List rating selected in inline mode", () => {
    const { mr } = renderList();
    const group = screen.getByRole("radiogroup", { name: m.editor_rating_mode_aria() });
    expect(within(group).getByRole("radio", { name: m.editor_rating_mode_list() }).getAttribute("aria-checked")).toBe("true");
    expect(within(group).getByRole("radio", { name: m.editor_rating_mode_speed() }).getAttribute("aria-checked")).toBe("false");
    fireEvent.click(within(group).getByRole("radio", { name: m.editor_rating_mode_speed() }));
    expect(mr.onModeChange).toHaveBeenCalledWith("speed");
  });

  it("in Speed Mode the rows are the plain checklist: switch only, no rating radios", () => {
    renderList({ mode: "speed" });
    expect(screen.getByRole("radiogroup", { name: m.editor_rating_mode_aria() })).toBeTruthy();
    expect(screen.queryByRole("radiogroup", { name: /Flashing condition/ })).toBeNull();
    expect(screen.getByText("Flashing condition")).toBeTruthy();
  });

  it("each rich row carries its levels as a radiogroup with full labels; a non-rich row carries none", () => {
    renderList();
    const group = screen.getByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) });
    // Full words, never the abbreviation, even for the long label.
    expect(within(group).getByRole("radio", { name: "Satisfactory" }).textContent).toContain("Satisfactory");
    expect(within(group).getByRole("radio", { name: /Requires Further Evaluation/ }).textContent).toContain(
      "Requires Further Evaluation By A Licensed Professional",
    );
    expect(within(group).queryByText("SAT")).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: /Roof age/ })).toBeNull();
  });

  it("a stored legacy alias (SAT) checks the level it resolves to, as in the item editor", () => {
    renderList({}, { i1: { rating: "SAT" } });
    const group = screen.getByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) });
    expect(within(group).getByRole("radio", { name: "Satisfactory" }).getAttribute("aria-checked")).toBe("true");
  });

  it("rating tiles are at least 56px touch targets", () => {
    renderList();
    const group = screen.getByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) });
    for (const radio of within(group).getAllByRole("radio")) {
      expect(radio.className).toContain("min-h-14");
    }
  });

  it("a per-item override presents that item's own words, marked custom", () => {
    renderList();
    const group = screen.getByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Chimney cap" }) });
    expect(within(group).getAllByRole("radio").map((r) => r.getAttribute("aria-label"))).toEqual(["Pass", "Fail"]);
    expect(screen.getByText(m.editor_item_custom_badge())).toBeTruthy();
  });

  it("tapping a level rates that item without selecting it", () => {
    const onSelect = vi.fn();
    const mr = mobileRating();
    render(
      <ItemList mode="fill" items={ITEMS} sectionId="s1" activeItemId={null} onSelect={onSelect} results={{}} fullWidth mobileRating={mr} />,
    );
    const group = screen.getByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) });
    fireEvent.click(within(group).getByRole("radio", { name: "Defect" }));
    expect(mr.onRate).toHaveBeenCalledWith("i1", "def");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("the current rating is the checked radio, so re-rating starts from the stored value", () => {
    renderList({}, { "_default:s1:i1": { rating: "mon" } });
    const group = screen.getByRole("radiogroup", { name: m.editor_inline_rating_aria({ label: "Flashing condition" }) });
    expect(within(group).getByRole("radio", { name: "Monitor" }).getAttribute("aria-checked")).toBe("true");
    expect(within(group).getByRole("radio", { name: "Satisfactory" }).getAttribute("aria-checked")).toBe("false");
  });

  it("Up next marks the first unrated rich item the list shows, and moves on once it is rated", () => {
    const { rerender, mr } = renderList();
    expect(screen.getAllByText(m.editor_inline_up_next()).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: new RegExp(m.editor_inline_up_next_item({ label: "Flashing condition" })) })).toBeTruthy();
    rerender(
      <ItemList
        mode="fill"
        items={ITEMS}
        sectionId="s1"
        activeItemId={null}
        onSelect={vi.fn()}
        results={{ "_default:s1:i1": { rating: "ok" } }}
        fullWidth
        mobileRating={mr}
      />,
    );
    // Roof age is not a rated item type, so Up next skips it to the chimney.
    expect(screen.getByRole("button", { name: new RegExp(m.editor_inline_up_next_item({ label: "Chimney cap" })) })).toBeTruthy();
  });

  it("with every shown item rated, the layered Next offers the next section, then all-rated", () => {
    const onOpen = vi.fn();
    const results = { "_default:s1:i1": { rating: "ok" }, "_default:s1:i3": { rating: "Pass" } };
    const { rerender, mr } = renderList({ nextSection: { title: "Attic", unrated: 2, onOpen } }, results);
    const next = screen.getByRole("button", {
      name: new RegExp(m.editor_inline_next_section({ section: "Attic", count: 2 })),
    });
    fireEvent.click(next);
    expect(onOpen).toHaveBeenCalledTimes(1);
    rerender(
      <ItemList mode="fill" items={ITEMS} sectionId="s1" activeItemId={null} onSelect={vi.fn()} results={results} fullWidth mobileRating={{ ...mr, nextSection: null, allRated: true }} />,
    );
    expect(screen.getByText(m.editor_speedmode_all_rated())).toBeTruthy();
  });

  it("unrated items hidden by search/filter are named instead of a wrong Up next", () => {
    renderList({ sectionHasHiddenUnrated: true }, { "_default:s1:i1": { rating: "ok" }, "_default:s1:i3": { rating: "Pass" } });
    expect(screen.getByText(m.editor_inline_hidden_unrated())).toBeTruthy();
  });

  it("without the prop the list is unchanged (desktop / older host): no switch, no radios", () => {
    render(<ItemList mode="fill" items={ITEMS} sectionId="s1" activeItemId={null} onSelect={vi.fn()} results={{}} />);
    expect(screen.queryByRole("radiogroup", { name: m.editor_rating_mode_aria() })).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("batch selection keeps the rows plain: no switch, no radios to fight the checkboxes", () => {
    render(
      <ItemList
        mode="fill"
        items={ITEMS}
        sectionId="s1"
        activeItemId={null}
        onSelect={vi.fn()}
        results={{}}
        fullWidth
        batchMode
        batchSelected={{}}
        onBatchToggle={vi.fn()}
        mobileRating={mobileRating()}
      />,
    );
    expect(screen.queryByRole("radiogroup", { name: m.editor_rating_mode_aria() })).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
  });
});
