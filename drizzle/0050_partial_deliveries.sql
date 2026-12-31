CREATE TABLE IF NOT EXISTS `partial_delivery_orders` (
  `id` varchar(100) NOT NULL,
  `project_id` int DEFAULT NULL,
  `order_number` varchar(120) NOT NULL,
  `supplier_name` varchar(255) NOT NULL,
  `order_date` varchar(32) NOT NULL,
  `expected_date` varchar(32) DEFAULT NULL,
  `notes` text NOT NULL,
  `lines_json` text NOT NULL,
  `created_by_user_id` int NOT NULL,
  `updated_by_user_id` int NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `pdo_project_updated_idx` (`project_id`, `updated_at`),
  KEY `pdo_creator_idx` (`created_by_user_id`)
);
