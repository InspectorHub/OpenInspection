import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url)); // = <root>/app/components/template
const src = readFileSync(path.join(here, "TemplateEditOverlays.tsx"), "utf8");

/**
 * #521 — the template editor used to pin the shared comment-library drawer to
 * `auto` with a no-op setter, so its own auto/all control could never work.
 */
describe("template comment library — #521 filterMode", () => {
  it("passes the shared hook's filterMode and setter into the shared drawer", () => {
    expect(src).toContain("filterMode: comments.filterMode");
    expect(src).toContain("setFilterMode: comments.setFilterMode");
  });

  it("no longer pins the drawer to auto with a no-op setter", () => {
    expect(src).not.toContain('setFilterMode: () => {}');
    expect(src).not.toMatch(/filterMode:\s*"auto"/);
  });

  it("still reuses the shared CommentLibraryDrawer rather than a local copy", () => {
    expect(src).toContain('<CommentLibraryDrawer');
  });
});
