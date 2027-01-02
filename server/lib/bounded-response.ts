/**
 * Bounded reads of upstream response bodies. `res.text()` first would
 * consume a large or nonclosing body whole before any slice could
 * bound it; these readers stop at the limit and cancel the stream.
 */
export async function readBoundedResponseBytes(
    res: Response,
    limit: number,
): Promise<{ bytes: Uint8Array; truncated: boolean }> {
    if (!res.body) return { bytes: new Uint8Array(0), truncated: false };
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    let truncated = false;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            const room = limit - total;
            if (value.length > room) {
                if (room > 0) chunks.push(value.slice(0, room));
                total = limit;
                truncated = true;
                break;
            }
            chunks.push(value);
            total += value.length;
        }
    } finally {
        await reader.cancel().catch(() => undefined);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return { bytes, truncated };
}

/** Bounded body as text, for error classification. */
export async function readBoundedResponseText(
    res: Response,
    limit = 8192,
): Promise<string> {
    try {
        const { bytes } = await readBoundedResponseBytes(res, limit);
        return new TextDecoder().decode(bytes);
    } catch {
        // Classification is best-effort; a broken error body must not
        // replace the provider failure it was classifying.
        return '';
    }
}
