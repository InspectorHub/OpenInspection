import { createRoute, z } from '@hono/zod-openapi';
import { createApiRouter } from '../lib/openapi-router';
import type { ApiOf } from '../lib/api-schema';
import { getDrizzle } from '../lib/route-helpers';
import { withMcpMetadata } from '../lib/route-metadata-standards';
import { requireRole } from '../lib/middleware/rbac';
import { AiConfigBodySchema, AiConfigSaveBodySchema, AiConnectionTestBodySchema, AiConnectionTestResultSchema } from '../lib/validations/integrations.schema';
import { aiTestHistoryEntry, testAiConnection, testAiVisionCapability } from '../lib/ai/connection-test';
import { aiConfigGap, changesOnlyCourtesyTranslation, keyForProbe, readAiConfig, saveAiConfig } from '../lib/ai/config-write';
import { isAllowedAiBaseUrl } from '../lib/ai/endpoint';
import { loadTenantEmailConfig } from '../lib/email/build-email-service';
import { recordIntegrationTest } from '../lib/integration-test-results';

/**
 * The AI provider surface: probe an endpoint, and store the one to use.
 *
 * Split out of `integrations.ts` when that file crossed the 400-line gate, and
 * split HERE because these three routes share a subject the rest of that file
 * does not: a destination the WORKSPACE chooses. Everything else in it probes a
 * vendor the deployment picked.
 *
 * The route this replaced probed a deployment environment variable against a
 * fixed vendor endpoint, so it could report success for a configuration no
 * tenant call ever used. Nothing here reads a deployment default.
 */

/** One sentence, and it names the input to fix rather than the mechanism. */
const m_ai_key_missing = 'Enter an API key, or save one first — there is no key to probe with.';

const aiTestRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/test',
    tags: ['integrations'],
    summary: 'Probe a submitted AI endpoint, model, vision model and key',
    middleware: [requireRole('owner', 'manager')],
    request: {
        body: { content: { 'application/json': { schema: AiConnectionTestBodySchema } } },
    },
    responses: {
        200: { content: { 'application/json': { schema: z.object({ success: z.literal(true), data: AiConnectionTestResultSchema }).openapi('AiConnectionTestResponse') } }, description: 'Probe ran; `data.ok` says whether the configuration works' },
    },
    operationId: 'testAiConnection',
    description: [
        'Sends a one-token chat completion to the SUBMITTED base URL, model and key —',
        'not to a stored credential and not to a deployment default. That is the whole',
        'point: after the destination became something a workspace chooses, a probe of',
        'anything else would go green while every real call failed. Always 200; the',
        'outcome is in the body, with `field` naming which input to blame. The',
        "provider's own response body is never returned or logged. When the text probe passes,",
        'the effective vision model (visionModel, or model when blank) is also probed with a',
        'one-pixel image and reported under data.vision, including vision_unsupported.',
    ].join(' '),
}, { scopes: ['admin'], tier: 'extended' }));

const aiConfigRoute = createRoute(withMcpMetadata({
    method: 'put',
    path: '/config',
    tags: ['integrations'],
    summary: "Store this workspace's AI endpoint, model and switch",
    middleware: [requireRole('owner', 'manager')],
    request: {
        body: { content: { 'application/json': { schema: AiConfigSaveBodySchema } } },
    },
    responses: {
        200: { content: { 'application/json': { schema: z.object({ success: z.literal(true), data: z.object({ ok: z.literal(true) }) }) } }, description: 'Stored' },
        422: { description: 'Incomplete: the model or endpoint is blank and the deployment has no value to fall back on' },
    },
    operationId: 'saveAiConfig',
    description: [
        'Blank values mean UNSET and are stored as null, which is how a workspace',
        'clears a destination. Turning the switch off keeps the endpoint and model —',
        'the control says so, and this is what makes that true. Every save bumps a',
        'version so anything holding a resolved endpoint can tell it is stale. A save that',
        'enables AI while the model or endpoint is blank, with nothing to fall back on, is',
        'refused with 422 naming the field.',
    ].join(' '),
}, { scopes: ['admin'], tier: 'extended' }));

const aiConfigGetRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/config',
    tags: ['integrations'],
    summary: "Read this workspace's AI endpoint, model and switch",
    middleware: [requireRole('owner', 'manager')],
    responses: {
        200: { content: { 'application/json': { schema: z.object({ success: z.literal(true), data: AiConfigBodySchema }) } }, description: 'ok' },
    },
    operationId: 'getAiConfig',
    description: 'Never returns a credential — the key lives in encrypted secrets and is surfaced separately.',
}, { scopes: ['read'], tier: 'extended' }));

const app = createApiRouter();
app.openapi(aiTestRoute, async (c) => {
    const tenantId = c.get('tenantId');
    const uid = c.get('user')?.sub ?? null;
    const body = c.req.valid('json');
    // A blank key means the one this workspace already stored. Resolving it
    // here rather than in testAiConnection keeps that function honest: it
    // probes exactly what it is handed, and the fallback is visible at the
    // one place that knows which workspace is asking.
    const stored = (await loadTenantEmailConfig(c.env, tenantId)).dbSecrets.geminiApiKey ?? null;
    const chosen = keyForProbe(body.apiKey, stored);
    if ('refuse' in chosen) {
        const result = { ok: false as const, field: 'apiKey' as const, message: m_ai_key_missing };
        await recordIntegrationTest(getDrizzle(c), { tenantId, testedByUserId: uid, target: 'gemini', ok: false, detail: result.message });
        return c.json({ success: true as const, data: result }, 200);
    }
    const textResult = await testAiConnection({ baseUrl: body.baseUrl, model: body.model, apiKey: chosen.key });
    // Vision is probed only after text passes: with a bad endpoint/key/model
    // a second failure would add noise, not information. Blank vision model
    // inherits the text model, exactly as a nameplate read resolves it.
    const visionModel = body.visionModel?.trim() || body.model;
    const result = textResult.ok
        ? { ...textResult, vision: { model: visionModel, ...(await testAiVisionCapability({ baseUrl: body.baseUrl, model: visionModel, apiKey: chosen.key })) } }
        : textResult;
    // The stored target key is still 'gemini'. It is a LEGACY LABEL for
    // "the AI integration", kept because existing rows carry it and the
    // settings grid keys off it; it no longer names a vendor, and the
    // engine no longer has one. Renaming it is its own pass across the
    // schema enum, the service and the settings UI.
    //
    // The history row answers for the whole press — text AND vision — via
    // aiTestHistoryEntry; recording the text probe alone left a green
    // "Connected" over a vision failure once the page reloaded.
    const history = aiTestHistoryEntry(result);
    await recordIntegrationTest(getDrizzle(c), {
        tenantId, testedByUserId: uid, target: 'gemini', ok: history.ok,
        detail: history.detail,
    });
    return c.json({ success: true as const, data: result }, 200);
});
app.openapi(aiConfigRoute, async (c) => {
    const body = c.req.valid('json');
    const tenantId = c.get('tenantId');
    const hasKey = Boolean((await loadTenantEmailConfig(c.env, tenantId)).dbSecrets.geminiApiKey);
    // A save that only flips the courtesy-translation switch leaves the
    // provider fields as stored, so the completeness check does not apply.
    const stored = await readAiConfig(getDrizzle(c), tenantId);
    // A legacy stored endpoint may be echoed back unchanged (unrelated
    // settings must still save); a changed one must be https or
    // local/private http, so keys and photos never go cleartext public.
    if (body.aiBaseUrl.trim()
        && body.aiBaseUrl.trim() !== stored.aiBaseUrl.trim()
        && !isAllowedAiBaseUrl(body.aiBaseUrl.trim())) {
        return c.json({ success: false as const, error: { code: 'AI_CONFIG_INCOMPLETE', message: 'Use https, or http only for a local/private-network endpoint.', field: 'aiBaseUrl' } }, 422);
    }
    const gap = changesOnlyCourtesyTranslation(body, stored) ? null : aiConfigGap(body, c.env, hasKey || body.pendingKey === true);
    if (gap) {
        return c.json({ success: false as const, error: { code: 'AI_CONFIG_INCOMPLETE', message: gap.message, field: gap.field } }, 422);
    }
    await saveAiConfig(getDrizzle(c), tenantId, body);
    return c.json({ success: true as const, data: { ok: true as const } }, 200);
});
app.openapi(aiConfigGetRoute, async (c) => {
    const data = await readAiConfig(getDrizzle(c), c.get('tenantId'));
    return c.json({ success: true as const, data }, 200);
});

/** Registration order. Drives `IntegrationsAiApi`; a test pins it to what `app` really registered. */
export const integrationsAiRouteConfigs = [
    aiTestRoute,
    aiConfigRoute,
    aiConfigGetRoute,
] as const;

export type IntegrationsAiApi = ApiOf<typeof integrationsAiRouteConfigs>;
export default app;
