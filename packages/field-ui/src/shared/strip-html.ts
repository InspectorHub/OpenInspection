/**
 * Strip HTML markup from comment text before it is previewed or inserted
 * (#491). Library comments imported from other tools (Spectora, Horizon,
 * a pasted Word doc) can carry `<p>` / `<br>` / `<b>` wrappers; the previews
 * render text, not HTML, so the tags showed literally.
 *
 * The result must carry no tag-shaped text at all, because the comment is
 * stored and later rendered into the report: a single strip pass is not
 * enough. Nested constructs (`<scr<script>ipt>`) re-form a tag out of the
 * leftovers, an entity can spell a tag after decoding (`&lt;script&gt;`
 * becomes `<script>` once decoded), and a double-encoded entity
 * (`&amp;lt;`) double-decodes into a live `<` if `&amp;` is decoded first.
 * So: strip to a fixpoint, decode with `&amp;` last, strip again, and drop
 * a `<` that still opens a tag-like run. A plain `<` that opens nothing
 * (`gap < 3mm`) is left alone.
 */
function stripTags(text: string): string {
    let out = text;
    let prev = '';
    while (prev !== out) {
        prev = out;
        out = out
            // Block boundaries become a space first, so two paragraphs do not run
            // together once their tags are gone.
            .replace(/<\/(p|div|li|tr|h[1-6])>|<br\s*\/?>/gi, ' ')
            .replace(/<[^>]*>/g, '');
    }
    return out;
}

export function stripHtml(text: string): string {
    const stripped = stripTags(text);
    // Decode entities AFTER stripping, `&amp;` last: decoding it first would
    // let `&amp;lt;` become `&lt;` and then `<` on the next replacement.
    const decoded = stripped
        .replace(/&nbsp;/gi, ' ')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&amp;/gi, '&');
    // A decoded entity can spell a tag, so strip once more, then drop a `<`
    // that still opens a tag-like run (`<script` with no closing `>`).
    return stripTags(decoded)
        .replace(/<(?=[a-zA-Z/?!])/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}
