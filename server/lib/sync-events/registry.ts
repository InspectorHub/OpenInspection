import { z } from 'zod';
import {
    replyMigrationAcknowledgedDataSchema,
    replyMigrationDeclinedDataSchema,
    replyMigrationDeliveredDataSchema,
    replyReportCorrectedDataSchema,
    replySubjectErasedDataSchema,
    replySubjectExportedDataSchema,
    replyTenantExportCompletedDataSchema,
    replyTenantPurgedDataSchema,
    replyTenantUpdatedDataSchema,
    migrationAssistanceRequestedDataSchema,
    tenantComplianceStatusUpdatedDataSchema,
} from './registry-reply-schemas';

/**
 * WHAT THE SEAM CARRIES — the registry, and the per-event `data` shapes.
 *
 * Split out of `envelope.ts` when that file crossed the 400-line gate. The two
 * halves answer different questions and the boundary is on that line, not on
 * the line count: THIS file says which events exist and what each one's payload
 * looks like; `envelope.ts` says how any of them is turned into bytes on the
 * wire.
 *
 * ⚠️ IT IS STILL ONE LIST. `SCHEMAS` below is the single declaration of what the
 * seam carries — `SyncEventType` is `keyof typeof SCHEMAS`, every downstream
 * union is an `Extract<>` off that, and `DATA_SCHEMAS` is keyed by it so a
 * registered type with no validator is a compile error. A second list of event
 * names anywhere is the defect that was removed when a hand-written union in
 * the outbox service drifted into an already-prefixed spelling and every event
 * of that type reached the queue as `io.inspectorhub.io.inspectorhub.…`.
 */

/**
 * The event types the seam carries.
 *
 * ⚠️ Members are the SUFFIX only — `toCloudEvent` adds `io.inspectorhub.`.
 */
export type SyncEventType = keyof typeof SCHEMAS;

/** Zod schemas for each event's `data` shape. Tolerant readers: additive
 *  optional fields are allowed without a version bump, so these do NOT use
 *  `.strict()`. */
const userInvitedDataSchema = z.object({
    tenantId: z.string(),
    email: z.string(),
    role: z.string(),
    passwordHash: z.string(),
    name: z.string().optional(),
});

const userPasswordChangedDataSchema = z.object({
    tenantId: z.string(),
    email: z.string(),
    passwordHash: z.string(),
});

const userDeletedDataSchema = z.object({
    tenantId: z.string(),
    email: z.string(),
});

/** A member's role changed here (Team page). `role` is the NEW role. Emitted
 *  only when the role actually moved, never for a permission-override edit. */
const userRoleChangedDataSchema = z.object({
    tenantId: z.string(),
    email: z.string(),
    role: z.string(),
});

/** A-21 batch 2 — reply to a portal->core command. `correlationId` is the cmd
 *  envelope id; `replyto` is the producer's routing key
 *  (`wf:onboarding:<instanceId>`) the portal consumer uses to wake the
 *  waiting Workflow instance. `result` is the consumer's terminal verdict —
 *  duplicates re-emit a reply so a lost reply self-heals on command retry. */

/**
 * Registry of supported dataschema versions per event type, and the single
 * declaration of what the seam carries: registering a type here is what makes it
 * nameable. Portal's `isKnown(type, dataschema)` consults its equivalent; a
 * version absent there parks rather than 400s on the consumer side.
 *
 * ⚠️ KEYS ARE UNPREFIXED. `toCloudEvent` prepends `io.inspectorhub.` and the
 * dataschema is this key kebab-cased, while portal's `KNOWN_TYPES` is keyed by
 * the PREFIXED wire type — so a key here must equal portal's minus the prefix.
 */
export const SCHEMAS = {
    'user.invited': ['v1'],
    'user.password_changed': ['v1'],
    'user.deleted': ['v1'],
    'user.role_changed': ['v1'],
    'reply.tenant.updated': ['v1'],
    'reply.tenant.export_completed': ['v1'],
    'reply.tenant.purged': ['v1'],
    'reply.subject.exported': ['v1'],
    'reply.subject.erased': ['v1'],
    'reply.report.corrected': ['v1'],
    // Core-managed 10DLC/TFV messaging-compliance state. Portal keeps a
    // read-only snapshot; core is the source of truth.
    'tenant.compliance_status_updated': ['v1'],
    // A run whose file nothing could read is waiting for a person at the
    // deployment operator. The one event on this seam addressed to THEM.
    'migration.assistance_requested': ['v1'],
    // The operator's three answers, coming back. Correlated by
    // `data.replyto` = `import:<batchId>`, which is a durable row on the
    // other side rather than a parked Workflow — so nothing times out
    // behind these and there is no RPC fallback; the outbox is the
    // durability.
    'reply.migration.delivered': ['v1'],
    'reply.migration.declined': ['v1'],
    'reply.migration.acknowledged': ['v1'],
} as const satisfies Record<string, readonly string[]>;

/** Zod validator per event type, for tests and producer-side assertions. */
export const DATA_SCHEMAS: Record<SyncEventType, z.ZodTypeAny> = {
    'user.invited': userInvitedDataSchema,
    'user.password_changed': userPasswordChangedDataSchema,
    'user.deleted': userDeletedDataSchema,
    'user.role_changed': userRoleChangedDataSchema,
    'reply.tenant.updated': replyTenantUpdatedDataSchema,
    'reply.tenant.export_completed': replyTenantExportCompletedDataSchema,
    'reply.tenant.purged': replyTenantPurgedDataSchema,
    'reply.subject.exported': replySubjectExportedDataSchema,
    'reply.subject.erased': replySubjectErasedDataSchema,
    'reply.report.corrected': replyReportCorrectedDataSchema,
    'tenant.compliance_status_updated': tenantComplianceStatusUpdatedDataSchema,
    'migration.assistance_requested': migrationAssistanceRequestedDataSchema,
    'reply.migration.delivered': replyMigrationDeliveredDataSchema,
    'reply.migration.declined': replyMigrationDeclinedDataSchema,
    'reply.migration.acknowledged': replyMigrationAcknowledgedDataSchema,
};

/** Is this stored `event_type` one the registry knows? A type predicate rather
 *  than a cast, because the value genuinely arrives as `string` — it is a D1
 *  column — so checking is the only honest route to `SyncEventType`. */
export function isRegisteredEventType(eventType: string): eventType is SyncEventType {
    return Object.prototype.hasOwnProperty.call(SCHEMAS, eventType);
}
