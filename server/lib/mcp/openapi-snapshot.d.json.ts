/**
 * Type-only shim for the committed MCP OpenAPI snapshot.
 *
 * `openapi-snapshot.json` is ~1.5 MB / 31k lines. With `resolveJsonModule`,
 * TypeScript infers a literal type for every field of every operation — the
 * `--generateTrace` run showed the dynamic import in `build-server.ts` alone
 * cost 1.7 s of check time and inflated the program's type graph.
 *
 * Every consumer already casts the imported value to `SnapshotEntry[]` (or an
 * equivalent narrow shape), so the inferred JSON type is never used. This
 * declaration gives the module a cheap `unknown` default instead, keeping the
 * runtime import of the real .json untouched (wrangler and vitest still load
 * the file; this file is erased at build time).
 */
declare const snapshot: unknown;
export default snapshot;
