import { createRoute, z } from '@hono/zod-openapi';
import { requireRole } from '../../lib/middleware/rbac';
import { withMcpMetadata } from "../../lib/route-metadata-standards";

// Erasure-log route definition + its response schemas, split out of
// `admin-data.ts` when that file crossed the 400-line gate. Pure movement:
// the route shape is byte-identical, and the handler stays in `admin-data.ts`
// next to the other admin-data handlers, registered against this definition.
// -----------------------------------------------------------------------------
// GET /api/admin/compliance/erasure-log — recent DSAR (erasure) decision records
// -----------------------------------------------------------------------------
// Track I-a (spec §8/§9). The append-only accountability record (GDPR Art. 5(2) /
// Art. 30) made VISIBLE in Settings → Compliance. Tenant-scoped, newest first.
// Exposes ONLY the fields the admin already has visibility into: subject_email
// (they typed it to initiate the erasure), status, counts, and the parsed
// decision array. NO token material, NO requested_by / identity_basis PII.
// decisions_json is operator-written and tolerant-read (it can carry extra
// keys / legacy shapes); keep the response schema permissive so a corrupt or
// evolving payload never blocks the accountability view.
const ErasureLogRowSchema = z.object({
    id:              z.string(),
    subjectEmail:    z.string().describe('Data subject whose erasure was requested (admin already sees this).'),
    status:          z.string().describe('completed | partially_completed | refused | held.'),
    retainedCount:   z.number(),
    anonymizedCount: z.number(),
    deletedCount:    z.number(),
    decisions:       z.array(z.unknown()).describe('Parsed decisions_json: [{ table, action, count, legalBasis?, retentionExpiry? }].'),
    createdAt:       z.number().describe('Unix ms.'),
}).openapi('ErasureLogRow');

const ErasureLogResponseSchema = z.object({
    success: z.literal(true),
    data:    z.array(ErasureLogRowSchema),
}).openapi('ErasureLogResponse');

export const erasureLogRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/compliance/erasure-log',
    tags: ['admin'],
    summary: 'Recent GDPR erasure (DSAR) decision records for the tenant',
    middleware: [requireRole('owner', 'manager')] as const,
    responses: {
        200: {
            content: { 'application/json': { schema: ErasureLogResponseSchema } },
            description: 'Up to 50 most-recent erasure log rows, newest first. No token material.',
        },
    },
    operationId: 'listComplianceErasureLog',
    description: 'Returns the tenant-scoped append-only erasure accountability record (Track I-a). Newest first, capped at 50. Exposes subject_email + status + counts + parsed decisions only.',
}, { scopes: ['admin'], tier: 'extended' }));
