/**
 * AiProvider — the single contract every AI backend adapter satisfies.
 *
 * Modelled on `server/lib/email/provider.ts`. The interface is intentionally
 * minimal and, most importantly, carries NO backend-specific concept: no
 * "candidates", no "parts", no model-family naming, no vendor-shaped request
 * envelope. That neutrality is the entire reason the interface exists — the
 * moment one vendor's payload shape leaks into it, adding a second backend
 * means rewriting every caller instead of adding one file under `providers/`.
 *
 * Note what is NOT here: credentials. A provider is constructed with the creds
 * it needs; WHERE those creds came from (the tenant's own key, or a platform
 * key) is a separate decision owned by `resolve-provider.ts`. Managed access is
 * a credential SOURCE, not a second implementation.
 */

/** One image attached to a request, as raw base64 (no data-URI prefix).
 *  Backend-neutral: each adapter wraps it in its own wire shape. Callers
 *  must only attach images on a credential source whose posture allows
 *  photo processing (nameplate reading is bring-your-own-key only). */
export interface AiImage {
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
    /** Base64-encoded bytes, without a `data:` prefix. */
    base64: string;
}

/** A single completion request. Sampling knobs are the ones every mainstream
 *  text backend exposes; anything vendor-specific belongs in the adapter. */
export interface AiRequest {
    /** The full prompt text. Prompt construction stays with the caller. */
    prompt: string;
    /** Optional photos for vision-capable models, in prompt order. */
    images?: readonly AiImage[];
    temperature?: number;
    topP?: number;
    topK?: number;
    maxOutputTokens?: number;
}

/** A completion result. Trimmed text only — callers that need structure parse
 *  it themselves, exactly as they did against the raw HTTP response. */
export interface AiResponse {
    text: string;
}

export interface AiProvider {
    /** Stable adapter id for logs and metering tags (e.g. `gemini`). */
    readonly id: string;

    /** The model id this instance sends, as it will appear on the wire. Empty
     *  means none is configured. Read off the instance for the same reason as
     *  `id`: the record of a call names what ran, not what was configured. */
    readonly model: string;

    /**
     * Where this adapter sends, normalised for recording — scheme, host, port
     * and path, with credentials, query and fragment structurally absent
     * (`normaliseEndpoint`).
     *
     * OBSERVED, like `id`: it names where THIS instance actually points, not
     * what configuration said. `ai_call_provenance` exists to make a divergence
     * between the two visible, so a value read back out of configuration would
     * defeat the column that stores it.
     *
     * Backend-neutral by construction — every transport has a destination, and
     * a test transport names itself exactly as it does for `id`.
     */
    readonly endpoint: string;

    /**
     * Produce a completion. Implementations throw on transport/credential
     * failure — unlike EmailProvider.sendEmail, there is no result-shape
     * error channel here, because every existing AI call site already treats
     * a throw as the failure path and none of them can proceed without text.
     */
    complete(input: AiRequest): Promise<AiResponse>;
}
