// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FieldDataSourceProvider } from "../context";
import { createEmptyEditorData, createFakeDataSource } from "../testing/fake-data-source";
import type { FieldDataSource } from "../data-source";
import { SessionExpiredGate } from "./SessionExpiredGate";

afterEach(cleanup);

describe("SessionExpiredGate", () => {
  it("stays out of the way until the host reports an expired sign-in, then blocks with a sign-in action", () => {
    const fake = createFakeDataSource({ data: createEmptyEditorData() });
    let report: (() => void) | null = null;
    const signIn = vi.fn();
    const ds: FieldDataSource = {
      ...fake,
      auth: {
        onSessionExpired: (cb) => {
          report = cb;
          return () => { report = null; };
        },
        signIn,
      },
    };
    render(
      <FieldDataSourceProvider dataSource={ds}>
        <SessionExpiredGate />
      </FieldDataSourceProvider>,
    );
    expect(screen.queryByTestId("session-expired-gate")).toBeNull();
    act(() => report?.());
    expect(screen.getByTestId("session-expired-gate")).toBeTruthy();
    expect(screen.getByText("Sign in to keep saving")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByTestId("session-expired-gate")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(signIn).toHaveBeenCalledTimes(1);
  });

  it("CONTROL - a host with no auth signal never shows the gate", () => {
    const fake = createFakeDataSource({ data: createEmptyEditorData() });
    render(
      <FieldDataSourceProvider dataSource={fake}>
        <SessionExpiredGate />
      </FieldDataSourceProvider>,
    );
    expect(screen.queryByTestId("session-expired-gate")).toBeNull();
  });
});
