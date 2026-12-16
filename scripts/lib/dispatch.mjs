/**
 * Shared plumbing for the consolidated npm-script dispatchers
 * (`gate`, `docs`, `db:*`, `test:*`, `type-check`).
 *
 * Each dispatcher resolves a name to the same command the old per-variant
 * npm script ran, forwards every extra argument, and exits with the child's
 * exit code. Nothing here interprets a check's output or swallows a failure:
 * a dispatcher that reported success for a child it never ran would be the
 * exact false green the gate registry exists to prevent, so an unknown name
 * is an error (exit 2) that lists what does exist.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Run a command with inherited stdio; exit with its code (signal death is 1). */
export function run(command, args, env) {
    const r = spawnSync(command, args, {
        cwd: ROOT,
        stdio: 'inherit',
        env: env ? { ...process.env, ...env } : process.env,
    });
    if (r.error) {
        console.error(`dispatch: could not start ${command}: ${r.error.message}`);
        process.exit(1);
    }
    process.exit(r.status ?? 1);
}

/** Run a sequence of steps, stopping at the first failure with its code. */
export function runSteps(steps) {
    for (const [command, args, env] of steps) {
        const r = spawnSync(command, args, {
            cwd: ROOT,
            stdio: 'inherit',
            env: env ? { ...process.env, ...env } : process.env,
        });
        if (r.error) {
            console.error(`dispatch: could not start ${command}: ${r.error.message}`);
            process.exit(1);
        }
        if (r.status !== 0) process.exit(r.status ?? 1);
    }
    process.exit(0);
}

/** Run a repo script file with node: `node scripts/<file> ...args`. */
export function runScript(file, args = [], env) {
    run(process.execPath, [join(ROOT, 'scripts', file), ...args], env);
}

/**
 * Resolve a dependency's own JS entry point so it can be spawned with node
 * directly — never through a shell or an npx shim, which on Windows swallows
 * arguments containing spaces. Returns [command, prefixArgs].
 */
export function binCommand(name, binName) {
    const req = createRequire(join(ROOT, 'package.json'));
    try {
        const pkgPath = req.resolve(`${name}/package.json`);
        const pkg = req(`${name}/package.json`);
        const rel = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.[binName ?? name.split('/').pop()];
        if (rel) return [process.execPath, [join(dirname(pkgPath), rel)]];
    } catch { /* fall through to the loud failure below */ }
    console.error(`dispatch: could not resolve the ${name} entry point — run npm install first.`);
    process.exit(1);
}

/** Run a dependency CLI: binCommand(name) + args. */
export function runBin(name, args = [], env) {
    const [command, prefix] = binCommand(name);
    run(command, [...prefix, ...args], env);
}

/**
 * Run another npm script through the running npm's own CLI entry
 * (npm_execpath), bypassing the nested-npm.cmd prefix trap on Windows —
 * the same mechanism scripts/deploy.mjs uses.
 */
export function npmScriptStep(script, args = []) {
    const npmCli = process.env.npm_execpath;
    if (npmCli && existsSync(npmCli)) {
        return [process.execPath, [npmCli, 'run', script, ...(args.length ? ['--', ...args] : [])]];
    }
    return ['npm', ['run', script, ...(args.length ? ['--', ...args] : [])]];
}

/** Drop one leading `--` separator (npm already ate the first one). */
export function stripSeparator(args) {
    return args[0] === '--' ? args.slice(1) : args;
}

/** Unknown-name failure: say what was asked, list what exists, exit 2. */
export function unknownName(kind, name, known) {
    console.error(`dispatch: unknown ${kind} "${name}". Known ${kind}s (${known.length}):`);
    console.error(`  ${known.join(', ')}`);
    process.exit(2);
}
