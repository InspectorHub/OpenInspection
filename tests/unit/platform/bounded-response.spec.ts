import { describe, expect, it } from 'vitest';
import {
    readBoundedResponseBytes, readBoundedResponseText,
} from '../../../server/lib/bounded-response';

describe('bounded upstream response reads', () => {
    it('stops at the limit and reports truncation', async () => {
        const res = new Response('x'.repeat(100));
        const { bytes, truncated } = await readBoundedResponseBytes(res, 10);
        expect(bytes.byteLength).toBe(10);
        expect(truncated).toBe(true);
    });

    it('a body exactly at the limit is not truncated', async () => {
        const res = new Response('x'.repeat(10));
        const { bytes, truncated } = await readBoundedResponseBytes(res, 10);
        expect(bytes.byteLength).toBe(10);
        expect(truncated).toBe(false);
    });

    it('stream failures reject byte reads but not text classification', async () => {
        const broken = () => new Response(new ReadableStream({
            pull(controller) { controller.error(new Error('boom')); },
        }));
        await expect(readBoundedResponseBytes(broken(), 10)).rejects.toThrow('boom');
        await expect(readBoundedResponseText(broken(), 10)).resolves.toBe('');
    });

    it('text reads return only the bounded prefix', async () => {
        const res = new Response('abcdefghij');
        await expect(readBoundedResponseText(res, 4)).resolves.toBe('abcd');
    });
});
