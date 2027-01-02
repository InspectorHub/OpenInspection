/**
 * The comment rewrite/suggest feature bodies, split from `AIService`
 * for the size ratchet. The service passes its `callGemini` funnel and
 * configuration predicates in; nothing here constructs a provider or
 * re-derives credentials.
 *
 * `aiCallId` is null exactly when the payload carries no model-written
 * text (dev mocks, the empty degraded suggestion list) — see the
 * invariant stated on `AIService`.
 */
import { AppError, ErrorCode, Errors } from '../errors';
import { AI_REFUSAL_REASON } from '../ai/refusal-reason';
import { devRewrittenComment, devSuggestedComments } from '../ai/dev-mock';
import {
    AI_PROMPTS, type RewriteCommentPromptArgs,
    type SuggestCommentPromptArgs, type VersionedPrompt,
} from '../ai/prompts';

export interface CommentFeatureDeps {
    callGemini: <A>(
        prompt: VersionedPrompt<A>, args: A,
    ) => Promise<{ text: string; aiCallId: string }>;
    /**
     * Whether the credential the resolver selected can run a call —
     * the tenant's own key OR a managed one. Asking only about the
     * tenant key refused managed deployments before the funnel ran.
     */
    hasSelectedCredential: () => boolean;
    isDevMode: () => boolean;
    assertConfigured: () => void;
}

/**
 * Spec 5B P2B — rewrites a single canned/custom comment based on
 * inspector instructions, given the surrounding inspection context.
 *
 * Behavior mirrors `suggestComment`:
 *  - Throws 503 ServiceUnavailable when GEMINI_API_KEY is not configured.
 *  - Returns the rewritten string verbatim (trimmed). On Gemini parse
 *    failure, throws so the UI can show an error toast (no silent
 *    overwrite of the inspector's existing text).
 */
export async function rewriteCommentWith(
deps: CommentFeatureDeps,
input: RewriteCommentPromptArgs,
): Promise<{ rewritten: string; aiCallId: string | null }> {
    if (!deps.hasSelectedCredential()) {
        // Dev-mock instead of throwing on a deployment that offers it.
        if (deps.isDevMode()) {
            return { rewritten: devRewrittenComment(input.originalComment, input.instruction), aiCallId: null };
        }
        throw Errors.AINotConfigured(
            'AI is not configured. Set an API key in Settings → Advanced → AI.',
            AI_REFUSAL_REASON.NOT_CONFIGURED,
        );
    }
    deps.assertConfigured();

    const { text, aiCallId } = await deps.callGemini(AI_PROMPTS.rewriteComment, input);
    // Strip wrapping quotes / markdown the model sometimes adds.
    return { rewritten: text.replace(/^["'`]+|["'`]+$/g, '').trim(), aiCallId };
}

/**
 * Suggests 3 professional inspection comments for a specific form item.
 * Throws 503 ServiceUnavailable when GEMINI_API_KEY is not configured so the
 * UI can surface a clear "set up your API key" message instead of a silent
 * empty popover. Runtime Gemini failures still degrade to an empty array.
 */
export async function suggestCommentWith(
deps: CommentFeatureDeps,
params: SuggestCommentPromptArgs,
): Promise<{ suggestions: string[]; aiCallId: string | null }> {
    if (!deps.hasSelectedCredential()) {
        // Dev-mode mock so local development can exercise the full Suggest
        // flow without spending anyone's provider allowance.
        if (deps.isDevMode()) {
            return { suggestions: devSuggestedComments(params.itemName), aiCallId: null };
        }
        throw Errors.AINotConfigured(
            'AI is not configured. Set an API key in Settings → Advanced → AI.',
            AI_REFUSAL_REASON.NOT_CONFIGURED,
        );
    }
    // Outside the try/catch below on purpose: that catch turns RUNTIME
    // failures into an empty suggestion list, and a configuration error
    // must not disappear into "no suggestions today".
    deps.assertConfigured();

    try {
        const { text, aiCallId } = await deps.callGemini(AI_PROMPTS.suggestComment, params);
        const match = text.match(/\[[\s\S]*\]/);
        // An unparseable completion yields nothing to review, so it yields
        // no id either — see the invariant above. The provenance row for the
        // call still exists; what does not exist is any text a person could
        // have reviewed, and this method's contract is about the latter.
        if (!match) return { suggestions: [], aiCallId: null };
        // The model's JSON is untrusted shape: anything but an array of
        // strings is no usable suggestion text, so no id either.
        const parsed: unknown = JSON.parse(match[0]);
        if (!Array.isArray(parsed)
            || !parsed.every((entry) => typeof entry === 'string')
            || parsed.length === 0) {
            return { suggestions: [], aiCallId: null };
        }
        return { suggestions: parsed, aiCallId };
    } catch (err) {
        // Same rule as `assertConfigured` above, applied to the two
        // refusals that can only be raised from INSIDE this try: the
        // capability gate and the allowance pre-flight in `callGemini`. A
        // runtime model failure degrades to "no suggestions"; a capability
        // the product does not offer, or an allowance already spent, must
        // reach the inspector as a refusal — not as an empty popover that
        // looks like the model had nothing to say. Matched on CODE, so a
        // third refusal added at the chokepoint has to be listed here
        // rather than silently inheriting the degrade.
        // The adapter now raises AI_NOT_CONFIGURED for 401/402/403/429 as
        // well, which lands here already listed. That is deliberate: a
        // provider refusing the credentials, or the account behind them, is
        // not "the model had nothing to say" — and on a workspace's own key
        // the person who can fix it is the workspace, who sees nothing at
        // all if this degrades.
        if (err instanceof AppError
            && (err.code === ErrorCode.AI_NOT_CONFIGURED || err.code === ErrorCode.QUOTA_EXHAUSTED)) throw err;
        return { suggestions: [], aiCallId: null };
    }
}
