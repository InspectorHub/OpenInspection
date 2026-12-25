// B-26 — SaaS deploys must bounce the /login PAGE to the portal (the API's
// POST /api/auth/login 410 LOGIN_MOVED_TO_PORTAL guard already covers the
// submit path; without the page bounce, app.<domain>/login renders a form
// that can never succeed).
//
// Also covers B3: the standalone login loader honors a same-origin `returnTo`
// (the OAuth consent loader bounces unauthenticated users here with it).
import { describe, it, expect, vi } from 'vitest';

// The standalone loader asks whether first-run setup is still needed; these
// cases are about an already-set-up deployment, so answer yes-set-up instead
// of letting the loader reach the network.
vi.mock('~/lib/api-client.server', () => ({
    createApi: () => ({
        auth: {
            'setup-status': {
                $get: async () => new Response(JSON.stringify({ data: { isSetUp: true } }), { status: 200 }),
            },
        },
    }),
}));

import { loader } from '~/routes/login';
import { createLoadContext } from "~/lib/load-context";

type LoaderArgs = Parameters<typeof loader>[0];

// A session token the loader will treat as live: an unexpired exp claim (it only reads the payload).
const LIVE_JWT = `h.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }))}.s`;

// happy-dom enforces the Fetch spec's forbidden-header list and silently drops a
// `Cookie` header set on `new Request(...)`, so we hand-roll a minimal request
// object whose `headers.get('Cookie')` we fully control (the loader only reads
// `request.url` and `request.headers.get('Cookie')`).
function args(env: Record<string, string>, opts: { cookie?: string; returnTo?: string } = {}): LoaderArgs {
    const url = new URL('http://app.example.com/login');
    if (opts.returnTo != null) url.searchParams.set('returnTo', opts.returnTo);
    const request = {
        url: url.toString(),
        headers: {
            get: (name: string) =>
                name.toLowerCase() === 'cookie' ? (opts.cookie ?? null) : null,
        },
    };
    return {
        request,
        // Built through the real accessor rather than a `{ cloudflare: { env } }`
        // literal. That literal is what let this spec keep passing after the
        // load context became a RouterContextProvider: the loader read it
        // through a cast that matched the old shape, so the mock satisfied the
        // cast while production silently returned undefined and the bounce
        // stopped firing. A mock that does not match production is not a test.
        context: createLoadContext(env),
        params: {},
    } as unknown as LoaderArgs;
}

describe('login loader — SaaS portal bounce (B-26)', () => {
    it('saas mode with PORTAL_API_URL redirects to the portal login', async () => {
        const res = await loader(args({ APP_MODE: 'saas', PORTAL_API_URL: 'https://inspectorhub.io' }));
        expect(res).toBeInstanceOf(Response);
        expect((res as Response).status).toBe(302);
        expect((res as Response).headers.get('Location')).toBe('https://inspectorhub.io/login');
    });

    it('strips a trailing slash off PORTAL_API_URL', async () => {
        const res = await loader(args({ APP_MODE: 'saas', PORTAL_API_URL: 'https://inspectorhub.io/' }));
        expect((res as Response).headers.get('Location')).toBe('https://inspectorhub.io/login');
    });

    it('saas mode WITHOUT PORTAL_API_URL falls through to the local form (fail-open, matches the API guard)', async () => {
        const res = await loader(args({ APP_MODE: 'saas' }));
        expect(res).toEqual({ returnTo: null, app: false });
    });

    it('standalone mode renders the local form (no bounce)', async () => {
        const res = await loader(args({ PORTAL_API_URL: 'https://inspectorhub.io' }));
        expect(res).toEqual({ returnTo: null, app: false });
    });
});

describe('login loader — returnTo (B3)', () => {
    it('passes a same-origin returnTo through to the form (unauthenticated)', async () => {
        const res = await loader(args({}, { returnTo: '/oauth/authorize?client_id=abc&scope=read' }));
        expect(res).toEqual({ returnTo: '/oauth/authorize?client_id=abc&scope=read', app: false });
    });

    it('redirects an already-authenticated user to the same-origin returnTo', async () => {
        const res = await loader(
            args({}, { cookie: `__Host-inspector_token=${LIVE_JWT}`, returnTo: '/oauth/authorize?x=1' }),
        );
        expect(res).toBeInstanceOf(Response);
        expect((res as Response).headers.get('Location')).toBe('/oauth/authorize?x=1');
    });

    it('ignores an off-origin returnTo for an authenticated user (no open redirect)', async () => {
        const res = await loader(
            args({}, { cookie: `__Host-inspector_token=${LIVE_JWT}`, returnTo: '//evil.test/phish' }),
        );
        expect(res).toBeInstanceOf(Response);
        expect((res as Response).headers.get('Location')).toBe('/inspections');
    });
});

describe('login loader — SaaS bounce carries a known SSO failure reason', () => {
    const saas = { APP_MODE: 'saas', PORTAL_API_URL: 'https://inspectorhub.io' };
    const at = (qs: string) => {
        const a = args(saas);
        (a.request as unknown as { url: string }).url = `http://app.example.com/login${qs}`;
        return a;
    };

    it.each(['expired', 'invalid', 'unavailable'])('forwards sso=%s', async (v) => {
        const res = await loader(at(`?sso=${v}`));
        expect((res as Response).headers.get('Location')).toBe(`https://inspectorhub.io/login?sso=${v}`);
    });

    it('drops an unknown value and never echoes arbitrary input', async () => {
        for (const qs of ['?sso=https://evil.test', '?sso=expired%26x%3D1', '?sso=', '?sso=EXPIRED', '?x=1&sso=bogus']) {
            const res = await loader(at(qs));
            expect((res as Response).headers.get('Location'), qs).toBe('https://inspectorhub.io/login');
        }
    });

    it('forwards nothing but sso (returnTo and others are not echoed)', async () => {
        const res = await loader(at('?sso=expired&returnTo=https://evil.test&x=1'));
        expect((res as Response).headers.get('Location')).toBe('https://inspectorhub.io/login?sso=expired');
    });

    it('standalone is unchanged: sso is ignored', async () => {
        const res = await loader(args({ PORTAL_API_URL: 'https://inspectorhub.io' }));
        expect(res).toEqual({ returnTo: null, app: false });
    });
});
