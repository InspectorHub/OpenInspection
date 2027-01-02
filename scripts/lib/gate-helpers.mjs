/**
 * Shared helpers for gate scripts. New gates import from here instead of
 * copying a walk/stripComments/selfTest into another check script — the
 * architecture ratchet counts local redefinitions and may only shrink.
 */
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** Recursively list files under dir (absolute or root-relative), sorted. */
export function walkFiles(dir, predicate = () => true, { skipDirs = new Set(['node_modules', 'dist', 'build']) } = {}) {
    const out = [];
    const visit = (current) => {
        let entries;
        entries = readdirSync(current).sort(); // missing/unreadable tree fails the gate, never an empty pass
        for (const entry of entries) {
            const full = join(current, entry);
            if (statSync(full).isDirectory()) {
                if (!skipDirs.has(entry)) visit(full);
            } else if (predicate(full)) out.push(full);
        }
    };
    visit(dir);
    return out;
}

/**
 * Blank out // and /* *\/ comments, preserving length and line structure so
 * offsets and line numbers still match the original. Cheap regex form:
 * string literals containing comment markers are rare in scanned sources and
 * an acceptable false positive for the gates that use it. Gates that need
 * string-aware stripping keep their own scanner and say why.
 */
export function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
        .replace(/(^|[^:])\/\/.*$/gm, (m, p1) => p1 + ' '.repeat(m.length - p1.length));
}
