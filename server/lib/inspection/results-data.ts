/**
 * Reading `inspection_results.data`.
 *
 * The column is `text(..., { mode: 'json' })`: Drizzle serialises on write and
 * parses on read, so writers pass the object itself and readers normally get
 * the map back. Two photo mutators once passed `JSON.stringify(data)`, which
 * Drizzle serialised again; rows they touched still hold that double-encoded
 * form and read back as a string holding the map. Normalise either shape
 * here so every reader sees the map, and the next write of such a row stores
 * the object form again.
 */
export function parseResultData<T = Record<string, never>>(data: unknown): T {
    if (!data) return {} as T;
    return (typeof data === 'string' ? JSON.parse(data) : data) as T;
}
