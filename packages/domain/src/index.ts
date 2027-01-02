/**
 * The pure domain kernel: constants, predicates and types that the web app,
 * the API and the published packages all need, with no dependency on any of
 * them. This is the home the architecture review found missing — logic that
 * used to live in `server/lib` (forcing app imports across the boundary) or
 * in the editor package's shared folder (forcing server imports into a UI
 * package) moves here, one cluster at a time. The architecture ratchet gate
 * counts the remaining cross-boundary edges; they may only shrink.
 */
export * from './status/inspection-status';
export * from './status/report-status';
