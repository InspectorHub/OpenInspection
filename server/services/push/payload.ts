/**
 * What a push says — pure: a notifications row in, the two providers'
 * documents out. Kept apart from the sending so the shape can be asserted
 * without a service, a database or a network.
 *
 * The title and body are the row's own, already worded for the recipient in
 * their language when the notice was written. That means they transit Apple
 * and Google, exactly as the same notice's email transits the mail provider;
 * the alternative — a generic "you have a notification" — would make the
 * push useless for the one question it exists to answer (what happened,
 * where). What does NOT travel is anything beyond the notice itself: the
 * data payload carries ids only, and the app resolves them against the
 * server it is signed in to.
 */

/** The part of a notifications row a push is built from. */
export interface PushNotification {
    id: string;
    type: string;
    title: string;
    body: string | null;
    entityType: string | null;
    entityId: string | null;
    inspectionId: string | null;
}

/** FCM caps a message at 4 KB and APNs at the same; titles and bodies are cut well inside it. */
const MAX_TITLE_CHARS = 120;
const MAX_BODY_CHARS = 300;

const cut = (text: string, max: number): string =>
    text.length <= max ? text : `${text.slice(0, max - 1)}…`;

export interface PushContent {
    title: string;
    body: string;
    /** Ids only, all strings — FCM data values must be strings. */
    data: Record<string, string>;
}

export function pushContent(notification: PushNotification): PushContent {
    const data: Record<string, string> = {
        notificationId: notification.id,
        type: notification.type,
    };
    if (notification.entityType) data.entityType = notification.entityType;
    if (notification.entityId) data.entityId = notification.entityId;
    if (notification.inspectionId) data.inspectionId = notification.inspectionId;
    return {
        title: cut(notification.title, MAX_TITLE_CHARS),
        body: cut(notification.body ?? '', MAX_BODY_CHARS),
        data,
    };
}

/**
 * How a send is bounded in time and badged. `ttlSeconds` is the remainder
 * of the delivery window: a phone that comes back online after it must not
 * be buzzed about a notice whose moment has passed — the inbox still holds
 * it. `badge` is the recipient's unread count at send time, so the app
 * icon agrees with the inbox instead of counting pushes.
 */
export interface PushSendOptions {
    ttlSeconds?: number;
    badge?: number;
}

/**
 * The FCM HTTP v1 message for one device. `collapse_key` and the Android
 * notification `tag` are both the notification id: if the same notice is
 * ever sent twice (a retry after a partial failure), the device replaces
 * rather than stacks — collapse_key dedupes while queued at Google, tag
 * dedupes what is already on the shade. `ttl` bounds how long Google
 * holds it for an offline device, aligned with the delivery window.
 * The Android channel id must match the one the app creates — a
 * notification naming a channel the app never made is dropped by Android
 * without a sound.
 */
const ANDROID_CHANNEL_ID = 'notifications';

export function fcmMessage(
    token: string,
    content: PushContent,
    options: PushSendOptions = {},
): Record<string, unknown> {
    return {
        message: {
            token,
            notification: {
                title: content.title,
                ...(content.body ? { body: content.body } : {}),
            },
            data: content.data,
            android: {
                priority: 'high',
                collapse_key: content.data.notificationId,
                ...(options.ttlSeconds !== undefined
                    ? { ttl: `${Math.max(0, Math.floor(options.ttlSeconds))}s` }
                    : {}),
                notification: {
                    channel_id: ANDROID_CHANNEL_ID,
                    tag: content.data.notificationId,
                    ...(options.badge !== undefined && options.badge > 0
                        ? { notification_count: options.badge }
                        : {}),
                },
            },
        },
    };
}

/**
 * The APNs payload for one device. `apns-collapse-id` (a header, set by the
 * sender) is the notification id, for the same replace-not-stack reason as
 * FCM's collapse key. The custom keys sit beside `aps`, which is where the
 * Capacitor plugin surfaces them to the app.
 */
export function apnsPayload(
    content: PushContent,
    options: PushSendOptions = {},
): Record<string, unknown> {
    return {
        aps: {
            alert: {
                title: content.title,
                ...(content.body ? { body: content.body } : {}),
            },
            sound: 'default',
            // The unread count, not a push count: opening the app and
            // reading the inbox is what clears it, and the next push
            // restates the true number either way.
            ...(options.badge !== undefined ? { badge: options.badge } : {}),
        },
        ...content.data,
    };
}
