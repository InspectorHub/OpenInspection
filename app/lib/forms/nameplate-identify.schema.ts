/**
 * Nameplate identify wire schemas for the BFF resource route.
 *
 * Plain zod, mirrored like `auth.schema.ts`: the app never imports the
 * server's OpenAPI schemas (they carry server-only metadata), so the
 * request/response shapes the browser hop validates live here, beside
 * the other app-side schemas, instead of inline in the route.
 */
import { z } from "zod";

export const NameplateIdentifyRequestSchema = z.object({
    inspectionId: z.string().trim().min(1).max(128),
    itemId: z.string().trim().min(1).max(128),
    photoKeys: z.array(z.string().trim().min(1).max(512)).min(1).max(8),
    mode: z.enum(["batch", "single"]),
}).refine((body) => body.mode !== "single" || body.photoKeys.length === 1);

const ConfidenceSchema = z.enum(["high", "medium", "low"]);
const FieldReadingSchema = z.object({
    value: z.string(),
    confidence: ConfidenceSchema,
    uncertain: z.array(z.object({
        index: z.number().int().min(0),
        read: z.string().length(1),
        alternatives: z.array(z.string().length(1)),
    })).optional(),
});
const PlateSchema = z.object({
    plateId: z.string(),
    photoIds: z.array(z.string()),
    fields: z.object({
        brand: FieldReadingSchema.optional(),
        model: FieldReadingSchema.optional(),
        serial: FieldReadingSchema.optional(),
        equipmentType: FieldReadingSchema.optional(),
        fuel: FieldReadingSchema.optional(),
        capacity: FieldReadingSchema.optional(),
        voltage: FieldReadingSchema.optional(),
        refrigerant: FieldReadingSchema.optional(),
        fdNumber: FieldReadingSchema.optional(),
    }),
    extra: z.array(z.object({
        label: z.string(),
        value: z.string(),
        confidence: ConfidenceSchema,
    })),
    printedDate: z.object({
        year: z.number().int(),
        month: z.number().int().min(1).max(12).optional(),
        raw: z.string(),
        confidence: ConfidenceSchema,
    }).optional(),
});
export const NameplateIdentifyResponseSchema = z.object({
    data: z.object({
        ok: z.boolean(),
        plates: z.array(PlateSchema).optional(),
        error: z.string().nullable().optional(),
        reason: z.enum(["vision_unsupported", "no_plate", "failed"])
            .nullable().optional(),
        readAt: z.string().optional(),
    }),
});

