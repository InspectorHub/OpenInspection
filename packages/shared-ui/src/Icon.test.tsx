// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { Icon } from "./Icon";

describe("Icon", () => {
  it("keeps its drawn nodes across a re-render, so a press on one still becomes a click", () => {
    const { container, rerender } = render(<Icon name="back" size={20} />);
    const pressed = container.querySelector("path");
    expect(pressed).not.toBeNull();
    rerender(<Icon name="back" size={20} />);
    expect(container.querySelector("path")).toBe(pressed);
  });

  it("draws the new icon when the name changes, and nothing for an unknown one", () => {
    const { container, rerender } = render(<Icon name="back" />);
    const before = container.innerHTML;
    rerender(<Icon name="search" />);
    expect(container.innerHTML).not.toBe(before);
    rerender(<Icon name="no-such-icon" />);
    expect(container.querySelector("svg")).toBeNull();
  });
});
