/**
 * Strip HTML markup from comment text before it is previewed or inserted
 * (#491). Library comments imported from other tools (Spectora, Horizon,
 * a pasted Word doc) can carry `<p>` / `<br>` / `<b>` wrappers; the previews
 * render text, not HTML, so the tags showed literally. Plain `<` without a
 * matching `>` (e.g. "less than 3mm") is left alone — only `<...>` runs are
 * tags.
 */
export function stripHtml(text: string): string {
  return text
    // Block boundaries become a space first, so two paragraphs do not run
    // together once their tags are gone.
    .replace(/<\/(p|div|li|tr|h[1-6])>|<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}
