import type React from "react";
import { Button, PageHeader } from "@inspectorhub/shared-ui";
import type { WizardStepId } from "./wizard-steps";
import { useHubMessages } from "../messages";

/**
 * The page around a step.
 *
 * `/inspections/new` is a route, and had been since the wizard stopped being a
 * modal — but it kept the modal's shell: a card floating in the middle of an
 * otherwise empty page, a × in its corner duplicating the Cancel button, a capped
 * height, and a body that scrolled inside the page's own scroll. That last one is
 * what clipped the typeahead lists to a sliver.
 *
 * A page instead. The form keeps a readable column width rather than stretching
 * across a desktop, and the width that is left goes to the review beside it —
 * information, not longer input rows. On a narrow screen the two stack, which puts
 * the review under the form where it was before.
 */
export function WizardLayout({
    steps,
    stepIdx,
    stepLabel,
    blockedReason,
    nextLabel,
    busy = false,
    isLastStep,
    onBack,
    onNext,
    review,
    children,
    breadcrumb,
    footerObstacleAttr,
}: {
    steps: WizardStepId[];
    stepIdx: number;
    stepLabel: (step: WizardStepId) => string;
    /** Why Next is disabled, or null when it is not. */
    blockedReason: string | null;
    /** Overrides the Next label (never Create's), e.g. confirming an empty selection. */
    nextLabel?: string;
    /**
     * A submit is in flight. The button goes dead and spins rather
     * than sitting there looking untouched while nothing visibly happens — that
     * silence is what got clicked three times in production.
     */
    busy?: boolean;
    isLastStep: boolean;
    /** Back on any step past the first; Cancel on the first — one way out, not two. */
    onBack: () => void;
    onNext: () => void;
    review: React.ReactNode;
    children: React.ReactNode;
    /** The host's breadcrumb row, rendered above the title. Omitted: none. */
    breadcrumb?: React.ReactNode;
    /**
     * Attribute name marking the navigation footer as an obstacle the host's
     * address typeahead must not cover (see the footer comment). The host
     * names it because the typeahead is the host's; omitted: no marker.
     */
    footerObstacleAttr?: string;
}) {
    const messages = useHubMessages();
    return (
        <div className="w-full">
            {breadcrumb}
            <div className="mt-1">
                <PageHeader title={messages.new_inspection_title()} />
            </div>

            <div className="mt-ih-list flex flex-col lg:flex-row gap-5 items-start">
                <div className="w-full lg:flex-1 lg:max-w-[720px] min-w-0 bg-ih-bg-card rounded-xl border border-ih-border">
                    <div className="flex flex-wrap items-center gap-1 px-6 pt-4">
                        {steps.map((s, i) => (
                            <div key={s} className="flex items-center gap-1 flex-1">
                                <div
                                    className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold ${
                                        i <= stepIdx ? "bg-ih-primary text-ih-fg-inverse" : "bg-ih-bg-muted text-ih-fg-2"
                                    }`}
                                >
                                    {i + 1}
                                </div>
                                {/* #501 — the labels were `hidden sm:inline`, so on
                                    a phone the wizard was four bare numbers. They
                                    show at every width now. */}
                                <span
                                    className={`text-[10px] sm:text-[11px] font-medium ${
                                        i <= stepIdx ? "text-ih-primary-text" : "text-ih-fg-3"
                                    }`}
                                >
                                    {stepLabel(s)}
                                </span>
                                {i < steps.length - 1 && (
                                    <div
                                        className={`flex-1 h-px mx-1 ${i < stepIdx ? "bg-ih-primary" : "bg-ih-bg-muted"}`}
                                    />
                                )}
                            </div>
                        ))}
                    </div>

                    {/* No inner scroll: the page scrolls, so a portaled dropdown has
                        no overflow ancestor to be clipped by. */}
                    <div className="px-6 py-5">{children}</div>

                    {/* Navigation footer.

                        The obstacle attribute is load-bearing, not decorative:
                        the address typeahead reads it to keep its suggestion
                        list off Next/Create (F1). Removing the panel's inner
                        scroll stopped the list being clipped, which let the
                        full-height list reach the footer instead — and no
                        viewport measurement can see that, because there is room
                        below by every viewport measure. */}
                    <div
                        {...(footerObstacleAttr ? { [footerObstacleAttr]: "" } : {})}
                        className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-t border-ih-border"
                    >
                        <Button variant="secondary" onClick={onBack}>
                            {stepIdx > 0 ? messages.common_back() : messages.common_cancel()}
                        </Button>
                        <div className="flex flex-wrap items-center gap-3">
                            {/* What the greyed-out button is waiting for, tied to it
                                by aria-describedby so it is not sighted-only. */}
                            {blockedReason && (
                                <p id="newinsp-blocked-reason" className="text-[12px] text-ih-fg-3">
                                    {blockedReason}
                                </p>
                            )}
                            <Button
                                variant="primary"
                                // Blocked stays native; busy is aria-disabled so focus stays on Next.
                                disabled={blockedReason !== null}
                                aria-busy={busy || undefined}
                                aria-describedby={blockedReason ? "newinsp-blocked-reason" : undefined}
                                pending={busy}
                                onClick={onNext}
                            >
                                {/* border-current, so it is the button's own text
                                    colour in either colour scheme — no second
                                    palette to keep in step. */}
                                {busy && (
                                    <span
                                        data-testid="wizard-next-spinner"
                                        aria-hidden="true"
                                        className="h-3.5 w-3.5 rounded-full border-2 border-current border-t-transparent animate-spin"
                                    />
                                )}
                                {isLastStep ? messages.new_inspection_create() : nextLabel ?? messages.common_next()}
                            </Button>
                        </div>
                    </div>
                </div>

                <div className="w-full lg:w-[300px] lg:shrink-0">{review}</div>
            </div>
        </div>
    );
}
