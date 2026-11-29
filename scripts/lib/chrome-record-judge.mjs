/**
 * Chrome-record judge (pure), split from scripts/check-chrome-record.mjs
 * to keep that file under the file-size cap.
 *
 * Everything here takes data, not a repository, so the self-test exercises
 * the same code the hook runs rather than a paraphrase.
 */
/** Directories whose files can be user-visible. See FALSE NEGATIVES note 5. */
const CANDIDATE_DIRS = ['app/', 'packages/field-ui/src/'];

/** Under CANDIDATE_DIRS but never user-visible, with the reason. */
const EXCLUDED_PATHS = [
    { re: /\.(test|spec)\.[jt]sx?$/, why: 'test file — does not ship' },
    { re: /(^|\/)__(tests|mocks|snapshots|fixtures)__\//, why: 'test support — does not ship' },
    { re: /\.d\.ts$/, why: 'type declarations have no pixels' },
    { re: /^(?:app\/paraglide|packages\/field-ui\/src\/i18n\/generated)\//, why: 'generated i18n output — not hand-written' },
];

/**
 * File classes where EVERY real changed line is a render change, so the
 * per-line signal search below is skipped.
 */
const WHOLE_FILE_VISUAL = [
    { re: /\.css$/, why: 'stylesheet' },
    { re: /^app\/routes\.ts$/, why: 'route table — a changed route is a changed URL' },
    { re: /^app\/content\//, why: 'copy rendered verbatim to a user' },
];

/**
 * At least one of these on a real changed line makes the file visual.
 *
 * `jsxOnly` signals are checked only in `.tsx`. A `.ts` file cannot legally
 * hold JSX, so restricting them there costs nothing and removes an entire
 * false-positive class: TYPESCRIPT GENERICS LOOK EXACTLY LIKE JSX TAGS.
 * `ReturnType<typeof hc<AgentTermsApi>>` in app/lib/api-client.server.ts read
 * as a component tag on the first real run of this gate, and a server module
 * with no markup in it was reported as user-visible.
 *
 * The lookbehind on the component-tag pattern closes the same hole INSIDE
 * `.tsx`, where generics are just as common: `useState<Row>(null)` is not a
 * render. A JSX tag's `<` is preceded by whitespace, `(`, `{`, `>` or start of
 * line; a generic's `<` is preceded by the identifier it parameterises.
 */
const RENDER_SIGNALS = [
    { name: 'jsx component tag', jsxOnly: true, re: /(?<![A-Za-z0-9_$])<\/?[A-Z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)*[\s/>]/ },
    {
        name: 'html tag',
        jsxOnly: true,
        re: /<\/?(?:div|span|p|a|button|input|label|form|section|nav|ul|ol|li|table|thead|tbody|tfoot|tr|td|th|h[1-6]|img|svg|path|circle|rect|select|textarea|option|optgroup|header|footer|main|aside|article|dl|dt|dd|pre|code|strong|em|small|b|i|u|br|hr|iframe|video|audio|canvas|details|summary|figure|figcaption|fieldset|legend|caption|blockquote|dialog)\b/,
    },
    { name: 'class/style prop', jsxOnly: true, re: /\b(?:className|class|style|tw)\s*=/ },
    // Not jsxOnly: a `.ts` helper under app/lib that builds a translated string
    // is producing text a person reads.
    { name: 'translated message call', jsxOnly: false, re: /\bm\.[A-Za-z0-9_]+\s*\(/ },
];

/** Shortest observation half that is allowed to count as a record. */
export const MIN_OBSERVATION_CHARS = 10;
/** Shortest escape-hatch reason that is allowed to count as a reason. */
const MIN_REASON_CHARS = 10;

const CHROME_LINE_RE = /^[ \t]*Chrome:[ \t]*(.*)$/gim;
const CHROME_PARSE_RE = /^(\S+)[ \t]*(?:—|–|--|-)[ \t]*(.+)$/;
const ALLOW_LINE_RE = /^[ \t]*chrome-allow:[ \t]*(.*)$/gim;

// ---------------------------------------------------------------------------
// Pure judgement. Everything below main() takes data, not a repository, so the
// self-test exercises the same code the hook runs rather than a paraphrase.
// ---------------------------------------------------------------------------

/** True for a changed line that cannot itself be a render change. */
function isIgnorableLine(raw) {
    const t = raw.trim();
    if (t === '') return true;
    if (t.startsWith('//') || t.startsWith('/*') || t.startsWith('*') || t.startsWith('*/')) return true;
    if (/^import[\s{(]/.test(t) || /^export[ \t]+(?:type|interface)\b/.test(t)) return true;
    if (/^(?:export[ \t]+)?(?:type|interface)[ \t]+[A-Za-z_$]/.test(t)) return true;
    return false;
}

/**
 * @param {{path: string, changedLines: string[]}[]} entries every staged file
 * @returns {{considered: number, candidates: object[], skipped: object[], visual: object[]}}
 */
export function judgeFiles(entries) {
    const candidates = [];
    const skipped = [];
    const visual = [];

    for (const entry of entries) {
        const p = entry.path;
        if (!CANDIDATE_DIRS.some((d) => p.startsWith(d))) continue;

        const excluded = EXCLUDED_PATHS.find((x) => x.re.test(p));
        if (excluded) {
            skipped.push({ path: p, why: excluded.why });
            continue;
        }
        candidates.push({ path: p });

        const real = entry.changedLines.filter((l) => !isIgnorableLine(l));
        if (real.length === 0) continue;

        const whole = WHOLE_FILE_VISUAL.find((w) => w.re.test(p));
        if (whole) {
            visual.push({ path: p, signal: whole.why, line: real[0].trim() });
            continue;
        }
        const isTsx = p.endsWith('.tsx');
        const signals = RENDER_SIGNALS.filter((s) => isTsx || !s.jsxOnly);
        for (const line of real) {
            const hit = signals.find((s) => s.re.test(line));
            if (hit) {
                visual.push({ path: p, signal: hit.name, line: line.trim() });
                break;
            }
        }
    }
    return { considered: entries.length, candidates, skipped, visual };
}

/** @returns {{records: object[], malformed: string[], allows: object[], badAllows: string[]}} */
export function parseMessage(message) {
    // The commit-message comment block (`# ...`) is stripped by git AFTER the
    // hook runs, so a `Chrome:` line the author left commented out must not
    // count. Strip it here the way git will.
    const body = message
        .split(/\r?\n/)
        .filter((l) => !/^[ \t]*#/.test(l))
        .join('\n');

    const records = [];
    const malformed = [];
    for (const m of body.matchAll(CHROME_LINE_RE)) {
        const rest = m[1].trim();
        const parsed = CHROME_PARSE_RE.exec(rest);
        if (!parsed) {
            malformed.push({ raw: m[0].trim(), why: 'no `<route> — <observation>` split' });
            continue;
        }
        const [, route, observation] = parsed;
        const obs = observation.trim();
        if (!route.startsWith('/')) {
            malformed.push({ raw: m[0].trim(), why: `route \`${route}\` does not start with \`/\`` });
        } else if (obs.length < MIN_OBSERVATION_CHARS || obs.split(/\s+/).length < 2) {
            malformed.push({
                raw: m[0].trim(),
                why: `observation \`${obs}\` is too thin (needs >= ${MIN_OBSERVATION_CHARS} chars and >= 2 words)`,
            });
        } else {
            records.push({ route, observation: obs, raw: m[0].trim() });
        }
    }

    const allows = [];
    const badAllows = [];
    for (const m of body.matchAll(ALLOW_LINE_RE)) {
        const reason = m[1].trim();
        if (reason.length < MIN_REASON_CHARS || reason.split(/\s+/).length < 2) {
            badAllows.push({
                raw: m[0].trim(),
                why: `reason \`${reason}\` is too thin (needs >= ${MIN_REASON_CHARS} chars and >= 2 words)`,
            });
        } else {
            allows.push({ reason, raw: m[0].trim() });
        }
    }
    return { records, malformed, allows, badAllows };
}

/**
 * @returns {{ok: boolean, counts: object, problems: string[], judged: object}}
 */
export function evaluate({ entries, message }) {
    const judged = judgeFiles(entries);
    const parsed = parseMessage(message);
    const counts = {
        staged: judged.considered,
        underApp: judged.candidates.length + judged.skipped.length,
        skipped: judged.skipped.length,
        visual: judged.visual.length,
        records: parsed.records.length,
        malformed: parsed.malformed.length,
        allows: parsed.allows.length,
        badAllows: parsed.badAllows.length,
    };

    const problems = [];
    // A malformed record is louder than a missing one: the author meant to
    // leave a record and the next reader cannot use what they left.
    for (const m of parsed.malformed) problems.push(`malformed Chrome line — ${m.why}\n      ${m.raw}`);
    for (const b of parsed.badAllows) problems.push(`malformed chrome-allow — ${b.why}\n      ${b.raw}`);

    if (counts.visual > 0 && counts.records === 0 && counts.allows === 0) {
        problems.push(
            `${counts.visual} user-visible file(s) changed and the message carries no Chrome record and no chrome-allow.`,
        );
    }
    return { ok: problems.length === 0, counts, problems, judged, parsed };
}
