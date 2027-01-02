import { z } from '@hono/zod-openapi';
import { createApiResponseSchema } from './shared.schema';

/**
 * Input for the comment assistance request.
 */
export const CommentAssistSchema = z.object({
    text: z.string().min(1, 'Text is required').openapi({ example: 'Roof is bad' }).describe('Rough inspector note to rewrite.'),
    context: z.string().optional().openapi({ example: 'Roof inspection' }).describe('Optional description of what is being inspected, to guide the rewrite.'),
}).openapi('CommentAssistRequest');

/**
 * Input for the automatic summary request.
 */
export const AutoSummarySchema = z.object({
    inspectionId: z.string().trim().min(1).openapi({ example: '550e8400-e29b-41d4-a716-446655440000' }).describe('Id of the inspection to summarise.'),
}).openapi('AutoSummaryRequest');

/**
 * WHY EVERY AI RESPONSE BELOW CARRIES `aiCallId`.
 *
 * It is the `ai_call_provenance.id` of the call that produced the text, and the
 * only thing an `ai_content_reviews` row can cite. Until the chokepoint returned
 * it, the ledger recorded every call and no response could say which row was
 * its own — so a review of this output had nothing to point at, and the AI call
 * and its acceptance stayed two events with nothing linking them.
 *
 * ⚠️ IT IS NOT `model` AND `promptVersion`, AND THAT IS THE DESIGN. Both are
 * already on the provenance row. Shipping them here would put deployment
 * configuration in a client payload and create a second pair of values that has
 * to agree with the first; they are read through this id instead.
 *
 * NULLABLE WHERE A NON-AI ARM EXISTS, required where none does. Three arms
 * return prose no model wrote — the standalone dev mocks, the "no defects
 * observed" literal, and the empty suggestion list a runtime failure degrades to
 * — and an id on any of those would be evidence of a review of model output
 * that was never generated. `null` means "there is nothing here to review". The
 * comment-assist path has no such arm, so its id is always a real row.
 */

/**
 * Response for the comment assistance.
 */
export const CommentAssistResponseSchema = createApiResponseSchema(z.object({
    text: z.string().openapi({ example: 'The roof covering shows signs of significant wear and deterioration.' }).describe('The rewritten, report-ready comment.'),
    aiCallId: z.string().openapi({ example: '550e8400-e29b-41d4-a716-446655440000' }).describe('The ai_call_provenance row id for this call — what a content-review record cites.'),
})).openapi('CommentAssistResponse');

/**
 * Response for the automatic summary.
 */
export const AutoSummaryResponseSchema = createApiResponseSchema(z.object({
    summary: z.string().openapi({ example: 'The inspection revealed critical defects in the roofing and plumbing systems.' }).describe('The generated summary of the inspection.'),
    aiCallId: z.string().nullable().openapi({ example: '550e8400-e29b-41d4-a716-446655440000' }).describe('The ai_call_provenance row id, or null when the summary is the system "no defects observed" literal rather than model output.'),
})).openapi('AutoSummaryResponse');

/**
 * Input for the AI comment suggestion request.
 *
 * NO PROPERTY ADDRESS, AND NOT BY OMISSION. The schema used to accept
 * `propertyAddress`; the prompt never referenced it, so the address was
 * validated and then dropped — a good outcome that rested entirely on a comment
 * in `lib/ai/prompts.ts` saying the prompt "names what it uses". One rewording
 * of that prompt would have started sending client addresses to a third-party
 * model with no change here, no change at the route, and nothing for a reviewer
 * to catch. The field is deleted rather than guarded: what does not exist
 * cannot be interpolated by accident. This object is the complete list of facts
 * the suggestion feature may send to a provider — adding an identifier of the
 * property or the client to it is a privacy decision, not a prompt tweak.
 * Guarded by `tests/unit/ai/prompt-address-boundary.spec.ts`.
 */
export const SuggestCommentSchema = z.object({
    itemName:        z.string().min(1).max(200).openapi({ example: 'Roof Covering' }).describe('Name of the inspection item to suggest comments for, such as Roof Covering'),
    sectionName:     z.string().min(1).max(200).openapi({ example: 'Roof' }).describe('Name of the report section the item sits in, such as Roof'),
    rating:          z.string().optional().openapi({ example: 'Defect' }).describe('Rating already given to the item, as free text (for example Defect), so the suggestions match it. Omit when the item is not yet rated'),
    yearBuilt:       z.number().int().nullable().optional().describe('Year the property was built, as a four-digit year, to tailor the suggestions to its age; null or omitted when unknown'),
    sqft:            z.number().int().nullable().optional().describe('Property size in square feet, as a whole number; null or omitted when unknown'),
}).openapi('SuggestCommentRequest');

/**
 * Response for the AI comment suggestion.
 *
 * `data` is an OBJECT and used to be the bare array. An array cannot carry the
 * provenance id, and the id is what a review of an accepted suggestion cites —
 * so the wrapper is the change, not an extra field on an existing one. Nothing
 * in `app/` consumes this endpoint (the AI routes are reached only by MCP/API
 * clients and the E2E suite today), so there is no client to migrate.
 */
export const SuggestCommentResponseSchema = createApiResponseSchema(z.object({
    suggestions: z.array(z.string()).openapi({ example: ['Comment 1.', 'Comment 2.', 'Comment 3.'] }).describe('The suggested comments, in the order the model returned them.'),
    aiCallId: z.string().nullable().openapi({ example: '550e8400-e29b-41d4-a716-446655440000' }).describe('The ai_call_provenance row id, or null when the suggestions are dev mocks or the list is empty because nothing usable came back.'),
})).openapi('SuggestCommentResponse');

/**
 * Spec 5B P2B — Input for the AI comment-rewrite request.
 *
 * Used by the inspection editor's per-canned-comment "Rewrite" button. The
 * inspector picks a row, supplies an instruction (e.g. "make it more
 * specific to NW corner damage"), and the server asks Gemini to revise the
 * comment in-place.
 */
export const CommentEditSchema = z.object({
    itemLabel:       z.string().min(1).max(200).openapi({ example: 'Roof Covering' }).describe('Label of the inspection item the comment belongs to, 1-200 characters'),
    sectionTitle:    z.string().min(1).max(200).openapi({ example: 'Roof' }).describe('Title of the report section the item sits in, 1-200 characters'),
    tab:             z.enum(['information', 'limitations', 'defects']).openapi({ example: 'defects' }).describe('Which comment tab the text belongs to: information, limitations or defects'),
    originalComment: z.string().min(1).max(4000).openapi({ example: 'Cracking observed across the field of the roof.' }).describe('The existing comment text to rewrite, 1-4000 characters'),
    instruction:     z.string().min(1).max(500).openapi({ example: 'Make it more specific to the NW corner damage.' }).describe('Free-form instruction for the rewrite, 1-500 characters, for example shorten it'),
    category:        z.enum(['safety', 'recommendation', 'maintenance']).optional().openapi({ example: 'safety' }).describe('Finding category, if known: safety, recommendation or maintenance'),
    location:        z.string().max(200).optional().openapi({ example: 'Northwest corner' }).describe('Where on the property the finding is, up to 200 characters, for example Northwest corner'),
}).openapi('CommentEditRequest');

export const CommentEditResponseSchema = createApiResponseSchema(z.object({
    rewritten: z.string().openapi({ example: 'Major cracking observed at the NW corner of the roof field; recommend evaluation by a licensed roofer.' }),
    aiCallId: z.string().nullable().openapi({ example: '550e8400-e29b-41d4-a716-446655440000' }).describe('The ai_call_provenance row id, or null when the rewrite is a standalone dev mock rather than model output.'),
})).openapi('CommentEditResponse');

/**
 * Transient (NOT stored as sent) confirmation that rides along with a save of
 * the workspace's OWN AI provider key on `PUT/POST /api/admin/secrets`.
 *
 * Every field is REQUIRED and has NO default: a missing statement must read as
 * "not confirmed", and a `.default(false)` would make that indistinguishable
 * from a caller who deliberately said no. The save is refused unless all three
 * are true; the route then turns them into the provider / mode / owner /
 * terms-version / timestamp / policy-version record on `tenant_configs`. The
 * statements and both version constants live in `server/lib/ai/byo-attestation.ts`.
 */
export const AiKeyAttestationSchema = z.object({
    reviewedProviderTerms: z.boolean().openapi({ example: true })
        .describe('The workspace has reviewed its AI provider terms.'),
    tierPermitsIntendedUse: z.boolean().openapi({ example: true })
        .describe('The service tier on their provider account permits their intended use.'),
    understandsProviderProcessing: z.boolean().openapi({ example: true })
        .describe('They understand inspection content is processed by that provider.'),
}).openapi('AiKeyAttestation');

/**
 * Input for recording that a person reviewed model-assisted text (#61).
 *
 * `aiCallId` is REQUIRED and there is no "unknown" arm. A review that cannot
 * name the call it reviewed is not evidence of anything — it would assert that
 * someone looked at something, with no way to establish what. The four AI
 * responses carry the id precisely so this field can be filled; where they
 * return null they returned no model output, and there is nothing to review.
 */
export const AiContentReviewSchema = z.object({
    artifactType: z.enum(['inspection_result', 'report']).openapi({ example: 'inspection_result' })
        .describe("Which table holds the row that received the text: 'inspection_result' for per-item prose (inspection_results.data), 'report' for the inspector's report-level narrative (reports.inspector_narrative)."),
    artifactId: z.string().trim().min(1).openapi({ example: '550e8400-e29b-41d4-a716-446655440000' })
        .describe('Primary key of the row that received the text.'),
    aiCallId: z.string().trim().min(1).openapi({ example: '550e8400-e29b-41d4-a716-446655440000' })
        .describe('The ai_call_provenance row id this review is about.'),
}).openapi('AiContentReviewRequest');

/**
 * Response for a recorded review.
 *
 * Deliberately says nothing about whether a row was INSERTED. The write is
 * idempotent on (person, artifact, call), so a retry is a no-op — and a caller
 * that could tell an insert from a no-op would eventually branch on it, which
 * is exactly the distinction the idempotency is there to erase.
 */
export const AiContentReviewResponseSchema = createApiResponseSchema(z.object({
    reviewed: z.literal(true).openapi({ example: true })
        .describe('The review is on file. True for both a fresh record and a retry.'),
})).openapi('AiContentReviewResponse');

/**
 * Input for the nameplate read. Photos are named by their stored key, never
 * by bytes: the server resolves keys inside the caller's tenant +
 * inspection folder, so a client cannot point the read at another
 * workspace's photo. `itemId` is context for the caller, not a write
 * target — nothing is saved; the transcription returns for confirmation.
 */
export const NameplateReadSchema = z.object({
    inspectionId: z.string().trim().min(1).max(128)
        .describe('Inspection the photos belong to. The photos must sit in this inspection folder under the caller tenant.'),
    itemId: z.string().trim().min(1).max(128)
        .describe('Checklist item the plate belongs to. Context only; nothing is written to it.'),
    photoKeys: z.array(z.string().trim().min(1).max(512)).min(1).max(8)
        .describe('Stored photo keys to read, in order. At most eight, matching the editor selection cap.'),
    mode: z.enum(['batch', 'single'])
        .describe('batch reads the selected photos together; single reads exactly one.'),
}).refine((body) => body.mode !== 'single' || body.photoKeys.length === 1, {
    message: 'single mode reads exactly one photo',
    path: ['photoKeys'],
}).openapi('NameplateReadRequest');

const NameplateFieldReadingSchema = z.object({
    value: z.string().describe('The field as printed on the plate, character for character.'),
    confidence: z.enum(['high', 'medium', 'low']).describe('How legible the field was.'),
    uncertain: z.array(z.object({
        index: z.number().int().describe('Character index in value the uncertainty is about.'),
        read: z.string().describe('The character as read.'),
        alternatives: z.array(z.string()).describe('Other characters it could be, e.g. O for 0.'),
    })).optional().describe('Characters the model was unsure of, with alternatives.'),
}).openapi('NameplateFieldReading');

/**
 * Response for the nameplate read: transcriptions for the confirmation
 * sheet, or the sentence explaining why no plate could be read. A refusal
 * to run at all (managed credentials, AI not configured, allowance spent)
 * is an error response, not this shape — those are configuration answers,
 * not read outcomes.
 */
export const NameplateReadResponseSchema = createApiResponseSchema(z.object({
    ok: z.boolean().describe('True when at least one plate was transcribed.'),
    plates: z.array(z.object({
        plateId: z.string().describe('Id of this plate within the read.'),
        photoIds: z.array(z.string()).describe('Photo keys this plate was read from.'),
        fields: z.partialRecord(
            z.enum(['brand', 'model', 'serial', 'equipmentType', 'fuel', 'capacity', 'voltage', 'refrigerant', 'fdNumber']),
            NameplateFieldReadingSchema,
        )
            .describe('Transcribed fields by name: brand, model, serial, equipmentType, fuel, capacity, voltage, refrigerant, fdNumber.'),
        extra: z.array(z.object({
            label: z.string().describe('Printed label of a rating with no named field.'),
            value: z.string().describe('Its printed value.'),
            confidence: z.enum(['high', 'medium', 'low']).describe('How legible it was.'),
        })).describe('Ratings with no named field, as printed.'),
        printedDate: z.object({
            year: z.number().int().describe('Manufacture year as printed.'),
            month: z.number().int().optional().describe('Manufacture month as printed, when stated.'),
            raw: z.string().describe('The date text as printed.'),
            confidence: z.enum(['high', 'medium', 'low']).describe('How legible it was.'),
        }).optional().describe('Manufacture date printed on the plate; never derived from the serial.'),
    })).describe('One entry per physical plate; empty when none could be read.'),
    error: z.string().nullable()
        .describe('Why no plate could be read, as a sentence to show; null on success.'),
    reason: z.enum(['vision_unsupported', 'no_plate', 'failed']).nullable()
        .describe('Typed failure reason so clients can degrade explicitly (vision_unsupported means manual entry); null on success.'),
    readAt: z.string().describe('ISO timestamp of the read.'),
    aiCallId: z.string().nullable()
        .describe('The ai_call_provenance row id for the call, or null when no model call produced plates.'),
})).openapi('NameplateReadResponse');
