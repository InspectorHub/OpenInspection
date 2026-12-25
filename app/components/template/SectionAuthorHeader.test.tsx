// @vitest-environment happy-dom
import { render, screen, fireEvent } from "@testing-library/react";
import { vi } from "vitest";
import { SectionAuthorHeader } from "./SectionAuthorHeader";
import type { TemplateSection } from "./types";

const section: TemplateSection = {
  id: "s1",
  title: "Roof",
  disclaimerText: "",
  items: [{ id: "i1", label: "Item 1", type: "rich" }],
};

test("renders the section title and item count", () => {
  render(
    <SectionAuthorHeader
      section={section}
      activeSection={0}
      renameSection={() => {}}
      updateSections={() => {}}
    />
  );
  expect(screen.getByDisplayValue("Roof")).toBeTruthy();
  expect(screen.getByText("1 items")).toBeTruthy();
});

test("typing in the title input calls renameSection", () => {
  const renameSection = vi.fn();
  render(
    <SectionAuthorHeader
      section={section}
      activeSection={0}
      renameSection={renameSection}
      updateSections={() => {}}
    />
  );
  fireEvent.change(screen.getByDisplayValue("Roof"), { target: { value: "Roof & Attic" } });
  expect(renameSection).toHaveBeenCalledWith(0, "Roof & Attic");
});

test("typing in the disclaimer input calls updateSections", () => {
  const updateSections = vi.fn();
  render(
    <SectionAuthorHeader
      section={section}
      activeSection={0}
      renameSection={() => {}}
      updateSections={updateSections}
    />
  );
  fireEvent.change(screen.getByPlaceholderText("Section disclaimer (optional)"), {
    target: { value: "Roof access was limited." },
  });
  expect(updateSections).toHaveBeenCalledTimes(1);
});

test("the page-break toggle reflects alwaysPageBreak and writes it through updateSections", () => {
  const updateSections = vi.fn();
  render(
    <SectionAuthorHeader
      section={{ ...section, alwaysPageBreak: true }}
      activeSection={0}
      renameSection={() => {}}
      updateSections={updateSections}
    />
  );
  const toggle = screen.getByLabelText("Page break before this section") as HTMLInputElement;
  expect(toggle.checked).toBe(true);
  fireEvent.click(toggle);
  expect(updateSections).toHaveBeenCalledTimes(1);
  // The updater mutates the active section in place, like the disclaimer
  // editor above it; run it the way the parent does and read the result.
  const sections = [{ ...section, alwaysPageBreak: true }];
  updateSections.mock.calls[0][0](sections);
  expect(sections[0].alwaysPageBreak).toBe(false);
});

test("the page-break toggle is unchecked when the section does not carry the flag", () => {
  render(
    <SectionAuthorHeader
      section={section}
      activeSection={0}
      renameSection={() => {}}
      updateSections={() => {}}
    />
  );
  const toggle = screen.getByLabelText("Page break before this section") as HTMLInputElement;
  expect(toggle.checked).toBe(false);
});
