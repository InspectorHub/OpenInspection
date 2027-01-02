ALTER TABLE `marketplace_libraries` ADD `description` text;
--> statement-breakpoint
-- Delist the legacy catalogue rows that predate the shipped fixtures: the
-- twelve kind='templates' rows carried over from the retired
-- marketplace_templates table, plus the legacy Standard Residential Comments
-- pack. They are stale small templates (several duplicate the auto-seeded
-- starters under the same name), carry no description, and are not owned by
-- the seeder, so nothing would ever refresh them. Delisting is visibility
-- only: existing installs keep working, and an operator can relist an entry
-- through the platform admin surface. This is a one-time migration rather
-- than a seeder rule so that relisting is not undone by the next sweep.
-- The semver and delisted_at guards keep it to the legacy rows: a row an
-- operator already delisted (the old TREC entry) keeps its original
-- timestamp, and a same-named entry at any other version is untouched.
UPDATE `marketplace_libraries`
SET `delisted_at` = CAST(strftime('%s', 'now') AS INTEGER) * 1000,
    `updated_at` = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE `semver` = '1.0.0'
  AND `delisted_at` IS NULL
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
  );
