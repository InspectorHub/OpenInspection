-- The catalogue is keyed by name, but nothing enforced it: the seeder reads
-- the existing names and inserts the missing packs, so two concurrent sweeps
-- could both insert the same pack under different ids and split every
-- tenant_library_imports reference between the copies. Merge any duplicates
-- that race already created (earliest row wins, ties broken by id), keeping
-- import and history references pointed at the surviving row, then make the
-- name unique so the seeder's conflict-ignoring insert closes the race.
UPDATE `marketplace_libraries`
SET `download_count` = `download_count` + COALESCE((
  SELECT SUM(`dup`.`download_count`) FROM `marketplace_libraries` `dup`
  WHERE `dup`.`name` = `marketplace_libraries`.`name`
    AND `dup`.`id` <> `marketplace_libraries`.`id`
), 0)
WHERE NOT EXISTS (
  SELECT 1 FROM `marketplace_libraries` `earlier`
  WHERE `earlier`.`name` = `marketplace_libraries`.`name`
    AND (`earlier`.`created_at` < `marketplace_libraries`.`created_at`
      OR (`earlier`.`created_at` = `marketplace_libraries`.`created_at`
        AND `earlier`.`id` < `marketplace_libraries`.`id`))
);--> statement-breakpoint
DELETE FROM `tenant_library_imports`
WHERE EXISTS (
    SELECT 1 FROM `tenant_library_imports` `other`
    JOIN `marketplace_libraries` `mine` ON `mine`.`id` = `tenant_library_imports`.`library_id`
    JOIN `marketplace_libraries` `theirs` ON `theirs`.`id` = `other`.`library_id`
    WHERE `other`.`tenant_id` = `tenant_library_imports`.`tenant_id`
      AND `other`.`id` <> `tenant_library_imports`.`id`
      AND `theirs`.`name` = `mine`.`name`
      AND (
        -- The canonical row's marker wins over any duplicate's.
        (NOT EXISTS (
          SELECT 1 FROM `marketplace_libraries` `earlier`
          WHERE `earlier`.`name` = `theirs`.`name`
            AND (`earlier`.`created_at` < `theirs`.`created_at`
              OR (`earlier`.`created_at` = `theirs`.`created_at`
                AND `earlier`.`id` < `theirs`.`id`))
        ) AND EXISTS (
          SELECT 1 FROM `marketplace_libraries` `earlier`
          WHERE `earlier`.`name` = `mine`.`name`
            AND (`earlier`.`created_at` < `mine`.`created_at`
              OR (`earlier`.`created_at` = `mine`.`created_at`
                AND `earlier`.`id` < `mine`.`id`))
        ))
        -- With no canonical marker, the earliest duplicate marker wins, so
        -- remapping the survivor cannot collide on (tenant_id, library_id).
        OR (`other`.`imported_at` < `tenant_library_imports`.`imported_at`
          OR (`other`.`imported_at` = `tenant_library_imports`.`imported_at`
            AND `other`.`id` < `tenant_library_imports`.`id`))
          AND EXISTS (
            SELECT 1 FROM `marketplace_libraries` `earlier`
            WHERE `earlier`.`name` = `mine`.`name`
              AND (`earlier`.`created_at` < `mine`.`created_at`
                OR (`earlier`.`created_at` = `mine`.`created_at`
                  AND `earlier`.`id` < `mine`.`id`))
          )
      )
  );--> statement-breakpoint
UPDATE `tenant_library_imports`
SET `library_id` = (
  SELECT `canonical`.`id` FROM `marketplace_libraries` `dup`
  JOIN `marketplace_libraries` `canonical` ON `canonical`.`name` = `dup`.`name`
  WHERE `dup`.`id` = `tenant_library_imports`.`library_id`
    AND NOT EXISTS (
      SELECT 1 FROM `marketplace_libraries` `earlier`
      WHERE `earlier`.`name` = `canonical`.`name`
        AND (`earlier`.`created_at` < `canonical`.`created_at`
          OR (`earlier`.`created_at` = `canonical`.`created_at`
            AND `earlier`.`id` < `canonical`.`id`))
    )
)
WHERE `library_id` IN (
  SELECT `dup`.`id` FROM `marketplace_libraries` `dup`
  WHERE EXISTS (
    SELECT 1 FROM `marketplace_libraries` `earlier`
    WHERE `earlier`.`name` = `dup`.`name`
      AND (`earlier`.`created_at` < `dup`.`created_at`
        OR (`earlier`.`created_at` = `dup`.`created_at` AND `earlier`.`id` < `dup`.`id`))
  )
);--> statement-breakpoint
UPDATE `tenant_marketplace_import_history`
SET `library_id` = (
  SELECT `canonical`.`id` FROM `marketplace_libraries` `dup`
  JOIN `marketplace_libraries` `canonical` ON `canonical`.`name` = `dup`.`name`
  WHERE `dup`.`id` = `tenant_marketplace_import_history`.`library_id`
    AND NOT EXISTS (
      SELECT 1 FROM `marketplace_libraries` `earlier`
      WHERE `earlier`.`name` = `canonical`.`name`
        AND (`earlier`.`created_at` < `canonical`.`created_at`
          OR (`earlier`.`created_at` = `canonical`.`created_at`
            AND `earlier`.`id` < `canonical`.`id`))
    )
)
WHERE `library_id` IN (
  SELECT `dup`.`id` FROM `marketplace_libraries` `dup`
  WHERE EXISTS (
    SELECT 1 FROM `marketplace_libraries` `earlier`
    WHERE `earlier`.`name` = `dup`.`name`
      AND (`earlier`.`created_at` < `dup`.`created_at`
        OR (`earlier`.`created_at` = `dup`.`created_at` AND `earlier`.`id` < `dup`.`id`))
  )
);--> statement-breakpoint
UPDATE `comments`
SET `library_id` = (
  SELECT `canonical`.`id` FROM `marketplace_libraries` `dup`
  JOIN `marketplace_libraries` `canonical` ON `canonical`.`name` = `dup`.`name`
  WHERE `dup`.`id` = `comments`.`library_id`
    AND NOT EXISTS (
      SELECT 1 FROM `marketplace_libraries` `earlier`
      WHERE `earlier`.`name` = `canonical`.`name`
        AND (`earlier`.`created_at` < `canonical`.`created_at`
          OR (`earlier`.`created_at` = `canonical`.`created_at`
            AND `earlier`.`id` < `canonical`.`id`))
    )
)
WHERE `library_id` IN (
  SELECT `dup`.`id` FROM `marketplace_libraries` `dup`
  WHERE EXISTS (
    SELECT 1 FROM `marketplace_libraries` `earlier`
    WHERE `earlier`.`name` = `dup`.`name`
      AND (`earlier`.`created_at` < `dup`.`created_at`
        OR (`earlier`.`created_at` = `dup`.`created_at` AND `earlier`.`id` < `dup`.`id`))
  )
);--> statement-breakpoint
DELETE FROM `marketplace_libraries`
WHERE EXISTS (
  SELECT 1 FROM `marketplace_libraries` `earlier`
  WHERE `earlier`.`name` = `marketplace_libraries`.`name`
    AND (`earlier`.`created_at` < `marketplace_libraries`.`created_at`
      OR (`earlier`.`created_at` = `marketplace_libraries`.`created_at`
        AND `earlier`.`id` < `marketplace_libraries`.`id`))
);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_marketplace_libraries_name` ON `marketplace_libraries` (`name`);
