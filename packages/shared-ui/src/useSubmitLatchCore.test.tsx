// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, act, screen } from "@testing-library/react";
import { useSubmitLatchCore } from "./useSubmitLatchCore";

afterEach(cleanup);

function Harness({ busy, prevent, onSubmit }: { busy: boolean; prevent?: boolean; onSubmit: () => void }) {
  const latch = useSubmitLatchCore(busy, prevent);
  return (
    <form onSubmit={latch(() => onSubmit())}>
      <button type="submit">go</button>
    </form>
  );
}

describe("useSubmitLatchCore", () => {
  it("drops the second of two same-task submits", () => {
    const onSubmit = vi.fn();
    render(<Harness busy={false} onSubmit={onSubmit} />);
    const btn = screen.getByRole("button");
    act(() => { btn.click(); btn.click(); });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("CONTROL - a submit the handler preventDefaults does not latch", () => {
    const onSubmit = vi.fn();
    function Rejecting() {
      const latch = useSubmitLatchCore(false);
      return (
        <form onSubmit={latch((e) => { e.preventDefault(); onSubmit(); })}>
          <button type="submit">go</button>
        </form>
      );
    }
    render(<Rejecting />);
    const btn = screen.getByRole("button");
    act(() => { btn.click(); btn.click(); });
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });
});
