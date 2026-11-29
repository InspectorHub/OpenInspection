/**
 * Glossary parser for the i18n-glossary gate.
 *
 * Extracted from ./check-i18n-glossary.mjs so both files stay under the
 * large-file ceiling: the marked-table reader and the glossary parser live
 * here; the catalogue checks and the CLI stay in that file.
 */

const TERM_HEADER = ['English', 'es-419', 'Never', 'Why'];
const LITERAL_HEADER = ['Literal', 'Where it appears', 'Why it stays English'];


/**
 * Accent- and case-insensitive form, so "Reportes" is caught by "reporte".
 * The combining-marks range is written as escapes on purpose: spelling it with
 * literal accents would leave invisible characters in this file.
 */
const isCombiningMark = (cp) => cp >= 0x0300 && cp <= 0x036f;
export const norm = (s) => [...s.normalize('NFD')]
    .filter((ch) => !isCombiningMark(ch.codePointAt(0)))
    .join('')
    .toLowerCase();

// ---------------------------------------------------------------- table shapes

/** Cells of a markdown table row. Leading/trailing pipes are structure, not data. */
function splitRow(line) {
    const t = line.trim();
    const inner = t.slice(1, t.endsWith('|') ? -1 : undefined);
    return inner.split('|').map((c) => c.trim());
}

const isSeparatorRow = (cells) => cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));

/**
 * Read the ONE table anchored to the marker on line `i`.
 *
 * "Anchored" is the whole contract: the first non-blank line after the marker
 * must be the header, the line after that must be the separator, and the table
 * ends at the first line that is not a row. Nothing is searched for further
 * down the document, so a marker can never adopt an unrelated table.
 *
 * @returns {{header: string[], rows: string[][], headerLine: number} | null}
 */
export function readMarkedTable(lines, i, marker, where, fail) {
    let j = i + 1;
    while (j < lines.length && lines[j].trim() === '') j++;
    if (j >= lines.length || !lines[j].trim().startsWith('|')) {
        fail(`${where}: the first non-blank line after <!-- ${marker} --> is not a table header `
            + `(saw ${j >= lines.length ? 'end of file' : `"${lines[j].trim().slice(0, 60)}"`}). `
            + `A marker must sit directly above the table it marks — otherwise it adopts whatever table comes next.`);
        return null;
    }
    const header = splitRow(lines[j]);
    if (j + 1 >= lines.length || !isSeparatorRow(splitRow(lines[j + 1]))) {
        fail(`${where}: the line after the table header is not a |---|---| separator.`);
        return null;
    }
    const rows = [];
    for (let k = j + 2; k < lines.length; k++) {
        if (!lines[k].trim().startsWith('|')) break;
        const cells = splitRow(lines[k]);
        if (isSeparatorRow(cells)) {
            fail(`${where}: a second separator row inside the table at line ${k + 1} — two tables ran together.`);
            return null;
        }
        if (cells.length !== header.length) {
            fail(`${where}: row at line ${k + 1} has ${cells.length} column(s), header declares ${header.length}. `
                + `"${lines[k].trim().slice(0, 80)}"`);
            return null;
        }
        rows.push(cells);
    }
    if (rows.length === 0) {
        fail(`${where}: the marked table has zero data rows — a table that yields nothing enforces nothing.`);
        return null;
    }
    return { header, rows, headerLine: j };
}

function requireHeader(header, canonical, where, fail) {
    if (header.length === canonical.length && header.every((c, n) => c === canonical[n])) return true;
    fail(`${where}: table header is [${header.join(' | ')}], expected exactly [${canonical.join(' | ')}]. `
        + `Columns are bound by name, so a table with different headings is a different table — `
        + `rename the columns or remove the marker.`);
    return false;
}

// --------------------------------------------------------- prose in the "Never" column

/**
 * A banned "term" is a word or a short phrase. Prose that lands in this column —
 * which is what happens when a marker adopts a table whose third column is
 * "Why" — compiles into a junk regex that matches nothing AND pads the term
 * count, so a poisoned table can look healthier than a real one.
 */
export function proseComplaint(term) {
    if (term.length > 40) return 'longer than 40 characters';
    if (term.split(/\s+/).length > 4) return 'more than four words';
    const punct = term.match(/[—–:;()"“”]/);
    if (punct) return `contains ${JSON.stringify(punct[0])}, which no banned word contains`;
    if (/\.(?!$)/.test(term)) return 'contains a mid-string period';
    if (/\.$/.test(term) && term.length > 6) return 'ends in a period — that is a sentence, not a term';
    return null;
}

// ------------------------------------------------------------------- the parser

/**
 * Parse the glossary into sections, banned terms, do-not-translate literals and
 * declared divergences. `fail` is called for every structural problem found;
 * the caller decides what to do with a partial result (nothing — it exits).
 */
export function parseGlossary(text, fail) {
    const lines = text.split('\n');
    // Anchored to a whole LINE, not searched for anywhere in the text. This
    // document explains its own markers, so `<!-- gate:divergence -->` appears
    // inside backticks in the prose near the top; a loose `.exec(text)` finds
    // that mention first and reads the paragraph after it as the divergence
    // list, silently yielding zero declared divergences.
    const termMarker = /^\s*<!--\s*gate:terms\s*-->\s*$/;
    const literalMarker = /^\s*<!--\s*gate:literal\s*-->\s*$/;
    const divergenceMarker = /^\s*<!--\s*gate:divergence\s*-->\s*$/;
    let divergenceLine = -1;

    /** @type {Map<string, {rows: {english:string,approved:string,never:string}[], banned: {term:string,approved:string,english:string,section:string}[]}>} */
    const sections = new Map();
    const literals = [];
    let literalMarkers = 0;
    let divergenceMarkers = 0;
    let heading = '(before the first heading)';

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const h = /^#{1,6}\s+(.*\S)\s*$/.exec(line);
        if (h) { heading = h[1]; continue; }

        if (termMarker.test(line)) {
            const where = `gate:terms under "${heading}" (line ${i + 1})`;
            const table = readMarkedTable(lines, i, 'gate:terms', where, fail);
            if (!table) continue;
            if (!requireHeader(table.header, TERM_HEADER, where, fail)) continue;
            if (sections.has(heading)) {
                fail(`${where}: a second gate:terms table under the heading "${heading}". `
                    + `The baseline is keyed by heading, so two tables cannot share one — give the section its own heading.`);
                continue;
            }
            const rows = [];
            const banned = [];
            for (const cells of table.rows) {
                const [english, approved, never] = cells;
                if (!english) { fail(`${where}: a row has an empty English column.`); continue; }
                if (!approved || approved === '—' || approved === '-') {
                    fail(`${where}: row "${english}" has no approved es-419 value. `
                        + `A term row exists to fix one equivalent; a row without one decides nothing.`);
                    continue;
                }
                rows.push({ english, approved, never });
                if (!never || never === '—' || never === '-') continue;
                for (const raw of never.split(',')) {
                    const term = raw.trim().replace(/^[*_`]+|[*_`]+$/g, '').trim();
                    if (!term) continue;
                    const complaint = proseComplaint(term);
                    if (complaint) {
                        fail(`${where}: "${term.slice(0, 60)}" in the Never column of row "${english}" is ${complaint}. `
                            + `Prose here becomes a regex that matches nothing and still counts toward the section's floor.`);
                        continue;
                    }
                    banned.push({ term, approved, english, section: heading });
                }
            }
            sections.set(heading, { rows, banned });
            continue;
        }

        if (literalMarker.test(line)) {
            literalMarkers++;
            const where = `gate:literal under "${heading}" (line ${i + 1})`;
            const table = readMarkedTable(lines, i, 'gate:literal', where, fail);
            if (!table) continue;
            if (!requireHeader(table.header, LITERAL_HEADER, where, fail)) continue;
            for (const cells of table.rows) {
                const literal = cells[0].replace(/^`+|`+$/g, '');
                if (!literal) { fail(`${where}: a row has an empty Literal column.`); continue; }
                if (literals.some((l) => l.literal === literal)) {
                    fail(`${where}: "${literal}" is listed twice.`);
                    continue;
                }
                literals.push({ literal, where: cells[1] });
            }
            continue;
        }

        if (divergenceMarker.test(line)) { divergenceMarkers++; if (divergenceLine < 0) divergenceLine = i; }
    }

    // Keys allowed to break the consistency rule, declared as list items under
    // the marker line found above.
    const divergence = new Set();
    if (divergenceLine >= 0) {
        for (let i = divergenceLine + 1; i < lines.length; i++) {
            const l = lines[i].trim();
            if (/^#{1,6}\s/.test(l)) break;
            if (!l.startsWith('-')) continue;
            for (const k of l.matchAll(/`([a-z0-9_]+)`/g)) divergence.add(k[1]);
        }
    }

    if (literalMarkers !== 1) {
        fail(`expected exactly one <!-- gate:literal --> marker, found ${literalMarkers}. `
            + `The do-not-translate literals are one table on purpose.`);
    }
    if (divergenceMarkers !== 1) {
        fail(`expected exactly one <!-- gate:divergence --> marker, found ${divergenceMarkers}.`);
    }

    // Marker count must equal table count: a marker that produced nothing above
    // already failed, but say it plainly rather than leaving it to a row floor.
    const termMarkers = lines.filter((l) => termMarker.test(l)).length;
    if (termMarkers !== sections.size) {
        fail(`${termMarkers} gate:terms marker(s) but ${sections.size} table(s) parsed — `
            + `at least one marker did not yield a table (see the errors above).`);
    }

    const banned = [...sections.values()].flatMap((s) => s.banned);

    // A banned term that is somebody's approved translation bans the catalogue's
    // own correct answer. This is how one stray marker banned `Empresa` across
    // 99 keys, and it is the check that makes the approved column load-bearing.
    const approvedForms = new Map();
    for (const [name, s] of sections) {
        for (const row of s.rows) {
            for (const part of row.approved.split(/[,/]/)) {
                const p = norm(part.trim().replace(/^[*_`]+|[*_`]+$/g, '').trim());
                if (p) approvedForms.set(p, `"${row.english}" under "${name}"`);
            }
        }
    }
    for (const b of banned) {
        const owner = approvedForms.get(norm(b.term));
        if (owner) {
            fail(`"${b.term}" is banned by row "${b.english}" under "${b.section}", but it is also the `
                + `APPROVED translation for ${owner}. One of the two rows is wrong — a banned term can never `
                + `be an approved term, and shipping this would fail every key that uses the correct word.`);
        }
    }

    return { sections, banned, literals, divergence, termMarkers };
}
