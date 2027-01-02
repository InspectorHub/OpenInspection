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
      'TREC REI 7-6 Inspection Report',
      'Wind Mitigation Survey'
    ))
    OR (`kind` = 'comments' AND `name` = 'Standard Residential Comments')
  );
