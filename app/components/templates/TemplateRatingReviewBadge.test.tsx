// @vitest-environment happy-dom
// Template list "needs review" badge (rating-model scheme v11.6, §9): a deep
// link into the template's custom-items list, shown only while backfill
// work is unreviewed, with the guessed-word count.
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import { TemplateRatingReviewBadge } from "./TemplateRatingReviewBadge";
import type { Template } from "./types";

function renderBadge(template: Template) {
  const Stub = createRoutesStub([
    { path: "/", Component: () => <TemplateRatingReviewBadge template={template} /> },
  ]);
  return render(<Stub initialEntries={["/"]} />);
}

describe("TemplateRatingReviewBadge", () => {
  it("links to the editor's custom tab with the guessed-word count", () => {
    renderBadge({
      id: "tpl-1",
      name: "Residential Full",
      version: 1,
      ratingReview: { pending: true, guessedWords: 3 },
    });
    const link = screen.getByRole("link", { name: /Needs review · 3 words/ });
    expect(link.getAttribute("href")).toBe("/templates/tpl-1/edit?tab=custom");
  });

  it("shows the badge without a count when pending comes from the flag alone", () => {
    renderBadge({
      id: "tpl-1",
      name: "Residential Full",
      version: 1,
      ratingReview: { pending: true, guessedWords: 0 },
    });
    expect(screen.getByRole("link", { name: "Needs review" })).toBeTruthy();
  });

  it("renders nothing when there is no unreviewed backfill work", () => {
    const { container } = renderBadge({
      id: "tpl-1",
      name: "Residential Full",
      version: 1,
      ratingReview: { pending: false, guessedWords: 0 },
    });
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing when the server sent no review data (older server)", () => {
    const { container } = renderBadge({ id: "tpl-1", name: "Residential Full", version: 1 });
    expect(container).toBeEmptyDOMElement();
  });
});
