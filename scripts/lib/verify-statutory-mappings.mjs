/**
 * Reading rendered values back off the page for `verify:statutory-render`,
 * split out of `scripts/verify-statutory-render.mjs`: one pass over the
 * map's mappings against the produced document — acroform fields read back,
 * checkboxes ticked or unticked, overlay runs found at their coordinate, and
 * the overrun / wrap measurements. Returns the accumulators; the caller
 * reports them.
 */
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { partOfValue } from '../../server/lib/statutory/value-parts.ts';
import {
    addedRuns, widgetRectangles, clippedLinesInAppearance, runsAt, textMatches,
} from './verify-statutory-readback.mjs';

/** The mark `render.ts` draws into a checkbox. */
const MARK = 'X';

/**
 * Does this answer name that box?
 *
 * The same rule `render.ts` applies, restated here rather than imported because
 * this file is the INDEPENDENT reader: importing the renderer's own predicate
 * would make a wrong one agree with itself.
 */

function answerNames(value, whenValue) {
    return Array.isArray(value) ? value.includes(whenValue) : value === whenValue;
}

/**
 * Verify every mapping of one rendered form against the produced document.
 * `findings` is appended to (a mismatch is a finding, not a throw). Returns
 * the per-form accumulators the caller reports and tallies.
 */
export async function verifyRenderedMappings(args) {
    const { form, map, values, official, rendered, originalDoc, findings } = args;
    // ── Reading the values back off the page ───────────────────────────────
    const renderedDoc = await PDFDocument.load(rendered);
    const renderedForm = renderedDoc.getForm();
    const pageCount = renderedDoc.getPageCount();
    const added = await addedRuns(official, rendered, pageCount);
    const rects = widgetRectangles(originalDoc);
    const ruler = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);

    const verifiedFields = new Set();
    let expectedWrites = 0;
    let verifiedWrites = 0;
    let absenceChecks = 0;
    const overruns = [];
    const clipped = [];
    const unmeasuredWraps = [];
    const underWidgets = [];
    const strayMarks = [];
    let unbounded = 0;

    for (const mapping of map.mappings) {
        const value = values[mapping.ourField];
        if (value === undefined) continue;

        if (mapping.kind === 'acroform') {
            expectedWrites += 1;
            let readBack;
            let field = null;
            try {
                field = renderedForm.getTextField(mapping.pdfField);
                readBack = field.getText();
            } catch {
                readBack = undefined;
            }
            if (field !== null) {
                for (const problem of clippedLinesInAppearance(renderedDoc, field, ruler)) {
                    clipped.push(`${mapping.ourField} -> "${mapping.pdfField}": ${problem}`);
                }
            }
            if (readBack === value) {
                verifiedWrites += 1;
                verifiedFields.add(mapping.ourField);
            } else {
                findings.push(`${form.formId}: "${mapping.ourField}" was set to `
                    + `${JSON.stringify(value)} and the saved document reads back `
                    + `${JSON.stringify(readBack ?? null)} from "${mapping.pdfField}".`);
            }
            continue;
        }

        if (mapping.kind === 'acroform_checkbox') {
            let ticked = null;
            try {
                ticked = renderedForm.getCheckBox(mapping.pdfField).isChecked();
            } catch {
                ticked = null;
            }
            if (!answerNames(value, mapping.whenValue)) {
                // The widget this answer did NOT choose. Asserted for the same
                // reason the drawn ones are: a renderer that ticked all four
                // boxes of a four-way rating satisfies every "it is ticked".
                absenceChecks += 1;
                if (ticked === true) {
                    strayMarks.push(`${mapping.ourField} = "${mapping.whenValue}" `
                        + `(the answer given was ${JSON.stringify(value)})`);
                }
                continue;
            }
            expectedWrites += 1;
            if (ticked === true) {
                verifiedWrites += 1;
                verifiedFields.add(mapping.ourField);
            } else {
                findings.push(`${form.formId}: "${mapping.ourField}" answered `
                    + `"${mapping.whenValue}" and the widget "${mapping.pdfField}" reads back `
                    + `${ticked === null ? 'as no checkbox at all' : 'unticked'} in the saved `
                    + 'document.');
            }
            continue;
        }

        if (mapping.kind === 'checkbox') {
            if (!answerNames(value, mapping.whenValue)) {
                // The box this answer did NOT choose. A renderer that marks all
                // four boxes of a four-way rating satisfies every "the mark is
                // present" assertion ever written, so absence is asserted too.
                // Counted, and the count printed, because a check that never
                // reports anything is indistinguishable from one that never ran.
                absenceChecks += 1;
                if (runsAt(added, mapping.page, mapping.x, mapping.y).some((r) => r.text === MARK)) {
                    strayMarks.push(`${mapping.ourField} = "${mapping.whenValue}" `
                        + `(the answer given was ${JSON.stringify(value)})`);
                }
                continue;
            }
            expectedWrites += 1;
            const marks = runsAt(added, mapping.page, mapping.x, mapping.y);
            if (marks.some((r) => r.text === MARK)) {
                verifiedWrites += 1;
                verifiedFields.add(mapping.ourField);
                const box = (rects[mapping.page] ?? []).find(
                    (r) => mapping.x >= r.x0 && mapping.x <= r.x1 && mapping.y >= r.y0 && mapping.y <= r.y1,
                );
                if (box !== undefined) {
                    underWidgets.push(`${mapping.ourField} = "${mapping.whenValue}" at `
                        + `(${mapping.x}, ${mapping.y}) on page ${mapping.page}`);
                }
            } else {
                findings.push(`${form.formId}: "${mapping.ourField}" answered `
                    + `"${mapping.whenValue}" drew no mark at (${mapping.x}, ${mapping.y}) `
                    + `on page ${mapping.page}.`);
            }
            continue;
        }

        // overlay
        if (value === '') continue;
        expectedWrites += 1;
        const expected = mapping.part === undefined
            ? value
            : partOfValue(value, mapping.part, mapping.ourField);
        const runs = runsAt(added, mapping.page, mapping.x, mapping.y);
        const found = runs.map((r) => r.text).join(' ');
        const match = runs.length === 0 ? null : textMatches(found, expected);
        if (match !== null) {
            verifiedWrites += 1;
            verifiedFields.add(mapping.ourField);
        } else {
            findings.push(`${form.formId}: "${mapping.ourField}"`
                + `${mapping.part === undefined ? '' : ` (${mapping.part})`} should read `
                + `${JSON.stringify(expected)} at (${mapping.x}, ${mapping.y}) on page `
                + `${mapping.page}; the page carries ${JSON.stringify(found)} there.`);
        }

        // Overflow that `fit.ts` could not see. It measures nothing at all
        // unless the map declares BOTH bounds, so a row with a width and no
        // height — or with neither — is drawn against nothing.
        //
        // The wrap is the half nobody can adjudicate from here. pdf-lib breaks
        // at spaces, so a value too long for its blank does not overrun to the
        // right; it steps DOWN, over the row beneath it, and every width
        // measurement still passes. Whether that is right depends on whether the
        // blank is one printed line or a comments box — which is exactly what a
        // missing maxHeight fails to say.
        if (mapping.maxHeight === undefined && runs.length > 1) {
            unmeasuredWraps.push(`${mapping.ourField}: ${JSON.stringify(expected)} wrapped onto `
                + `${runs.length} line(s) at (${mapping.x}, ${mapping.y}) on page ${mapping.page}`);
        }
        if (mapping.maxWidth === undefined) {
            unbounded += 1;
            continue;
        }
        for (const run of runs) {
            const width = ruler.widthOfTextAtSize(run.text, run.size);
            if (width > mapping.maxWidth + 0.5) {
                overruns.push(`${mapping.ourField}`
                    + `${mapping.part === undefined ? '' : ` (${mapping.part})`}: `
                    + `${JSON.stringify(run.text)} is ${width.toFixed(2)}pt at size ${run.size} `
                    + `in a blank measured ${mapping.maxWidth}pt`
                    + `${mapping.maxHeight === undefined ? ' (no maxHeight, so nothing measured it)' : ''}`);
            }
        }
    }
    return {
        verifiedFields, expectedWrites, verifiedWrites, absenceChecks,
        strayMarks, clipped, overruns, unmeasuredWraps, underWidgets, unbounded,
    };
}
