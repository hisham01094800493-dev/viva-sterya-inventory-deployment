-- إصلاح تراكمي لأعمدة التعبئة في جدول items.
-- ملفا 0043_add_pallet_area_m2 و0044_add_quantity_per_carton موجودان في
-- المشروع لكنهما غير مسجلين في سجل Drizzle، فلا يطبّقهما الـ migrator أبدًا،
-- بينما يعتمد ترحيل 0045 على أعمدة التغليف. هذا الترحيل المسجل يضيف أي عمود
-- ناقص من أعمدة التعبئة الخمسة دون تعديل أي بيانات أو أرصدة موجودة.
ALTER TABLE `items`
  ADD COLUMN `pallet_area_m2` decimal(10,3) NULL AFTER `unit`,
  ADD COLUMN `cartons_per_pallet` int NULL AFTER `pallet_area_m2`,
  ADD COLUMN `quantity_per_carton` decimal(12,3) NULL AFTER `cartons_per_pallet`,
  ADD COLUMN `tiles_per_carton` decimal(10,3) NULL AFTER `spec_group_key`,
  ADD COLUMN `area_per_carton` decimal(10,3) NULL AFTER `tiles_per_carton`;
