ALTER TABLE `items`
  ADD COLUMN `pallet_area_m2` decimal(10,3) NULL AFTER `unit`,
  ADD COLUMN `cartons_per_pallet` int NULL AFTER `pallet_area_m2`;
