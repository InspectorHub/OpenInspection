/**
 * Chrome-record self-test cases, split from scripts/check-chrome-record.mjs
 * to keep that file under the file-size cap.
 *
 * POSITIVE CONTROL FIRST: the case that must FAIL is asserted before any
 * case that must pass, because a broken judge passes everything and a suite
 * that only asserts passes is green on the day it stops working.
 */
import { evaluate } from './chrome-record-judge.mjs';

// ---------------------------------------------------------------------------
// Self-test. POSITIVE CONTROL FIRST: the case that must FAIL is asserted before
// any case that must pass, because a broken judge passes everything and a
// suite that only asserts passes is green on the day it stops working.
// ---------------------------------------------------------------------------

const VISUAL_DIFF = [{ path: 'app/routes/settings.imports.tsx', changedLines: ['  <Button className="mt-2">Import</Button>'] }];
const LOADER_DIFF = [{ path: 'app/routes/settings.imports.tsx', changedLines: ['  const rows = await db.select().from(imports);'] }];
const TEST_DIFF = [{ path: 'app/components/Foo.test.tsx', changedLines: ['  <Foo />'] }];
const COMMENT_DIFF = [{ path: 'app/routes/a.tsx', changedLines: ['  // deliberately not a <Banner> here, see #144'] }];
const GOOD = 'Chrome: /settings/imports?intent=contacts.import — link renders, both themes, CSV byte-exact';

const CASES = [
    // --- POSITIVE CONTROLS: these MUST fail. If the judge breaks, these go
    // green and the whole gate is decorative. They run first, on purpose.
    {
        name: 'POSITIVE CONTROL: visual change, no Chrome line -> FAIL',
        entries: VISUAL_DIFF,
        message: 'imports: add the contacts import link',
        expect: { ok: false, visual: 1, records: 0, allows: 0 },
    },
    {
        name: 'POSITIVE CONTROL: css change, no Chrome line -> FAIL',
        entries: [{ path: 'app/styles/tailwind.css', changedLines: ['  --color-bad: oklch(0.5 0.2 25);'] }],
        message: 'ds: darken the bad tone',
        expect: { ok: false, visual: 1 },
    },
    {
        name: 'POSITIVE CONTROL: route table change, no Chrome line -> FAIL',
        entries: [{ path: 'app/routes.ts', changedLines: ["  route('settings/imports', './routes/settings.imports.tsx'),"] }],
        message: 'routes: mount the imports screen',
        expect: { ok: false, visual: 1 },
    },
    {
        name: 'POSITIVE CONTROL: Chrome line with no route -> FAIL as malformed',
        entries: VISUAL_DIFF,
        message: 'imports: add the link\n\nChrome: looked at it and it was fine',
        expect: { ok: false, records: 0, malformed: 1 },
    },
    {
        name: 'POSITIVE CONTROL: Chrome line with an empty observation -> FAIL as malformed',
        entries: VISUAL_DIFF,
        message: 'imports: add the link\n\nChrome: /settings/imports — ok',
        expect: { ok: false, records: 0, malformed: 1 },
    },
    {
        name: 'POSITIVE CONTROL: bare skip with no reason -> FAIL as malformed',
        entries: VISUAL_DIFF,
        message: 'imports: add the link\n\nchrome-allow:',
        expect: { ok: false, allows: 0, badAllows: 1 },
    },
    {
        name: 'POSITIVE CONTROL: Chrome line commented out by git -> FAIL, it does not count',
        entries: VISUAL_DIFF,
        message: `imports: add the link\n\n# ${GOOD}`,
        expect: { ok: false, records: 0 },
    },

    // --- The passes.
    {
        name: 'visual change WITH a well-formed Chrome line -> PASS',
        entries: VISUAL_DIFF,
        message: `imports: add the contacts import link\n\n${GOOD}`,
        expect: { ok: true, visual: 1, records: 1 },
    },
    {
        name: 'two screens, two records -> PASS, both counted',
        entries: VISUAL_DIFF,
        message: `imports: two screens\n\n${GOOD}\nChrome: /settings/security — both themes, the revoke button is reachable`,
        expect: { ok: true, records: 2 },
    },
    {
        name: 'non-visual app/ change (loader only), no Chrome line -> PASS',
        entries: LOADER_DIFF,
        message: 'imports: widen the loader query',
        expect: { ok: true, visual: 0 },
    },
    {
        name: 'test file only, no Chrome line -> PASS and counted as skipped',
        entries: TEST_DIFF,
        message: 'imports: cover the empty state',
        expect: { ok: true, visual: 0, skipped: 1 },
    },
    {
        name: 'a comment naming a component does not make a file visual -> PASS',
        entries: COMMENT_DIFF,
        message: 'imports: explain why there is no banner',
        expect: { ok: true, visual: 0 },
    },
    {
        name: 'ESCAPE HATCH: visual change excused with a reason -> PASS, and the escape is COUNTED',
        entries: VISUAL_DIFF,
        message: 'imports: rename a prop\n\nchrome-allow: prop rename only, no rendered output changes',
        expect: { ok: true, visual: 1, records: 0, allows: 1 },
    },
    {
        name: 'ESCAPE HATCH: unreachable-locally reason -> PASS, and the escape is COUNTED',
        entries: VISUAL_DIFF,
        message: 'seats: banner copy\n\nchrome-allow: seat-limit banner needs a SaaS tenant, unreachable standalone',
        expect: { ok: true, allows: 1 },
    },
    {
        name: 'nothing under app/ at all -> PASS, zero visual',
        entries: [{ path: 'server/api/imports.ts', changedLines: ['  return c.json({ ok: true });'] }],
        message: 'imports: return a body',
        expect: { ok: true, visual: 0, underApp: 0 },
    },

    // --- Regressions found by running this gate over real history. Both were
    // bugs in the judge, both were caught by the FIRST report-only run, and
    // neither would have been caught by a suite of hand-written passes.
    {
        name: 'REGRESSION: a TS generic in a .ts file is not a JSX tag -> PASS',
        // `ReturnType<typeof hc<AgentTermsApi>>` in app/lib/api-client.server.ts
        // was reported as user-visible on the first real run.
        entries: [
            {
                path: 'app/lib/api-client.server.ts',
                changedLines: ['    agentTerms: ReturnType<typeof hc<AgentTermsApi>>;', '    agentTerms: mk<AgentTermsApi>(MOUNT.agentTerms),'],
            },
        ],
        message: 'agent: mount the terms client',
        expect: { ok: true, visual: 0 },
    },
    {
        name: 'REGRESSION: a TS generic inside a .tsx is not a JSX tag -> PASS',
        entries: [{ path: 'app/routes/a.tsx', changedLines: ['  const [rows, setRows] = useState<Row>(null);'] }],
        message: 'imports: hold the selected row',
        expect: { ok: true, visual: 0 },
    },
    {
        name: 'POSITIVE CONTROL for that fix: a real JSX tag in a .tsx still counts -> FAIL',
        entries: [{ path: 'app/routes/a.tsx', changedLines: ['  return (<Row label="Imports" />);'] }],
        message: 'imports: render the row',
        expect: { ok: false, visual: 1 },
    },
    {
        name: 'POSITIVE CONTROL: DELETING a rendered component is user-visible -> FAIL',
        // The diff parser dropped every removed line of a deleted file, because
        // a deletion is `+++ /dev/null`. A screen that no longer exists is a
        // change worth looking at.
        entries: [{ path: 'app/components/OldPanel.tsx', changedLines: ['  <div className="panel">Old</div>'] }],
        message: 'imports: retire the old panel',
        expect: { ok: false, visual: 1 },
    },
];

export function selfTest() {
    let failures = 0;
    console.log(`chrome-record self-test: ${CASES.length} case(s), positive controls first\n`);
    for (const c of CASES) {
        const r = evaluate({ entries: c.entries, message: c.message });
        const got = { ok: r.ok, ...r.counts };
        const bad = Object.entries(c.expect).filter(([k, v]) => got[k] !== v);
        if (bad.length) {
            failures++;
            console.error(`  ✗ ${c.name}`);
            for (const [k, v] of bad) console.error(`      expected ${k}=${JSON.stringify(v)}, got ${JSON.stringify(got[k])}`);
        } else {
            console.log(`  ✓ ${c.name}`);
        }
    }
    // A suite that ran nothing is not a suite that passed.
    if (CASES.length === 0) {
        console.error('\nchrome-record self-test: ZERO cases ran. The suite is broken, not clean.');
        process.exit(1);
    }
    const controls = CASES.filter((c) => c.name.startsWith('POSITIVE CONTROL')).length;
    console.log(`\nchrome-record self-test: ${CASES.length - failures}/${CASES.length} passed, ${controls} of them positive controls`);
    if (controls === 0) {
        console.error('chrome-record self-test: NO positive control ran. A judge that never fails proves nothing.');
        process.exit(1);
    }
    process.exit(failures === 0 ? 0 : 1);
}
