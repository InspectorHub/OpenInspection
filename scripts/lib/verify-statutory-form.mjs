/**
 * One form's verification for `verify:statutory-render`, split out of
 * `scripts/verify-statutory-render.mjs`: the map (published module or signed
 * candidate), the test data, the independent name lookup, the collector
 * check, the render, and the read-back + report. Returns whether this form
 * failed; the caller owns the run-wide tally.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { renderStatutoryForm } from '../../server/lib/statutory/render.ts';
import { checkTheValueCollector } from './verify-statutory-collector.mjs';
import { verifyRenderedMappings } from './verify-statutory-mappings.mjs';

/**
 * The signature this harness substitutes when a candidate carries none.
 *
 * A map with no `checkedBy` is refused by `validateFieldMapShape` before any
 * geometric rule runs — so ONE missing signature hides every mis-measured
 * coordinate behind it, and the person who signs it then discovers the rest one
 * refusal at a time. The form is still reported as FAILED; this only decides
 * whether the failure comes with the rest of the findings attached.
 *
 * It is worded so it can never be read as a person having checked anything.
 */
const UNSIGNED_SENTINEL = '(unsigned candidate: verify:statutory-render sentinel)';

/**
 * 🔴 DELIBERATELY NOT `server/lib/sha256.ts`, though this file imports plenty of
 * other things from `server/`.
 *
 * One of the things this script checks is that a published map's `sourceHash`
 * matches the authority's PDF -- the same comparison `field-map.ts` makes at
 * runtime with the shared helper. A verifier that imported the implementation it
 * is verifying could not report a fault in that implementation; it would agree
 * with it. Node's `createHash` is a second, independent implementation, which is
 * the whole value of the copy.
 *
 * The two were compared before the other eight were merged: identical output on
 * a known vector, the empty input, non-ASCII text and bytes including NUL.
 */
function sha256Hex(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}

/** A candidate JSON turned into the shape `renderStatutoryForm` takes. */
function candidateToFieldMap(json) {
    const signed = typeof json.checkedBy === 'string' && json.checkedBy.trim() !== ''
        && typeof json.checkedAt === 'string' && Number.isFinite(Date.parse(json.checkedAt));
    return {
        signed,
        checkedBy: signed ? json.checkedBy : undefined,
        checkedAt: signed ? json.checkedAt : undefined,
        map: {
            formId: json.formId,
            version: json.version,
            sourceHash: json.sourceHash,
            checkedBy: signed ? json.checkedBy : UNSIGNED_SENTINEL,
            // The candidate records a calendar day; the map takes epoch ms.
            checkedAt: signed ? Date.parse(json.checkedAt) : Date.UTC(1970, 0, 2),
            requiredFields: json.requiredFields ?? [],
            mappings: json.mappings ?? [],
            // Carried through rather than dropped: the repeated blocks are what
            // the value collector is checked against, and a map that declares
            // them is the only place positional addressing can be exercised.
            groups: json.groups ?? [],
        },
    };
}

/**
 * Verify one form. Shared run state travels in `ctx` (all of it mutable
 * except the paths); the return value is whether THIS form failed.
 */
export async function verifyStatutoryForm(form, ctx) {
    const { pdfDir, candidateDir, outDir, root, findings, totals, renderedCandidates, publishedCandidates, line } = ctx;
    let failed = false;
    line(`── ${form.label} (${form.formId})`);

    const pdfPath = join(pdfDir, form.pdf);
    if (!existsSync(pdfPath)) {
        line(`   ✘ ${form.pdf} is not in STATUTORY_PDF_DIR.`);
        failed = true;
        line();
        return failed;
    }
    const official = new Uint8Array(readFileSync(pdfPath));

    if (form.map === null) {
        // The reason is a decision and stays written down. Whether a map EXISTS
        // is a fact about the disk, so it is read off the disk on every run —
        // "no field map for this form exists" is exactly the kind of sentence
        // that is true when it is typed and false the week after, and it would
        // be printed with total confidence either way.
        line(`   NOT COVERED — ${form.notCoveredBecause}.`);
        const candidatePath = join(candidateDir, form.candidate);
        if (existsSync(candidatePath)) {
            const json = JSON.parse(readFileSync(candidatePath, 'utf8'));
            const count = (json.mappings ?? []).length;
            const signed = typeof json.checkedBy === 'string' && json.checkedBy.trim() !== '';
            failed = true;
            line(`   ⚠️ A FIELD MAP FOR THIS FORM NOW EXISTS: candidates/${form.candidate}`);
            line(`      ${count} mapping(s), ${signed ? `signed by ${json.checkedBy}` : 'UNSIGNED'}. `
                + 'Nothing here has ever put a value through it.');
            findings.push(`${form.formId}: a field map has appeared (candidates/${form.candidate}, `
                + `${count} mappings) and this harness has no value set for it, so 0 of its `
                + 'coordinates have ever been rendered. Author one, or say in writing why not.');
        } else {
            line(`   Looked for candidates/${form.candidate}: still not there.`);
        }
        line(`   The PDF is here (${official.length} bytes, sha256 ${sha256Hex(official).slice(0, 16)}…)`);
        line('   and nothing was rendered onto it. 0 field(s) mapped · 0 verified.');
        line();
        return failed;
    }
    totals.formsWithMap += 1;

    // ── The map ────────────────────────────────────────────────────────────
    let map;
    let signatureNote;
    /**
     * The repeated blocks, which the PUBLISHED map does not carry.
     *
     * `FieldMap` has no `groups`: a repeated block is part of the template
     * DECLARATION, not of the map from our fields onto the page. The collector
     * check below is the only place `electrical_panel[0]` and `[1]` can be
     * caught being written into each other's column, so the blocks are read
     * from the candidate the module was generated from rather than lost the day
     * a form moved from candidate-rendering to module-rendering — which would
     * have silently turned that check off for the two forms that have any.
     */
    let groups = [];
    if (form.map.kind === 'published') {
        map = form.map.value;
        publishedCandidates.set(form.candidate, form.map.module);
        signatureNote = `signed by ${map.checkedBy} on ${new Date(map.checkedAt).toISOString().slice(0, 10)}`;
        line(`   map: ${form.map.module} (published)`);
        const candidatePath = join(candidateDir, form.candidate);
        if (existsSync(candidatePath)) {
            groups = JSON.parse(readFileSync(candidatePath, 'utf8')).groups ?? [];
        }
    } else {
        const candidatePath = join(candidateDir, form.map.file);
        if (!existsSync(candidatePath)) {
            line(`   ✘ candidates/${form.map.file} is not beside the PDFs.`);
            failed = true;
            line();
            return failed;
        }
        const candidateBytes = readFileSync(candidatePath);
        const loaded = candidateToFieldMap(JSON.parse(candidateBytes.toString('utf8')));
        map = loaded.map;
        groups = map.groups ?? [];
        renderedCandidates.add(form.map.file);
        // The candidate's OWN hash, beside the PDF's. These files are authored
        // by hand and revised while work is in flight — one of them was
        // rewritten between two runs of this harness on 2026-08-29 — so a report
        // of what passed has to name the bytes that passed.
        line(`   map: candidates/${form.map.file} · sha256 `
            + `${sha256Hex(candidateBytes).slice(0, 16)}…`);
        if (loaded.signed) {
            signatureNote = `signed by ${loaded.checkedBy} on ${loaded.checkedAt}`;
        } else {
            signatureNote = 'UNSIGNED';
            failed = true;
            findings.push(`${form.formId}: the candidate map carries no checkedBy/checkedAt. `
                + 'It is refused, and cannot be published, until a person signs it.');
            line('   ⚠️ UNSIGNED — the candidate names nobody and no date, so the real');
            line('      validator refuses it before any geometric rule runs. A sentinel');
            line(`      signature (${UNSIGNED_SENTINEL}) is substituted BELOW THIS LINE ONLY,`);
            line('      so that one missing signature does not hide every mis-measured');
            line('      coordinate behind it. This form is reported as FAILED regardless.');
        }
    }
    line(`   signature: ${signatureNote}`);

    const actualHash = sha256Hex(official);
    line(`   pdf: ${form.pdf} · ${official.length} bytes · sha256 ${actualHash.slice(0, 16)}…`
        + (actualHash === map.sourceHash ? ' (matches the map)' : ' ⚠️ DOES NOT MATCH THE MAP'));

    // ── The data ───────────────────────────────────────────────────────────
    const valuesPath = join(root, form.values);
    if (!existsSync(valuesPath)) {
        line(`   ✘ no test data at ${form.values}. A form with no data verifies nothing.`);
        failed = true;
        line();
        return failed;
    }
    const values = JSON.parse(readFileSync(valuesPath, 'utf8')).values ?? {};

    const namedFields = [...new Set(map.mappings.map((m) => m.ourField))];
    const coveredFields = namedFields.filter((f) => Object.hasOwn(values, f));
    const uncovered = namedFields.filter((f) => !Object.hasOwn(values, f));
    const strayValues = Object.keys(values).filter((k) => !namedFields.includes(k));
    totals.mapped += namedFields.length;
    totals.covered += coveredFields.length;

    for (const f of uncovered) {
        findings.push(`${form.formId}: the map names "${f}" and the test data has no value for it. `
            + 'A field never given a value is a coordinate this run did not exercise.');
    }
    for (const k of strayValues) {
        findings.push(`${form.formId}: the test data carries "${k}", which this map does not name. `
            + 'The renderer refuses a value with no mapping, so this stops the whole form.');
    }
    if (uncovered.length || strayValues.length) failed = true;

    // ── The names, looked up independently of the code under test ──────────
    const originalDoc = await PDFDocument.load(official);
    const officialNames = new Set(originalDoc.getForm().getFields().map((f) => f.getName()));
    const acroformMappings = map.mappings.filter(
        (m) => m.kind === 'acroform' || m.kind === 'acroform_checkbox',
    );
    const unresolved = acroformMappings.filter((m) => !officialNames.has(m.pdfField));
    if (unresolved.length) {
        failed = true;
        for (const m of unresolved) {
            findings.push(`${form.formId}: "${m.ourField}" maps to the field "${m.pdfField}", `
                + 'which this PDF does not have. A name that does not resolve sets nothing '
                + 'and raises nothing.');
        }
    }
    if (acroformMappings.length) {
        line(`   acroform: ${acroformMappings.length} mapping(s) · `
            + `${acroformMappings.length - unresolved.length} resolve against the ${officialNames.size} `
            + `field(s) this PDF actually has · ${unresolved.length} do not`);
    }

    // ── The value collector, where the map declares repeated blocks ────────
    const collector = await checkTheValueCollector({ ...map, groups }, values, official);
    if (!collector.ran) {
        line('   collector: this form declares no repeated blocks, so there is nothing');
        line('      positional to get wrong before the render.');
    } else if (collector.problems.length === 0) {
        line(`   collector: the real collector reproduced all ${namedFields.length} value(s) from a `
            + `declaration with ${groups.length} repeated block(s), ${collector.slots} of them`);
        line('      positional slots. Past the last slot:');
        for (const note of collector.notes) line(`      · ${note}`);
    } else {
        failed = true;
        line(`   ✘ ${collector.problems.length} problem(s) on the way IN, before the renderer:`);
        for (const problem of collector.problems) line(`      ${problem}`);
        for (const problem of collector.problems) findings.push(`${form.formId}: ${problem}`);
    }

    // ── The render ─────────────────────────────────────────────────────────
    let rendered;
    try {
        rendered = await renderStatutoryForm(official, map, values);
    } catch (error) {
        failed = true;
        const message = error instanceof Error ? error.message : String(error);
        line('   ✘ THE RENDER REFUSED:');
        for (const part of message.split('\n')) line(`      ${part}`);
        line(`   ${namedFields.length} field(s) mapped · ${coveredFields.length} covered by the `
            + 'test data · 0 verified present on the page.');
        findings.push(`${form.formId}: the render refused — ${message.split('\n')[0]}`);
        line();
        return failed;
    }
    totals.formsExamined += 1;

    if (outDir !== null) {
        const target = join(isAbsolute(outDir) ? outDir : resolve(process.cwd(), outDir),
            `${form.formId}.rendered.pdf`);
        writeFileSync(target, rendered);
        line(`   wrote ${target} — hold it beside the original. Nothing here can tell you`);
        line('      whether a coordinate names the RIGHT blank; only that page can.');
    }
    const {
        verifiedFields, expectedWrites, verifiedWrites, absenceChecks,
        strayMarks, clipped, overruns, unmeasuredWraps, underWidgets, unbounded,
    } = await verifyRenderedMappings({ form, map, values, official, rendered, originalDoc, findings });
    totals.verified += verifiedFields.size;

    if (strayMarks.length) {
        failed = true;
        line(`   ✘ ${strayMarks.length} mark(s) in a box the answer did not choose:`);
        for (const s of strayMarks) line(`      ${s}`);
        findings.push(`${form.formId}: ${strayMarks.length} box(es) marked for an answer nobody gave.`);
    }
    if (clipped.length) {
        failed = true;
        line(`   ✘ ${clipped.length} line(s) fall outside the box of the field they were put in.`);
        line('      Every one of these passed refuseIfTheWidgetWouldClip on the way in: the');
        line('      field reads back correctly and the printed document is missing the text.');
        for (const c of clipped) line(`      ${c}`);
        findings.push(`${form.formId}: ${clipped.length} line(s) are clipped by the field box `
            + 'they were written into, after the clipping check passed them.');
    }
    if (overruns.length) {
        failed = true;
        line(`   ✘ ${overruns.length} value(s) ran past the blank measured for them:`);
        for (const o of overruns) line(`      ${o}`);
        findings.push(`${form.formId}: ${overruns.length} overlay(s) overran their measured blank.`);
    }
    if (unmeasuredWraps.length) {
        // ⚠️ Reported, never a failure. A comments box is SUPPOSED to wrap, and
        // a map that declares no maxHeight is the reason nothing here can tell
        // that box from a single printed line whose answer just ran over it.
        // Failing on this would push somebody to shorten the data until the
        // harness went quiet, which would hide the map's missing measurement
        // rather than record it.
        line(`   ⚠️ ${unmeasuredWraps.length} value(s) wrapped onto a second line in a row whose`);
        line('      height nobody measured. Where that row is one printed line, the extra');
        line('      lines are written over the row beneath it and nothing raises:');
        for (const wrapped of unmeasuredWraps) line(`      ${wrapped}`);
    }
    if (underWidgets.length) {
        // Reported on every run, and NOT a failure by itself: whether a widget's
        // own appearance paints over the mark depends on that widget's off-state
        // stream, which this cannot settle. What it can say is that the mark is
        // inside an annotation rectangle, and annotations are painted after page
        // content.
        line(`   ⚠️ ${underWidgets.length} mark(s) drawn INSIDE an existing widget rectangle.`);
        line('      This form has real checkbox widgets and the map draws text over them.');
        line('      Annotations paint after page content, so the widget\'s own off-state');
        line('      appearance may cover the mark; and the document\'s field data says');
        line('      those boxes are unticked whatever is drawn on top. First three:');
        for (const u of underWidgets.slice(0, 3)) line(`      ${u}`);
    }
    if (unbounded) {
        line(`   ⚠️ ${unbounded} overlay(s) declare no maxWidth, so nothing measured whether`);
        line('      their text stayed inside the blank — not here, and not in fit.ts.');
    }

    line(`   ${namedFields.length} field(s) mapped · ${coveredFields.length} covered by the test `
        + `data · ${verifiedFields.size} verified present on the page`);
    line(`   ${map.mappings.length} mapping(s) · ${expectedWrites} expected to write with this `
        + `data · ${verifiedWrites} verified · ${absenceChecks} box(es) checked for the mark they `
        + 'must NOT carry');
    if (verifiedWrites < expectedWrites) failed = true;
    if (expectedWrites === 0) {
        failed = true;
        findings.push(`${form.formId}: nothing was expected to be written. A form that wrote `
            + 'nothing verifies nothing.');
    }
    line();
    return failed;
}
