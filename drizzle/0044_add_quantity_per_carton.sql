ALTER TABLE `items`
  ADD COLUMN `quantity_per_carton` decimal(12,3) NULL AFTER `cartons_per_pallet`;
