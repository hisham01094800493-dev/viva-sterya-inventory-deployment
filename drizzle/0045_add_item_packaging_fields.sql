-- بيانات التعبئة الخاصة بالصنف: كمية الوحدات ومساحة الكرتونة.
-- cartons_per_pallet موجودة مسبقًا في 0043_add_pallet_area_m2.sql.
ALTER TABLE `items`
  ADD COLUMN `tiles_per_carton` decimal(10,3) NULL AFTER `spec_group_key`,
  ADD COLUMN `area_per_carton` decimal(10,3) NULL AFTER `tiles_per_carton`;
