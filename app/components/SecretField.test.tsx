// @vitest-environment happy-dom
/**
 * Re-saving the SAME key must still re-mask the field. The loader then
 * delivers the identical masked string, so a re-mask keyed only on the
 * masked value changing never fires and the typed plaintext stayed on
 * screen until a full reload. The field now also masks off its own form's
 * submit settling — unless the save came back with a field error, where
 * the plaintext is kept so it can be corrected.
 */
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRoutesStub, Form, useActionData } from "react-router";
import { SecretField } from "./SecretField";

afterEach(cleanup);

const MASKED = "sk-••••••••wxyz";
const KEY = "sk-the-same-key-wxyz";

async function renderField(action: (form: FormData) => { error?: string }, onChange?: (v: string) => void) {
  function Host() {
    const data = useActionData() as { error?: string } | undefined;
    return (
      <>
        <Form method="post">
          <SecretField name="API_KEY" label="API key" value={MASKED} error={data?.error} onChange={onChange} />
          <button type="submit">Save</button>
        </Form>
        <Form method="post">
          <button type="submit">Save other panel</button>
        </Form>
      </>
    );
  }
  const Stub = createRoutesStub([
    {
      path: "/",
      Component: Host,
      // The masked value never changes: this is the same-key re-save.
      loader: () => null,
      action: async ({ request }) => action(await request.formData()),
    },
  ]);
  render(<Stub initialEntries={["/"]} />);
  return (await screen.findByLabelText(/api key/i)) as HTMLInputElement;
}

function typeKey(input: HTMLInputElement) {
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: KEY } });
  expect(input.value).toBe(KEY);
}

describe("SecretField re-mask after save", () => {
  it("masks again after re-saving the same key, and the key was submitted", async () => {
    const submitted: string[] = [];
    const mirrored: string[] = [];
    const input = await renderField(
      (form) => {
        const value = form.get("API_KEY");
        submitted.push(typeof value === "string" ? value : "");
        return {};
      },
      (v) => mirrored.push(v),
    );
    typeKey(input);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(input.value).toBe(MASKED));
    expect(submitted).toEqual([KEY]);
    // The mirror a sibling probe reads is cleared with the plaintext.
    expect(mirrored.at(-1)).toBe("");
  });

  it("keeps the plaintext when the save returns a field error", async () => {
    const input = await renderField(() => ({ error: "That key was rejected." }));
    typeKey(input);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("That key was rejected.");
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(input.value).toBe(KEY);
  });

  it("keeps a rejected key when a sibling save clears the error", async () => {
    let saves = 0;
    const input = await renderField(() => {
      saves++;
      return saves === 1 ? { error: "That key was rejected." } : {};
    });
    typeKey(input);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("That key was rejected.");
    fireEvent.click(screen.getByRole("button", { name: "Save other panel" }));
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(input.value).toBe(KEY);
  });

  it("does not clear a typed key when a sibling form saves", async () => {
    const input = await renderField(() => ({}));
    typeKey(input);
    fireEvent.click(screen.getByRole("button", { name: "Save other panel" }));

    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(input.value).toBe(KEY);
  });
});
