#!/usr/bin/env node
/**
 * Generated documentation and screenshots, one entry point:
 *
 *   npm run docs -- schema [--check]   database-schema reference
 *   npm run docs -- modes  [--check]   deployment-modes reference
 *   npm run docs -- env    [--check]   environment-variables reference
 *   npm run docs -- shots              documentation screenshots (Playwright)
 *
 * Without --check the generator writes the document; with --check it only
 * verifies the committed copy is current. Extra arguments are forwarded to
 * the underlying generator or Playwright run, and the exit code is theirs.
 */
import { join } from 'node:path';
import { ROOT, runBin, runScript, runSteps, stripSeparator, unknownName } from './lib/dispatch.mjs';

const [name, ...rest] = process.argv.slice(2);
const args = stripSeparator(rest);
const check = args.includes('--check');
const forwarded = args.filter((a) => a !== '--check');

switch (name) {
    case 'schema':
        runScript('gen-schema-doc.mjs', [...(check ? ['--check'] : []), ...forwarded]);
        break;
    case 'env':
        runScript('gen-env-doc.mjs', [...(check ? ['--check'] : []), ...forwarded]);
        break;
    case 'modes':
        if (check) runScript('check-deployment-modes-doc.mjs', forwarded);
        runBin('tsx', [join(ROOT, 'scripts', 'gen-deployment-modes-doc.ts'), ...forwarded]);
        break;
    case 'shots': {
        const [pwCmd, pwPrefix] = [process.execPath, [join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js')]];
        runSteps([
            [process.execPath, [join(ROOT, 'scripts', 'ensure-playwright-browsers.mjs')]],
            [process.execPath, [join(ROOT, 'scripts', 'gen-e2e-dev-vars.mjs')]],
            [pwCmd, [...pwPrefix, 'test', '-c', 'playwright.docs-shots.config.ts', ...args]],
        ]);
        break;
    }
    default:
        if (!name || name === '--help' || name === '-h') {
            console.error('usage: npm run docs -- <schema|modes|env|shots> [--check] [args...]');
            process.exit(name ? 0 : 2);
        }
        unknownName('docs target', name, ['schema', 'modes', 'env', 'shots']);
}
