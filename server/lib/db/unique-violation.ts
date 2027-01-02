/**
 * True when a driver error (or any error in its `cause` chain) is a UNIQUE
 * constraint failure, on `column` ("table.column", as SQLite prints it) when
 * one is named. This is the one implementation; do not copy it per service.
 * Drizzle wraps the driver error, so the original message is on `.cause`.
 */
export function isUniqueViolation(err: unknown, column?: string): boolean {
    for (let e: unknown = err, depth = 0; e && depth < 4; depth++) {
        const message = e instanceof Error ? e.message : String(e);
        if (/UNIQUE constraint failed/i.test(message) && (column === undefined || message.includes(column))) return true;
        e = (e as { cause?: unknown }).cause;
    }
    return false;
}
