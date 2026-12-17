import { z } from '@hono/zod-openapi';

/**
 * The descriptor an upload route answers with and the sender posts back
 * with the message. Only the id and key are believed — the send route
 * rebuilds name, size and type from the stored object (message-attachment.ts).
 */
export const MessageAttachmentSchema = z.object({
    id: z.string().max(64).describe('Stable attachment identifier within the message.'),
    key: z.string().max(300).describe('R2 object key the attachment bytes are stored under.'),
    name: z.string().max(255).describe('Original uploaded filename.'),
    size: z.number().describe('Attachment size in bytes.'),
    type: z.string().max(100).describe('Detected MIME type of the attachment.'),
    uploadedAt: z.number().describe('Epoch-ms timestamp the attachment was uploaded.'),
});
