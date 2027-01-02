/**
 * "Test connection" for the AI settings form — and specifically, a test of the
 * configuration that was just typed.
 *
 * WHAT IT REPLACES, AND WHY THAT MATTERED. The previous diagnostic probed a
 * DEPLOYMENT environment key against one vendor's model-list endpoint. Once the
 * destination became something a workspace chooses, that probe tested nothing
 * any workspace call would use: an unreachable base URL and a model that does
 * not exist would both have shown a green tick, and the workspace would have
 * found out in the middle of an inspection instead. A connection test that
 * tests something other than what was saved is worse than no test at all — it
 * turns "I do not know" into a confident wrong answer.
 *
 * So the address comes from `chatCompletionsUrl`, the SAME helper the adapter
 * uses, and the request is the same shape a real call sends. The two cannot
 * drift apart without the shared helper changing under both.
 *
 * WHAT IT DELIBERATELY DOES NOT DO: diagnose the provider's commercial reason.
 * A status code is a number this codebase did not author. 402 in particular
 * gets no payment language — "your account is unpaid" would be an inference
 * about someone else's business relationship, drawn from a number. All four
 * credential-family statuses get the one sentence the adapter uses.
 */
import {
    bodyNamesUnknownModel, bodyRefusesImages, chatCompletionsUrl,
    PROVIDER_REJECTED_MESSAGE,
} from './providers/openai-compatible';
import { logger } from '../logger';
import { readBoundedResponseText } from '../bounded-response';
import { isAllowedAiBaseUrl } from './endpoint';

/** Which input the workspace should look at. Closed, because the form renders
 *  the message against the matching control and has nowhere to put a fourth.
 *  Not exported: the wire contract is stated once, in
 *  `AiConnectionTestResultSchema`, and a second exported copy would be a second
 *  place for the two to disagree. */
type AiConnectionField = 'baseUrl' | 'model' | 'apiKey';

export type AiConnectionResult =
    | { ok: true }
    | { ok: false; field: AiConnectionField; message: string };

/** Statuses that mean the credentials or the account behind them. Same set the
 *  adapter refuses on, so the button and the real call agree about what is
 *  wrong. */
const CREDENTIAL_STATUSES = new Set([401, 402, 403, 429]);

/**
 * Statuses that mean "the provider does not recognise that model".
 *
 * The one cause statable with confidence, because the id was sent from here. A
 * 400 is included because several providers answer an unknown model id that way
 * rather than with a 404; the cost of being wrong is pointing a workspace at
 * the model field when the real fault was the request shape, which is a far
 * smaller harm than the silence they would otherwise get.
 */
const UNKNOWN_MODEL_STATUSES = new Set([400, 404]);

export interface AiConnectionInput {
    baseUrl: string;
    model: string;
    apiKey: string;
}

export async function testAiConnection(input: AiConnectionInput): Promise<AiConnectionResult> {
    if (!isAllowedAiBaseUrl(input.baseUrl)) {
        return {
            ok: false, field: 'baseUrl',
            message: 'Use https, or http only for a local/private-network endpoint.',
        };
    }
    let res: Response;
    try {
        res = await fetch(chatCompletionsUrl(input.baseUrl), {
            method: 'POST',
            redirect: 'manual',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${input.apiKey}`,
            },
            body: JSON.stringify({
                model: input.model,
                messages: [{ role: 'user', content: 'ping' }],
                // One token. A diagnostic that generated a full completion
                // would bill the workspace for pressing a button.
                max_tokens: 1,
            }),
        });
    } catch {
        // A throw here is DNS, TLS or a refused connection — never a status.
        // Nothing about the key or the model has been tested yet, so neither
        // is blamed. The thrown error is not surfaced: it can carry the URL,
        // and beyond "could not reach" it says nothing a workspace can act on.
        return { ok: false, field: 'baseUrl', message: 'Could not reach that address.' };
    }

    if (res.ok) return { ok: true };

    if (UNKNOWN_MODEL_STATUSES.has(res.status)) {
        return { ok: false, field: 'model', message: 'The provider does not recognise that model id.' };
    }

    if (CREDENTIAL_STATUSES.has(res.status)) {
        return { ok: false, field: 'apiKey', message: PROVIDER_REJECTED_MESSAGE };
    }

    // Anything else is the endpoint's problem as far as a workspace can act on
    // it. The status goes to the log, not into the sentence they read — and the
    // response BODY goes nowhere at all, because an error body can echo the
    // request and the request is inspection text.
    logger.error('AI connection test failed', {
        status: res.status,
        timestamp: new Date().toISOString(),
    });
    return { ok: false, field: 'baseUrl', message: 'That endpoint did not accept the request.' };
}

/** A 1x1 transparent PNG. The probe image carries no inspection content;
 *  it exists only so the endpoint has to accept image input to answer. */
const VISION_PROBE_PNG_BASE64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

export type AiVisionProbeResult =
    | { ok: true }
    | {
          ok: false;
          reason: 'vision_unsupported' | 'unknown_model' | 'credentials' | 'unreachable' | 'rejected';
          message: string;
      };

/**
 * Whether the configured model accepts image input, probed against the
 * submitted endpoint/model/key with the same content-parts shape a real
 * nameplate read sends. A text-only model must fail HERE, with a sentence
 * naming the fix, not mid-inspection with a generic error.
 *
 * Classification stays conservative: `vision_unsupported` only when the
 * error body itself refuses image/vision input. A bare 400 is reported as
 * a rejection, not dressed up as a capability verdict.
 */
export async function testAiVisionCapability(input: AiConnectionInput): Promise<AiVisionProbeResult> {
    if (!isAllowedAiBaseUrl(input.baseUrl)) {
        return {
            ok: false, reason: 'rejected',
            message: 'Use https, or http only for a local/private-network endpoint.',
        };
    }
    let res: Response;
    try {
        res = await fetch(chatCompletionsUrl(input.baseUrl), {
            method: 'POST',
            redirect: 'manual',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${input.apiKey}`,
            },
            body: JSON.stringify({
                model: input.model,
                messages: [{
                    role: 'user',
                    content: [
                        { type: 'text', text: 'Reply with OK.' },
                        {
                            type: 'image_url',
                            image_url: { url: `data:image/png;base64,${VISION_PROBE_PNG_BASE64}` },
                        },
                    ],
                }],
                max_tokens: 1,
            }),
        });
    } catch {
        return { ok: false, reason: 'unreachable', message: 'Could not reach that address.' };
    }
    if (res.ok) return { ok: true };
    if (CREDENTIAL_STATUSES.has(res.status)) {
        return { ok: false, reason: 'credentials', message: PROVIDER_REJECTED_MESSAGE };
    }
    // Bounded read for classification only: the body is never returned or
    // logged. The adapter's own classifiers decide, so the probe and a
    // real nameplate read read the same refusal the same way.
    const body = [400, 404, 415, 422].includes(res.status)
        ? await readBoundedResponseText(res) : '';
    // Only client-error statuses can carry a capability verdict; a
    // 500/503 body mentioning images is an outage, not a refusal.
    if ([400, 404, 415, 422].includes(res.status) && bodyRefusesImages(body)) {
        return {
            ok: false,
            reason: 'vision_unsupported',
            message: 'That model does not accept photos. Choose a vision-capable model to read nameplates.',
        };
    }
    // A bare 400/404 is not evidence about the model — the request
    // shape itself may be what the endpoint refused. Only a body that
    // names the model as unknown earns that verdict; anything else is
    // a plain rejection.
    if (UNKNOWN_MODEL_STATUSES.has(res.status)
        && bodyNamesUnknownModel(body, input.model)) {
        return {
            ok: false,
            reason: 'unknown_model',
            message: 'The provider does not recognise that model id.',
        };
    }
    logger.error('AI vision probe failed', {
        status: res.status,
        timestamp: new Date().toISOString(),
    });
    return { ok: false, reason: 'rejected', message: 'That endpoint did not accept the request.' };
}

/** The combined outcome of one "Test connection" press: the text probe, and
 *  — only when it passed — the vision probe that followed it. */
export type AiTestOutcome =
    | { ok: false; field: AiConnectionField; message: string }
    | { ok: true; vision: { model: string } & AiVisionProbeResult };

/**
 * What one test press records in the persisted history.
 *
 * The history row is the status a workspace reads after a reload, so it must
 * answer for the WHOLE press, not just its first half: recording the text
 * probe alone left a green "Connected" standing over a vision model that had
 * just refused photos, and the failure the button had shown inline vanished
 * on reload. A vision failure therefore records `ok: false` with the vision
 * reason in the detail. The detail names the field/reason/model only — never
 * the provider's words, and never the key.
 */
export function aiTestHistoryEntry(outcome: AiTestOutcome): { ok: boolean; detail: string } {
    if (!outcome.ok) {
        return { ok: false, detail: `AI endpoint test failed on: ${outcome.field}.` };
    }
    if (!outcome.vision.ok) {
        return {
            ok: false,
            detail: `AI vision test failed on ${outcome.vision.model}: ${outcome.vision.reason}.`,
        };
    }
    return { ok: true, detail: 'AI endpoint and vision model accepted a test completion.' };
}
