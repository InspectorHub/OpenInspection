/**
 * Reading a marketplace comment pack's schema.
 *
 * The column holds JSON, and it reaches us either already parsed (Drizzle json
 * mode) or as a raw string, depending on the driver path. Both readers here
 * tolerate both encodings on purpose: a reader that silently returns nothing for
 * one of them is how a catalogue entry renders "0 items" while holding content.
 */

/** One entry as it appears in a pack's schema. */
export interface LibraryCommentEntry {
    text: string;
    section?: string;
    rating?: string;
}

function parseSchema(schema: unknown): unknown {
    if (typeof schema === 'string') {
        try { return JSON.parse(schema); } catch { return null; }
    }
    return schema;
}

/** Extract the comment entries from a library schema. Returns [] for anything malformed. */
export function parseLibraryComments(schema: unknown): LibraryCommentEntry[] {
    const parsed = parseSchema(schema);
    if (!parsed || typeof parsed !== 'object') return [];
    const comments = (parsed as { comments?: unknown }).comments;
    return Array.isArray(comments) ? comments as LibraryCommentEntry[] : [];
}

/**
 * The pack's own one-paragraph "what is this" line, if it carries one.
 *
 * Legacy rows may carry it INSIDE the schema blob: comment packs used to
 * embed it there, and `browseCatalogue` drops the blob (~50KB a row) before
 * answering, so nothing lifted the string out and the card's description
 * branch could not fire. The column on `marketplace_libraries` is now
 * authoritative; this reader remains the fallback for rows the seeder does
 * not own, beside the item count where the blob is already parsed.
 */
export function parseLibraryDescription(schema: unknown): string | null {
    const parsed = parseSchema(schema);
    if (!parsed || typeof parsed !== 'object') return null;
    const description = (parsed as { description?: unknown }).description;
    return typeof description === 'string' && description.trim().length > 0
        ? description
        : null;
}

/**
 * A catalogue row's description, column first, legacy blob second — the one
 * resolution browse and every import path share, so the card and the
 * installed copy can never describe the same pack differently.
 */
export function catalogueDescription(
    row: { description?: string | null; schema?: unknown },
): string | null {
    return row.description ?? parseLibraryDescription(row.schema);
}

/** Count the importable items a catalogue entry advertises. */
export function countLibrarySchemaItems(schema: unknown): number {
    return parseLibraryComments(schema).length;
}
