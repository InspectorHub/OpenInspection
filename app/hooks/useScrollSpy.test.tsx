// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup, act } from "@testing-library/react";
import { useScrollSpy } from "./useScrollSpy";

afterEach(cleanup);

function Harness({ ids, tops, heights }: {
  ids: string[]; tops: Record<string, number>; heights?: Record<string, number>;
}) {
  const rootRef = { current: document.body as HTMLElement };
  document.body.getBoundingClientRect = () =>
    ({ top: 0, bottom: 800, height: 800 }) as DOMRect;
  // Stub getBoundingClientRect per section id so the hook math is deterministic.
  ids.forEach((id) => {
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement("div");
      el.id = id;
      document.body.appendChild(el);
    }
    const height = heights?.[id] ?? 10;
    el.getBoundingClientRect = () =>
      ({ top: tops[id], bottom: tops[id] + height, height }) as DOMRect;
  });
  const active = useScrollSpy(ids, { getRoot: () => rootRef.current, topOffset: 60 });
  return <span data-testid="active">{active ?? "none"}</span>;
}

describe("useScrollSpy", () => {
  it("returns the last section whose top is at or above the offset line", () => {
    // a is above the 60px line (top=10), b is below (top=200) -> active is a.
    const { getByTestId } = render(
      <Harness ids={["a", "b", "c"]} tops={{ a: 10, b: 200, c: 400 }} />,
    );
    act(() => {
      document.body.dispatchEvent(new Event("scroll"));
    });
    expect(getByTestId("active").textContent).toBe("a");
  });

  it("lights the section filling the viewport, not the previous section's tail", () => {
    // Screenshot case: Integration keys tail (top -400, 140px visible) above
    // Equipment recall library (top 240, 400px visible). The old
    // activation-line rule kept Integration lit; the reader is looking at
    // the recall library.
    const { getByTestId } = render(
      <Harness
        ids={["integration", "recall", "isn"]}
        tops={{ integration: -400, recall: 240, isn: 700 }}
        heights={{ integration: 540, recall: 400, isn: 400 }}
      />,
    );
    act(() => {
      document.body.dispatchEvent(new Event("scroll"));
    });
    expect(getByTestId("active").textContent).toBe("recall");
  });

  it("lights a short section a nav jump landed on, over its taller neighbour", () => {
    // Delivery accounts is short (top 48, 100px) with a tall Calendar
    // section below it filling most of the viewport: largest-share
    // alone lit Calendar for the section the reader just chose.
    const { getByTestId } = render(
      <Harness
        ids={["email", "delivery", "calendar"]}
        tops={{ email: -500, delivery: 48, calendar: 148 }}
        heights={{ email: 548, delivery: 100, calendar: 600 }}
      />,
    );
    act(() => {
      document.body.dispatchEvent(new Event("scroll"));
    });
    expect(getByTestId("active").textContent).toBe("delivery");
  });

  it("returns null for an empty id list", () => {
    const { getByTestId } = render(<Harness ids={[]} tops={{}} />);
    expect(getByTestId("active").textContent).toBe("none");
  });
});
