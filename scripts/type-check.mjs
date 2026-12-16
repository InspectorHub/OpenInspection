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

const APP = (withArgs) => pass(12288, ['-b', 'tsconfig.json'], withArgs);
const API = (withArgs) => pass(12288, ['-b', 'tsconfig.api.json'], withArgs);
const E2E = (withArgs) => pass(2048, ['-p', 'tsconfig.playwright.json', '--noEmit'], withArgs);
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
            [process.execPath, [tsc, '-b', 'tsconfig.api.json'], { NODE_OPTIONS: '--max-old-space-size=12288' }],
            [vitestCmd, [...vitestPrefix, 'run', '--typecheck', '--config', 'vitest.typecheck.config.ts', ...args],
                { NODE_OPTIONS: '--max-old-space-size=8192' }],
        ]);
        break;
    }
    default:
        unknownName('type-check program', program, ['app', 'api', 'e2e', 'tests', 'native', 'types']);
}
