import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..', '..', '..');

function dryRun(target: string): string[] {
  return execFileSync(process.execPath, ['scripts/deploy.mjs', target, '--dry-run'], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\n')
    .filter((line) => line.startsWith(`[deploy:${target}] `))
    .map((line) => line.slice(`[deploy:${target}] `.length))
    .filter((line) => line !== 'done');
}

describe('deploy script', () => {
  it('keeps the saas step order', () => {
    expect(dryRun('saas')).toEqual([
      'npm run build',
      'npm run db:lag -- saas',
      'wrangler deploy -c build/server/wrangler.json',
      'npm run jwt:ensure',
    ]);
  });

  it('keeps the standalone step order', () => {
    expect(dryRun('standalone')).toEqual([
      'npm run build',
      'npm run db:migrate -- remote',
      'npm run db:lag',
      'wrangler deploy -c build/server/wrangler.json',
      'npm run jwt:ensure',
      'npm run setup-code:ensure',
    ]);
  });

  it('keeps the workflow step order (no migration step)', () => {
    expect(dryRun('workflow')).toEqual([
      'npm run build',
      'npm run db:lag',
      'wrangler deploy -c build/server/wrangler.json',
      'npm run jwt:ensure',
      'npm run setup-code:ensure',
    ]);
  });

  it('deploy npm scripts do not nest npm (Windows npm.cmd prefix bug)', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    for (const name of ['deploy', 'deploy:saas', 'deploy:standalone:workflow']) {
      expect(pkg.scripts[name]).not.toContain('npm run');
      expect(pkg.scripts[name]).toContain('scripts/deploy.mjs');
    }
  });
});
