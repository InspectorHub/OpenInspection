// @vitest-environment happy-dom
/**
 * #524 — the version badge follows the last acknowledged save, and a failed
 * save offers a way back instead of a dead sentence under the toolbar.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router";

import { TemplateEditHeader } from "./TemplateEditHeader";
import type { TemplateEditHeaderProps } from "./TemplateEditHeader";

// The theme control reads the data router's root loader; it is unrelated to
// the version badge and the retry affordance under test here.
vi.mock("~/components/sidebar/ThemeSegmentControl", () => ({
  ThemeSegmentControl: () => null,
}));

function renderHeader(overrides: Partial<TemplateEditHeaderProps> = {}) {
  const props: TemplateEditHeaderProps = {
    statutoryFormId: null,
    templateName: "Residential Full",
    onTemplateNameChange: () => {},
    version: 1,
    previewMode: false,
    onTogglePreview: () => {},
    onOpenRatingSystem: () => {},
    onSave: () => {},
    onApplyToInspection: () => {},
    saving: false,
    dirty: false,
    propertyType: undefined,
    commercialSubtype: undefined,
    onPropertyTypeChange: () => {},
    ncSummary: false,
    onNcSummaryChange: () => {},
    summaryPage: false,
    onSummaryPageChange: () => {},
    defaultProfileId: "",
    onDefaultProfileIdChange: () => {},
    ...overrides,
  };
  render(
    <MemoryRouter>
      <TemplateEditHeader {...props} />
    </MemoryRouter>,
  );
  return props;
}

describe("TemplateEditHeader — #524", () => {
  it("shows the version it is given, not a value frozen at page load", () => {
    renderHeader({ version: 7 });

    expect(screen.getByText("v7")).toBeTruthy();
    expect(screen.queryByText("v1")).toBeNull();
  });

  it("offers a Retry action when the save failed, wired to onSave", () => {
    const onSave = vi.fn();
    renderHeader({ saveError: "Save failed", onSave });

    const retry = screen.getByRole("button", { name: /retry/i });
    fireEvent.click(retry);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("shows no retry affordance when the save succeeded", () => {
    renderHeader({ saveError: undefined });

    expect(screen.queryByRole("button", { name: /retry/i })).toBeNull();
  });
});
