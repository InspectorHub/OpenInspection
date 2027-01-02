/**
 * The nameplate-reading feature body, split from `AIService` for the
 * size ratchet. It runs through the service's `callGemini` chokepoint
 * (capability gate, provenance, metering) exactly like every other AI
 * feature; the service passes that bound method in, so there is still
 * one funnel and no second provider construction.
 */
import { AiVisionUnsupportedError } from './configuration-gap';
import type { AiImage, AiProvider } from './provider';
import type { VersionedPrompt } from './prompts';
import type { AiUsageKind } from '../usage/period';
import {
    NAMEPLATE_READ_PROMPT, parseNameplateReadResponse,
    type NameplatePhotoInput, type NameplateReadResult,
} from './nameplate-read';

/** The service's completion funnel, as this feature needs it. */
export type NameplateCaller = <A>(
    prompt: VersionedPrompt<A>,
    args: A,
    kind: AiUsageKind,
    request?: {
        images?: readonly AiImage[];
        temperature?: number;
        maxOutputTokens?: number;
        provider?: AiProvider;
    },
) => Promise<{ text: string; aiCallId: string }>;

/**
 * Read equipment nameplates from photos, on the workspace's own key.
 *
 * Runs through `callGemini` like every other AI feature, so the
 * capability gate (which refuses the managed source for
 * `nameplate_transcription`), provenance and metering are the same
 * ones — a photo can only go to the provider the workspace chose and
 * attested, and the call is recorded before it leaves. Gate,
 * configuration and allowance refusals throw, as elsewhere; read
 * outcomes (no plate, model without vision, unreadable answer) return
 * as sentences for the confirmation sheet. Nothing is written.
 */
export async function readNameplatesWith(
callGemini: NameplateCaller,
visionProvider: AiProvider | undefined,
photos: readonly NameplatePhotoInput[],
): Promise<NameplateReadResult> {
    if (photos.length === 0) {
        return {
            ok: false, reason: 'no_plate', aiCallId: null,
            message: 'No photo was selected to read.',
        };
    }
    let text: string;
    let aiCallId: string;
    try {
        ({ text, aiCallId } = await callGemini(
            NAMEPLATE_READ_PROMPT,
            { photoIds: photos.map((p) => p.photoId) },
            'nameplate',
            {
                ...(visionProvider ? { provider: visionProvider } : {}),
                images: photos.map((p) => p.image),
                temperature: 0,
                maxOutputTokens: 2048,
            },
        ));
    } catch (err) {
        if (err instanceof AiVisionUnsupportedError) {
            return {
                ok: false, reason: 'vision_unsupported', aiCallId: null,
                message: 'That model does not accept photos. Fill in the equipment fields manually, or set a vision model that accepts photos in Settings → Advanced → AI.',
            };
        }
        throw err;
    }
    let plates;
    try {
        plates = parseNameplateReadResponse(text, photos.map((p) => p.photoId));
    } catch {
        return {
            ok: false, reason: 'failed', aiCallId,
            message: 'The AI provider returned an unreadable nameplate result.',
        };
    }
    if (plates.length === 0) {
        return {
            ok: false, reason: 'no_plate', aiCallId,
            message: "Couldn't read a data plate. Try a closer, clearer photo of the plate.",
        };
    }
    return { ok: true, plates, promptVersion: NAMEPLATE_READ_PROMPT.version, aiCallId };
}

