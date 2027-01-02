/**
 * The Round 37 template-update flow for `MarketplaceService`, split out
 * for line-count reasons. The service's own `updateTemplateImport` keeps
 * a delegating method; the mechanics — new local copy, re-pointed marker,
 * retired statutory predecessor — live here, verbatim.
 */
import { drizzle } from 'drizzle-orm/d1';
import { eq, and, sql } from 'drizzle-orm';
import { marketplaceLibraries, tenantLibraryImports } from '../../lib/db/schema/marketplace';
import { Errors } from '../../lib/errors';
import { writeImportHistory } from './import-history';
import { insertLocalTemplate, retireLocalTemplate } from './local-template';
import { catalogueDescription } from './library-pack';
import { assertStatutoryInstallable } from './statutory-import';
import { PUBLISHED_FORM_VERSIONS } from '../../lib/statutory/forms';

/** Everything the update flow reads off the service. */
export interface TemplateUpdateDeps {
    db: ReturnType<typeof drizzle>;
    rawDb: D1Database;
    tenantId: string;
    bucket: R2Bucket | undefined;
    assertV2Schema: (schema: unknown) => void;
}

/**
 * Round 37 — "Update available" flow. Scheme 2: keep the old local
 * template untouched (preserves any inspector edits / live inspections
 * that reference it) and create a NEW local copy at the new semver,
 * then re-point the import marker. The inspector can then compare
 * side-by-side, migrate inspections manually, or delete the stale copy
 * when satisfied.
 *
 * Throws Errors.BadRequest if no import row exists or the marketplace
 * version has not advanced past the imported semver.
 */
export async function updateTemplateImport(
    deps: TemplateUpdateDeps,
    marketplaceId: string,
    userId: string = 'system',
): Promise<{
    newLocalId: string;
    newName: string;
    fromSemver: string;
    toSemver: string;
    oldLocalId: string | null;
}> {
    const { db, tenantId, bucket, assertV2Schema } = deps;
    const [mkt] = await db
      .select()
      .from(marketplaceLibraries)
      .where(eq(marketplaceLibraries.id, marketplaceId))
      .limit(1);

    if (!mkt) throw Errors.NotFound('Marketplace template not found');

    // A 1:N kind has no single local row to re-point, so this path would
    // silently create a template out of a comment pack's schema. Both 1:1 kinds
    // are welcome; they differ in the validator below and in what happens to the
    // row they supersede.
    if (mkt.kind !== 'templates' && mkt.kind !== 'statutory') {
      throw Errors.BadRequest(`Catalogue entry '${mkt.name}' is not a template — use the library update path`);
    }

    const [existing] = await db
      .select()
      .from(tenantLibraryImports)
      .where(and(
        eq(tenantLibraryImports.tenantId, tenantId),
        eq(tenantLibraryImports.libraryId, marketplaceId),
      ))
      .limit(1);

    if (!existing) {
      throw Errors.BadRequest('Template has not been imported yet — use Import instead of Update');
    }

    // Same reason as the library path: an uninstalled marker records an install
    // that ended. Updating it would mint a live local template while the marker
    // still read "uninstalled" — installing again is the way back, and it lands
    // on the current version anyway.
    if (existing.uninstalledAt !== null) {
      throw Errors.BadRequest('This template is uninstalled — install it again rather than updating it');
    }

    if (existing.importedSemver === mkt.semver) {
      throw Errors.BadRequest('No update available — already on the latest version');
    }

    // Re-validate the new revision with the SAME gate its install used. A v1
    // template should never have made it into the marketplace, but if it did we
    // refuse it here too; and a statutory revision has to go through the
    // extended validator, or a package could be installed and then never
    // updated because the tenant-facing schema refuses its declaration.
    if (mkt.kind === 'statutory') {
      await assertStatutoryInstallable(bucket, mkt.schema, PUBLISHED_FORM_VERSIONS,
        { db: db, tenantId: tenantId });
    } else {
      assertV2Schema(mkt.schema);
    }

    const now = new Date();
    const newName = `${mkt.name} (v${mkt.semver})`;
    const newTemplateId = await insertLocalTemplate(db, tenantId, newName, mkt.schema, now, catalogueDescription(mkt));

    const oldLocalId = existing.localEntityId;
    const fromSemver = existing.importedSemver;

    await db
      .update(tenantLibraryImports)
      .set({
        localEntityId:  newTemplateId,
        importedSemver: mkt.semver,
        importedAt:     now,
      })
      .where(and(eq(tenantLibraryImports.id, existing.id), eq(tenantLibraryImports.tenantId, tenantId)));

    if (mkt.kind === 'statutory') {
      // Leaving both versions on offer is a convenience for an ordinary
      // template and a trap for a statutory one: the superseded revision is no
      // longer the one to file, and a picker that still lists it invites
      // exactly that. Retired, never deleted -- see retireLocalTemplate.
      await retireLocalTemplate(db, tenantId, oldLocalId, now);
    }

    await db
      .update(marketplaceLibraries)
      .set({ downloadCount: sql`${marketplaceLibraries.downloadCount} + 1`, updatedAt: now })
      .where(eq(marketplaceLibraries.id, marketplaceId));

    // Sprint 2 S2-8 — record the template update event.
    await writeImportHistory(db, tenantId, {
      templateId:    newTemplateId,
      action:        'update',
      sourceVersion: fromSemver,
      targetVersion: mkt.semver,
      rowsAffected:  1,
      libraryId:     marketplaceId,
      metadata: {
        catalogEntryId: marketplaceId,
        oldLocalId,
        newLocalId: newTemplateId,
        newName,
      },
      userId,
    });

    return {
      newLocalId: newTemplateId,
      newName,
      fromSemver,
      toSemver: mkt.semver,
      oldLocalId,
    };
  }
