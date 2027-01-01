import { drizzle } from 'drizzle-orm/d1';
import { eq, and, sql } from 'drizzle-orm';
import { catalogueDescription, parseLibraryComments } from './marketplace/library-pack';
import { insertLibraryComments } from './marketplace/library-insert';
import { previewLibraryReplace, type LibraryReplacePreview } from './marketplace/library-replace';
import {
    updateLibraryImport,
    type UpdateLibraryImportOptions,
    type UpdateLibraryImportResult,
} from './marketplace/library-update';
import {
    marketplaceLibraries,
    tenantLibraryImports,
} from '../lib/db/schema/marketplace';
import { Errors } from '../lib/errors';
import { browseCatalogue, type CatalogueBrowseOptions } from './marketplace/catalogue-browse';
import { writeImportHistory } from './marketplace/import-history';
import { insertLocalTemplate, retireLocalTemplate } from './marketplace/local-template';
import { reinstallCatalogEntry } from './marketplace/reinstall';
import { updateTemplateImport } from './marketplace/template-update';
import { assertStatutoryInstallable } from './marketplace/statutory-import';
import {
    deleteLibraryComments,
    markImportUninstalled,
    resolveUninstall,
} from './marketplace/un-import';
import { PUBLISHED_FORM_VERSIONS } from '../lib/statutory/forms';
import { TemplateService } from './template.service';

// The 1:N update verb's own types, re-exported so importers of this service
// keep the names they had when its body lived here.
export type { UpdateLibraryImportOptions, UpdateLibraryImportResult };

export type { LibraryReplacePreview };

export class MarketplaceService {
  private db: ReturnType<typeof drizzle>;
  private rawDb: D1Database;
  private tenantId: string;
  /**
   * Object storage, for the ONE question this service asks it: is the
   * authority's published PDF for a statutory package already under the shared
   * `_platform/` key. Optional because most of this class has nothing to do with
   * statutory forms — but an absent bucket does not soften the check; a
   * statutory install that cannot look fails closed.
   */
  private bucket: R2Bucket | undefined;

  constructor(db: D1Database, tenantId: string, bucket?: R2Bucket) {
    this.db = drizzle(db);
    this.rawDb = db;
    this.tenantId = tenantId;
    this.bucket = bucket;
  }

  /**
   * Browse the one catalogue. Every importable kind is in `marketplace_libraries`
   * and is reached through this method — there is no second query path, which is
   * the point: the two mechanisms that used to sit behind one page returned
   * different shapes from different tables and only one of them was ever wired
   * to a UI.
   */
  list(opts: CatalogueBrowseOptions = {}) {
    return browseCatalogue(this.db, this.tenantId, opts);
  }

  /**
   * Gate a marketplace template's schema on v2 validation. Re-wraps the
   * "schema invalid" failure as a BadRequest with launch-friendly copy;
   * re-throws anything else untouched.
   */
  private assertV2Schema(schema: unknown): void {
    try {
      new TemplateService(this.rawDb).validateSchema(schema as string | Record<string, unknown>);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Template schema invalid')) {
        throw Errors.BadRequest('Invalid template schema (must be v2): ' + err.message);
      }
      throw err;
    }
  }

  /**
   * The one import path, for every kind (#293).
   *
   * Branches on `kind` because the two shapes are genuinely different
   * operations, not two flavours of one:
   *
   *   'templates' (1:1) — one catalogue row becomes ONE local `templates` row,
   *                       tracked by that row's id in `local_entity_id`.
   *   'statutory' (1:1) — the same shape, gated by the extended validator that
   *                       admits a statutory declaration.
   *   'comments'  (1:N) — one pack becomes N `comments` rows tagged with the
   *                       catalogue id, tracked by `row_count`.
   *
   * There is no generic fallthrough: writing the comments table because a kind
   * was unrecognised is precisely the failure the branch exists to prevent.
   */
  async importCatalogEntry(catalogId: string, userId: string = 'system'): Promise<{
    kind: 'comments' | 'templates' | 'statutory';
    localEntityId: string | null;
    rowCount: number;
  }> {
    const [entry] = await this.db
      .select()
      .from(marketplaceLibraries)
      .where(eq(marketplaceLibraries.id, catalogId))
      .limit(1);

    if (!entry) throw new Error('Marketplace entry not found');

    // Idempotent: a second import returns what the first one produced. It
    // returns the LOCAL content id, never the marker row's own id — the marker
    // id is not a handle on anything a caller can use.
    const [existing] = await this.db
      .select()
      .from(tenantLibraryImports)
      .where(and(
        eq(tenantLibraryImports.tenantId, this.tenantId),
        eq(tenantLibraryImports.libraryId, catalogId),
      ))
      .limit(1);

    if (existing) {
      // ⚠️ An uninstalled marker is NOT an install. It is the record of one that
      // ended, kept because it says which version this workspace was on and
      // because the unique index on (tenant_id, library_id) leaves no other way
      // back in. Returning it here — which is what this did — made an uninstall
      // permanent AND made the pack read as installed: the browse page offered
      // an update for something the workspace no longer had, and the template
      // picker told inspectors to "ask an administrator to reinstall it" about
      // something no administrator could do.
      if (existing.uninstalledAt === null) {
        return {
          kind:          entry.kind,
          localEntityId: existing.localEntityId,
          rowCount:      existing.rowCount,
        };
      }
      return reinstallCatalogEntry({
        db: this.db, rawDb: this.rawDb, tenantId: this.tenantId, bucket: this.bucket,
        entry, existing, userId, assertV2Schema: (s) => this.assertV2Schema(s),
      });
    }

    const now = new Date();
    let rowCount = 0;
    let localEntityId: string | null = null;

    if (entry.kind === 'statutory') {
      // A different validator, because the tenant-facing one refuses the
      // declaration this row carries — and it must keep refusing it, which is
      // why this branch does not reach for a flag on `assertV2Schema`. Plus the
      // half a validator cannot answer: whether the authority's own PDF is in
      // storage. Installed-but-unable-to-produce is the failure this pair exists
      // to prevent, and it is refused before any row is written.
      await assertStatutoryInstallable(this.bucket, entry.schema, PUBLISHED_FORM_VERSIONS,
        { db: this.db, tenantId: this.tenantId });
      localEntityId = await insertLocalTemplate(this.db, this.tenantId, entry.name, entry.schema, now, catalogueDescription(entry));
    } else if (entry.kind === 'templates') {
      // Spec 5B P3 — gate imports on v2 schema validation. The catalogue can
      // technically host any JSON; without this check a v1 (legacy
      // `type: 'rating'`) template would leak into a tenant and break the editor.
      this.assertV2Schema(entry.schema);
      localEntityId = await insertLocalTemplate(this.db, this.tenantId, entry.name, entry.schema, now, catalogueDescription(entry));
    } else if (entry.kind === 'comments') {
      const entries = parseLibraryComments(entry.schema);
      rowCount = await insertLibraryComments(this.rawDb, this.tenantId, catalogId, entries);
    } else {
      throw new Error(`Catalogue kind '${String(entry.kind)}' is not importable`);
    }

    await this.db.insert(tenantLibraryImports).values({
      id:             crypto.randomUUID(),
      tenantId:       this.tenantId,
      libraryId:      catalogId,
      importedSemver: entry.semver,
      importedAt:     now,
      rowCount,
      localEntityId,
    });

    await this.db
      .update(marketplaceLibraries)
      .set({ downloadCount: sql`${marketplaceLibraries.downloadCount} + 1`, updatedAt: now })
      .where(eq(marketplaceLibraries.id, catalogId));

    await writeImportHistory(this.db, this.tenantId, {
      // Keyed off what the import actually produced rather than off a list of
      // kind names: a 1:1 kind has a local row and a 1:N kind has a count, and a
      // name list here is one more place a new kind has to be remembered.
      templateId:    localEntityId,
      libraryId:     catalogId,
      action:        'install',
      sourceVersion: null,
      targetVersion: entry.semver,
      rowsAffected:  localEntityId !== null ? 1 : rowCount,
      metadata:      { name: entry.name, kind: entry.kind },
      userId,
    });

    return { kind: entry.kind, localEntityId, rowCount };
  }

    /**
     * Round 37 — "Update available" flow. Mechanics in `./marketplace/template-update`.
     */
    async updateTemplateImport(marketplaceId: string, userId: string = 'system'): Promise<{
        newLocalId: string;
        newName: string;
        fromSemver: string;
        toSemver: string;
        oldLocalId: string | null;
    }> {
        return updateTemplateImport({
            db: this.db,
            rawDb: this.rawDb,
            tenantId: this.tenantId,
            bucket: this.bucket,
            assertV2Schema: (schema) => this.assertV2Schema(schema),
        }, marketplaceId, userId);
    }

  /**
   * The one un-import path, for every kind.
   *
   * ⚠️ NO GENERIC FALLTHROUGH. `marketplace_libraries` has said so since it was
   * written -- "a silent one is how the wrong table gets written" -- and an
   * unknown kind therefore throws rather than quietly doing nothing, which
   * would leave a workspace looking uninstalled while its rows stayed.
   *
   * ⚠️ NOTHING IS DELETED FOR A 1:1 KIND, and deleting is not available anyway:
   * `inspections.template_id` carries a legacy foreign key, so D1 refuses to
   * remove a referenced row. It must survive regardless -- re-issuing a
   * delivered report reads the inspection's own snapshot, and for a statutory
   * form the rendered bytes live under a shared `_platform/` key that other
   * tenants read. Un-installing changes what is OFFERED, not what exists.
   */
  async uninstall(libraryId: string, userId: string = 'system'): Promise<{
    kind: 'comments' | 'templates' | 'statutory';
    rowsAffected: number;
  }> {
    const { lib, existing } = await resolveUninstall(this.db, this.tenantId, libraryId);
    const now = new Date();
    // Not initialised: every arm below either assigns it or throws, so a
    // starting value could only hide an arm that forgot to.
    let rowsAffected: number;

    if (lib.kind === 'statutory') {
      // Visibility only, and the strongest case for it: the revision this row
      // produces is still the right one for every inspection already dated
      // inside its window.
      rowsAffected = await retireLocalTemplate(this.db, this.tenantId, existing.localEntityId, now);
    } else if (lib.kind === 'templates') {
      rowsAffected = await retireLocalTemplate(this.db, this.tenantId, existing.localEntityId, now);
    } else if (lib.kind === 'comments') {
      // The 1:N half, and a real delete: a comment row is a copy of a pack
      // entry with no other reader. Rows the workspace wrote itself carry no
      // library_id and are out of range.
      rowsAffected = await deleteLibraryComments(this.db, this.tenantId, libraryId);
    } else {
      throw new Error(`Catalogue kind '${String(lib.kind)}' has no un-import path`);
    }

    await markImportUninstalled(this.db, this.tenantId, existing.id, now);
    await writeImportHistory(this.db, this.tenantId, {
      libraryId,
      templateId:    lib.kind === 'comments' ? null : existing.localEntityId,
      action:        'uninstall',
      sourceVersion: existing.importedSemver,
      targetVersion: null,
      rowsAffected,
      metadata:      { name: lib.name, kind: lib.kind },
      userId,
    });

    return { kind: lib.kind, rowsAffected };
  }

  // ─── The unified catalogue (marketplace_libraries) ───

  /**
   * Thin alias over `list()` for the kind-filtered `/libraries` route. It is an
   * alias rather than a second query so there is exactly one place that knows
   * how to read the catalogue — maintaining two was the defect this work
   * removes. The route's contract is an unpaginated array, so it asks for a
   * page large enough to be one.
   */
  async listLibraries(opts: { kind?: string } = {}) {
    const { rows } = await this.list({
      ...(opts.kind ? { kind: opts.kind as NonNullable<CatalogueBrowseOptions['kind']> } : {}),
      page:     1,
      pageSize: 1000,
    });
    return rows;
  }

  /** What a replace would cost, computed before anything is deleted (#348). */
  previewLibraryReplace(libraryId: string): Promise<LibraryReplacePreview> {
    return previewLibraryReplace(this.db, this.tenantId, libraryId);
  }

  /**
   * Sprint 2 S2-7 — Library update with explicit Append vs Replace mode.
   * The mechanics live in `marketplace/library-update.ts`; see there for what
   * each mode does to the rows a previous import created.
   */
  updateLibraryImport(
    libraryId: string,
    options: UpdateLibraryImportOptions = {},
  ): Promise<UpdateLibraryImportResult> {
    return updateLibraryImport(this.db, this.rawDb, this.tenantId, libraryId, options);
  }
}
