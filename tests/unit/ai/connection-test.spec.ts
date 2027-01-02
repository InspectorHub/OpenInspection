import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { inflateSync } from 'node:zlib';
import {
    aiTestHistoryEntry, testAiConnection, testAiVisionCapability,
} from '../../../server/lib/ai/connection-test';
import { OpenAiCompatibleProvider, PROVIDER_REJECTED_MESSAGE } from '../../../server/lib/ai/providers/openai-compatible';

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => { fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock); });
afterEach(() => vi.unstubAllGlobals());

const OK = () => new Response(
    JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { status: 200 },
);

const input = { baseUrl: 'https://api.example.test/openai/v1', model: 'a-model', apiKey: 'k' };

/**
 * THE FAILURE THIS FILE EXISTS TO PREVENT.
 *
 * The diagnostic it replaces probed a DEPLOYMENT environment key against one
 * vendor's model-list endpoint. After the multi-provider change that tests
 * nothing a workspace call uses: a workspace could save an unreachable base
 * URL and a model that does not exist, see a green tick, and discover the
 * truth mid-inspection. A connection test that tests something other than what
 * was saved is worse than no test at all, because it converts an unknown into
 * a wrong answer.
 *
 * So the first three cases below are not about error handling. They pin that
 * the probe uses the SUBMITTED endpoint, the SUBMITTED model and the SUBMITTED
 * key, and the last one pins that it reaches the same URL the real call will.
 */
describe('AI connection test — it tests what was saved', () => {
    it('posts to the submitted base URL, not to any deployment default', async () => {
        fetchMock.mockResolvedValue(OK());
        expect(await testAiConnection(input)).toEqual({ ok: true });
        expect(fetchMock.mock.calls[0][0]).toBe('https://api.example.test/openai/v1/chat/completions');
    });

    it('sends the submitted model and the submitted key', async () => {
        fetchMock.mockResolvedValue(OK());
        await testAiConnection(input);
        const init = fetchMock.mock.calls[0][1] as RequestInit;
        expect(JSON.parse(init.body as string)).toMatchObject({ model: 'a-model' });
        expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer k');
    });

    it('reaches the very same URL the real call would', async () => {
        // The structural guarantee, not a restatement of the first case: both
        // paths derive the URL from one exported helper, so a change to how the
        // adapter addresses a provider cannot leave the diagnostic testing an
        // address nothing else uses.
        fetchMock.mockResolvedValue(OK());
        await testAiConnection(input);
        const probed = fetchMock.mock.calls[0][0];

        fetchMock.mockClear();
        await new OpenAiCompatibleProvider(input).complete({ prompt: 'p' });
        expect(fetchMock.mock.calls[0][0]).toBe(probed);
    });

    it('asks for a trivial completion rather than a full one', async () => {
        // A diagnostic that generated 1024 tokens would bill the workspace for
        // pressing Test. One token is enough to prove the round trip.
        fetchMock.mockResolvedValue(OK());
        await testAiConnection(input);
        const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
        expect(body.max_tokens).toBe(1);
    });
});

describe('AI connection test — which field it blames', () => {
    it('names the base URL when the host cannot be reached', async () => {
        fetchMock.mockRejectedValue(new TypeError('fetch failed'));
        expect(await testAiConnection(input)).toMatchObject({ ok: false, field: 'baseUrl' });
    });

    it('names the key for every credential-family status, with one sentence', async () => {
        for (const status of [401, 402, 403, 429]) {
            fetchMock.mockResolvedValue(new Response('no', { status }));
            const r = await testAiConnection(input);
            expect(r).toMatchObject({ ok: false, field: 'apiKey' });
            expect((r as { message: string }).message).toBe(PROVIDER_REJECTED_MESSAGE);
        }
    });

    it('never tells the workspace their provider account is unpaid', async () => {
        // 402 is a number this codebase did not author, not a finding about
        // someone else's commercial relationship.
        fetchMock.mockResolvedValue(new Response('no', { status: 402 }));
        const r = await testAiConnection(input);
        expect(JSON.stringify(r)).not.toMatch(/unpaid|payment required|overdue|past due/i);
        expect(JSON.stringify(r)).not.toMatch(/\b402\b/);
    });

    it('names the model when the provider says it does not recognise it', async () => {
        // The one cause statable with confidence — the id was sent from here.
        fetchMock.mockResolvedValue(new Response('unknown model', { status: 404 }));
        expect(await testAiConnection(input)).toMatchObject({ ok: false, field: 'model' });
    });

    it('blames the endpoint, not the key, for a server-side failure', async () => {
        // The positive control on the blame mapping: without it, a function
        // that answered `apiKey` for every non-OK status would pass every
        // negative assertion above.
        fetchMock.mockResolvedValue(new Response('boom', { status: 500 }));
        expect(await testAiConnection(input)).toMatchObject({ ok: false, field: 'baseUrl' });
    });

    it('never returns the provider body to the client', async () => {
        fetchMock.mockResolvedValue(new Response('echo: 12 Oak St, Jane Doe', { status: 401 }));
        const r = await testAiConnection(input);
        expect(JSON.stringify(r)).not.toContain('Oak St');
        expect(JSON.stringify(r)).not.toContain('Jane Doe');
    });

    it('never returns the submitted key to the client either', async () => {
        fetchMock.mockResolvedValue(new Response('no', { status: 401 }));
        const r = await testAiConnection({ ...input, apiKey: 'sk-secret-value' });
        expect(JSON.stringify(r)).not.toContain('sk-secret-value');
    });
});

describe('AI connection test — what the persisted history records', () => {
    // The history row is the status read after a reload. Recording the text
    // probe alone left a green "Connected" standing over a vision model that
    // had just refused photos; the inline failure vanished on reload.
    it('records a vision failure as a failed test, naming the model and reason', () => {
        const entry = aiTestHistoryEntry({
            ok: true,
            vision: { model: 'text-only', ok: false, reason: 'vision_unsupported', message: 'no photos' },
        });
        expect(entry.ok).toBe(false);
        expect(entry.detail).toContain('vision');
        expect(entry.detail).toContain('text-only');
        expect(entry.detail).toContain('vision_unsupported');
    });

    it('records ok only when both probes passed', () => {
        expect(aiTestHistoryEntry({ ok: true, vision: { model: 'vision-model', ok: true } }))
            .toMatchObject({ ok: true });
    });

    it('still names the failed field when the text probe fails', () => {
        expect(aiTestHistoryEntry({ ok: false, field: 'apiKey', message: 'rejected' }))
            .toEqual({ ok: false, detail: 'AI endpoint test failed on: apiKey.' });
    });
});

describe('AI vision probe', () => {
    it('sends a decodable PNG (valid signature, IDAT inflates)', async () => {
        fetchMock.mockResolvedValue(OK());
        const result = await testAiVisionCapability(input);
        expect(result.ok).toBe(true);
        const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
        const url = body.messages[0].content[1].image_url.url as string;
        const png = Buffer.from(url.split(',')[1], 'base64');
        expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
        // Walk chunks, verify every chunk CRC (a provider that validates
        // image data rejects a corrupt CRC even when zlib inflates), and
        // inflate IDAT.
        const crcTable = Array.from({ length: 256 }, (_, n) => {
            let c = n;
            for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
            return c >>> 0;
        });
        const crc32 = (buf: Buffer) => {
            let c = 0xffffffff;
            for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
            return (c ^ 0xffffffff) >>> 0;
        };
        let offset = 8;
        const idat: Buffer[] = [];
        const types: string[] = [];
        while (offset < png.length) {
            const length = png.readUInt32BE(offset);
            const type = png.subarray(offset + 4, offset + 8).toString('ascii');
            types.push(type);
            const storedCrc = png.readUInt32BE(offset + 8 + length);
            expect(crc32(png.subarray(offset + 4, offset + 8 + length)),
                `${type} CRC`).toBe(storedCrc);
            if (type === 'IDAT') idat.push(png.subarray(offset + 8, offset + 8 + length));
            offset += 12 + length;
        }
        expect(offset).toBe(png.length);
        expect(types[0]).toBe('IHDR');
        expect(types[types.length - 1]).toBe('IEND');
        expect(inflateSync(Buffer.concat(idat)).length).toBeGreaterThan(0);
    });

    it('a 500 is a failed probe, never vision_unsupported', async () => {
        fetchMock.mockResolvedValue(new Response(
            'image input is not supported by this model', { status: 500 },
        ));
        const result = await testAiVisionCapability(input);
        expect(result).toMatchObject({ ok: false, reason: 'rejected' });
    });

    it('an image decode error is rejected, not vision_unsupported', async () => {
        fetchMock.mockResolvedValue(new Response(
            'Invalid image: failed to decode PNG data', { status: 400 },
        ));
        const result = await testAiVisionCapability(input);
        expect(result).toMatchObject({ ok: false, reason: 'rejected' });
    });

    it('refuses a public cleartext base URL before fetching', async () => {
        const result = await testAiVisionCapability({
            ...input, baseUrl: 'http://api.example.test/v1',
        });
        expect(result.ok).toBe(false);
        expect(fetchMock).not.toHaveBeenCalled();
        const text = await testAiConnection({
            ...input, baseUrl: 'http://api.example.test/v1',
        });
        expect(text.ok).toBe(false);
        expect(fetchMock).not.toHaveBeenCalled();
    });
});
