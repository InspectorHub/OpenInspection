/**
 * Recall check metadata: what is stored about a check, and the publish-
 * readiness reading of it.
 *
 * The conclusion itself is never stored (a stored verdict goes stale the
 * day a new notice publishes, and would be quoted as current). What is
 * stored per equipment item is the tier, the library data date it answered
 * from, when it ran, and a hash of the nameplate input. That is enough for
 * publish readiness to say "N equipment items not checked for recalls"
 * and for the panel to say "last checked <date>" — and an edit to brand,
 * model or serial changes the hash, so the item counts as unchecked again
 * instead of coasting on a check of different equipment.
 */
import { and, eq, inArray } from 'drizzle-orm';
import {
    recallCheckMetadata,
    type RecallCheckMetadataRow, type RecallCheckTier,
} from '../db/schema/recall';
import type { AppDrizzle } from '../route-helpers';
import {
    normalizeBrand, normalizeFuels, normalizeModel, normalizeSerial,
} from './normalize';
import { equipmentItemKey } from './equipment-items';
import type { EquipmentItem } from './equipment-items';
import type { RecallCheckInput, RecallCheckResult } from './match';

/**
 * Canonical input string the hash covers: normalized brand/model/serial
 * and fuel. Fuel is in because the matcher excludes notices by it — a
 * fuel edit changes the answer, so the old check must not count.
 * Equipment type and manufacture year are deliberately excluded — filling
 * in the year (the panel's own Use-year tap) must not invalidate a check,
 * the same rule the panel's session cache uses.
 */
function canonicalCheckInput(input: {
    brand: string; model: string;
    serial?: string | undefined; fuel?: string | undefined;
}): string {
    return [
        normalizeBrand(input.brand),
        normalizeModel(input.model),
        input.serial ? normalizeSerial(input.serial) : '',
        normalizeFuels(input.fuel).sort().join(','),
    ].join('|');
}

/** SHA-256 hex of the canonical input. */
export async function hashCheckInput(input: {
    brand: string; model: string;
    serial?: string | undefined; fuel?: string | undefined;
}): Promise<string> {
    const bytes = new TextEncoder().encode(canonicalCheckInput(input));
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(digest)]
        .map((b) => b.toString(16).padStart(2, '0')).join('');
}

export interface CheckContext {
    inspectionId: string;
    /** Canonical report id; absent/empty reads as the primary/legacy scope. */
    reportId?: string | undefined;
    unitId?: string | undefined;
    sectionId: string;
    itemId: string;
    /** Equipment unit group label ("Condenser"); absent = unprefixed fields. */
    group?: string | undefined;
}

/**
 * Record (or refresh) one item's check metadata. An `unavailable` answer
 * records nothing — no check happened. The caller has already verified
 * the inspection belongs to the tenant; tenantId here is the verified
 * request tenant, never client input.
 */
export async function recordCheckMetadata(
    db: AppDrizzle,
    tenantId: string,
    context: CheckContext,
    input: RecallCheckInput,
    result: RecallCheckResult,
    nowMs: number,
): Promise<void> {
    if (result.tier === 'unavailable') return;
    const unitId = context.unitId || '_default';
    const reportId = context.reportId ?? '';
    const groupKey = (context.group ?? '').trim().toLowerCase();
    const row = {
        id: JSON.stringify([
            tenantId, context.inspectionId, reportId, unitId,
            context.sectionId, context.itemId, groupKey,
        ]),
        tenantId,
        inspectionId: context.inspectionId,
        reportId,
        unitId,
        sectionId: context.sectionId,
        itemId: context.itemId,
        groupKey,
        tier: result.tier as RecallCheckTier,
        dataAsOf: result.dataAsOf ? new Date(result.dataAsOf) : null,
        inputHash: await hashCheckInput(input),
        checkedAt: new Date(nowMs),
        createdAt: new Date(nowMs),
        updatedAt: new Date(nowMs),
    };
    const update = { ...row };
    delete (update as Partial<typeof row>).id;
    delete (update as Partial<typeof row>).createdAt;
    await db.insert(recallCheckMetadata).values(row).onConflictDoUpdate({
        target: [
            recallCheckMetadata.tenantId, recallCheckMetadata.inspectionId,
            recallCheckMetadata.reportId, recallCheckMetadata.unitId,
            recallCheckMetadata.sectionId, recallCheckMetadata.itemId,
            recallCheckMetadata.groupKey,
        ],
        set: update,
    });
}

/** All check-metadata rows for one inspection, tenant-scoped. */
async function readCheckMetadata(
    db: AppDrizzle, tenantId: string, inspectionId: string,
    reportId: string, includeLegacy: boolean,
): Promise<RecallCheckMetadataRow[]> {
    const reportIds = includeLegacy && reportId ? [reportId, ''] : [reportId];
    const rows = await db.select().from(recallCheckMetadata).where(and(
        eq(recallCheckMetadata.tenantId, tenantId),
        eq(recallCheckMetadata.inspectionId, inspectionId),
        inArray(recallCheckMetadata.reportId, reportIds),
    ));
    // Exact-report rows win over legacy unscoped rows for the same item.
    const byItem = new Map<string, RecallCheckMetadataRow>();
    for (const row of rows) {
        const key = equipmentItemKey({
            unitId: row.unitId, sectionId: row.sectionId,
            itemId: row.itemId, group: row.groupKey,
        });
        const existing = byItem.get(key);
        if (!existing || (existing.reportId === '' && row.reportId !== '')) {
            byItem.set(key, row);
        }
    }
    return [...byItem.values()];
}

interface EquipmentReadinessItem {
    unitId: string;
    sectionId: string;
    itemId: string;
    group?: string;
    itemLabel: string;
    brand: string;
    model: string;
    /** Why it counts as unchecked; absent when checked. */
    reason?: 'never_checked' | 'input_changed';
    /** When the superseded check ran, for an input_changed item. */
    lastCheck?: { checkedAt: string };
}

export interface EquipmentRecallReadiness {
    /** Equipment items with brand+model recorded. */
    equipmentCount: number;
    checkedCount: number;
    /** Non-blocking publish prompt material: these were not (re)checked. */
    unchecked: EquipmentReadinessItem[];
}

/**
 * Pure readiness reading: an equipment item is checked only when a
 * metadata row exists for its section+item AND its input hash still
 * matches the recorded brand/model/serial. Hashes are supplied by the
 * caller (hashing is async; this stays a pure function of its inputs).
 */
function equipmentRecallReadiness(
    items: readonly EquipmentItem[],
    metadata: readonly RecallCheckMetadataRow[],
    inputHashes: ReadonlyMap<string, string>,
): EquipmentRecallReadiness {
    const byItem = new Map(metadata.map((row) => [
        equipmentItemKey({
            unitId: row.unitId, sectionId: row.sectionId,
            itemId: row.itemId, group: row.groupKey,
        }),
        row,
    ]));
    const unchecked: EquipmentReadinessItem[] = [];
    let checkedCount = 0;
    for (const item of items) {
        const key = equipmentItemKey(item);
        const row = byItem.get(key);
        const base = {
            unitId: item.unitId,
            sectionId: item.sectionId, itemId: item.itemId,
            ...(item.group ? { group: item.group } : {}),
            itemLabel: item.itemLabel, brand: item.brand, model: item.model,
        };
        if (!row) {
            unchecked.push({ ...base, reason: 'never_checked' });
        } else if (row.inputHash !== inputHashes.get(key)) {
            unchecked.push({
                ...base, reason: 'input_changed',
                lastCheck: { checkedAt: row.checkedAt.toISOString() },
            });
        } else {
            checkedCount++;
        }
    }
    return { equipmentCount: items.length, checkedCount, unchecked };
}

/** Readiness for one inspection: equipment items + metadata + hashes. */
export async function recallReadinessForInspection(
    db: AppDrizzle,
    tenantId: string,
    inspectionId: string,
    items: readonly EquipmentItem[],
    report?: { id: string; kind: 'primary' | 'ancillary' } | null,
): Promise<EquipmentRecallReadiness> {
    const metadata = await readCheckMetadata(
        db, tenantId, inspectionId, report?.id ?? '',
        // Legacy rows carry no report: they belong to the primary.
        !report || report.kind === 'primary',
    );
    const hashes = new Map<string, string>();
    for (const item of items) {
        hashes.set(equipmentItemKey(item), await hashCheckInput(item));
    }
    return equipmentRecallReadiness(items, metadata, hashes);
}
