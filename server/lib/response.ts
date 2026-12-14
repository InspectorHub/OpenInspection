import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ErrorCode } from './errors';

/**
 * Standard API response structure.
 */
interface ApiResponse<T = unknown> {
    success: boolean;
    data?: T | undefined;
    error?: {
        message: string;
        code: ErrorCode | string;
        details?: unknown;
    } | undefined;
    meta?: Record<string, unknown> | undefined;
}

/**
 * Sends a successful JSON response.
 */
export function sendSuccess<T>(c: Context, data: T, status: ContentfulStatusCode = 200, meta?: Record<string, unknown>): Response {
    const response: ApiResponse<T> = {
        success: true,
        data,
        meta,
    };
    return c.json(response, status);
}

/**
 * Sends an error JSON response.
 */
export function sendError(c: Context, message: string, code: ErrorCode | string, status: ContentfulStatusCode = 400, details?: unknown): Response {
    const response: ApiResponse = {
        success: false,
        error: {
            message,
            code,
            details,
        },
    };
    return c.json(response, status);
}
