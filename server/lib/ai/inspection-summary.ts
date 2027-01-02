/**
 * The inspection-summary feature body, split from `AIService` for the
 * size ratchet. Ownership is verified in the WHERE clause, the summary
 * reads the addressed report's results, and which fields leave the
 * process is decided in `defect-digest.ts`. The completion itself runs
 * through the service's `callGemini` funnel, passed in bound.
 */
import { and, eq } from 'drizzle-orm';
import { inspections } from '../db/schema';
import { resolveAddressedResultsRow } from '../inspection/reports';
import type { AppDrizzle } from '../route-helpers';
import { defectDigest, NO_DEFECTS_SUMMARY } from './defect-digest';
import { parseResultData } from '../inspection/results-data';
import { AI_PROMPTS, type VersionedPrompt } from './prompts';

/** The service's completion funnel, as this feature needs it. */
export type SummaryCaller = <A>(
    prompt: VersionedPrompt<A>, args: A,
) => Promise<{ text: string; aiCallId: string }>;

/**
 * Generates a high-level summary of defects found in an inspection.
 */
export async function generateInspectionSummaryWith(
callGemini: SummaryCaller,
db: AppDrizzle,
tenantId: string,
inspectionId: string,
): Promise<{ summary: string; aiCallId: string | null }> {

    // 1. Verify ownership and existence — scoped in the WHERE so a
    // cross-tenant id never returns a row to check.
    const inspection = await db.select().from(inspections).where(and(eq(inspections.id, inspectionId), eq(inspections.tenantId, tenantId))).get();
    if (!inspection) {
        throw new Error('Inspection not found or access denied');
    }

    // 2. Fetch the primary report's results: an inspection-keyed read
    // would summarize whichever report row came first.
    const { row: results } = await resolveAddressedResultsRow(db, tenantId, inspectionId);
    if (!results) return { summary: NO_DEFECTS_SUMMARY, aiCallId: null };

    // WHICH FIELDS LEAVE THE PROCESS is decided in `lib/ai/defect-digest.ts`,
    // not inline here — see that module for why the boundary is named.
    // Stored data may be double-encoded JSON text; parseResultData is the
    // one reader that unwraps it — casting the string to a record would
    // digest its characters and report no defects.
    const defects = defectDigest(
        parseResultData<Record<string, { status: string; notes?: string }>>(results.data),
    );

    if (!defects) return { summary: NO_DEFECTS_SUMMARY, aiCallId: null };

    const { text, aiCallId } = await callGemini(AI_PROMPTS.inspectionSummary, { defects });
    return { summary: text, aiCallId };
}

