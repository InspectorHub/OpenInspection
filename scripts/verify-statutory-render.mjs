#!/usr/bin/env node
/**
 * Has a statutory field map ever been rendered onto the authority's own PDF?
 *
 * ⚠️ THIS GATE NEVER RUNS AUTOMATICALLY. It reads files that are not in this
 * repository and must never be: they are the agencies' own published forms.
 * It is a release-time manual rung, run by a person who holds them, in the same
 * tier as `verify:real-corpus` beside it — not a CI job, because CI here runs on
 * a public repository and the forms are those agencies' documents to publish.
 *
 *   STATUTORY_PDF_DIR=/path/to/statutory-forms npm run verify:statutory-render
 *
 * Nothing is copied into this repository and nothing is written anywhere unless
 * `STATUTORY_RENDER_OUT` names a directory outside it (see below). The only
 * output is which values were confirmed to have reached the page, and which
 * were not.
 *
 * ── Why it exists at all ────────────────────────────────────────────────────
 * Everything else in this subsystem is satisfiable without ever meeting the
 * form. `check-statutory-fidelity.mjs` reads the map. `field-map.spec.ts` and
 * `render.spec.ts` render onto documents this repository invented — pages built
 * by pdf-lib, with the field names and the geometry the map already claims. A
 * map and a test that agree with each other about a form neither of them has
 * opened is exactly the failure this whole subsystem was built around, and it
 * is the one shape no test in the tree can catch.
 *
 * ── "It rendered" is an assertion the bug also satisfies ────────────────────
 * A date written as one string onto a form that prints three separate blanks
 * renders, prints and files, with the year sitting across the wrong blank. So
 * nothing here is judged by the absence of an exception. Every value is read
 * BACK out of the produced bytes:
 *
 *   acroform — the named field is fetched off the saved document and its text
 *              compared to what was supplied. A name that resolves to nothing
 *              sets nothing and raises nothing, so the names are ALSO looked up
 *              independently, in the untouched original, rather than trusting
 *              the renderer's own check of them.
 *   acroform_checkbox — the named widget is read back off the saved document and
 *              has to be TICKED, and every widget this answer did not choose has
 *              to be untouched. Read as field data rather than as ink on purpose:
 *              a mark drawn over a widget is visible on the printed page and
 *              leaves the box unticked in the file, which is the whole failure
 *              this kind exists to end.
 *   overlay  — the content stream is parsed and the run has to be at the
 *              coordinate the map names, carrying the text the value produces.
 *   checkbox — the mark has to be at the coordinate, AND every box this answer
 *              did NOT choose has to be empty. A renderer that marks all four
 *              boxes of a four-way rating satisfies "the mark is there".
 *
 * The runs are compared against the SAME parse of the untouched original, so a
 * run only counts when this render put it there. An agency's own page carries
 * hundreds of text objects and some of them say the same words.
 *
 * ── Both numbers, every run ─────────────────────────────────────────────────
 * Fields the map names, fields the test data covers, and fields verified
 * present on the page are printed side by side whether the run is green or red.
 * A harness that examined nothing and a clean run look identical from outside,
 * so a missing variable, an unreadable PDF, a missing values file, zero forms
 * examined and zero fields verified are each an error rather than a quiet pass.
 *
 * ── What this replaced, and what it carried forward ────────────────────────
 * An earlier script of this name took `--map` and `--pdf`, rendered ONE form,
 * and wrote a `slots.json` for a person to check placement against by hand. Its
 * two arguments are now the FORMS table in ./lib/verify-statutory-forms.mjs,
 * and its reader is the read-back in ./lib/verify-statutory-readback.mjs,
 * which measures the placement instead of describing it. Nothing
 * it could do was dropped: the value collector, the positional slot names it
 * produces, and what becomes of one instance more than the form has columns —
 * refused where the block nominates nowhere to put it, routed into the box the
 * form does nominate and then FOUND there — are all still exercised, in
 * `checkTheValueCollector`, on every run.
 *
 * ── What it cannot see, stated so a green run is not read as more than it is ─
 * It proves a value landed at the coordinate the map names. It cannot prove the
 * map names the right coordinate. That failure renders, prints and files with
 * only the content wrong, and only a person holding the form beside the output
 * catches it — which is what `STATUTORY_RENDER_OUT` is for.
 */

import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join, resolve, dirname, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FORMS } from './lib/verify-statutory-forms.mjs';
import { verifyStatutoryForm } from './lib/verify-statutory-form.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function line(text = '') {
    console.log(text);
}

console.log('Statutory-render verification — the PRIVATE gate.');
console.log('  Never runs in CI. Reads the authorities\' own published PDFs, which are not, and');
console.log('  must not be, in this repository.');
line();

const pdfDir = process.env.STATUTORY_PDF_DIR;
if (!pdfDir) {
    line('  STATUTORY_PDF_DIR is not set, so no form was read.');
    line(`  ${FORMS.length} form(s) declared · ${FORMS.filter((f) => f.map).length} carry a map.`);
    line('✘ Cannot verify without the forms. Set STATUTORY_PDF_DIR to the directory holding them.');
    process.exit(1);
}
if (!existsSync(pdfDir) || !statSync(pdfDir).isDirectory()) {
    line(`✘ STATUTORY_PDF_DIR points at ${pdfDir}, which is not a directory.`);
    process.exit(1);
}

/**
 * The candidate maps come from `candidates/` beside the PDFs, and there is no
 * second variable for them.
 *
 * They are one downloaded corpus with one provenance record: the candidates
 * name the sha256 of the PDFs sitting next to them, and the note recording where
 * each file came from covers both halves. A second variable's only new power
 * would be to point the two halves at different downloads, which is a way to be
 * wrong that does not currently exist.
 */
const candidateDir = join(pdfDir, 'candidates');
if (!existsSync(candidateDir)) {
    line(`✘ No candidates/ directory beside the PDFs (looked in ${candidateDir}).`);
    line('  The candidate field maps live there. They are not in this repository either.');
    process.exit(1);
}

/**
 * Where a rendered form may be written for a person to hold beside the original.
 *
 * Refused inside this repository, whatever the variable says. The output is the
 * agency's document with somebody's answers on it, and the one rule this file
 * exists under is that neither ever lands here.
 */
const outDir = process.env.STATUTORY_RENDER_OUT ?? null;
if (outDir !== null) {
    const abs = isAbsolute(outDir) ? outDir : resolve(process.cwd(), outDir);
    const inside = relative(ROOT, abs);
    if (inside === '' || (!inside.startsWith('..') && !isAbsolute(inside))) {
        line(`✘ STATUTORY_RENDER_OUT points at ${abs}, which is inside this repository.`);
        line('  A rendered statutory form is the authority\'s document with answers on it.');
        line('  Name a directory outside the repository, or leave the variable unset.');
        process.exit(1);
    }
    mkdirSync(abs, { recursive: true });
}

/** Candidate files this run actually put values through. */
const renderedCandidates = new Set();

/** Candidate file -> the published module generated from it and rendered instead. */
const publishedCandidates = new Map();

const findings = [];
const totals = { formsWithMap: 0, formsExamined: 0, mapped: 0, covered: 0, verified: 0 };
let failed = false;

for (const form of FORMS) {
    if (await verifyStatutoryForm(form, {
        pdfDir, candidateDir, outDir, root: ROOT,
        findings, totals, renderedCandidates, publishedCandidates, line,
    })) failed = true;
}

// ── Every candidate on disk, whether this harness knows about it or not ──
// The FORMS table in ./lib/verify-statutory-forms.mjs is a list somebody typed. The candidates directory is
// what is actually there. A map authored after this file was last edited is
// invisible to the table and completely visible here, and "the forms we cover"
// silently meaning "the forms we covered in August" is the failure this repo has
// watched most often.
const onDisk = readdirSync(candidateDir).filter((f) => f.endsWith('.candidate.json'));
const viaModule = onDisk.filter((f) => publishedCandidates.has(f));
const uncovered = onDisk.filter((f) => !renderedCandidates.has(f) && !publishedCandidates.has(f));
line('── Candidate maps on disk');
line(`   ${onDisk.length} candidate map(s) beside the PDFs · ${renderedCandidates.size} rendered `
    + `from the candidate · ${viaModule.length} rendered through the published module generated `
    + `from it · ${uncovered.length} never rendered at all`);
for (const file of viaModule) {
    line(`   candidates/${file} — rendered as ${publishedCandidates.get(file)}`);
}
for (const file of uncovered) {
    line(`   ⚠️ candidates/${file} — nothing here has ever put a value through it`);
}
line();

// ── The tally. Printed whether the run is green or red ─────────────────────
line('── Totals');
line(`   ${FORMS.length} form(s) in the table · ${totals.formsWithMap} this harness renders · `
    + `${FORMS.length - totals.formsWithMap} listed and deliberately not rendered`);
line(`   ${totals.formsExamined} form(s) actually rendered and read back`);
line(`   ${totals.mapped} field(s) mapped · ${totals.covered} covered by test data · `
    + `${totals.verified} verified present on the page`);
line();

if (findings.length) {
    line(`${findings.length} finding(s):`);
    for (const f of findings) line(`  ✘ ${f}`);
    line();
}

// Zero here is a failure, not a clean sweep. An empty run satisfies "nothing was
// wrong" vacuously, and this repository has watched exactly that read as green.
if (totals.formsExamined === 0) {
    line('✘ Not one form was rendered. A run over nothing is not a verification.');
    process.exit(1);
}
if (totals.verified === 0) {
    line('✘ Not one field was verified present on a page. Nothing here was measured.');
    process.exit(1);
}
if (failed) {
    line('✘ Statutory-render gate — a value that did not reach the page is a blank on an');
    line('  official document, and a blank looks exactly like an answer nobody had.');
    process.exit(1);
}

line(`✅ Statutory-render gate — ${totals.verified} of ${totals.mapped} mapped field(s) confirmed `
    + `on the authorities' own pages across ${totals.formsExamined} form(s).`);
process.exit(0);
