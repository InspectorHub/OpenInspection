/**
 * Sprint 2 S2-1 — Rating System validation.
 *
 * A rating system is a tenant-scoped library entry that defines the
 * ordered list of rating levels an inspector can apply to inspection items.
 * Templates pick exactly one rating system; inspections snapshot the levels
 * at creation time so editing the source system later never mutates an
 * existing inspection.
 */
import { z } from '@hono/zod-openapi';

/** The single severity vocabulary shared by rating levels AND comments (spec §4.F, §9 #1). */
const SeverityEnum = z.enum(['good', 'marginal', 'significant', 'minor']);
export type Severity = z.infer<typeof SeverityEnum>;

/** A single level inside a rating system. */
const RatingLevelInputSchema = z.object({
    id:            z.string().min(1).max(64).optional().describe('Level id. Leave out to have the server assign one.'),     // server-assigned UUID when missing
    abbreviation:  z.string().min(1).max(8).describe('Short code shown on the rating button, for example Sat or D.'),                 // 'Sat', 'I', 'D', 'NI'
    label:         z.string().min(1).max(40).describe('Full name of the rating level, for example Satisfactory.'),                // 'Satisfactory'
    color:         z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color must be a hex value like #aabbcc').describe('Level colour as a six digit hex value such as #aabbcc.'),
    severity:      SeverityEnum.describe('Severity this level stands for, shared with canned comments.'),
    isDefect:      z.boolean().optional().default(false).describe('Whether this level counts as a defect.'),
    pausesAdvance: z.boolean().optional().describe('When true the editor stays on the item and moves focus to its notes after this level is applied, instead of auto-advancing.'),
    hotkey:        z.string().regex(/^[0-9a-zA-Z]?$/).optional().describe('Single keyboard key that selects this level in the inspection editor; empty for none.'),
    order:         z.number().int().min(0).max(20).optional().describe('Display position of the level. Defaults to its position in the submitted list.'),
}).strict();
export type RatingLevelInput = z.infer<typeof RatingLevelInputSchema>;

/** Persisted level (id + order always present). */
const RatingLevelSchema = RatingLevelInputSchema.extend({
    id:    z.string().min(1).max(64).describe('Id of the rating level; always present once the system is saved (the server assigns one to levels submitted without it).'),
    order: z.number().int().min(0).max(20).describe('Display position of the level among its siblings, lowest first; always present once the system is saved.'),
});
export type RatingLevel = z.infer<typeof RatingLevelSchema>;

export const CreateRatingSystemSchema = z.object({
    name:        z.string().min(1).max(60).describe('Display name of the rating system.'),
    slug:        z.string().regex(/^[a-z0-9-]{2,40}$/, 'Slug must be lowercase alphanumeric + dashes, 2–40 chars').describe('Unique identifier within the company, lowercase letters, digits and dashes.'),
    description: z.string().max(200).optional().describe('Short explanation of when to use this rating system.'),
    isDefault:   z.boolean().optional().default(false).describe('Make this the company default; the flag is cleared on every other system.'),
    // Rating-model scheme v11.6, §8 — the owner explicitly confirmed the
    // current level order even though it deviates from good-to-bad. Lives on
    // the standard itself; the preset-copy path carries it into a template's
    // embedded ratingSystem. Cleared when the order is edited again.
    orderDeviationConfirmed: z.boolean().optional().describe('The owner explicitly confirmed the current level order even though it deviates from good-to-bad.'),
    levels:      z.array(RatingLevelInputSchema).min(2, 'A rating system needs at least 2 levels').max(9).describe('Ordered rating levels inspectors choose from. Updating replaces the whole list.'),
}).strict();
export type CreateRatingSystemInput = z.infer<typeof CreateRatingSystemSchema>;

// `.partial()` alone keeps `isDefault`'s `.default(false)`, which would clear the company default on every partial update.
export const UpdateRatingSystemSchema = CreateRatingSystemSchema.partial().extend({
    isDefault: CreateRatingSystemSchema.shape.isDefault.unwrap().describe('Make this the company default; the flag is cleared on every other system.'),
    // Rating-model scheme v11.6, §6 — library guardrail: saving a levels
    // rewrite while un-backfilled templates still resolve through this row
    // needs an explicit confirmation (the editor shows the dependent
    // templates first). Not a stored field; the service reads it only.
    confirmUnbackfilledDependents: z.boolean().optional().describe('Confirm saving this rating system even though un-backfilled templates still resolve through it. Required when such templates exist.'),
});
export type UpdateRatingSystemInput = z.infer<typeof UpdateRatingSystemSchema>;

export const CloneRatingSystemSchema = z.object({
    name: z.string().min(1).max(60).describe('Name of the new copy.'),
    slug: z.string().regex(/^[a-z0-9-]{2,40}$/).optional().describe('Slug of the new copy. Generated from the source slug when left out.'),
}).strict();

/** Output shape returned by the API. */
const RatingSystemResponseSchema = z.object({
    id:          z.string(),
    name:        z.string(),
    slug:        z.string(),
    description: z.string().nullable(),
    isDefault:   z.boolean(),
    isSeed:      z.boolean(),
    orderDeviationConfirmed: z.boolean(),
    levels:      z.array(RatingLevelSchema),
    createdAt:   z.number(),
    updatedAt:   z.number(),
});

export const RatingSystemListResponseSchema = z.object({
    success: z.literal(true),
    data:    z.array(RatingSystemResponseSchema),
});

export const RatingSystemSingleResponseSchema = z.object({
    success: z.literal(true),
    data:    RatingSystemResponseSchema,
});

/** Rating-model scheme v11.6, §6 — the library guardrail's dependent list. */
export const RatingSystemDependentsResponseSchema = z.object({
    success: z.literal(true),
    data: z.object({
        system: RatingSystemResponseSchema,
        dependents: z.array(z.object({
            id:   z.string().describe('Template id.'),
            name: z.string().describe('Template name.'),
            via:  z.enum(['bound', 'default']).describe('How the template resolves through this row: bound by ratingSystemId, or via the tenant default.'),
        })),
    }),
});

/** Rating-model scheme v11.6, §6/§9 — one-click backfill of listed templates. */
export const RatingSystemBackfillRequestSchema = z.object({
    templateIds: z.array(z.string().min(1)).min(1, 'At least one template is required').max(50).describe('Templates to backfill.'),
}).strict();

export const RatingSystemBackfillResponseSchema = z.object({
    success: z.literal(true),
    data: z.object({
        results: z.array(z.object({
            templateId:     z.string(),
            name:           z.string(),
            changed:        z.boolean().describe('True when the template was rewritten (markers added, standard embedded, or flag corrected).'),
            custom:         z.number().int().describe('Items newly marked custom by this backfill.'),
            guessed:        z.number().int().describe('Guessed defect words awaiting per-word review.'),
            orderDeviating: z.number().int().describe('Newly marked items whose word order deviates from good-to-bad.'),
            pendingConfirm: z.boolean().describe('True while unreviewed guessed words or unhandled order deviations remain.'),
        })),
    }),
});

/** Rating-model scheme v11.6, §5 — bulk apply, dry-run first. */
export const RatingSystemApplyRequestSchema = z.object({
    templateIds: z.array(z.string().min(1)).min(1, 'At least one template is required').max(50).describe('Target templates.'),
    dryRun:      z.boolean().optional().describe('When true, compute the trial counts without writing anything.'),
}).strict();

export const RatingSystemApplyResponseSchema = z.object({
    success: z.literal(true),
    data: z.object({
        dryRun:  z.boolean(),
        results: z.array(z.object({
            templateId:     z.string(),
            name:           z.string(),
            follow:         z.number().int().describe('Rich items that will follow the new standard and be recomputed.'),
            custom:         z.number().int().describe('Items that keep their custom words.'),
            orderDeviating: z.number().int().describe('Custom items whose word order deviates from good-to-bad (against the OLD standard).'),
            guessed:        z.number().int().describe('Guessed defect words awaiting per-word review.'),
            applied:        z.boolean().describe('True when the new standard was written; false on a dry run.'),
        })),
    }),
});
