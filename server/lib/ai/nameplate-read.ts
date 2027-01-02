/**
 * Nameplate reading: photos in, structured plate transcriptions out.
 *
 * Bring-your-own-key only. The capability gate refuses the managed
 * source for `nameplate_transcription`, and this service checks it
 * before building any request, so a property photo can only ever go to
 * the provider the workspace itself chose and attested. Nothing here
 * writes inspection data — the answer is a transcription the inspector
 * confirms field by field in the sheet.
 *
 * The shapes mirror `packages/field-ui/src/shared/nameplate.ts`
 * structurally; the server does not import the field package, and the
 * host resource that carries this answer validates it on the way in.
 */
import { checkAiCapability, type AiCredentialPicture } from './capability-policy';
import { AiVisionUnsupportedError } from './configuration-gap';
import type { AiImage, AiProvider, AiRequest } from './provider';
import type { VersionedPrompt } from './prompts';

export type NameplateConfidence = 'high' | 'medium' | 'low';

export interface NameplateUncertainCharacter {
    index: number;
    read: string;
    alternatives: string[];
}

export interface NameplateFieldReading {
    value: string;
    confidence: NameplateConfidence;
    uncertain?: NameplateUncertainCharacter[];
}

export type NameplateFieldKey =
    | 'brand' | 'model' | 'serial' | 'equipmentType' | 'fuel'
    | 'capacity' | 'voltage' | 'refrigerant' | 'fdNumber';

export interface PlateReading {
    plateId: string;
    photoIds: string[];
    fields: Partial<Record<NameplateFieldKey, NameplateFieldReading>>;
    extra: Array<{ label: string; value: string; confidence: NameplateConfidence }>;
    printedDate?: { year: number; month?: number; raw: string; confidence: NameplateConfidence };
}

export interface NameplatePhotoInput {
    photoId: string;
    image: AiImage;
}

export const NAMEPLATE_READ_PROMPT: VersionedPrompt<{ photoIds: readonly string[] }> = {
    version: 'nameplate-read.v1',
    classification: 'nameplate_transcription',
    render: ({ photoIds }) => [
        'Read the equipment data plate(s) in the attached photo(s) and transcribe them.',
        `The photos are numbered 1 to ${photoIds.length} in the order attached.`,
        '',
        'Rules:',
        '- Transcribe only what is printed. Never infer a manufacture date from a serial number, never judge condition, never guess a character you cannot see.',
        '- Copy model and serial character for character, including leading zeros. For any character you are unsure of, keep your best reading in the value and list it under "uncertain" with its index and the other characters it could be (for example 0/O, 1/I, 8/B, 5/S).',
        '- One entry per physical plate. The same plate in two photos is one entry listing both photo numbers. Two different units are two entries; never merge fields across plates.',
        '- If a manufacture date is printed on the plate, report it as printedDate with the raw printed text. Do not derive it from the serial.',
        '- Ratings with no named field below (BTU, amps, phase, pressure, ...) go in "extra" with the printed label.',
        '- Confidence per field: "high" clearly legible, "medium" legible with effort, "low" partly obscured or worn.',
        '- If no data plate is readable in any photo, answer {"plates":[]}.',
        '',
        'Answer with JSON only, no markdown fence, in exactly this shape:',
        '{"plates":[{"photoNumbers":[1],"fields":{',
        '"brand":{"value":"...","confidence":"high"},',
        '"model":{"value":"...","confidence":"high","uncertain":[{"index":3,"read":"8","alternatives":["B"]}]},',
        '"serial":{"value":"...","confidence":"medium"},',
        '"equipmentType":{"value":"Water heater","confidence":"high"},',
        '"fuel":{"value":"Natural gas","confidence":"high"},',
        '"capacity":{"value":"40 gal","confidence":"medium"},',
        '"voltage":{"value":"240","confidence":"high"},',
        '"refrigerant":{"value":"R-410A","confidence":"high"},',
        '"fdNumber":{"value":"...","confidence":"medium"}},',
        '"extra":[{"label":"BTU","value":"40000","confidence":"medium"}],',
        '"printedDate":{"year":2015,"month":3,"raw":"MFG 03/2015","confidence":"high"}}]}',
        'Omit fields that are not printed or not legible. Omit "uncertain" when every character is clear. Omit "printedDate" when no date is printed.',
    ].join('\n'),
};

export function buildNameplateReadRequest(photos: readonly NameplatePhotoInput[]): AiRequest {
    return {
        prompt: NAMEPLATE_READ_PROMPT.render({ photoIds: photos.map((p) => p.photoId) }),
        images: photos.map((p) => p.image),
        temperature: 0,
        maxOutputTokens: 2048,
    };
}

const FIELD_KEYS: NameplateFieldKey[] = [
    'brand', 'model', 'serial', 'equipmentType', 'fuel',
    'capacity', 'voltage', 'refrigerant', 'fdNumber',
];

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function confidence(value: unknown): NameplateConfidence {
    return value === 'high' || value === 'low' ? value : 'medium';
}

function parseField(value: unknown): NameplateFieldReading | undefined {
    if (!isRecord(value) || typeof value.value !== 'string' || !value.value.trim()) return undefined;
    const text = value.value.trim();
    const uncertain: NameplateUncertainCharacter[] = [];
    if (Array.isArray(value.uncertain)) {
        for (const raw of value.uncertain) {
            if (!isRecord(raw)) continue;
            const index = typeof raw.index === 'number' ? Math.trunc(raw.index) : -1;
            if (index < 0 || index >= text.length) continue;
            const alternatives = Array.isArray(raw.alternatives)
                ? raw.alternatives.filter((a): a is string => typeof a === 'string' && a.length === 1)
                : [];
            if (alternatives.length === 0) continue;
            uncertain.push({
                index,
                read: typeof raw.read === 'string' && raw.read.length === 1 ? raw.read : text[index],
                alternatives,
            });
        }
    }
    return {
        value: text,
        confidence: confidence(value.confidence),
        ...(uncertain.length > 0 ? { uncertain } : {}),
    };
}

/**
 * Parse the model's JSON into plate readings. Tolerant of a markdown
 * fence and of missing optional fields; strict about the parts the
 * sheet relies on (a plate with no fields at all is dropped, photo
 * numbers outside the sent set are dropped, uncertain indexes must
 * address the value). An answer that is not JSON at all is an error,
 * not an empty read — "couldn't read" and "no plate" are different
 * answers and the inspector is told which one happened.
 */
export function parseNameplateReadResponse(
    text: string,
    photoIds: readonly string[],
): PlateReading[] {
    const unfenced = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    let parsed: unknown;
    try {
        parsed = JSON.parse(unfenced);
    } catch {
        throw new Error('The AI provider returned an unreadable nameplate result.');
    }
    if (!isRecord(parsed) || !Array.isArray(parsed.plates)) {
        throw new Error('The AI provider returned an unreadable nameplate result.');
    }
    const plates: PlateReading[] = [];
    for (const raw of parsed.plates) {
        if (!isRecord(raw)) continue;
        const fields: PlateReading['fields'] = {};
        if (isRecord(raw.fields)) {
            for (const key of FIELD_KEYS) {
                const field = parseField(raw.fields[key]);
                if (field) fields[key] = field;
            }
        }
        const extra: PlateReading['extra'] = [];
        if (Array.isArray(raw.extra)) {
            for (const row of raw.extra) {
                if (isRecord(row) && typeof row.label === 'string' && typeof row.value === 'string'
                    && row.label.trim() && row.value.trim()) {
                    extra.push({
                        label: row.label.trim(),
                        value: row.value.trim(),
                        confidence: confidence(row.confidence),
                    });
                }
            }
        }
        if (Object.keys(fields).length === 0 && extra.length === 0) continue;
        const photoNumbers = Array.isArray(raw.photoNumbers)
            ? raw.photoNumbers.filter((n): n is number => typeof n === 'number')
            : [];
        const platePhotoIds = [...new Set(
            photoNumbers
                .map((n) => photoIds[Math.trunc(n) - 1])
                .filter((id): id is string => Boolean(id)),
        )];
        let printedDate: PlateReading['printedDate'];
        if (isRecord(raw.printedDate)
            && typeof raw.printedDate.year === 'number'
            && raw.printedDate.year >= 1900 && raw.printedDate.year <= 2100) {
            const month = typeof raw.printedDate.month === 'number'
                && raw.printedDate.month >= 1 && raw.printedDate.month <= 12
                ? Math.trunc(raw.printedDate.month)
                : undefined;
            printedDate = {
                year: Math.trunc(raw.printedDate.year),
                ...(month ? { month } : {}),
                raw: typeof raw.printedDate.raw === 'string' && raw.printedDate.raw.trim()
                    ? raw.printedDate.raw.trim()
                    : String(Math.trunc(raw.printedDate.year)),
                confidence: confidence(raw.printedDate.confidence),
            };
        }
        plates.push({
            // Stable within the read: identity across reads is the
            // merge rule (serial, else brand+model), not this id.
            plateId: `plate-${plates.length + 1}`,
            photoIds: platePhotoIds.length > 0 ? platePhotoIds : [...photoIds],
            fields,
            extra,
            ...(printedDate ? { printedDate } : {}),
        });
    }
    return plates;
}

export type NameplateReadResult =
    | { ok: true; plates: PlateReading[]; promptVersion: string }
    | { ok: false; reason: 'not_offered' | 'vision_unsupported' | 'no_plate' | 'failed'; message: string };

/**
 * Run one nameplate read on the resolved provider. The capability gate
 * runs first and is the managed-AI refusal: on a platform key this
 * returns `not_offered` without building a request, so no photo is
 * ever assembled for a backend the workspace did not choose.
 */
export async function readNameplates(input: {
    provider: AiProvider;
    credentials: AiCredentialPicture;
    photos: readonly NameplatePhotoInput[];
}): Promise<NameplateReadResult> {
    const decision = checkAiCapability(NAMEPLATE_READ_PROMPT.classification, input.credentials);
    if (!decision.allowed) {
        return { ok: false, reason: 'not_offered', message: decision.message };
    }
    if (input.photos.length === 0) {
        return { ok: false, reason: 'no_plate', message: 'No photo was selected to read.' };
    }
    let text: string;
    try {
        const response = await input.provider.complete(buildNameplateReadRequest(input.photos));
        text = response.text;
    } catch (err) {
        if (err instanceof AiVisionUnsupportedError) {
            return {
                ok: false,
                reason: 'vision_unsupported',
                message: 'That model does not accept photos. Choose a vision-capable model in Settings → Advanced → AI.',
            };
        }
        throw err;
    }
    const plates = parseNameplateReadResponse(text, input.photos.map((p) => p.photoId));
    if (plates.length === 0) {
        return {
            ok: false,
            reason: 'no_plate',
            message: "Couldn't read a data plate. Try a closer, clearer photo of the plate.",
        };
    }
    return { ok: true, plates, promptVersion: NAMEPLATE_READ_PROMPT.version };
}
