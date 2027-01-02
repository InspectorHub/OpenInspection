ALTER TABLE `marketplace_libraries` ADD `description` text;
--> statement-breakpoint
-- Clear the legacy catalogue rows that predate the shipped fixtures: the
-- twelve kind='templates' rows carried over from the retired
-- marketplace_templates table, plus the legacy Standard Residential Comments
-- pack. They are stale small templates (several duplicate the auto-seeded
-- starters under the same name), carry no description, and are not owned by
-- the seeder, so nothing would ever refresh them. Three of the names
-- (Condominium Inspection, Wind Mitigation Survey, Septic System
-- Inspection) are now shipped as maintained fixtures; deleting the legacy
-- row lets the seeder insert the fixture fresh under the same name.
--
-- A row is hard-deleted only when nothing references it: no import marker,
-- no import history, and no imported comment rows. A referenced row is
-- delisted instead, which is visibility only -- existing installs keep
-- working, and an operator can relist it through the platform admin
-- surface. This is a one-time migration rather than a seeder rule so that
-- relisting is not undone by the next sweep. The semver guard keeps both
-- statements to the legacy rows: a same-named entry at any other version
-- (including the shipped 1.0.1 fixtures) is untouched. An already-delisted
-- row with references keeps its original timestamp; one without references
-- is deleted like the rest. The three names now shipped as maintained
-- fixtures are absent from the UPDATE: a referenced legacy row under one of
-- those names stays listed, and the seeder refreshes it to the fixture.
--
-- One referenced row is still garbage rather than an install: a legacy
-- comments pack a workspace imported and never touched. That install is
-- removed first, but only when it is provably unused, all-or-nothing per
-- workspace: every imported row is still present (count equals the
-- marker's row_count), none was edited (edited_at is null and every text
-- still matches a pack entry verbatim), none was ever inserted from the
-- library drawer (no comment_usage row), and no inspection result was
-- synced at or after the import -- the usage record alone is not proof,
-- because the drawer's touch is fire-and-forget and an offline insert
-- records nothing until sync, but every insert into an inspection
-- persists through inspection_results, so a workspace with no result
-- synced since the import cannot have put one of these comments into a
-- report. A workspace that edited or used any of it keeps its
-- comments, its marker, and its history, and the pack is delisted for it
-- by the UPDATE below. The marker and history of a removed install go
-- with it, so the catalogue row itself becomes unreferenced and is
-- deleted rather than delisted. A marker whose comments are already gone
-- (uninstalled, or deleted by the workspace) is likewise removed with
-- its history: the pack it points at is being retired either way.
DELETE FROM `comments`
WHERE `library_id` IN (
    SELECT `id` FROM `marketplace_libraries`
    WHERE `kind` = 'comments'
      AND `name` = 'Standard Residential Comments'
      AND `semver` = '1.0.0'
  )
  AND `tenant_id` IN (
    SELECT `marker`.`tenant_id`
    FROM `tenant_library_imports` AS `marker`
    WHERE `marker`.`library_id` = `comments`.`library_id`
      AND `marker`.`row_count` > 0
      AND (
        SELECT COUNT(*) FROM `comments` AS `own`
        WHERE `own`.`tenant_id` = `marker`.`tenant_id`
          AND `own`.`library_id` = `marker`.`library_id`
      ) = `marker`.`row_count`
      AND NOT EXISTS (
        SELECT 1 FROM `comments` AS `own`
        WHERE `own`.`tenant_id` = `marker`.`tenant_id`
          AND `own`.`library_id` = `marker`.`library_id`
          AND (
            `own`.`edited_at` IS NOT NULL
            OR NOT EXISTS (
              SELECT 1
              FROM `marketplace_libraries` AS `pack`,
                   json_each(`pack`.`schema`, '$.comments') AS `entry`
              WHERE `pack`.`id` = `marker`.`library_id`
                AND json_extract(`entry`.`value`, '$.text') = `own`.`text`
            )
          )
      )
      AND NOT EXISTS (
        SELECT 1 FROM `comment_usage`
        WHERE `comment_usage`.`comment_id` IN (
          SELECT `own`.`id` FROM `comments` AS `own`
          WHERE `own`.`tenant_id` = `marker`.`tenant_id`
            AND `own`.`library_id` = `marker`.`library_id`
        )
      )
      AND NOT EXISTS (
        SELECT 1 FROM `inspection_results`
        WHERE `inspection_results`.`tenant_id` = `marker`.`tenant_id`
          AND `inspection_results`.`last_synced_at` >= `marker`.`imported_at`
      )
  );
--> statement-breakpoint
DELETE FROM `tenant_library_imports`
WHERE `library_id` IN (
    SELECT `id` FROM `marketplace_libraries`
    WHERE `kind` = 'comments'
      AND `name` = 'Standard Residential Comments'
      AND `semver` = '1.0.0'
  )
  AND NOT EXISTS (
    SELECT 1 FROM `comments`
    WHERE `comments`.`tenant_id` = `tenant_library_imports`.`tenant_id`
      AND `comments`.`library_id` = `tenant_library_imports`.`library_id`
  );
--> statement-breakpoint
DELETE FROM `tenant_marketplace_import_history`
WHERE `library_id` IN (
    SELECT `id` FROM `marketplace_libraries`
    WHERE `kind` = 'comments'
      AND `name` = 'Standard Residential Comments'
      AND `semver` = '1.0.0'
  )
  AND NOT EXISTS (
    SELECT 1 FROM `tenant_library_imports`
    WHERE `tenant_library_imports`.`tenant_id` =
          `tenant_marketplace_import_history`.`tenant_id`
      AND `tenant_library_imports`.`library_id` =
          `tenant_marketplace_import_history`.`library_id`
  );
--> statement-breakpoint
DELETE FROM `marketplace_libraries`
WHERE `semver` = '1.0.0'
  AND (
    (`kind` = 'templates' AND `name` IN (
      'Commercial Property Inspection',
      'Condominium Inspection',
      'Mold Inspection',
      'New Construction Final Walkthrough',
      'New Construction Pre-Drywall Inspection',
      'Pre-Listing Inspection',
      'Radon Measurement Report',
      'Septic System Inspection',
      'Sewer Scope Inspection',
      'Standard Residential Inspection',
      'TREC REI 7-6 Inspection Report',
      'Wind Mitigation Survey'
    ))
    OR (`kind` = 'comments' AND `name` = 'Standard Residential Comments')
  )
  AND NOT EXISTS (
    SELECT 1 FROM `tenant_library_imports`
    WHERE `tenant_library_imports`.`library_id` = `marketplace_libraries`.`id`
  )
  AND NOT EXISTS (
    SELECT 1 FROM `tenant_marketplace_import_history`
    WHERE `tenant_marketplace_import_history`.`library_id` = `marketplace_libraries`.`id`
  )
  AND NOT EXISTS (
    SELECT 1 FROM `comments`
    WHERE `comments`.`library_id` = `marketplace_libraries`.`id`
  );
--> statement-breakpoint
UPDATE `marketplace_libraries`
SET `delisted_at` = CAST(strftime('%s', 'now') AS INTEGER) * 1000,
    `updated_at` = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE `semver` = '1.0.0'
  AND `delisted_at` IS NULL
  AND (
    (`kind` = 'templates' AND `name` IN (
      'Commercial Property Inspection',
      'Mold Inspection',
      'New Construction Final Walkthrough',
      'New Construction Pre-Drywall Inspection',
      'Pre-Listing Inspection',
      'Radon Measurement Report',
      'Sewer Scope Inspection',
      'Standard Residential Inspection',
      'TREC REI 7-6 Inspection Report'
    ))
    OR (`kind` = 'comments' AND `name` = 'Standard Residential Comments')
  );
