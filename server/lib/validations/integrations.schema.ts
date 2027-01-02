/**
 * Zod schemas for /api/integrations routes.
 * Schemas live here per project validation rules — not inline in route handlers.
 */
import { z } from '@hono/zod-openapi';
import { isAllowedAiBaseUrl } from '../ai/endpoint';

/** Providers supported by the generic validate-credentials endpoint. */
const EmailProviderEnum = z.enum(['resend', 'sendgrid', 'postmark', 'mailgun']);

/** Request body for POST /email/validate. */
export const EmailValidateBodySchema = z
    .object({
        provider: EmailProviderEnum.describe('The email provider whose stored credentials should be validated.'),
    })
    .openapi('EmailValidateBody');

/** 200 success response for POST /email/validate. */
export const EmailValidateOkSchema = z
    .object({
        success: z.literal(true),
        data: z.object({ ok: z.literal(true) }),
    })
    .openapi('EmailValidateOk');

/**
 * Request body for POST /ai/test.
 *
 * The whole configuration, not a reference to a stored one. The probe exists
 * to answer "will what I am about to save actually work", and a body carrying
 * only an id would send it back to reading the same row the workspace is in
 * the middle of changing.
 *
 * `baseUrl` is `.url()` so an unparseable address is refused by validation
 * rather than surfacing later as an unreachable-host result that blames the
 * network. `apiKey` is accepted here and never echoed back — see
 * `lib/ai/connection-test.ts`.
 */
/**
 * What a workspace saves as its AI provider configuration.
 *
 * Blank is allowed and MEANS UNSET — the endpoint boxes are how a workspace
 * clears a destination, so refusing an empty string here would leave them with
 * no way to undo one. `saveAiConfig` turns blank into null; this schema only
 * decides what the client may send.
 */
export const AiConfigBodySchema = z.object({
    aiEnabled: z.boolean().describe('Whether this workspace may be offered AI at all.'),
    // Blank is the only non-URL this accepts, and it means unset. Everything
    // else must parse, which the connection-TEST schema below has always
    // required — the two disagreeing let a workspace store a value the tester
    // would have refused.
    //
    // ⚠️ This is NOT what keeps the recorded destination free of credentials.
    // Values stored before this line existed are unaffected by it, and
    // `ai_call_provenance.endpoint` is written from what is in the database.
    // `normaliseEndpoint` strips structurally, on the way out, for that reason.
    // A validator at the entrance is a door old data has already walked past.
    // No scheme refine here: this schema also shapes the GET response,
    // and a legacy stored endpoint must remain readable and echoable so
    // unrelated settings can still save. The PUT handler refuses a
    // CHANGED endpoint that is not https / local-http.
    aiBaseUrl: z.union([
        z.literal(''),
        z.string().url().max(300),
    ]).describe('OpenAI-compatible base URL. Blank means unset. A changed value must be https, or http to a local/private host only.'),
    aiModel: z.string().max(200).describe('Model id to send. Blank means unset.'),
    aiVisionModel: z.string().max(200).describe('Optional vision model id for nameplate reading, on the same endpoint and key. Blank inherits aiModel.'),
    courtesyTranslationEnabled: z.boolean()
        .describe('Whether this workspace may PRODUCE a courtesy translation of a report. Gates production only — switching it off stops new translations being made and never removes one already delivered, because reader paths answer from stored rows and never consult this. Defaults false, unlike aiEnabled beside it: this is a decision to spend on every publish, and off is the absence of a choice.'),
}).openapi('AiConfigBody');

/** PUT body: the config plus whether this save also carries a first
 *  key, so completeness is judged against the pending state. */
export const AiConfigSaveBodySchema = AiConfigBodySchema.extend({
    pendingKey: z.boolean().optional()
        .describe('True when this save also submits a new API key that is not stored yet.'),
}).openapi('AiConfigSaveBody');

export const AiConnectionTestBodySchema = z
    .object({
        baseUrl: z.string().url().refine(isAllowedAiBaseUrl, {
            message: 'Use https, or http only for a local/private-network endpoint.',
        }).describe('Root of an OpenAI-compatible API, e.g. https://host/v1.'),
        model: z.string().min(1).describe('Model id as the chosen backend names it.'),
        visionModel: z.string().max(200).optional().describe('Optional vision model to probe for photo input. Blank or absent probes model.'),
        apiKey: z.string().describe('The key to probe with. BLANK means the key this workspace already stored — never a deployment default. Never stored by this endpoint and never returned.'),
    })
    .openapi('AiConnectionTestBody');

/** Response for POST /ai/test. `field` names the input to render the message
 *  against, so the workspace is pointed at the control that was wrong. */
export const AiConnectionTestResultSchema = z
    .object({
        ok: z.boolean(),
        field: z.enum(['baseUrl', 'model', 'apiKey']).optional()
            .describe('Which submitted field to blame. Absent when ok is true.'),
        message: z.string().optional().describe('What to show. Never contains the provider response body.'),
        vision: z.object({
            ok: z.boolean(),
            model: z.string().describe('Effective model probed for photo input.'),
            reason: z.enum(['vision_unsupported', 'unknown_model', 'credentials', 'unreachable', 'rejected']).optional(),
            message: z.string().optional(),
        }).optional().describe('Photo-input probe for the effective vision model; present when the text probe passed.'),
    })
    .openapi('AiConnectionTestResult');

/**
 * Request body for POST /test-steps/email and /test-steps/stripe: which ONE step
 * to run. Deliberately nothing else — in particular no recipient. Unknown keys
 * are stripped by the default object behaviour, never read.
 */
export const EmailTestStepBodySchema = z
    .object({
        step: z.enum(['key_valid', 'key_scope', 'sender_domain_verified', 'send_test', 'delivery', 'quota'])
            .describe('Which step to run. Earlier steps are re-checked server-side, not trusted from the client.'),
    })
    .openapi('EmailTestStepBody');

export const StripeTestStepBodySchema = z
    .object({
        step: z.enum(['key_valid', 'account_capabilities', 'webhook']).describe('Which step to run.'),
    })
    .openapi('StripeTestStepBody');

/** One step outcome. `detail` is short, fixed and non-sensitive. */
export const TestStepResultSchema = z
    .object({
        step: z.string().describe('Step id.'),
        status: z.enum(['pass', 'fail', 'skipped', 'pending']),
        detail: z.string().describe('Short non-sensitive explanation; on a failure, the reason.'),
        provider: z.string().nullable().describe('Email provider the test ran against; null for Stripe.'),
    })
    .openapi('TestStepResult');
