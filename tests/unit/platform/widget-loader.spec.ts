/**
 * Smoke test for the embed loader (public/widget.js): it is served as a
 * static file, so no module graph reaches it and nothing else executes it.
 * Evaluated in a VM against a minimal DOM double, the same way the service
 * worker spec evaluates public/sw.js.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import vm from 'node:vm';

function loadWidget(style: string | null) {
    const appended: Array<Record<string, unknown>> = [];
    const listeners: Record<string, Array<(e: unknown) => void>> = {};
    const mount = { appendChild: (el: Record<string, unknown>) => appended.push(el) };
    const script = {
        getAttribute: (name: string) => ({ src: 'https://example.test/widget.js', 'data-style': style } as Record<string, string | null>)[name] ?? null,
    };
    const document = {
        currentScript: script,
        querySelector: () => mount,
        body: mount,
        createElement: () => ({ style: {}, setAttribute: () => {} }),
        getElementsByTagName: () => [script],
    };
    const window = {
        location: { href: 'https://host.example/page' },
        addEventListener: (type: string, fn: (e: unknown) => void) => { (listeners[type] ??= []).push(fn); },
        dispatchEvent: () => true,
    };
    const sandbox = { document, window, console, URL, CustomEvent: class { constructor(public type: string, public init?: unknown) {} } };
    vm.createContext(sandbox);
    vm.runInContext(readFileSync(join(process.cwd(), 'public/widget.js'), 'utf8'), sandbox);
    return { appended, listeners };
}

describe('public/widget.js embed loader', () => {
    it('injects a booking iframe for the script origin with the requested style', () => {
        const { appended } = loadWidget('dark');
        expect(appended).toHaveLength(1);
        expect(appended[0].src).toBe('https://example.test/book?embed=1&style=dark');
    });

    it('falls back to the light style for an unknown data-style', () => {
        const { appended } = loadWidget('neon');
        expect(String(appended[0].src)).toContain('style=light');
    });

    it('resizes on same-origin height messages and ignores other origins', () => {
        const { appended, listeners } = loadWidget(null);
        const iframe = appended[0] as { style: Record<string, string> };
        expect(listeners.message?.length).toBeGreaterThan(0);
        for (const fn of listeners.message ?? []) {
            fn({ origin: 'https://evil.example', data: { type: 'oi:widget:height', height: 42 } });
        }
        expect(iframe.style.height).toBeUndefined();
        for (const fn of listeners.message ?? []) {
            fn({ origin: 'https://example.test', data: { type: 'oi:widget:height', height: 900 } });
        }
        expect(iframe.style.height).toBe('900px');
    });
});
