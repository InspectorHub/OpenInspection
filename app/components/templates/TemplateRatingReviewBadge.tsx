// Template list "needs review" badge (rating-model scheme v11.6, §9) — the
// deep link into a template's custom-items list. Shown only while the
// template still has unreviewed backfill work (guessed defect words or
// unhandled order deviations); the count is the guessed words awaiting
// per-word review, so the owner can rank templates by review load. There
// is no cross-template bulk confirm — each template's words differ.
import { Link } from "react-router";
import { m } from "~/paraglide/messages";
import type { Template } from "./types";

export function TemplateRatingReviewBadge({ template }: { template: Template }) {
  const review = template.ratingReview;
  if (!review?.pending) return null;
  return (
    <Link
      to={`/templates/${template.id}/edit?tab=custom`}
      className="ml-2 inline-flex items-center rounded border border-ih-watch bg-ih-watch-bg px-1.5 py-0.5 text-[10px] font-bold text-ih-watch-fg hover:opacity-80"
      title={m.templates_badge_review_title()}
    >
      {review.guessedWords > 0
        ? m.templates_badge_review_words({ count: review.guessedWords })
        : m.templates_badge_review()}
    </Link>
  );
}
