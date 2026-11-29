/**
 * The native endpoints OpenAPI cannot describe, pinned here instead.
 *
 * The OpenAPI snapshot covers JSON operations declared through createRoute().
 * WebSocket upgrades, binary bodies and the OAuth endpoints
 * live outside it, so a rename or a changed frame constant would pass every
 * schema check while breaking an installed app. Each registry entry is therefore
 * pinned by something executable: the route still answers (not 404), the frame
 * constants still hold, or the OAuth provider still serves the path.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app } from '../../../server/index';
import { makeExecutionContext } from '../helpers/exec-ctx';
import { createHarness, TENANT_ID, OWNER_ID, type Harness } from '../helpers/tenant-email-harness';
import { buildKeyring, signJwt } from '../../../server/lib/jwt-keyring';
import {
    NATIVE_NON_OPENAPI_CONTRACT,
    type NativeNonOpenApiEntry,
} from '../../../scripts/lib/native-contract-registry';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '../../..');
function source(relative: string): string {
    return readFileSync(resolve(ROOT, relative), 'utf-8');
}

const served = NATIVE_NON_OPENAPI_CONTRACT.filter((e) => e.kind !== 'oauth');

describe('native non-OpenAPI contract', () => {
    let h: Harness | undefined;
    afterEach(() => { h?.close(); h = undefined; });

    async function status(method: string, path: string): Promise<number> {
        h ??= await createHarness('standalone');
        const exec = makeExecutionContext({ label: 'native-contract' });
        // The token-only upload routes answer 404 while native clients are off, so "routed" is
        // asked of a deployment that opted in. The control path below stays 404 either way.
        const env = { ...h.env, NATIVE_CLIENT_ENABLED: 'true' } as typeof h.env;
        // Signed in as the owner: a request with no session now answers 401 on every protected
        // /api/ path, which would make "routed" and "does not exist" indistinguishable.
        const keyring = await buildKeyring(env as unknown as Record<string, string | undefined>);
        const now = Math.floor(Date.now() / 1000);
        const token = await signJwt({ sub: OWNER_ID, 'custom:tenantId': TENANT_ID, 'custom:userRole': 'owner', iat: now, exp: now + 3600 }, keyring);
        const res = await app.request(path, { method: method.toUpperCase(), headers: { authorization: `Bearer ${token}` } }, env, exec.ctx);
        await exec.settle();
        return res.status;
    }

    function concretePath(entry: NativeNonOpenApiEntry): string {
        return entry.path.replace('{id}', 'x').replace('{n}', '1');
    }

    it('pins at least one endpoint of every kind', () => {
        const kinds = new Set(NATIVE_NON_OPENAPI_CONTRACT.map((e) => e.kind));
        expect([...kinds].sort()).toEqual(['binary', 'oauth', 'token-json', 'websocket']);
    });

    it('reports a path that does not exist as 404 (positive control for the route checks below)', async () => {
        expect(await status('get', '/api/inspections/x/collab/native-contract-control')).toBe(404);
    });

    it.each(served.map((e) => [`${e.method.toUpperCase()} ${e.path}`, e] as const))(
        '%s is still routed (not 404)',
        async (_label, entry) => {
            expect(await status(entry.method, concretePath(entry))).not.toBe(404);
        },
    );

    it('keeps the collab frame constants the app decodes', () => {
        // The constants live in inspection-doc-core.ts since the inspection-doc
        // split; the values are the wire contract either way.
        const doc = source('server/durable-objects/inspection-doc-core.ts');
        expect(doc).toMatch(/\bconst MSG_SYNC = 0;/);
        expect(doc).toMatch(/\bconst MSG_RESTORE = 2;/);
        expect(doc).toMatch(/\bconst MSG_ACK = 3;/);
        expect(source('server/durable-objects/inspection-doc-generation.ts')).toMatch(/\bconst MSG_GENERATION = 4;/);
    });

    it.each(NATIVE_NON_OPENAPI_CONTRACT.filter((e) => e.kind === 'oauth').map((e) => [e.path] as const))(
        'the OAuth provider is still configured to serve %s',
        (path) => {
            expect(source('server/lib/mcp/oauth-provider.ts')).toContain(`'${path}'`);
        },
    );
});
