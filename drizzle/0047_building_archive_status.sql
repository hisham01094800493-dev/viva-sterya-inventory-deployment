-- Allow safe building deletion by archiving buildings instead of using the legacy inactive state.
UPDATE `buildings` SET `status` = 'active' WHERE `status` = 'inactive';--> statement-breakpoint
ALTER TABLE `buildings` MODIFY COLUMN `status` enum('active','archived') NOT NULL DEFAULT 'active';
