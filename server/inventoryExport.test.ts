import { describe, expect, it } from "vitest";
import { buildInventoryExportRows, buildInventoryPdfRows, consolidateInventoryRows, mapInventoryReportStocks, prioritizeInventoryRowsForWarehouse, resolveInventoryReportStock, shouldAutoSelectDefaultInventoryWarehouse } from "../client/src/lib/inventoryExport";

describe("تصدير بيانات المخزون", () => {
  const items = [{ code: "A-1", name: "صنف تجريبي", category: "مكتبي", unit: "قطعة", currentStock: 4, reorderLevel: 1, unitPrice: 12.5, imageUrl: "https://example.com/item.png" }];

  it("لا يعيد اختيار المخزن الافتراضي بعد اختيار كل المخازن يدويًا", () => {
    expect(shouldAutoSelectDefaultInventoryWarehouse(null, false, 2)).toBe(true);
    expect(shouldAutoSelectDefaultInventoryWarehouse(null, true, 2)).toBe(false);
    expect(shouldAutoSelectDefaultInventoryWarehouse(7, false, 2)).toBe(false);
    expect(shouldAutoSelectDefaultInventoryWarehouse(null, false, 0)).toBe(false);
  });

  it("يوحد الصفوف ذات كود الصنف المتكرر ولا يضاعف الرصيد في التقرير", () => {
    const rows = consolidateInventoryRows([
      { ...items[0], id: 1, code: "A-1", currentStock: 4 },
      { ...items[0], id: 2, code: "a-1", currentStock: 4, imageUrl: null },
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ code: "A-1", currentStock: 4 });
  });

  it("يستخدم رصيد المخزن المختار للتقرير بدل إجمالي المخازن المتاحة", () => {
    const selectedWarehouseStocks = [{ id: 1, currentStock: "210.000" }];
    const allWarehouseStocks = [{ id: 1, currentStock: "420.000" }];

    expect(mapInventoryReportStocks(7, selectedWarehouseStocks, allWarehouseStocks).get(1)).toBe(210);
    expect(mapInventoryReportStocks(null, selectedWarehouseStocks, allWarehouseStocks).get(1)).toBe(420);
  });

  it("يفضل سجل الصنف الذي له رصيد في المخزن المختار قبل توحيد الكود", () => {
    const rows = prioritizeInventoryRowsForWarehouse(
      [{ id: 1, warehouseId: 8 }, { id: 2, warehouseId: 7 }],
      7,
      new Set([1]),
    );

    expect(rows.map(row => row.id)).toEqual([1, 2]);
  });

  it("يحافظ على الرصيد المخزن عند غياب سجل المخزن ولا يستبدل الصفر الصريح", () => {
    const stocks = new Map([[10, 0]]);

    expect(resolveInventoryReportStock({ id: 10, warehouseId: 7, currentStock: 9 }, 7, stocks)).toBe(0);
    expect(resolveInventoryReportStock({ id: 11, warehouseId: 7, currentStock: 674.4 }, 7, stocks)).toBe(674.4);
    expect(resolveInventoryReportStock({ id: 12, warehouseId: 8, currentStock: 15 }, 7, stocks)).toBe(0);
  });

  it("يبني صف Excel بالسعر وقيمة المخزون ورابط الصورة", () => {
    expect(buildInventoryExportRows(items)[0]).toMatchObject({ "سعر الوحدة": 12.5, "قيمة المخزون": 50, "رابط الصورة": "https://example.com/item.png" });
  });

  it("يبني صف PDF يتضمن صورة الصنف", () => {
    const rows = buildInventoryPdfRows(items, value => value.toFixed(2));
    expect(rows[0]?.[7]).toBe("50.00");
    expect(rows[0]?.[8]).toContain("<img src=\"https://example.com/item.png\"");
  });
});
