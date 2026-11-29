/**
 * Independent read-back readers for `verify:statutory-render`, split out of
 * `scripts/verify-statutory-render.mjs`: the runs a render added, the text
 * comparison, the appearance-stream clip check, and the widget rectangles.
 * These read the produced bytes; they never import the renderer, so a wrong
 * renderer cannot agree with its own reader.
 */
import {
    PDFName, PDFArray, PDFRawStream, decodePDFRawStream,
} from 'pdf-lib';
import { drawnRuns, runsInContentStream } from '../../tests/unit/helpers/pdf-drawn-runs.ts';

/** How far a run may sit from the coordinate the map names, in points. */
export const COORDINATE_TOLERANCE = 0.02;

/** Counting key for one drawn run: the text, where it sits, and how big it is. */
export function runKey(run) {
    return `${run.text}\u0000${run.x.toFixed(2)}\u0000${run.y.toFixed(2)}\u0000${run.size}`;
}

/**
 * The runs THIS render added, page by page.
 *
 * A multiset difference rather than a set one: the agency's own page draws the
 * same short strings many times, and treating the before-picture as a set would
 * let the second copy of one of them stand in for a value we never wrote.
 */
export async function addedRuns(before, after, pageCount) {
    const pages = [];
    for (let page = 0; page < pageCount; page += 1) {
        const had = new Map();
        for (const run of await drawnRuns(before, page)) {
            had.set(runKey(run), (had.get(runKey(run)) ?? 0) + 1);
        }
        const added = [];
        for (const run of await drawnRuns(after, page)) {
            const key = runKey(run);
            const remaining = had.get(key) ?? 0;
            if (remaining > 0) had.set(key, remaining - 1);
            else added.push(run);
        }
        pages.push(added);
    }
    return pages;
}

/** Runs added at one coordinate, in the order they were written. */
export function runsAt(added, page, x, y) {
    return (added[page] ?? []).filter(
        (r) => Math.abs(r.x - x) <= COORDINATE_TOLERANCE && Math.abs(r.y - y) <= COORDINATE_TOLERANCE,
    );
}

/** Whitespace-insensitive comparison, reported by which form of it matched. */
export function textMatches(found, expected) {
    const collapse = (s) => s.replace(/\s+/g, ' ').trim();
    const strip = (s) => s.replace(/\s+/g, '');
    if (collapse(found) === collapse(expected)) return 'exact';
    if (strip(found) === strip(expected)) return 'rewrapped';
    return null;
}

/**
 * Where a filled form field's text actually landed, and whether its own box
 * kept it.
 *
 * ── The failure this exists to catch ────────────────────────────────────────
 * A form field's value is not drawn on the page. Setting it makes pdf-lib
 * GENERATE that widget's appearance stream, and everything about whether the
 * answer is readable happens in there: the stream carries its own BBox, its own
 * clip path, and lines laid out from the top down. A line whose baseline falls
 * below that clip is drawn and never seen. The field still reads back correctly,
 * the page's own content stream is untouched, and every assertion about the
 * value holds.
 *
 * `refuseIfTheWidgetWouldClip` is supposed to stop that before it happens, and
 * it measures line height with `heightAtSize`. What pdf-lib then LAYS OUT with
 * is a larger step — measured on the TREC form, 11.1pt per line against the
 * 9.25pt the refusal budgeted, at the same 10pt size. So the check can pass a
 * value the produced document clips, which is the one thing it exists to
 * prevent. Reading the appearance back does not depend on knowing either
 * number.
 *
 * Returns null when the widget carries no appearance stream to read.
 */
export function clippedLinesInAppearance(doc, field, ruler) {
    const problems = [];
    for (const widget of field.acroField.getWidgets()) {
        const ref = widget.getNormalAppearance();
        const stream = ref instanceof PDFRawStream ? ref : doc.context.lookup(ref);
        if (!(stream instanceof PDFRawStream)) continue;
        const box = stream.dict.get(PDFName.of('BBox'));
        if (!(box instanceof PDFArray) || box.size() !== 4) continue;
        const [bx0, by0, bx1, by1] = box.asArray().map((n) => n.asNumber());

        let text = '';
        for (const byte of decodePDFRawStream(stream).decode()) text += String.fromCharCode(byte);
        for (const run of runsInContentStream(text)) {
            if (run.text.trim() === '') continue;
            // Helvetica's descender is 207/1000 of the em and its ascender
            // 718/1000. pdf-lib writes /Helvetica into the appearance it
            // generates, whatever the form's own DA names, so these are the
            // metrics of the glyphs actually in the stream.
            const bottom = run.y - 0.207 * run.size;
            const top = run.y + 0.718 * run.size;
            const right = run.x + ruler.widthOfTextAtSize(run.text, run.size);
            if (bottom < by0 - 0.01) {
                problems.push(`the line ${JSON.stringify(run.text.slice(0, 40))} sits at baseline `
                    + `${run.y.toFixed(2)} in a box whose floor is ${by0.toFixed(2)} — `
                    + `${(by0 - bottom).toFixed(2)}pt of it is below the clip`);
            } else if (top > by1 + 0.01) {
                problems.push(`the line ${JSON.stringify(run.text.slice(0, 40))} rises to `
                    + `${top.toFixed(2)} in a box whose ceiling is ${by1.toFixed(2)}`);
            }
            if (right > bx1 + 0.5) {
                problems.push(`the line ${JSON.stringify(run.text.slice(0, 40))} runs to `
                    + `${right.toFixed(2)} in a box ${bx1.toFixed(2)} wide`);
            }
        }
    }
    return problems;
}

/** Every annotation rectangle on one page of a document, with its field name. */
export function widgetRectangles(doc) {
    const perPage = [];
    for (const page of doc.getPages()) {
        const rects = [];
        // `Annots()` and not `get(PDFName.of('Annots'))`: on every one of these
        // forms the entry is an indirect REFERENCE to the array, so the direct
        // read returns a PDFRef, the `instanceof PDFArray` test fails, and the
        // page reports zero annotations. Measured on the TREC form, which has
        // 245 of them: the direct read found 0 on all six pages and reported
        // nothing wrong, which is the exact shape of an empty result passing for
        // a clean one.
        const annots = page.node.Annots();
        if (annots instanceof PDFArray) {
            for (const ref of annots.asArray()) {
                const annot = page.doc.context.lookup(ref);
                const rect = annot?.get?.(PDFName.of('Rect'));
                if (!(rect instanceof PDFArray) || rect.size() !== 4) continue;
                const [x1, y1, x2, y2] = rect.asArray().map((n) => n.asNumber());
                rects.push({
                    x0: Math.min(x1, x2), y0: Math.min(y1, y2),
                    x1: Math.max(x1, x2), y1: Math.max(y1, y2),
                });
            }
        }
        perPage.push(rects);
    }
    return perPage;
}
