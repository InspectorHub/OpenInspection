/**
 * Submit-guard Rule B, split from scripts/check-submit-guard.mjs to keep
 * that file under the file-size cap.
 *
 * Finds `useGuardedSubmit` consumers that bind `submit` without a usable
 * `busy` (never bound, or bound and never read).
 */
import { stripComments, countNewlines, splitLines } from './submit-guard-scan.mjs';

// ---------------------------------------------------------------------------
// RULE B — a `useGuardedSubmit` consumer that drops `busy`.
// ---------------------------------------------------------------------------

/**
 * A file is in scope iff it imports the IDENTIFIER `useGuardedSubmit`, not
 * merely the module path. `app/routes/inspections.tsx` imports
 * `IDEMPOTENCY_FIELD` from the same module and is an action-side consumer, not
 * a hook consumer.
 */
const IMPORTS_HOOK = /import\s*(?:type\s*)?\{[^}]*\buseGuardedSubmit\b[^}]*\}\s*from/;

/** `const { a, b: c } = useGuardedSubmit<T>(` — the destructuring to the call's left. */
const DESTRUCTURE = /(?:const|let|var)\s*\{([^}]*)\}\s*=\s*useGuardedSubmit\s*(?:<[^>]*>)?\s*\(/g;

/**
 * `const install = useGuardedSubmit<T>(` — the WHOLE-OBJECT form.
 *
 * ⚠️ NOT a completeness nicety. `app/routes/settings-data.tsx` is written this
 * way today, so a rule that only reads destructuring patterns passes it
 * vacuously — the exact blindness this gate exists to stop. Here the pair to
 * check is `X.submit` against `X.busy`.
 */
const NAMESPACE = /(?:const|let|var)\s+(\w+)\s*=\s*useGuardedSubmit\s*(?:<[^>]*>)?\s*\(/g;

/** The escape hatch. The reason text after the colon must be non-empty. */
const ALLOW_NO_BUSY = /\/\/\s*submit-guard-allow-no-busy:\s*(\S.*)?$/;

export function isBusyRuleConsumer(source) {
    return IMPORTS_HOOK.test(stripComments(source));
}

/**
 * Consumers of `useGuardedSubmit` that bind `submit` without a usable `busy`.
 *
 * Two shapes, both invisible to `tsc` because the destructurings type-check
 * identically:
 *   1. `busy` is never bound at all;
 *   2. `busy` IS bound and its bound name appears exactly once in the file —
 *      the binding itself. `no-unused-vars` is only a `warn` here, so nothing
 *      else catches the half-converted state.
 *
 * @param {string} source
 * @returns {{ line: number, index: number, binding: string, reason: string }[]}
 */
export function findBusyViolations(source) {
    if (!isBusyRuleConsumer(source)) return [];
    const stripped = stripComments(source);
    const lines = splitLines(source);
    const out = [];
    for (const m of stripped.matchAll(DESTRUCTURE)) {
        const line = countNewlines(stripped.slice(0, m.index)) + 1;
        // The hatch may sit on the destructuring's own line or the one above it.
        const hatch = [lines[line - 2], lines[line - 1]]
            .map((l) => (l ?? '').match(ALLOW_NO_BUSY))
            .find(Boolean);
        if (hatch) {
            if (hatch[1] && hatch[1].trim()) continue;
            out.push({
                line,
                index: m.index,
                binding: m[1].trim(),
                reason:
                    'submit-guard-allow-no-busy carries no reason. A bare escape hatch is ' +
                    'indistinguishable from a forgotten one — say why this control needs no ' +
                    'pending affordance.',
            });
            continue;
        }

        /** bound name of each destructured property, honouring renames. */
        const bound = new Map();
        for (const part of m[1].split(',')) {
            const t = part.trim();
            if (!t) continue;
            const renamed = t.match(/^(\w+)\s*:\s*(\w+)$/);
            if (renamed) bound.set(renamed[1], renamed[2]);
            else if (/^\w+$/.test(t)) bound.set(t, t);
        }
        if (!bound.has('submit')) continue;

        const busyName = bound.get('busy');
        if (!busyName) {
            out.push({
                line,
                index: m.index,
                binding: bound.get('submit'),
                reason:
                    'submit is bound without busy. The guard contains the double click, but a ' +
                    'button with no pending affordance still looks live — thread busy into ' +
                    'disabled / aria-busy on the control this fires.',
            });
            continue;
        }
        const uses = (stripped.match(new RegExp(`\\b${busyName}\\b`, 'g')) ?? []).length;
        if (uses <= 1) {
            out.push({
                line,
                index: m.index,
                binding: busyName,
                reason:
                    `busy is bound as \`${busyName}\` and never referenced again — the same ` +
                    'half-converted state, and no-unused-vars is only a warn here.',
            });
        }
    }

    for (const m of stripped.matchAll(NAMESPACE)) {
        const name = m[1];
        if (!new RegExp(`\\b${name}\\.submit\\b`).test(stripped)) continue;
        if (new RegExp(`\\b${name}\\.busy\\b`).test(stripped)) continue;
        const line = countNewlines(stripped.slice(0, m.index)) + 1;
        const hatch = [lines[line - 2], lines[line - 1]]
            .map((l) => (l ?? '').match(ALLOW_NO_BUSY))
            .find(Boolean);
        if (hatch && hatch[1] && hatch[1].trim()) continue;
        out.push({
            line,
            index: m.index,
            binding: name,
            reason: hatch
                ? 'submit-guard-allow-no-busy carries no reason. A bare escape hatch is ' +
                  'indistinguishable from a forgotten one.'
                : `\`${name}.submit\` is called but \`${name}.busy\` is never read. The guard ` +
                  'contains the double click; the control still needs a pending affordance.',
        });
    }
    return out;
}
