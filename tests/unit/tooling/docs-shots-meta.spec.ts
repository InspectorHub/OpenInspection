import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDocsShotsMeta, listCapturedSlugs, writeDocsShotsMeta } from '../../docs-shots/meta';

describe('docs shots metadata', () => {
    let tempDir: string | undefined;

    afterEach(() => {
        if (tempDir) rmSync(tempDir, { recursive: true, force: true });
        tempDir = undefined;
    });

    it('writes a sorted list of captured guide slugs with the capture commit and time', () => {
        tempDir = mkdtempSync(path.join(os.tmpdir(), 'docs-shots-meta-'));
        const meta = createDocsShotsMeta('1234abcd', '2026-11-23T12:00:00.000Z', ['your-first-week', 'getting-started']);

        writeDocsShotsMeta(tempDir, meta);

        expect(JSON.parse(readFileSync(path.join(tempDir, 'META.json'), 'utf8'))).toEqual({
            engineSha: '1234abcd',
            capturedAt: '2026-11-23T12:00:00.000Z',
            slugs: ['getting-started', 'your-first-week'],
        });
    });

    it('lists only capture directories', () => {
        tempDir = mkdtempSync(path.join(os.tmpdir(), 'docs-shots-meta-'));
        writeDocsShotsMeta(tempDir, createDocsShotsMeta('1234abcd', '2026-11-23T12:00:00.000Z', []));
        mkdirSync(path.join(tempDir, 'guide-a'));
        writeFileSync(path.join(tempDir, 'loose.png'), 'image');

        expect(listCapturedSlugs(tempDir)).toEqual(['guide-a']);
    });

    it('treats a missing capture root as an empty run', () => {
        tempDir = path.join(os.tmpdir(), `docs-shots-meta-missing-${Date.now()}`);

        expect(listCapturedSlugs(tempDir)).toEqual([]);
    });

    it('installs browsers and generates local E2E keys before a fresh checkout starts the docs capture', () => {
        const packageJson = JSON.parse(readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')) as {
            scripts: Record<string, string>;
        };

        expect(packageJson.scripts.docs).toBe('node scripts/docs.mjs');
        const dispatcher = readFileSync(path.resolve(process.cwd(), 'scripts/docs.mjs'), 'utf8');
        const shots = dispatcher.slice(dispatcher.indexOf("case 'shots'"));
        const order = ['ensure-playwright-browsers.mjs', 'gen-e2e-dev-vars.mjs', 'playwright.docs-shots.config.ts']
            .map((part) => shots.indexOf(part));
        expect(order.every((i) => i >= 0), 'docs shots step missing from the dispatcher').toBe(true);
        expect(order).toEqual([...order].sort((a, b) => a - b));
    });

    it('pins captures to the standalone config, never a local SaaS config', () => {
        const config = readFileSync(path.resolve(process.cwd(), 'playwright.docs-shots.config.ts'), 'utf8');

        expect(config).toMatch(/WRANGLER_CONFIG = 'wrangler\.jsonc'/);
        expect(config).toContain('--var APP_MODE:standalone');
    });
});
