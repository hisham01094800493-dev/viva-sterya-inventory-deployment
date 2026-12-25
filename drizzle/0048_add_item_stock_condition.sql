-- حالة الصنف تُحفظ على بطاقة الصنف لتظهر حتى مع الرصيد الأولي.
-- العمود اختياري للحفاظ على الأصناف القديمة دون تعبئة تلقائية أو تعديل أرصدتها.
ALTER TABLE `items` ADD COLUMN `stock_condition` varchar(16) NULL AFTER `area_per_carton`;
