-- Explicit-price marker for inspections: is_price_set distinguishes a $0
-- order price somebody set from the price_cents cache's untouched 0
-- default ("not priced yet"), which the dashboard renders as no price.
-- A nonzero cached price could only have got there by being set, so those
-- rows are marked; a cached 0 stays unmarked because the two meanings
-- cannot be told apart after the fact.
ALTER TABLE `inspections` ADD `is_price_set` integer DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE `inspections` SET `is_price_set` = 1 WHERE `price_cents` <> 0;
