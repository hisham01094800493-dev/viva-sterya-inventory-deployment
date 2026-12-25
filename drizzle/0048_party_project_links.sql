-- Scope customers and suppliers to projects without duplicating the global directory records.
CREATE TABLE `customer_projects` (
  `id` int AUTO_INCREMENT NOT NULL,
  `customer_id` int NOT NULL,
  `project_id` int NOT NULL,
  CONSTRAINT `customer_projects_id` PRIMARY KEY(`id`),
  CONSTRAINT `customer_projects_customer_project_uq` UNIQUE(`customer_id`,`project_id`)
);--> statement-breakpoint
CREATE INDEX `customer_projects_project_id_idx` ON `customer_projects` (`project_id`);--> statement-breakpoint
CREATE TABLE `supplier_projects` (
  `id` int AUTO_INCREMENT NOT NULL,
  `supplier_id` int NOT NULL,
  `project_id` int NOT NULL,
  CONSTRAINT `supplier_projects_id` PRIMARY KEY(`id`),
  CONSTRAINT `supplier_projects_supplier_project_uq` UNIQUE(`supplier_id`,`project_id`)
);--> statement-breakpoint
CREATE INDEX `supplier_projects_project_id_idx` ON `supplier_projects` (`project_id`);--> statement-breakpoint
INSERT IGNORE INTO `customer_projects` (`customer_id`, `project_id`)
SELECT DISTINCT `customer_id`, `project_id` FROM `disbursements`
WHERE `customer_id` IS NOT NULL AND `project_id` IS NOT NULL;--> statement-breakpoint
INSERT IGNORE INTO `customer_projects` (`customer_id`, `project_id`)
SELECT DISTINCT `from_customer_id`, `project_id` FROM `transfers`
WHERE `from_customer_id` IS NOT NULL AND `project_id` IS NOT NULL;--> statement-breakpoint
INSERT IGNORE INTO `customer_projects` (`customer_id`, `project_id`)
SELECT DISTINCT `to_customer_id`, `project_id` FROM `transfers`
WHERE `to_customer_id` IS NOT NULL AND `project_id` IS NOT NULL;--> statement-breakpoint
INSERT IGNORE INTO `supplier_projects` (`supplier_id`, `project_id`)
SELECT DISTINCT `supplier_id`, `project_id` FROM `additions`
WHERE `supplier_id` IS NOT NULL AND `project_id` IS NOT NULL;
