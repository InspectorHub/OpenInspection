import { test, shotsFor, panelAround, expect } from './_harness';

// Desktop only. The mobile project exists for the guides that document a phone
// flow; running these there would overwrite every capture with a narrow one
// under the same id, and the prose that describes a three-pane editor would be
// illustrated by a single column.
import { loginAsSeedUser } from '../e2e/helpers/seed-login';
import { SEED_EMAILS } from '../seed-fixtures';
import { ensureDocsInspection, ensureDocsService, ensureDocsTemplate } from './_docs-fixtures';

// Desktop only. The mobile project exists for the guides that document a phone
// flow; running these there would overwrite every capture with a narrow one
// under the same id — the prose that describes a three-pane editor would be
// illustrated by a single column.
test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name === 'mobile', 'desktop captures');
});


/**
 * Captures for the staff half of the workflow: the inspection page, the editor,
 * the publish check, the invoice, and what gets sent.
 *
 * NO COPY LIVES HERE — every id has its `<!-- shot: … -->` in the prose.
 *
 * ONE TEST PER PICTURE (or per pair that shares a screen), deliberately. An
 * earlier draft walked the whole lifecycle in a single test, and a selector
 * that broke halfway through cost every picture after it — including ones on
 * screens the breakage had nothing to do with. Playwright reports and continues
 * per test, so this arrangement loses exactly the picture that broke.
 *
 * The setup is shared and idempotent: a template, a service that references it,
 * and one inspection created from it. Guides 2/4/5 are all about a job that has
 * a report to work on, which the shared seed deliberately does not provide.
 */

const HUB = shotsFor('managing-an-inspection');
const EDITOR = shotsFor('writing-an-inspection-report');
const PUBLISH = shotsFor('publishing-a-report');
const INVOICE = shotsFor('invoicing-and-payments');
const DELIVER = shotsFor('delivering-the-report');
const AGREE = shotsFor('agreements-and-signatures');

async function setup(page: import('@playwright/test').Page): Promise<string> {
    await loginAsSeedUser(page, SEED_EMAILS.admin);
    const templateId = await ensureDocsTemplate(page);
    await ensureDocsService(page, templateId);
    return ensureDocsInspection(page, templateId);
}

test('the inspection page: overview, people, files, communication', async ({ page }) => {
    const id = await setup(page);
    await page.goto(`/inspections/${id}`);
    await expect(page.getByRole('link', { name: /Open editor/i }).first()).toBeVisible();
    await HUB(page, 'hub-overview');

    // The remaining three are regions of the SAME page, and each is photographed
    // as ITS OWN PANEL rather than as the viewport that happens to contain it.
    //
    // The previous version scrolled the heading into view and shot the window.
    // That was already better than a full-page strip, but the frame was decided
    // by scroll position: `scrollIntoViewIfNeeded` does nothing when the element
    // is already visible, so a panel could arrive anywhere in the picture, with
    // however many neighbours happened to be beside it — and near the foot of
    // the page it could not be centred at all. Every id below is unchanged, so
    // this changes the pictures and not the join with the prose.
    //
    // Located by ROLE, not by text: the old `getByText(/People/i)` matched any
    // element whose text merely contained the word, which on this page includes
    // the nav. Each panel's title is a real `<h2>` (BlockHeading), and the
    // strings come from messages/en (`inspections_hub_block_people`,
    // `comm_block_title`, `documents_heading`).
    await HUB.sections(page, [
        { id: 'hub-people', element: panelAround(page.getByRole('heading', { name: /^People$/i })) },
        { id: 'hub-communication', element: panelAround(page.getByRole('heading', { name: /^Communication$/i })) },
        { id: 'hub-documents', element: panelAround(page.getByRole('heading', { name: /^Documents$/i })) },
    ]);
});

/**
 * Wider than the project default of 960, and the app decides that, not taste.
 *
 * The editor shell is `min-w-[1024px]` (app/routes/inspection-edit.tsx), so at
 * the default width the three-pane picture is taken mid-horizontal-scroll and
 * the guide's own subject is cut off. 1040 is that minimum plus room for
 * Chromium's classic scrollbar.
 *
 * Scoped to this one test: every other picture in this file is a panel that
 * reads better at 960.
 */
test.describe('the editor', () => {
    test.use({ viewport: { width: 1040, height: 900 } });

    test('the editor: three panes, and an item being rated', async ({ page }) => {
        const id = await setup(page);
        await page.goto(`/inspections/${id}/edit`);
        // The section list is the editor's leftmost pane and only exists once the
        // template snapshot has loaded — "the URL changed" would photograph a shell.
        await expect(page.getByText('Exterior').first()).toBeVisible({ timeout: 30_000 });
        await EDITOR(page, 'editor-three-panes');

        await page.getByText('Roof covering').first().click();
        // The rating is a radiogroup whose options carry an accessible name but
        // only SHOW the word when their box is wide enough (`hidden
        // @min-[6.5rem]:inline`, otherwise the "SAT 1" abbreviation), so a text
        // locator lands on a hidden span. Address the control, not its label.
        const satisfactory = page.getByRole('radiogroup', { name: 'Rating', exact: true }).getByRole('radio', { name: 'Satisfactory' });
        await expect(satisfactory).toBeVisible();
        await satisfactory.click();
        await expect(satisfactory).toBeChecked();
        await EDITOR(page, 'editor-rating-an-item');
    });
});

test('the publish check', async ({ page }) => {
    const id = await setup(page);
    await page.goto(`/inspections/${id}`);
    const publish = page.getByRole('button', { name: /Publish/i }).first();
    await expect(publish).toBeVisible();
    await publish.click();
    // The dialog is the picture; it lists what is blocking, or says the report
    // is ready. Both are the real screen for this guide.
    await expect(page.getByRole('dialog')).toBeVisible();
    await PUBLISH(page, 'publish-readiness');

    // Then actually publish. The delivery captures below need a report that has
    // shipped — "Send report" does not exist before that — and publishing here
    // keeps the walk in the order the guides describe rather than reaching into
    // the database to fake the state.
    //
    // The shared docs inspection is deliberately NOT publishable as seeded:
    // its "Damaged shingles" defect still carries an unfilled {{trade}}, so
    // the gate above is a hard block with no "Publish report" button at all —
    // the first version waited here for a dialog that could never close, and
    // the send-report walk then found no "Send report" button either. The
    // readiness picture NEEDS that blocker, so the fixture stays as it is;
    // the walk clears it the way the gate itself offers, through its Jump
    // button: into the editor, set the trade on the defect, wait for the
    // server-confirmed save, then publish from the hub again.
    const jump = page.getByRole('dialog').getByRole('button', { name: /^Jump/ });
    if (await jump.count()) {
        await jump.first().click();
        // The gate lands on the editor for this inspection — the same entry
        // the editor capture uses.
        await expect(page.getByText('Exterior').first()).toBeVisible({ timeout: 30_000 });
        // The section-list button, not the text: once an item is active the
        // editor's breadcrumb reads "Exterior › Roof covering" and a
        // getByText('Roof covering') resolves to that unclickable span first.
        // (The editor test above can use the text because it opens the
        // editor with no item active yet, so no breadcrumb exists.) The
        // letter is the item's position in its section — Roof covering is A.
        await page.getByRole('button', { name: 'A Roof covering' }).click();
        await page.getByRole('button', { name: /Defects/ }).first().click();
        const trade = page.locator('[data-defect-id="roof-def-1"] select').first();
        await expect(trade).toBeVisible();
        await trade.selectOption('licensed-roofer');
        // What the walk needs is the server-side readiness check going clean,
        // not a particular save-indicator state: the indicator can pass through
        // "saved-local" → "saved" → idle before an assertion polls it, so a
        // missing indicator here is not evidence the edit was lost. Wait on the
        // same on-demand endpoint the Publish button calls. Leaving the editor
        // closes its socket, which makes the doc flush immediately (and its
        // debounced persist fires ~1s after the update anyway).
        await page.goto(`/inspections/${id}`);
        await expect(publish).toBeVisible();
        await expect.poll(async () => {
            // An IN-PAGE fetch: the same call the hub's Publish button
            // makes, carrying the browser's session. page.request does not
            // carry it here — it answers {"readiness":null} on every attempt.
            return page.evaluate(async (inspectionId) => {
                const res = await fetch(`/resources/publish-readiness?id=${encodeURIComponent(inspectionId)}`, { credentials: 'include' });
                if (!res.ok) return false;
                const body = (await res.json()) as { readiness?: { ready?: boolean } | null };
                return body.readiness?.ready === true;
            }, id);
        }, { timeout: 30_000 }).toBe(true);
        await publish.click();
        await expect(page.getByRole('dialog')).toBeVisible();
    }
    const confirm = page.getByRole('dialog').getByRole('button', { name: /^Publish report$/i });
    await expect(confirm).toBeVisible();
    await confirm.click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
});

test('raising an invoice, and marking it paid', async ({ page }) => {
    const id = await setup(page);
    await page.goto(`/inspections/${id}`);

    const request = page.getByRole('button', { name: /Request payment|Create invoice|Invoice/i }).first();
    await expect(request).toBeVisible();
    await request.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await INVOICE(page, 'invoice-create');

    // Actually SEND the request. The first version pressed Escape here, which
    // created no invoice — so /invoices showed "No invoices yet" and the
    // mark-paid picture was an empty state that contradicted its own caption
    // ("Marking an invoice paid and choosing the payment method"). The seed
    // tenant is past the new-company verification window, so `ensureHuman()`
    // resolves true and the form posts without a Turnstile challenge.
    const send = page.getByRole('button', { name: /Send request/i }).first();
    await expect(send).toBeVisible();
    await send.click();
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });

    await page.goto('/invoices');
    // Assert the invoice really exists rather than guarding with `count()`:
    // a silently-missing invoice must fail the capture, not publish another
    // empty state under a caption that promises a paid invoice.
    const paid = page.getByRole('button', { name: /Mark paid|Record payment/i }).first();
    await expect(paid).toBeVisible({ timeout: 30_000 });
    await paid.click();
    // "Mark paid" does NOT open a dialog — InvoiceRowActions swaps the row's
    // Action cell for an INLINE payment-method picker ("Check / Cash / Bank /
    // Other offline / Other / Cancel"). The guide's caption is "Marking an
    // invoice paid and choosing the payment method", so this picker is exactly
    // the right thing to photograph; wait for it, not for a dialog that never
    // appears (the first attempt timed out on a nonexistent getByRole('dialog')).
    await expect(page.getByRole('button', { name: 'Cash' }).first()).toBeVisible({ timeout: 10_000 });
    await INVOICE(page, 'invoice-mark-paid');
});

test('sending the agreement', async ({ page }) => {
    const id = await setup(page);
    await page.goto(`/inspections/${id}`);
    const send = page.getByRole('button', { name: /Send agreement/i }).first();
    await expect(send).toBeVisible();
    await send.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await AGREE(page, 'agreement-send');
});

test('sending the report, and the delivery record', async ({ page }) => {
    const id = await setup(page);
    await page.goto(`/inspections/${id}`);

    const send = page.getByRole('button', { name: /Send report/i }).first();
    await expect(send).toBeVisible();
    await send.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await DELIVER(page, 'send-report');

    // Actually SEND the report. The first version pressed Escape here, so no
    // delivery was recorded and the delivery-record panel was empty ("0
    // delivered") under a caption promising a per-recipient delivery list.
    // The report is already published by the earlier "publish check" test, so
    // the send succeeds; the seed tenant is past the verification window so no
    // Turnstile challenge appears. Wait for the dialog to close, then reload so
    // the hub's Communication panel reflects the new delivery row.
    const submit = page.getByRole('dialog').getByRole('button', { name: /^Send$/i }).first();
    await expect(submit).toBeVisible();
    await submit.click();
    // A clean send auto-closes the dialog; a partial/skipped one stays open on
    // the delivery-result view with a Done button. Accept either, and if
    // neither happens, fail with the dialog's own text — a bare toBeHidden
    // timeout cannot tell a verify challenge from a refusal from a slow send.
    const dialog = page.getByRole('dialog');
    const done = dialog.getByRole('button', { name: /^Done$/i }).first();
    await expect
        .poll(
            async () => {
                if (!(await dialog.isVisible().catch(() => false))) return 'closed';
                if (await done.isVisible().catch(() => false)) return 'result';
                return 'waiting';
            },
            { timeout: 60_000 },
        )
        .not.toBe('waiting')
        .catch(async () => {
            const text = await dialog.innerText().catch(() => '(dialog unreadable)');
            throw new Error(`send-report dialog never closed or showed a result. Dialog text:\n${text}`);
        });
    if (await done.isVisible().catch(() => false)) {
        await done.click();
        await expect(dialog).toBeHidden({ timeout: 30_000 });
    }
    await page.reload();

    // The Outbox block is a disclosure that starts collapsed; its per-recipient
    // report-delivery list only mounts on expand and loads over a fetcher. Open
    // it and wait for the "Report delivery" list to render before photographing,
    // otherwise the picture is a folded shell ("1 delivered · 0 unread") and
    // the reader never sees the delivery status the guide is teaching.
    await page.getByRole('button', { name: 'Outbox' }).click();
    await expect(page.getByText('Report delivery').first()).toBeVisible({ timeout: 30_000 });

    // The delivery record lives in the Communication panel, so photograph the
    // panel — same reasoning as the hub regions above, same unchanged id.
    await expect(page.getByRole('heading', { name: /^Communication$/i })).toBeVisible();
    await DELIVER.sections(page, [
        {
            id: 'delivery-record',
            element: panelAround(page.getByRole('heading', { name: /^Communication$/i })),
        },
    ]);
});
