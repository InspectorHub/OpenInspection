import { createRoute } from '@hono/zod-openapi';
import { createApiRouter } from '../lib/openapi-router';
import type { ApiOf } from '../lib/api-schema';
import { requireRole } from '../lib/middleware/rbac';
import { requireCapability } from '../lib/middleware/require-capability';
import { checkRateLimit } from '../lib/rate-limit';
import {
    CommentAssistSchema,
    AutoSummarySchema,
    CommentAssistResponseSchema,
    AutoSummaryResponseSchema,
    SuggestCommentSchema,
    SuggestCommentResponseSchema,
    CommentEditSchema,
    CommentEditResponseSchema,
    AiContentReviewSchema,
    AiContentReviewResponseSchema,
    NameplateReadSchema,
    NameplateReadResponseSchema,
} from '../lib/validations/ai.schema';
import { resolveNameplatePhotos } from '../lib/media/nameplate-photos';
import { recordContentReview } from '../lib/ai/content-review';
import { Errors } from '../lib/errors';
import { requireVisibleInspection, resolveInspectionScope } from '../lib/inspection/visibility';
import { getDrizzle } from '../lib/route-helpers';
import { withMcpMetadata } from "../lib/route-metadata-standards";

/**
 * POST /api/ai/comment-assist
 * Assistance for rewriting rough notes.
 */
const commentAssistRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/comment-assist',
    tags: ["ai"],
    summary: "Create ai comment assist",
    middleware: [requireRole('owner', 'manager', 'inspector'), requireCapability('editReports')] as const,
    request: {
        body: {
            content: {
                'application/json': {
                    schema: CommentAssistSchema,
                },
            },
        },
    },
    responses: {
        200: {
            content: {
                'application/json': {
                    schema: CommentAssistResponseSchema,
                },
            },
            description: 'Success',
        },
    },
    operationId: "createAiCommentAssist",
    description: "Rewrite a rough inspector note as clear report prose. Returns the rewritten text and the id of the AI call record that produced it. Requires the editReports capability; office staff never have it."
}, { scopes: ['write'], tier: 'extended', capability: 'editReports' }));

/**
 * POST /api/ai/auto-summary
 * Generates a high-level summary of defects.
 */
const autoSummaryRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/auto-summary',
    tags: ["ai"],
    summary: "Create ai auto summary",
    middleware: [requireRole('owner', 'manager', 'inspector'), requireCapability('editReports')] as const,
    request: {
        body: {
            content: {
                'application/json': {
                    schema: AutoSummarySchema,
                },
            },
        },
    },
    responses: {
        200: {
            content: {
                'application/json': {
                    schema: AutoSummaryResponseSchema,
                },
            },
            description: 'Success',
        },
    },
    operationId: "createAiAutoSummary",
    description: "Generate a short summary of an inspection's defects with the configured AI provider. Only the "
        + "inspector's notes on items rated Defect are sent to the model (an item with no note is sent as 'No "
        + "description provided'); item names, addresses and client details are not. When the inspection has no "
        + "results or no defects, a fixed 'no significant defects' sentence is returned without calling the model "
        + "and aiCallId is null. Otherwise aiCallId identifies the recorded AI call, which a human review can cite. "
        + "The inspection must belong to this company and, for a caller whose access is limited to the inspections assigned to them, be one of those (otherwise it is answered as not found). Fails when AI is not configured or the workspace's AI "
        + "allowance is spent. Nothing is saved to the inspection, and each call is a fresh model call. Open to "
        + "owners, managers and inspectors who can edit reports. Requires the editReports capability, which office staff never have."
}, { scopes: ['write'], tier: 'extended', capability: 'editReports' }));

/**
 * POST /api/ai/suggest-comment
 * Returns 3 AI-generated professional comments for a specific inspection item.
 */
/**
 * POST /api/ai/comment/edit  (Spec 5B P2B)
 * Rewrites a single canned/custom inspection comment based on a free-form
 * inspector instruction (e.g. "shorten", "add NW corner detail"). Rate-limited
 * the same way as login + booking endpoints.
 */
const commentEditRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/comment/edit',
    tags: ["ai"],
    summary: 'Rewrite a canned comment with AI assistance',
    middleware: [requireRole('owner', 'manager', 'inspector'), requireCapability('editReports')] as const,
    request: {
        body: { content: { 'application/json': { schema: CommentEditSchema } } },
    },
    responses: {
        200: {
            content: { 'application/json': { schema: CommentEditResponseSchema } },
            description: 'Rewritten comment',
        },
    },
    operationId: "createAiCommentEdit",
    description: "Rewrite one inspection comment according to a free-form instruction (for example shorten it, or add "
        + "location detail), using the item, section and tab it belongs to as context. Returns the rewritten text "
        + "and the id of the AI call that produced it, which is null only for the local development mock. Nothing is "
        + "saved: the caller decides whether to replace the original. Fails when AI is not configured, and is "
        + "rate-limited per caller. Each call is a fresh model call. Open to owners, managers and inspectors who can edit reports. Requires the editReports capability, which office staff never have."
}, { scopes: ['write'], tier: 'extended', capability: 'editReports' }));

const suggestCommentRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/suggest-comment',
    tags: ["ai"],
    summary: 'Suggest professional comments for a form item',
    middleware: [requireRole('owner', 'manager', 'inspector'), requireCapability('editReports')] as const,
    request: {
        body: {
            content: { 'application/json': { schema: SuggestCommentSchema } },
        },
    },
    responses: {
        200: {
            content: { 'application/json': { schema: SuggestCommentResponseSchema } },
            description: 'Suggestions',
        },
    },
    operationId: "createAiSuggestComment",
    description: "Ask the AI provider for up to three suggested report comments for one inspection item, given its "
        + "name, section and optionally its rating, the year built and the square footage. Returns the suggestions "
        + "as text plus the id of the AI call. If the model's answer cannot be read, or the model call fails, the "
        + "result is an empty suggestion list rather than an error; a missing AI configuration or a spent AI "
        + "allowance is still an error. Nothing is saved. Open to owners, managers and inspectors who can edit reports. Requires the editReports capability, which office staff never have."
}, { scopes: ['write'], tier: 'extended', capability: 'editReports' }));

// Each handler returns the service result AS ITS `data`, rather than picking
// fields out of it. The service already shapes the payload — text/summary/
// rewritten/suggestions plus the `aiCallId` a content-review record cites — and
// a handler that re-listed those fields is exactly where the next field gets
// dropped on the way out.
/**
 * POST /api/ai/reviews
 *
 * Records that a person reviewed model-assisted text before publication (#61).
 * NOT "accept": a user clicking confirm does not absolve the platform, so the
 * verb here and in every label is `review`.
 */
const contentReviewRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/reviews',
    tags: ["ai"],
    summary: 'Record a human review of AI-assisted content',
    middleware: [requireRole('owner', 'manager', 'inspector'), requireCapability('editReports')] as const,
    request: {
        body: { content: { 'application/json': { schema: AiContentReviewSchema } } },
    },
    responses: {
        200: {
            content: { 'application/json': { schema: AiContentReviewResponseSchema } },
            description: 'The review is on file',
        },
    },
    operationId: "createAiContentReview",
    description: "Record that a named user reviewed the output of one AI call attached to one artifact. Idempotent on (person, artifact, call): a retry is a no-op, and a second REVIEWER is a second row rather than a duplicate. Requires the editReports capability; office staff never have it.",
}, { scopes: ['write'], tier: 'extended', capability: 'editReports' }));


/**
 * POST /api/ai/nameplate-read
 *
 * Transcribe equipment data plates from photos already stored on the
 * inspection. Bring-your-own-key only: the capability gate inside the AI
 * service refuses the managed source for this classification, so photos
 * only ever go to the provider the workspace chose and attested.
 * Nothing is written — the answer is a transcription the inspector
 * confirms field by field.
 */
const nameplateReadRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/nameplate-read',
    tags: ["ai"],
    summary: 'Read equipment nameplates from photos',
    middleware: [requireRole('owner', 'manager', 'inspector'), requireCapability('editReports')] as const,
    request: {
        body: { content: { 'application/json': { schema: NameplateReadSchema } } },
    },
    responses: {
        200: {
            content: { 'application/json': { schema: NameplateReadResponseSchema } },
            description: 'Plate transcriptions, or why none could be read',
        },
    },
    operationId: "createAiNameplateRead",
    description: "Transcribe equipment data plates from up to eight photos already stored on the named inspection (photo keys must sit in that inspection folder under the caller tenant; bytes are resolved server-side and never travel from the client). Runs only on the workspace's own attested AI key — the managed AI source is refused for photo transcription — and the call is provenance-recorded and metered and provenance-recorded independently as nameplate work. Returns one transcription per physical plate (brand, model, serial with uncertain characters, printed manufacture date, other printed ratings) for human confirmation; nothing is saved to the inspection. When no plate is readable, the model cannot accept photos, or the answer is unreadable, ok is false with a typed reason and a sentence to show instead of an error; vision_unsupported means degrade to manual entry. Fails when AI is not configured on the workspace key. Open to owners, managers and inspectors who can edit reports. Requires the editReports capability, which office staff never have."
}, { scopes: ['write'], tier: 'extended', capability: 'editReports' }));

const app = createApiRouter();
app.openapi(commentAssistRoute, async (c) => {
    const { text, context } = c.req.valid('json');
    const service = c.var.services.ai;

    const data = await service.generateProfessionalComment(text, context);
    return c.json({ success: true, data }, 200);
});
app.openapi(autoSummaryRoute, async (c) => {
    const { inspectionId } = c.req.valid('json');
    const tenantId = c.get('tenantId');
    const service = c.var.services.ai;
    // The summary is built from the inspection's own notes: one outside the caller's set is not found.
    await requireVisibleInspection(getDrizzle(c), await resolveInspectionScope(c), tenantId, inspectionId);

    const data = await service.generateInspectionSummary(tenantId, inspectionId);
    return c.json({ success: true, data }, 200);
});
app.openapi(commentEditRoute, async (c) => {
    await checkRateLimit(c, 'ai-comment-edit');
    const input = c.req.valid('json');
    // Strip undefined optional fields so service stays exactOptionalPropertyTypes-clean.
    const payload = {
        itemLabel:       input.itemLabel,
        sectionTitle:    input.sectionTitle,
        tab:             input.tab,
        originalComment: input.originalComment,
        instruction:     input.instruction,
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.location !== undefined ? { location: input.location } : {}),
    };
    const data = await c.var.services.ai.rewriteComment(payload);
    return c.json({ success: true, data }, 200);
});
app.openapi(suggestCommentRoute, async (c) => {
    const input = c.req.valid('json');
    // Same strip as rewriteComment above. `SuggestCommentPromptArgs` declares
    // rating/yearBuilt/sqft as ABSENT-able, and the prompt renderer tests them
    // for truthiness — so an omitted field and an explicitly-undefined one
    // produce the identical prompt. Build the argument without the keys the
    // caller did not send rather than widening the prompt contract.
    const params = {
        itemName:    input.itemName,
        sectionName: input.sectionName,
        ...(input.rating    !== undefined ? { rating:    input.rating }    : {}),
        ...(input.yearBuilt !== undefined ? { yearBuilt: input.yearBuilt } : {}),
        ...(input.sqft      !== undefined ? { sqft:      input.sqft }      : {}),
    };
    const data = await c.var.services.ai.suggestComment(params);
    return c.json({ success: true, data });
});
app.openapi(contentReviewRoute, async (c) => {
    const body = c.req.valid('json');
    // The reviewer is WHOEVER IS AUTHENTICATED, never a field in the body.
    // A client-supplied reviewer id would let one account file a review in
    // another person's name, and naming the person IS the claim this row
    // exists to make.
    const reviewedBy = (c.get('user') as { sub?: string } | undefined)?.sub;
    if (!reviewedBy) throw Errors.Unauthorized('A review must name the person who made it.');
    await recordContentReview({
        db: c.env.DB,
        tenantId: c.get('tenantId'),
        artifactType: body.artifactType,
        artifactId: body.artifactId,
        reviewedBy,
        aiCallId: body.aiCallId,
    });
    return c.json({ success: true, data: { reviewed: true as const } }, 200);
});


app.openapi(nameplateReadRoute, async (c) => {
    await checkRateLimit(c, 'ai-nameplate-read');
    const input = c.req.valid('json');
    const tenantId = c.get('tenantId');
    // The inspection must be visible to the caller before any photo byte
    // is read; the key-scope check in the resolver is the second lock.
    await requireVisibleInspection(
        getDrizzle(c), await resolveInspectionScope(c), tenantId, input.inspectionId,
    );
    const resolved = await resolveNameplatePhotos(
        c.env.PHOTOS, tenantId, input.inspectionId, input.photoKeys,
    );
    const readAt = new Date().toISOString();
    if (!resolved.ok) {
        return c.json({
            success: true as const,
            data: { ok: false, plates: [], error: resolved.error, reason: 'failed' as const, readAt, aiCallId: null },
        }, 200);
    }
    const result = await c.var.services.ai.readNameplates(resolved.photos);
    return c.json({
        success: true as const,
        data: result.ok
            ? { ok: true, plates: result.plates, error: null, reason: null, readAt, aiCallId: result.aiCallId }
            : { ok: false, plates: [], error: result.message, reason: result.reason, readAt, aiCallId: result.aiCallId },
    }, 200);
});

/** Registration order. Drives `AiApi`; a test pins it to what `app` really registered. */
export const aiRouteConfigs = [
    commentAssistRoute,
    autoSummaryRoute,
    commentEditRoute,
    suggestCommentRoute,
    contentReviewRoute,
    nameplateReadRoute,
] as const;

export type AiApi = ApiOf<typeof aiRouteConfigs>;

export default app;
