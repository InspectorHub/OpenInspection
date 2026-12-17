import { z } from '@hono/zod-openapi';

export const ListNotificationsQuerySchema = z.object({
    unread:           z.enum(['0', '1']).optional().describe('Pass 1 to return only unread notifications; 0 or omitted returns both read and unread.'),
    includeArchived:  z.enum(['0', '1']).optional().describe('Pass 1 to include archived notifications; by default they are left out.'),
    limit:            z.coerce.number().int().min(1).max(100).optional().describe('Maximum notifications per page, 1-100. Defaults to 50.'),
    cursor:           z.string().datetime().optional().describe('ISO 8601 timestamp taken from meta.nextCursor of the previous page; returns notifications created before it.'),
});

export const MarkReadSchema = z.object({
    ids: z.array(z.string().min(1)).min(1).max(100).describe('Ids of the notifications to mark as read.'),
});

export const RegisterPushDeviceSchema = z.object({
    platform: z.enum(['android', 'ios']).describe('Which push provider issued the token: FCM for android, APNs for ios.'),
    // FCM tokens run to a few hundred characters, APNs tokens are 64 hex
    // characters today. The bound is generous so a provider lengthening its
    // tokens does not break registration, and tight enough that the column
    // cannot be used as free storage.
    token: z.string().min(16).max(512).describe('The device push token the system issued this app.'),
});

export const UnregisterPushDeviceSchema = z.object({
    token: z.string().min(16).max(512).describe('The device push token to stop delivering to for this sign-in.'),
});

export const PushDeviceResponseSchema = z.object({
    success: z.literal(true),
    data: z.object({
        registered: z.boolean().describe('Whether the device is now registered for this sign-in.'),
        pushConfigured: z.boolean().describe('Whether this deployment can actually deliver push to this platform. False means the registration is stored but nothing will be sent until the operator configures push credentials.'),
    }),
});

const NotificationDtoSchema = z.object({
    id:         z.string(),
    type:       z.string(),
    title:      z.string(),
    body:       z.string().nullable(),
    entityType: z.string().nullable(),
    entityId:   z.string().nullable(),
    metadata:   z.record(z.string(), z.unknown()).nullable(),
    readAt:     z.string().nullable(),
    archivedAt: z.string().nullable(),
    createdAt:  z.string(),
});

export const ListNotificationsResponseSchema = z.object({
    success: z.literal(true),
    data: z.array(NotificationDtoSchema),
    meta: z.object({
        nextCursor: z.string().nullable(),
    }),
});

export const UnreadCountResponseSchema = z.object({
    success: z.literal(true),
    data: z.object({ count: z.number().int().min(0) }),
});
