// @vitest-environment happy-dom
/**
 * The in-flight affordance (duplicate-create guard).
 *
 * The guard in `useGuardedSubmit` stops the second click from reaching the
 * server, but on its own it makes the button LOOK broken: the inspector clicks
 * Create, nothing about the page changes, and clicking again is the reasonable
 * next thing to do. Disabling the button and spinning it is the half that tells
 * them why the page went quiet.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { WizardLayout } from "./WizardLayout";

afterEach(cleanup);

function renderLayout(props: { busy?: boolean; blockedReason?: string | null; nextLabel?: string; isLastStep?: boolean }) {
    return render(
        <WizardLayout
            steps={["property", "confirm"]}
            stepIdx={1}
            stepLabel={(s) => s}
            blockedReason={props.blockedReason ?? null}
            nextLabel={props.nextLabel}
            busy={props.busy}
            isLastStep={props.isLastStep ?? true}
            onBack={vi.fn()}
            onNext={vi.fn()}
            review={<div>review</div>}
        >
            <div>body</div>
        </WizardLayout>,
    );
}

const createButton = (c: HTMLElement) =>
    ([...c.querySelectorAll("button")] as HTMLButtonElement[]).at(-1)!;

describe("WizardLayout — submit-in-flight", () => {
    it("leaves the submit button live and quiet when nothing is in flight", () => {
        const { container } = renderLayout({});
        const btn = createButton(container);
        expect(btn.hasAttribute("disabled")).toBe(false);
        expect(btn.getAttribute("aria-busy")).toBeNull();
        expect(container.querySelector('[data-testid="wizard-next-spinner"]')).toBeNull();
    });

    it("disables the submit button and spins it while a submit is in flight", () => {
        const { container } = renderLayout({ busy: true });
        const btn = createButton(container);
        // aria-disabled, not native: focus stays on Next while it spins.
        expect(btn.getAttribute("aria-disabled")).toBe("true");
        expect(btn.hasAttribute("disabled")).toBe(false);
        expect(btn.getAttribute("aria-busy")).toBe("true");
        expect(container.querySelector('[data-testid="wizard-next-spinner"]')).toBeTruthy();
    });
});

describe("WizardLayout — next label", () => {
    it("uses the override instead of Next, and never instead of Create", () => {
        const { container } = renderLayout({ nextLabel: "Continue without services", isLastStep: false });
        expect(createButton(container).textContent).toContain("Continue without services");
        cleanup();
        const last = renderLayout({ nextLabel: "Continue without services", isLastStep: true });
        expect(createButton(last.container).textContent).not.toContain("Continue without services");
        expect(createButton(last.container).textContent).toContain("Create");
    });
});
