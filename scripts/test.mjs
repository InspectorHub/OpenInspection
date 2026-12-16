#!/usr/bin/env node
/**
 * Test suites, one entry point per suite with variants as flags:
 *
 *   npm run test:unit     [-- --changed|--shared-shuffled|--isolation-debt|--leaks]
 *   npm run test:web      [-- --changed|--shared-shuffled]
 *   npm run test:contract [-- --live]
 *   npm run test:workers
 *   npm run test:e2e      [-- --seeded|--move]   (default: playwright.config.ts)
 *
 * Every other argument is forwarded to Vitest or Playwright untouched, so
 * CI sharding (`-- --shard=1/4`), test-name filters and reporters keep
 * working exactly as they did through the per-variant scripts. The default
 * unit/web/workers runs still go through scripts/run-logged.mjs, which
 * keeps a durable log and forwards the child's exit code.
 */
import { join } from 'node:path';
import { ROOT, binCommand, npmScriptStep, run, runBin, runSteps, stripSeparator, unknownName } from './lib/dispatch.mjs';

const [suite, ...rest] = process.argv.slice(2);
let args = stripSeparator(rest);

const take = (flag) => {
    const i = args.indexOf(flag);
    if (i === -1) return false;
    args = [...args.slice(0, i), ...args.slice(i + 1)];
    return true;
};

const vitest = (config, extra = []) => runBin('vitest', ['run', '--config', config, ...extra, ...args]);
const loggedVitest = (label, config) =>
    run(process.execPath, [
        join(ROOT, 'scripts', 'run-logged.mjs'), label, '--',
        'vitest', 'run', '--config', config, ...args,
    ]);

switch (suite) {
    case 'unit': {
        if (take('--leaks')) {
            vitest('vitest.api.config.ts', ['--detect-async-leaks', '--testTimeout=120000', '--hookTimeout=180000']);
        } else if (take('--isolation-debt')) {
            vitest('vitest.api.config.ts', ['--no-isolate']);
        } else if (take('--shared-shuffled')) {
            vitest('vitest.api.config.ts', ['--project', 'api-shared', '--sequence.shuffle']);
        } else if (take('--changed')) {
            // --changed must precede --config to match the old script exactly.
            runBin('vitest', ['run', '--changed', '--config', 'vitest.api.config.ts', ...args]);
        } else {
            loggedVitest('unit', 'vitest.api.config.ts');
        }
        break;
    }
    case 'web': {
        if (take('--shared-shuffled')) {
            vitest('vitest.config.ts', ['--project', 'web-node-shared', '--project', 'web-dom-shared', '--sequence.shuffle']);
        } else if (take('--changed')) {
            runBin('vitest', ['run', '--changed', '--config', 'vitest.config.ts', ...args]);
        } else {
            loggedVitest('web', 'vitest.config.ts');
        }
        break;
    }
    case 'contract':
        vitest(take('--live') ? 'vitest.contract.live.config.ts' : 'vitest.contract.config.ts');
        break;
    case 'workers':
        loggedVitest('workers', 'vitest.workers.config.ts');
        break;
    case 'e2e': {
        const [pwCmd, pwPrefix] = binCommand('@playwright/test', 'playwright');
        if (take('--seeded')) {
            run(pwCmd, [...pwPrefix, 'test', '-c', 'playwright.seeded.config.ts', ...args]);
        } else if (take('--move')) {
            runSteps([
                npmScriptStep('build'),
                [pwCmd, [...pwPrefix, 'test', '-c', 'playwright.move.config.ts', ...args], { MOVE_E2E: '1' }],
            ]);
        } else {
            run(pwCmd, [...pwPrefix, 'test', ...args]);
        }
        break;
    }
    default:
        unknownName('test suite', suite ?? '(none)', ['unit', 'web', 'contract', 'workers', 'e2e']);
}
