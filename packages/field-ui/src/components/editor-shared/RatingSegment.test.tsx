// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { RatingSegment } from "./RatingSegment";

afterEach(cleanup);

const ratings = [
  { value: "ok", label: "Serviceable", tone: "ok" as const },
  { value: "bad", label: "Deficient", tone: "bad" as const },
];

describe("RatingSegment", () => {
  it("selected tile is filled with its tone token", () => {
    render(<RatingSegment ratings={ratings} value="bad" onChange={() => {}} />);
    const sel = screen.getByRole("radio", { name: "Deficient" });
    expect(sel.getAttribute("aria-checked")).toBe("true");
    expect(sel.className).toContain("bg-ih-bad");
  });

  it("clicking a tile calls onChange with its value", () => {
    const onChange = vi.fn();
    render(<RatingSegment ratings={ratings} value="ok" onChange={onChange} />);
    fireEvent.click(screen.getByRole("radio", { name: "Deficient" }));
    expect(onChange).toHaveBeenCalledWith("bad");
  });

  it("unselected tiles are outlined/muted, not filled", () => {
    render(<RatingSegment ratings={ratings} value="bad" onChange={() => {}} />);
    const idle = screen.getByRole("radio", { name: "Serviceable" });
    expect(idle.getAttribute("aria-checked")).toBe("false");
    expect(idle.className).not.toContain("bg-ih-ok text-ih-fg-inverse");
    expect(idle.className).toContain("bg-ih-ok-bg");
  });

  it("maps the warn tone to the ih-watch token (no ih-warn token exists)", () => {
    render(
      <RatingSegment
        ratings={[{ value: "w", label: "Monitor", tone: "warn" as const }]}
        value="w"
        onChange={() => {}}
      />
    );
    expect(screen.getByRole("radio", { name: "Monitor" }).className).toContain("bg-ih-watch");
  });

  it("maps the neutral tone to a solid inverse chip when selected (contrast fix)", () => {
    render(
      <RatingSegment
        ratings={[{ value: "n", label: "N/A", tone: "neutral" as const }]}
        value="n"
        onChange={() => {}}
      />
    );
    const tile = screen.getByRole("radio", { name: "N/A" });
    expect(tile.className).toContain("bg-ih-bg-inverse");
    expect(tile.className).not.toContain("bg-ih-bg-muted");
  });

  it("only the selected tile is tab-focusable (roving tabindex)", () => {
    render(<RatingSegment ratings={ratings} value="bad" onChange={() => {}} />);
    expect(screen.getByRole("radio", { name: "Serviceable" }).getAttribute("tabIndex")).toBe("-1");
    expect(screen.getByRole("radio", { name: "Deficient" }).getAttribute("tabIndex")).toBe("0");
  });

  it("ArrowRight moves selection to the next tile and calls onChange", () => {
    const onChange = vi.fn();
    render(<RatingSegment ratings={ratings} value="ok" onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole("radio", { name: "Serviceable" }), { key: "ArrowRight" });
    expect(onChange).toHaveBeenCalledWith("bad");
  });

  it("modified arrows do not rate: Alt+Arrow belongs to the row reorder around the group", () => {
    const onChange = vi.fn();
    render(<RatingSegment ratings={ratings} value="ok" onChange={onChange} />);
    const tile = screen.getByRole("radio", { name: "Serviceable" });
    fireEvent.keyDown(tile, { key: "ArrowDown", altKey: true });
    fireEvent.keyDown(tile, { key: "ArrowRight", ctrlKey: true });
    fireEvent.keyDown(tile, { key: "ArrowRight", metaKey: true });
    fireEvent.keyDown(tile, { key: "ArrowRight", shiftKey: true });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("Home / End jump to the first / last tile", () => {
    const onChange = vi.fn();
    const three = [
      { value: "a", label: "A", tone: "ok" as const },
      { value: "b", label: "B", tone: "warn" as const },
      { value: "c", label: "C", tone: "bad" as const },
    ];
    render(<RatingSegment ratings={three} value="b" onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole("radio", { name: "B" }), { key: "End" });
    expect(onChange).toHaveBeenLastCalledWith("c");
    fireEvent.keyDown(screen.getByRole("radio", { name: "B" }), { key: "Home" });
    expect(onChange).toHaveBeenLastCalledWith("a");
  });

  it("a per-option color override wins over the tone token, regardless of selection (BatchActionBar case)", () => {
    render(
      <RatingSegment
        ratings={[{ value: "x", label: "1", tone: "bad" as const, color: "#ff8800" }]}
        value=""
        onChange={() => {}}
      />
    );
    const tile = screen.getByRole("radio", { name: "1" });
    expect(tile.getAttribute("style")).toContain("background: #ff8800");
    expect(tile.className).not.toContain("bg-ih-bad");
  });

  it("size=sm renders the shortLabel instead of the full label", () => {
    render(
      <RatingSegment
        ratings={[{ value: "ok", label: "Serviceable", shortLabel: "OK", tone: "ok" as const }]}
        value="ok"
        onChange={() => {}}
        size="sm"
      />
    );
    // Accessible name stays the full label even when the visible text is abbreviated.
    const tile = screen.getByRole("radio", { name: "Serviceable" });
    expect(tile.textContent).toContain("OK");
    expect(tile.textContent).not.toContain("Serviceable");
  });

  it("size=md renders a responsive short/full label swap, still findable by full-label accessible name", () => {
    render(
      <RatingSegment
        ratings={[{ value: "ok", label: "Serviceable", shortLabel: "OK", tone: "ok" as const }]}
        value="ok"
        onChange={() => {}}
        size="md"
      />
    );
    // Full label remains the accessible name at every viewport.
    const tile = screen.getByRole("radio", { name: "Serviceable" });
    expect(tile.textContent).toContain("OK");
    expect(tile.textContent).toContain("Serviceable");

    const shortSpan = Array.from(tile.querySelectorAll("span")).find(
      (el) => el.textContent === "OK"
    );
    const fullSpan = Array.from(tile.querySelectorAll("span")).find(
      (el) => el.textContent === "Serviceable"
    );
    // F56 — the swap must be decided by the TILE's width, not the window's.
    // `sm:` here is what let a 44px tile inside a squeezed editor column paint
    // a 93px label across its neighbour while the viewport reported 1055px.
    expect(shortSpan?.className).toContain("@min-[6.5rem]:hidden");
    expect(fullSpan?.className).toContain("hidden");
    expect(fullSpan?.className).toContain("@min-[6.5rem]:inline");
    for (const el of [shortSpan, fullSpan]) {
      expect(el?.className).not.toMatch(/(^|\s)(sm|md|lg|xl|2xl):/);
    }

    // …and the tile has to BE a query container, or neither rule ever applies.
    expect(tile.className).toContain("@container");
    // The query measures the tile's CONTENT box, so horizontal padding on
    // the tile itself shrinks the measured width below the tile's real
    // width: with px-3 a 125px desktop tile presented a 101px container
    // and kept the abbreviation at full desktop width.
    expect(tile.className).toContain("px-0");
    expect(tile.className).not.toContain("px-3");
  });

  it("size=md wraps the label inside the tile instead of running over the next one", () => {
    render(
      <RatingSegment
        ratings={[{ value: "ni", label: "Not Inspected", shortLabel: "NI", tone: "neutral" as const }]}
        value="ni"
        onChange={() => {}}
        size="md"
      />,
    );
    const tile = screen.getByRole("radio", { name: "Not Inspected" });
    const label = tile.querySelector("span") as HTMLElement;
    // `truncate` is overflow-hidden + ellipsis + nowrap, and overflow does
    // nothing at all on a non-replaced inline box. Without `block` the span
    // carried the intent and clipped nothing — which is why the text overlapped
    // rather than ending in an ellipsis.
    // The md tile grows and wraps its label instead (a narrow phone cut "Satisfactory" to "Sat..."); it stays a block so it never
    // paints past the tile.
    expect(label.className).toContain("block");
    expect(label.className).toContain("overflow-wrap:anywhere");
    expect(label.className).not.toContain("truncate");
  });

  it("size=sm tiles are NOT query containers — their width comes from content", () => {
    render(
      <RatingSegment
        ratings={[{ value: "ok", label: "Serviceable", shortLabel: "OK", tone: "ok" as const }]}
        value="ok"
        onChange={() => {}}
        size="sm"
      />,
    );
    const tile = screen.getByRole("radio", { name: "Serviceable" });
    // `min-w-8 px-2` + content sizes these. `container-type: inline-size` tells
    // a box to stop taking its inline size from its contents, which would
    // collapse exactly these tiles.
    expect(tile.className).not.toContain("@container");
  });
});

describe("RatingSegment fill for a rating with no colour of its own", () => {
  it("uses the muted surface and its foreground, not the fallback grey with white text", () => {
    render(<RatingSegment ratings={[{ value: "x", label: "Repair", tone: "neutral" as const, color: "var(--ih-fg-5, #d4d4d8)" }]} value="x" onChange={() => {}} />);
    const tile = screen.getByRole("radio", { name: "Repair" });
    expect(tile.className.split(/\s+/)).toEqual(expect.arrayContaining(["bg-ih-bg-muted", "text-ih-fg-1"]));
    expect(tile.style.background).toBe("");
    expect(tile.style.color).toBe("");
  });

  it("CONTROL - a real colour keeps its inline fill", () => {
    render(<RatingSegment ratings={[{ value: "x", label: "Repair", tone: "neutral" as const, color: "#ef4444" }]} value="x" onChange={() => {}} />);
    expect(screen.getByRole("radio", { name: "Repair" }).style.color).toBe("#ffffff");
  });
});
