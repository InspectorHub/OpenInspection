#!/usr/bin/env node
/**
 * Type checking, one entry point with the program as an argument:
 *
 *   npm run type-check              full: i18n compile + route typegen, then
 *                                   the app, api, e2e and tests programs
 *   npm run type-check -- app       app/worker program (tsconfig.json)
 *   npm run type-check -- api       server program (tsconfig.api.json)
 *   npm run type-check -- e2e       api program + Playwright specs
 *   npm run type-check -- tests     api program + test program
 *   npm run type-check -- native    optional native-preview checker
 *   npm run type-check -- types     Vitest typecheck suite
 *
 * The passes run serially with the same heap ceilings the per-program
 * scripts carried, and the first failure stops the run with its code.
 */
import { join } from 'node:path';
import { ROOT, binCommand, npmScriptStep, run, runScript, runSteps, stripSeparator, unknownName } from './lib/dispatch.mjs';

const [program, ...rest] = process.argv.slice(2);
const args = stripSeparator(rest);
const tsc = join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
// Extra arguments go to the LAST pass of the selected program only, matching
// how npm appended them to the old chained scripts.
const pass = (heapMb, tscArgs, withArgs = true) =>
    [process.execPath, [`--max-old-space-size=${heapMb}`, tsc, ...tscArgs, ...(withArgs ? args : [])]];

// Heap ceilings, each measured on a COLD checkout (`.types/` deleted, `tsc -b
// --force`) with an external RSS sampler. The old ceilings (12 GB app/api,
// 4 GB tests) dated from before the project-references split and the JSON
// type shim; measured peaks are now far below them:
//   app/api cold (no .types): 2560 OOM, 3072 pass (3.18 GB),
//                             4096 pass (3.45 GB, repeated), 6144 pass (3.62 GB)
//   tests:                     local 2048 passes (1.40 GB), but CI OOMs at 2048
//                              (heap 2046 MB, mark-compact failure) — kept at 4096
//   e2e:                       1024 passes (0.41 GB; the only error there is the
//                              pre-existing playwright.docs-shots config typing)
//   vitest typecheck (types):  4096 passes (198 tests)
// 5120 for app/api keeps ~32% headroom over the 3.45 GB cold peak, and absorbs
// CI load spikes and future schema growth (2560 OOMs, 3072 passes — the floor
// is sensitive to how the run is driven). TESTS was lowered to 2048 locally and
// PASSED, but CI (a different runner/GC profile) OOM'd at the same ceiling; it is
// restored to the CI-proven 4096. These are CEILINGS: lowering them does not
// reduce actual usage, it prevents runaway allocation and lets two tsc processes
// run together on this 15.8 GB machine without OOM.
const APP = (withArgs) => pass(5120, ['-b', 'tsconfig.json'], withArgs);
const API = (withArgs) => pass(5120, ['-b', 'tsconfig.api.json'], withArgs);
const E2E = (withArgs) => pass(1024, ['-p', 'tsconfig.playwright.json', '--noEmit'], withArgs);
const TESTS = (withArgs) => pass(4096, ['-p', 'tsconfig.tests.json', '--noEmit'], withArgs);

switch (program) {
    case undefined: {
        const [rrCmd, rrPrefix] = binCommand('@react-router/dev', 'react-router');
        runSteps([
            npmScriptStep('i18n:compile'),
            [rrCmd, [...rrPrefix, 'typegen']],
            APP(false), API(false), API(false), E2E(false), API(false), TESTS(true),
        ]);
        break;
    }
    case 'app':
        run(...APP(true));
        break;
    case 'api':
        run(...API(true));
        break;
    case 'e2e':
        runSteps([API(false), E2E(true)]);
        break;
    case 'tests':
        runSteps([API(false), TESTS(true)]);
        break;
    case 'native':
        runScript('type-check-native.mjs', args);
        break;
    case 'types': {
        const [vitestCmd, vitestPrefix] = binCommand('vitest');
        runSteps([
            [process.execPath, [tsc, '-b', 'tsconfig.api.json'], { NODE_OPTIONS: '--max-old-space-size=5120' }],
            [vitestCmd, [...vitestPrefix, 'run', '--typecheck', '--config', 'vitest.typecheck.config.ts', ...args],
                { NODE_OPTIONS: '--max-old-space-size=4096' }],
        ]);
        break;
    }
    default:
        unknownName('type-check program', program, ['app', 'api', 'e2e', 'tests', 'native', 'types']);
}
