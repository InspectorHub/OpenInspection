/**
 * Chrome-record git readers + report-only range mode, split from
 * scripts/check-chrome-record.mjs to keep that file under the file-size cap.
 *
 * Every reader fails closed: a reader that cannot read must not be
 * mistaken for a repository that is clean.
 */
import { spawnSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate } from './chrome-record-judge.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// ---------------------------------------------------------------------------
// Git readers. Every one of them fails closed: a reader that cannot read must
// not be mistaken for a repository that is clean.
// ---------------------------------------------------------------------------

function git(args) {
    const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (r.error || r.status !== 0) {
        return { ok: false, why: (r.stderr || r.error?.message || `git ${args[0]} exited ${r.status}`).trim() };
    }
    return { ok: true, out: r.stdout };
}

/**
 * Parse `git diff -U0` / `git show -U0` output into per-file changed lines.
 * -U0 means no context, so every `+`/`-` line is a real change.
 */
function parseUnifiedDiff(text) {
    const byFile = new Map();
    let current = null;
    let pendingOld = null;
    for (const line of text.split(/\r?\n/)) {
        if (line.startsWith('--- ')) {
            const p = line.slice(4).replace(/^a\//, '').trim();
            pendingOld = p === '/dev/null' ? null : p;
            continue;
        }
        if (line.startsWith('+++ ')) {
            const p = line.slice(4).replace(/^b\//, '').trim();
            // A DELETED file has `+++ /dev/null`, and falling through there once
            // dropped every removed line in it — so deleting a rendered
            // component read as a change to nothing. Fall back to the old path:
            // a screen that no longer exists is a user-visible change, and the
            // gate must be able to say which file it was.
            current = p === '/dev/null' ? pendingOld : p;
            if (current && !byFile.has(current)) byFile.set(current, []);
            pendingOld = null;
            continue;
        }
        if (line.startsWith('diff --git ') || line.startsWith('@@')) continue;
        if (!current) continue;
        if (line.startsWith('+') || line.startsWith('-')) byFile.get(current).push(line.slice(1));
    }
    return byFile;
}

/** Staged entries for the commit-msg rung. Returns null on a reader failure. */
export function readStagedEntries() {
    const names = git(['diff', '--cached', '--name-only', '--diff-filter=ACMRTD']);
    if (!names.ok) return { error: `could not list staged files: ${names.why}` };
    const files = names.out.split(/\r?\n/).filter(Boolean);

    const diff = git(['diff', '--cached', '-U0', '--no-color', '--no-ext-diff']);
    if (!diff.ok) return { error: `could not read the staged diff: ${diff.why}` };
    const byFile = parseUnifiedDiff(diff.out);

    return { entries: files.map((p) => ({ path: p, changedLines: byFile.get(p) ?? [] })) };
}

function readCommitEntries(sha) {
    const diff = git(['show', '-U0', '--no-color', '--no-ext-diff', '--format=', '-m', '--first-parent', sha]);
    if (!diff.ok) return { error: `could not read ${sha}: ${diff.why}` };
    const byFile = parseUnifiedDiff(diff.out);
    return { entries: [...byFile.entries()].map(([path, changedLines]) => ({ path, changedLines })) };
}

export function reportRange(range) {
    const log = git(['log', '--format=%H', '--no-merges', range]);
    if (!log.ok) {
        console.error(`chrome-record: could not read range ${range} — ${log.why}`);
        process.exit(1);
    }
    const shas = log.out.split(/\r?\n/).filter(Boolean);
    if (shas.length === 0) {
        console.error(`chrome-record: range ${range} holds ZERO commits. Refusing to report a measurement of nothing.`);
        process.exit(1);
    }

    let wouldFail = 0;
    let touchedUi = 0;
    console.log(`chrome-record REPORT-ONLY over ${range} — ${shas.length} commit(s), no enforcement\n`);
    for (const sha of shas) {
        const read = readCommitEntries(sha);
        if (read.error) {
            console.error(`  ! ${sha.slice(0, 8)} unreadable — ${read.error}`);
            process.exit(1); // unreadable input fails closed, even here
        }
        const msgRead = git(['log', '-1', '--format=%B', sha]);
        if (!msgRead.ok) {
            console.error(`  ! ${sha.slice(0, 8)} message unreadable — ${msgRead.why}`);
            process.exit(1);
        }
        const subject = msgRead.out.split(/\r?\n/)[0];
        const r = evaluate({ entries: read.entries, message: msgRead.out });
        if (r.counts.visual > 0) touchedUi++;
        if (!r.ok) {
            wouldFail++;
            const worst = r.judged.visual[0];
            console.log(
                `  FAIL ${sha.slice(0, 8)} ${subject.slice(0, 62)}\n` +
                    `        ${r.counts.visual} visual file(s), first: ${worst ? worst.path : '(none)'}`,
            );
        } else {
            console.log(`  ok   ${sha.slice(0, 8)} ${subject.slice(0, 62)}  (visual ${r.counts.visual}, records ${r.counts.records}, allow ${r.counts.allows})`);
        }
    }
    console.log(
        `\nchrome-record REPORT-ONLY: ${shas.length} commit(s) examined | ${touchedUi} changed a user-visible file ` +
            `| ${wouldFail} WOULD FAIL | ${shas.length - wouldFail} would pass`,
    );
    console.log('History is not baselined — a commit-msg hook only ever sees new commits. This is a count, not a ratchet.');
    process.exit(0);
}
