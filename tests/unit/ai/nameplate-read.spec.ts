import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
    buildNameplateReadRequest,
    parseNameplateReadResponse,
} from '../../../server/lib/ai/nameplate-read';
import { AIService } from '../../../server/services/ai.service';
import type { AiCredentialPicture } from '../../../server/lib/ai/capability-policy';
import { OpenAiCompatibleProvider } from '../../../server/lib/ai/providers/openai-compatible';
import { testAiVisionCapability } from '../../../server/lib/ai/connection-test';
import { checkAiCapability } from '../../../server/lib/ai/capability-policy';
import { AI_PHOTO_PROCESSING_DISCLOSURE } from '../../../server/lib/ai/byo-attestation';
import type { AiProvider } from '../../../server/lib/ai/provider';

const PHOTO = { photoId: 'p1', image: { mimeType: 'image/jpeg' as const, base64: 'aGVsbG8=' } };

const PLATE_JSON = JSON.stringify({
    plates: [{
        photoNumbers: [1],
        fields: {
            brand: { value: 'Rheem', confidence: 'high' },
            model: { value: 'PROG40', confidence: 'high' },
            serial: {
                value: 'Q231500123',
                confidence: 'medium',
                uncertain: [{ index: 1, read: '2', alternatives: ['Z'] }],
            },
        },
        extra: [{ label: 'BTU', value: '40000', confidence: 'medium' }],
        printedDate: { year: 2015, month: 3, raw: 'MFG 03/2015', confidence: 'high' },
    }],
});

function stubProvider(text: string): AiProvider & { calls: unknown[] } {
    const calls: unknown[] = [];
    return {
        id: 'test',
        model: 'vision-model',
        endpoint: 'https://example.test',
        calls,
        async complete(input) {
            calls.push(input);
            return { text };
        },
    };
}

/** The read as production runs it: through AIService, with provenance + metering sinks recording. */
function serviceWith(provider: AiProvider, credentials: AiCredentialPicture) {
    const metered: string[] = [];
    const provenance: unknown[] = [];
    const service = new AIService(
        {} as D1Database, 'key', 'saas',
        { record: async (kind) => { metered.push(kind); } },
        credentials,
        { record: async (entry) => { provenance.push(entry); return 'call-1'; } },
        undefined,
        provider,
    );
    return { service, metered, provenance };
}

describe('nameplate reading — BYO only', () => {
    it('refuses the managed source without building a request', async () => {
        const provider = stubProvider(PLATE_JSON);
        const { service, metered, provenance } = serviceWith(
            provider, { source: 'managed', tenantKeyAttested: false },
        );
        await expect(service.readNameplates([PHOTO])).rejects.toThrow();
        expect(provider.calls).toHaveLength(0);
        expect(metered).toEqual([]);
        expect(provenance).toEqual([]);
    });

    it('refuses an unattested tenant key', async () => {
        const provider = stubProvider(PLATE_JSON);
        const { service } = serviceWith(provider, { source: 'byo', tenantKeyAttested: false });
        await expect(service.readNameplates([PHOTO])).rejects.toThrow();
        expect(provider.calls).toHaveLength(0);
    });

    it('capability posture: byo allowed, managed refused', () => {
        expect(checkAiCapability('nameplate_transcription', { source: 'byo', tenantKeyAttested: true }).allowed).toBe(true);
        expect(checkAiCapability('nameplate_transcription', { source: 'managed', tenantKeyAttested: true }).allowed).toBe(false);
    });

    it('disclosure says photos go to the workspace own provider, never platform', () => {
        expect(AI_PHOTO_PROCESSING_DISCLOSURE).toMatch(/your own key/);
        expect(AI_PHOTO_PROCESSING_DISCLOSURE).toMatch(/never runs on a platform/);
    });
});

describe('nameplate reading — request and parse', () => {
    it('builds a vision request carrying the images in order', () => {
        const request = buildNameplateReadRequest([PHOTO]);
        expect(request.images).toEqual([PHOTO.image]);
        expect(request.prompt).toMatch(/character for character/);
        expect(request.temperature).toBe(0);
    });

    it('parses plates with uncertain characters and printed date', () => {
        const plates = parseNameplateReadResponse(PLATE_JSON, ['p1']);
        expect(plates).toHaveLength(1);
        expect(plates[0].photoIds).toEqual(['p1']);
        expect(plates[0].fields.serial?.uncertain).toEqual([
            { index: 1, read: '2', alternatives: ['Z'] },
        ]);
        expect(plates[0].printedDate).toMatchObject({ year: 2015, month: 3 });
    });

    it('tolerates a markdown fence and drops out-of-range photo numbers', () => {
        const plates = parseNameplateReadResponse('```json\n' + PLATE_JSON + '\n```', ['p1']);
        expect(plates).toHaveLength(1);
        const stray = parseNameplateReadResponse(
            JSON.stringify({ plates: [{ photoNumbers: [9], fields: { brand: { value: 'GE', confidence: 'high' } } }] }),
            ['p1'],
        );
        expect(stray[0].photoIds).toEqual(['p1']);
        // With two photos and one valid number, the invalid one is
        // dropped rather than widening the plate to both photos.
        const mixed = parseNameplateReadResponse(
            JSON.stringify({ plates: [{ photoNumbers: [2, 9], fields: { brand: { value: 'GE', confidence: 'high' } } }] }),
            ['p1', 'p2'],
        );
        expect(mixed[0].photoIds).toEqual(['p2']);
    });

    it('uncertain reads are normalized to the character actually read', () => {
        const plates = parseNameplateReadResponse(JSON.stringify({
            plates: [{
                photoNumbers: [1],
                fields: {
                    serial: {
                        value: 'A2C', confidence: 'medium',
                        uncertain: [
                            { index: 1, read: 'Z', alternatives: ['2', 'Z', '2'] },
                            { index: 1, read: 'Z', alternatives: ['7'] },
                        ],
                    },
                },
            }],
        }), ['p1']);
        expect(plates[0].fields.serial?.uncertain).toEqual([
            { index: 1, read: '2', alternatives: ['Z'] },
        ]);
    });

    it('a successful read carries plates, provenance id and metering', async () => {
        const provider = stubProvider(PLATE_JSON);
        const { service, metered, provenance } = serviceWith(
            provider, { source: 'byo', tenantKeyAttested: true },
        );
        const result = await service.readNameplates([PHOTO]);
        expect(result.ok).toBe(true);
        if (result.ok) {
            expect(result.plates[0].fields.brand?.value).toBe('Rheem');
            expect(result.aiCallId).toBe('call-1');
        }
        expect(metered).toEqual(['nameplate']);
        expect(provenance).toMatchObject([{ capability: 'nameplate', promptVersion: 'nameplate-read.v1', model: 'vision-model' }]);
        expect(provider.calls[0]).toMatchObject({ images: [PHOTO.image], temperature: 0 });
    });

    it('non-JSON is an error, not an empty read', () => {
        expect(() => parseNameplateReadResponse('sorry, blurry', ['p1'])).toThrow(/unreadable/);
    });

    it('empty plates answer is the no-plate result, with retake guidance', async () => {
        const { service, metered, provenance } = serviceWith(
            stubProvider('{"plates":[]}'), { source: 'byo', tenantKeyAttested: true },
        );
        const result = await service.readNameplates([PHOTO]);
        expect(metered).toEqual(['nameplate']);
        expect(provenance).toHaveLength(1);
        expect(result).toMatchObject({ ok: false, reason: 'no_plate' });
        if (!result.ok) expect(result.message).toMatch(/closer, clearer/);
    });
});

describe('vision wire shape (Gemini and OpenAI-compatible share the adapter)', () => {
    let fetchMock: ReturnType<typeof vi.fn>;
    beforeEach(() => {
        fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
    });
    afterEach(() => vi.unstubAllGlobals());

    const ok = () => new Response(
        JSON.stringify({ choices: [{ message: { content: 'ok' } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
    );

    it('sends image_url data URIs beside the text on the Gemini compat endpoint', async () => {
        fetchMock.mockResolvedValue(ok());
        const provider = new OpenAiCompatibleProvider({
            apiKey: 'k',
            model: 'gemini-x',
            baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
        });
        await provider.complete({ prompt: 'read', images: [PHOTO.image] });
        const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
        expect(body.messages[0].content).toEqual([
            { type: 'text', text: 'read' },
            { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,aGVsbG8=' } },
        ]);
    });

    it('text-only requests keep the plain string content', async () => {
        fetchMock.mockResolvedValue(ok());
        const provider = new OpenAiCompatibleProvider({
            apiKey: 'k', model: 'm', baseUrl: 'https://api.example.test/v1',
        });
        await provider.complete({ prompt: 'hello' });
        const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
        expect(body.messages[0].content).toBe('hello');
    });

    it('a body refusing image input is vision_unsupported, not unknown model', async () => {
        fetchMock.mockResolvedValue(new Response(
            JSON.stringify({ error: { message: 'This model does not support image input' } }),
            { status: 400 },
        ));
        const provider = new OpenAiCompatibleProvider({
            apiKey: 'k', model: 'text-only', baseUrl: 'https://api.example.test/v1',
        });
        const { service } = serviceWith(provider, { source: 'byo', tenantKeyAttested: true });
        const result = await service.readNameplates([PHOTO]);
        expect(result).toMatchObject({ ok: false, reason: 'vision_unsupported' });
    });

    it('vision probe: ok, unsupported, and unknown model are distinct', async () => {
        const input = { baseUrl: 'https://api.example.test/v1', model: 'm', apiKey: 'k' };
        fetchMock.mockResolvedValue(ok());
        expect(await testAiVisionCapability(input)).toEqual({ ok: true });
        const probeBody = JSON.parse(fetchMock.mock.calls[0][1].body as string);
        expect(probeBody.messages[0].content[1].type).toBe('image_url');

        fetchMock.mockResolvedValue(new Response(
            JSON.stringify({ error: { message: 'image input is not supported by this model' } }),
            { status: 400 },
        ));
        expect(await testAiVisionCapability(input)).toMatchObject({
            ok: false, reason: 'vision_unsupported',
        });

        fetchMock.mockResolvedValue(new Response(
            JSON.stringify({ error: { message: 'model m not found' } }),
            { status: 404 },
        ));
        expect(await testAiVisionCapability(input)).toMatchObject({
            ok: false, reason: 'unknown_model',
        });

        // A bare 400 that never mentions the model is a rejection, not
        // proof the model name is wrong.
        fetchMock.mockResolvedValue(new Response(
            JSON.stringify({ error: { message: 'bad request' } }),
            { status: 400 },
        ));
        expect(await testAiVisionCapability(input)).toMatchObject({
            ok: false, reason: 'rejected',
        });
    });
});
