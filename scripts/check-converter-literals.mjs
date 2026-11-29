#!/usr/bin/env node
/**
 * Every string a converter embeds is CLASSIFIED, or this fails.
 *
 * ── Why this is a gate and not a review habit ───────────────────────────────
 * A converter reads somebody else's file, and the strings it holds are the one
 * place that somebody else's expression could end up in this repository. Four
 * classifications are permitted, and a literal that is none of them has no
 * standing at all — there is nothing to fall back on. A habit catches that on
 * the days somebody remembers; a gate catches it on the day they are pasting a
 * column list out of a real export at four in the afternoon.
 *
 * ── What it checks ──────────────────────────────────────────────────────────
 *  A. Every module-level DECLARATION holding string literals — a `const` or a
 *     string-union `type` — must carry a classification directly above it.
 *     That is where an embedded vocabulary lives, and where a pasted list is
 *     most natural to put.
 *  B. Every literal MATCHED AGAINST file content — `=== '…'`, `.includes('…')`,
 *     `.startsWith('…')`, `.endsWith('…')` — must be covered: either it is a
 *     value of a classified declaration in the same file, or the line carries
 *     its own classification. A discriminator inlined at its use site is still
 *     a discriminator, and it is the form that escapes review.
 *
 * ⚠️ NO LENGTH RULE. "Shorter than N characters is safe" was proposed and
 * rejected outright: length is not the test. This gate classifies; it
 * does not measure. The one exemption is by NAME — the eight answers `typeof`
 * can give — because a JavaScript type name is not anybody's expression.
 *
 * ── What the corpus IS ─────────────────────────────────────────────────────
 * Every `.ts` UNDER the two scanned directories, walked recursively, named one
 * per line on every run. Recursively because a converter written by hand is the
 * one most likely to be long, and therefore the one most likely to be split
 * into a folder — which the one-level walk this replaces never looked inside.
 *
 * ⚠️ It reads SOURCE. A conversion performed by a PERSON reading the original
 * file and writing the mapping out by hand is the case that most needs this
 * check — transcribing the section names and rating words in front of you is
 * the natural thing to do, and a parser has no such temptation — but it is only
 * in scope once that work lands here AS CODE. A conversion delivered as DATA,
 * a bundle uploaded through the delivery route, embeds no literals in this
 * repository, and this gate is silent about it by construction rather than by
 * omission. Do not read a pass here as a statement about one.
 *
 *   node scripts/check-converter-literals.mjs
 *   node scripts/check-converter-literals.mjs --self-test
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
import { SCANNED, analyse, report, verdict } from './check-converter-literals-analyse.mjs';

/**
 * The three filesystem calls this gate makes, behind one object.
 *
 * Injected rather than imported at the use site so the self-test can drive the
 * whole check over a tree it describes in a literal — including the two shapes
 * a real filesystem cannot be asked to produce on demand on every machine this
 * runs on: a named directory that is not there, and a file that refuses to be
 * read. A fail-closed branch nobody has ever executed is a comment.
 */
const realFs = {
  existsSync,
  readdirSync: (p) => readdirSync(p, { withFileTypes: true }),
  readFileSync: (p) => readFileSync(p, 'utf8'),
};

/** A tree described in a literal, behind the same three calls as a real one. */
const UNREADABLE = Symbol('unreadable');
function virtualFs(tree) {
  const norm = (p) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const paths = Object.keys(tree);
  return {
    existsSync: (p) => paths.some((f) => f === norm(p) || f.startsWith(`${norm(p)}/`)),
    readdirSync: (p) => {
      const prefix = `${norm(p)}/`;
      const names = new Set();
      for (const f of paths) {
        if (!f.startsWith(prefix)) continue;
        const rest = f.slice(prefix.length);
        const cut = rest.indexOf('/');
        names.add(cut === -1 ? rest : rest.slice(0, cut));
      }
      return [...names].map((name) => ({
        name,
        isDirectory: () => paths.some((f) => f.startsWith(`${prefix}${name}/`)),
      }));
    },
    readFileSync: (p) => {
      const content = tree[norm(p)];
      if (content === UNREADABLE) {
        const err = new Error('permission denied');
        err.code = 'EACCES';
        throw err;
      }
      return content;
    },
  };
}

const ADAPTERS = SCANNED[0];
const FORMATS = SCANNED[1];

/** A file whose one literal is annotated. The shape that must NOT fire. */
const CLASSIFIED = `/** ⚠️ LITERAL-USE CLASSIFICATION: FORMAT DISCRIMINATOR. The container entry a
 *  reader opens to find anything at all. */
const ENTRY = 'structure.json';
export { ENTRY };
`;

/**
 * A vocabulary that appears ONLY in prose.
 *
 * Saying that something is deliberately NOT reproduced requires writing it
 * down, so a negative sentence is the shape most likely to trip a gate that
 * greps content. Comments are blanked before anything is matched; this case
 * exists so that stays true.
 */
const PROSE_ONLY = `/**
 * ⚠️ We deliberately do NOT reproduce the section list another product ships.
 * Words like 'Roof' and 'Exterior' stay in the product that wrote them; this
 * reader locates sections positionally instead.
 *
 * ⚠️ LITERAL-USE CLASSIFICATION: FORMAT DISCRIMINATOR. The container entry.
 */
const ENTRY = 'structure.json';
export { ENTRY };
`;

/** A vocabulary transcribed straight out of somebody's file. Must fire. */
const PASTED = "const SECTIONS = ['Roof', 'Exterior', 'Grounds'];\n"
  + "const RATINGS = ['Acceptable', 'Marginal', 'Defective'];\n"
  + 'export { SECTIONS, RATINGS };\n';

/**
 * Two-way self-test, POSITIVE CONTROLS FIRST.
 *
 * A gate is only trustworthy in the direction it has been SEEN to fire, so the
 * cases that must fail come first. The negative controls follow them because
 * without those a gate that failed on everything would look exactly like a
 * working one.
 */
function selfTest() {
  const cases = [
    ['POSITIVE — pasted vocabulary in a top-level adapter', 'fail',
      { [`/t/${ADAPTERS}/vendor.ts`]: PASTED, [`/t/${FORMATS}/keep.ts`]: CLASSIFIED }],
    ['POSITIVE — pasted vocabulary in an adapter SUBDIRECTORY', 'fail',
      { [`/t/${ADAPTERS}/ok.ts`]: CLASSIFIED, [`/t/${ADAPTERS}/vendor/sections.ts`]: PASTED,
        [`/t/${FORMATS}/keep.ts`]: CLASSIFIED }],
    ['POSITIVE — a named directory is missing', 'fail',
      { [`/t/${ADAPTERS}/ok.ts`]: CLASSIFIED }],
    ['POSITIVE — a file cannot be read', 'fail',
      { [`/t/${ADAPTERS}/ok.ts`]: CLASSIFIED, [`/t/${ADAPTERS}/locked.ts`]: UNREADABLE,
        [`/t/${FORMATS}/keep.ts`]: CLASSIFIED }],
    ['POSITIVE — marked, but naming none of the four categories', 'fail',
      { [`/t/${ADAPTERS}/vendor.ts`]: "/** LITERAL-USE: it is fine. */\nconst E = 'x.json';\n",
        [`/t/${FORMATS}/keep.ts`]: CLASSIFIED }],
    ['POSITIVE — nothing to examine at all', 'fail',
      { [`/t/${ADAPTERS}/.keep`]: '', [`/t/${FORMATS}/.keep`]: '' }],
    ['NEGATIVE — classified at the top level AND in a subdirectory', 'pass',
      { [`/t/${ADAPTERS}/ok.ts`]: CLASSIFIED, [`/t/${ADAPTERS}/vendor/ok.ts`]: CLASSIFIED,
        [`/t/${FORMATS}/keep.ts`]: CLASSIFIED }],
    ['NEGATIVE — the vocabulary appears only in prose', 'pass',
      { [`/t/${ADAPTERS}/ok.ts`]: PROSE_ONLY, [`/t/${FORMATS}/keep.ts`]: CLASSIFIED }],
  ];

  const wrong = [];
  for (const [name, expected, tree] of cases) {
    const got = verdict(analyse('/t', virtualFs(tree))).length ? 'fail' : 'pass';
    if (got !== expected) wrong.push(`  ✘ self-test "${name}": expected ${expected}, got ${got}`);
  }
  const positives = cases.filter((c) => c[1] === 'fail').length;
  console.log(`  self-test: ${cases.length} case(s) — ${positives} positive control(s) first, `
    + `${cases.length - positives} negative · ${wrong.length} wrong`);
  for (const line of wrong) console.log(line);
  return wrong.length === 0;
}

const selfTestPassed = selfTest();
if (process.argv.includes('--self-test')) process.exit(selfTestPassed ? 0 : 1);
if (!selfTestPassed) {
  console.log('\n✘ Converter-literal gate: its own self-test failed. Fix it before trusting it.');
  process.exit(1);
}

const result = analyse(root, realFs);
report(root, result);
const problems = verdict(result);
if (problems.length) {
  console.log(problems.join('\n'));
  process.exit(1);
}

console.log('✅ Converter-literal gate — every embedded string is classified.');
console.log('   ⚠️ It reads SOURCE, and only source. A conversion delivered as DATA — a');
console.log('      bundle somebody converted by hand and uploaded — embeds no literals');
console.log('      here, so this gate says nothing at all about one.');
process.exit(0);
