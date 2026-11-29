/**
 * Pure verdict functions for the statutory-fidelity gate, plus its self-test.
 *
 * Extracted from ./check-statutory-fidelity.mjs so both files stay under the
 * large-file ceiling: the UTC-midnight, load-bearing-sentence and source-host
 * verdicts live here; the catalogue scan and the CLI stay in that file.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const MS_PER_UTC_DAY = 86400000;
export const DATE_FIELDS = ['effectiveFrom', 'mandatoryFrom', 'effectiveUntil'];

/** Classify one source expression for a date field. Never guesses: an
 *  expression it cannot read is a failure, not a pass. */
export function utcMidnightVerdict(expr) {
    const raw = String(expr ?? '').trim().replace(/,$/, '');
    if (raw === '' ) return { kind: 'unreadable', raw };
    if (raw === 'null') return { kind: 'skip', raw };
    // Date.UTC(y, m, d) with exactly three arguments is midnight by definition.
    if (/^Date\.UTC\(\s*-?\d+\s*,\s*-?\d+\s*,\s*-?\d+\s*\)$/.test(raw)) {
        return { kind: 'ok', raw };
    }
    if (/^-?\d+$/.test(raw)) {
        const ms = Number(raw);
        if (ms % MS_PER_UTC_DAY === 0) return { kind: 'ok', raw };
        const offHours = ((ms % MS_PER_UTC_DAY) / 3600000).toFixed(2);
        return { kind: 'off', raw, offHours };
    }
    return { kind: 'unreadable', raw };
}


const LOAD_BEARING = 'not made the inspector’s responsibility merely by this notice';

/** How many times the sentence occurs. `null` when the file cannot be read --
 *  which is a failure, never a skip: unreadable and absent look identical. */
export function countLoadBearing(source) {
    if (typeof source !== 'string') return null;
    return source.split(LOAD_BEARING).length - 1;
}


export const AUTHORITY_HOSTS = new Set([
    'www.trec.texas.gov',
    'trec.texas.gov',
    'floir.gov',
    'www.floir.gov',
    // Citizens Property Insurance Corporation publishes its own four-point and
    // roof inspection forms, on its own site, and no agency republishes them.
    // The "authority" a version is watched against is whoever PUBLISHES the
    // document, which for a carrier-issued form is the carrier -- pointing the
    // watcher at a state agency instead would poll a page these forms never
    // appear on, and report faithfully that nothing had changed.
    'www.citizensfla.com',
    'citizensfla.com',
]);

/** Verdict for one sourceUrl literal. Unreadable is a failure, never a skip. */
export function sourceHostVerdict(expr) {
    const raw = String(expr ?? '').trim().replace(/,$/, '').replace(/^['"`]|['"`]$/g, '');
    if (raw === '') return { kind: 'unreadable', raw };
    let host;
    try {
        host = new URL(raw).host;
    } catch {
        return { kind: 'unreadable', raw };
    }
    return AUTHORITY_HOSTS.has(host)
        ? { kind: 'ok', host }
        : { kind: 'mirror', host };
}


/** The gate's self-test, over literals rather than the tree. Returns an exit code. */
export function runStatutorySelfTest() {
    // A gate nobody can see fail is a gate nobody can trust on the day it is
    // quiet -- and today the catalogue is empty, so the arm above examines
    // nothing on every deployment. These are its only exercise.
    const cases = [
        ['Date.UTC(2026, 3, 1)', 'ok'],
        [String(Date.UTC(2026, 3, 1)), 'ok'],
        [String(Date.UTC(2026, 3, 1) - 8 * 3600000), 'off'],
        ['null', 'skip'],
        ['someVariable', 'unreadable'],
        ['', 'unreadable'],
    ];
    let bad = 0;
    for (const [input, want] of cases) {
        const got = utcMidnightVerdict(input).kind;
        if (got !== want) {
            bad += 1;
            console.log(`  ✘ self-test: "${input}" -> ${got}, expected ${want}`);
        }
    }

    // The load-bearing arm, exercised on strings rather than on the file, so it
    // is checked even on a tree where the module has been moved.
    const sentenceCases = [
        [`x ${LOAD_BEARING} y`, 1],
        [`${LOAD_BEARING} and again ${LOAD_BEARING}`, 2],
        ['no such sentence here', 0],
        [null, null],
    ];
    for (const [input, want] of sentenceCases) {
        const got = countLoadBearing(input);
        if (got !== want) {
            bad += 1;
            console.log(`  ✘ self-test: countLoadBearing(${JSON.stringify(input)}) -> ${got}, expected ${want}`);
        }
    }

    // The host arm. The mirror case is the one that matters: it is the failure
    // this arm exists for, and a gate that cannot be seen rejecting a mirror
    // cannot be trusted to reject one.
    const hostCases = [
        ["'https://www.trec.texas.gov/forms/rei-7-6.pdf'", 'ok'],
        ["'https://floir.gov/docs-sf/x.pdf'", 'ok'],
        ["'https://www.law.cornell.edu/mirror/1802.pdf'", 'mirror'],
        ["'https://example.gov/1802.pdf'", 'mirror'],
        ['someVariable', 'unreadable'],
        ["''", 'unreadable'],
    ];
    for (const [input, want] of hostCases) {
        const got = sourceHostVerdict(input).kind;
        if (got !== want) {
            bad += 1;
            console.log(`  ✘ self-test: sourceHostVerdict(${input}) -> ${got}, expected ${want}`);
        }
    }
    const total = cases.length + 4 + 6;
    console.log(`statutory-fidelity --self-test: ${total} case(s) / ${total - bad} as expected.`);
    if (bad > 0) {
        console.log('  The arm cannot be trusted on real data if it misreads its own fixtures.');
        return 1;
    }
    console.log('✅ self-test passed — the UTC-midnight arm fails on a local-time date and passes on a UTC one.');
    return 0;
}

/**
 * Detect/adopt separation: the revision watcher may notice a new revision but
 * must never publish one (no writes to statutory_form_versions), and the
 * registry must admit only rows carrying a publication decision.
 */
export function checkDetectionSeparation(root) {
    const failures = [];
    // ── Detection may notice a new revision. It may never publish one ───────────
    //
    // The scheduled watcher reads an authority's page and records what it saw. If
    // it could also write `statutory_form_versions`, a page edited by an agency
    // would become a form offered to inspectors with nobody in between — and the
    // field map, which is hand-authored against one revision's bytes and may never
    // be inherited, would still be the old one. So the detection path is checked
    // for that table by name.
    //
    // ⚠️ COMMENTS ARE STRIPPED FIRST. Every file below EXPLAINS that it must not
    // write that table, so a raw grep fails on the prose that documents the rule —
    // the same trap this repository has hit six times with content-matching gates,
    // and it bites hardest on the sentence saying "we deliberately do not use X".
    const DETECTION_FILES = [
        'server/lib/statutory/revision-watch.ts',
        'server/services/statutory/revision-watch.service.ts',
        'server/cron/jobs/statutory.ts',
    ];
    const VERSIONS_TABLE = /statutoryFormVersions|statutory_form_versions/;
    const stripComments = (src) => src
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:])\/\/.*$/gm, '$1');

    const detection = DETECTION_FILES
        .filter((f) => existsSync(join(root, f)))
        .map((f) => ({ file: f, code: stripComments(readFileSync(join(root, f), 'utf8')) }));

    // A file list that resolves to nothing reads exactly like a clean pass. If the
    // watcher moved, this gate is blind and must say so rather than go green.
    if (detection.length !== DETECTION_FILES.length) {
        const missing = DETECTION_FILES.filter((f) => !existsSync(join(root, f)));
        failures.push(`  ✘ detect/adopt separation is UNCHECKED: ${missing.join(', ')} not found. `
            + 'A moved detection path makes this gate blind, which is a failure, not a pass.');
    }

    // The positive control on the matcher itself. The schema module for the
    // versions table names it in code; if the pattern cannot find it there, a
    // clean run over the detection files proves nothing about the detection files.
    const VERSIONS_SCHEMA = join(root, 'server/lib/db/schema/statutory-forms.ts');
    const controlSees = existsSync(VERSIONS_SCHEMA)
        && VERSIONS_TABLE.test(stripComments(readFileSync(VERSIONS_SCHEMA, 'utf8')));
    if (!controlSees) {
        failures.push('  ✘ detect/adopt separation is UNCHECKED: the control file '
            + 'server/lib/db/schema/statutory-forms.ts does not match the pattern, so a clean '
            + 'result over the detection path would mean nothing.');
    }

    const adopters = detection.filter((d) => VERSIONS_TABLE.test(d.code));
    for (const bad of adopters) {
        failures.push(`  ✘ ${bad.file} reaches statutory_form_versions in CODE. Detection records `
            + 'what a page served; publishing a revision is a person\'s decision and needs a field '
            + 'map authored against those exact bytes.');
    }

    // The other half of the same claim: the registry admits only rows that carry a
    // publication decision, so a version assembled out of a sighting is refused
    // rather than selected. Named here because it is the assertion that makes the
    // separation structural instead of a convention.
    const REGISTRY = join(root, 'server/lib/statutory/form-registry.ts');
    const registryCode = existsSync(REGISTRY) ? stripComments(readFileSync(REGISTRY, 'utf8')) : '';
    const admissionUses = (registryCode.match(/isPublishedVersion/g) ?? []).length;
    if (admissionUses < 2) {
        failures.push(`  ✘ form-registry.ts names isPublishedVersion ${admissionUses} time(s) in code; `
            + 'it must be both defined and applied, or selection admits an unpublished revision.');
    }
    return {
        failures,
        detectionCount: detection.length,
        detectionFilesCount: DETECTION_FILES.length,
        adoptersCount: adopters.length,
        controlSees,
        admissionUses,
    };
}
