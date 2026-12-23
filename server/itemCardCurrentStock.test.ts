import { describe, expect, it } from "vitest";
import { buildItemCardMovementRows } from "../client/src/lib/inventoryExportFiles";
import {
  resolveItemCardCurrentStock,
  resolveItemCardMovementProjectId,
  resolveItemListCurrentStocks,
} from "./db";
import { resolveItemListMovementTotals } from "./itemListMovementTotals";

describe("رصيد كارت الصنف", () => {
  it("يعرض رصيد مخزن مقداره واحد بدل الرصيد التجميعي القديم اثنين بعد إضافة واحدة", () => {
    const currentStock = resolveItemCardCurrentStock("2.000", [
      { warehouseId: 7, currentStock: "1.000" },
    ]);
    const card = {
      item: { initialStock: "0.000", currentStock, unitPrice: "0.00" },
      additions: [{ date: "2026-11-24", quantity: "1.000" }],
      disbursements: [],
      returns: [],
    } as any;

    expect(currentStock).toBe("1.000");
    expect(buildItemCardMovementRows(card).map(row => row.runningStock)).toEqual([
      0, 1,
    ]);
  });

  it("يجمع أرصدة المخازن المسموح بها فقط", () => {
    const balances = [
      { warehouseId: 7, currentStock: "1.250" },
      { warehouseId: 8, currentStock: "2.750" },
    ];

    expect(resolveItemCardCurrentStock("9.000", balances)).toBe("4.000");
    expect(resolveItemCardCurrentStock("9.000", balances, [7])).toBe("1.250");
    expect(resolveItemCardCurrentStock("9.000", balances, [9])).toBe("0.000");
  });

  it("يعرض بطاقة القائمة رصيد المخزن 1 بدل الإجمالي القديم 2", () => {
    const [item] = resolveItemListCurrentStocks(
      [{ id: 180001, name: "لوحة كهرباء", currentStock: "2.000" }],
      [{ itemId: 180001, warehouseId: 7, currentStock: "1.000" }]
    );

    expect(item?.currentStock).toBe("1.000");
  });

  it("يعرض في بحث كارت الصنف رصيد المخزن النشط بدل items.current_stock القديم", () => {
    const [item] = resolveItemListCurrentStocks(
      [{ id: 180760, code: "20021", name: "ابلايت قراية جنب السرير", currentStock: "6.000" }],
      [
        { itemId: 180760, warehouseId: 240011, currentStock: "0.000" },
        { itemId: 180760, warehouseId: 240071, currentStock: "0.000" },
        { itemId: 180760, warehouseId: 240073, currentStock: "2.000" },
      ],
      [240073]
    );

    expect(item?.currentStock).toBe("2.000");
  });

  it("يعرض تقرير القائمة أرصدة المخازن المصرح بها بدل الرصيد التجميعي القديم", () => {
    const items = [{ id: 180002, name: "فانة تكييف", currentStock: "420.000" }];
    const balances = [
      { itemId: 180002, warehouseId: 7, currentStock: "100.000" },
      { itemId: 180002, warehouseId: 8, currentStock: "110.000" },
    ];

    expect(resolveItemListCurrentStocks(items, balances, [7])[0]?.currentStock).toBe("100.000");
    expect(resolveItemListCurrentStocks(items, balances)[0]?.currentStock).toBe("210.000");
  });

  it("يحصر حركات البطاقة بمشروع الصنف عند غياب نطاق مشروع من الطلب", () => {
    expect(resolveItemCardMovementProjectId(undefined, 8)).toBe(8);
    expect(resolveItemCardMovementProjectId(9, 8)).toBe(9);
  });

  it("يعرض وارد كل صنف من سطره في الإذن لا من إجمالي الإذن", () => {
    const items = [
      { id: 180001, code: "180001", projectId: 7, incomingStock: "2.000", outgoingStock: "0.000" },
      { id: 180002, code: "180002", projectId: 7, incomingStock: "2.000", outgoingStock: "0.000" },
    ];
    const additions = [
      { projectId: 7, itemCode: "180001", quantity: "1.000" },
      { projectId: 7, itemCode: "180002", quantity: "1.000" },
      { projectId: 8, itemCode: "180001", quantity: "9.000" },
    ];

    const totals = resolveItemListMovementTotals(items, additions, [
      { projectId: 7, itemCode: "180001", quantity: "0.250" },
    ]);

    expect(totals.map(item => item.incomingStock)).toEqual(["1.000", "1.000"]);
    expect(totals.map(item => item.outgoingStock)).toEqual(["0.250", "0.000"]);
  });

  it("يحافظ على رصيد مخزن صريح صفرًا، ويستخدم الحقل القديم فقط عند غياب سجلات المخازن", () => {
    expect(
      resolveItemCardCurrentStock("2.000", [
        { warehouseId: 7, currentStock: "0.000" },
      ])
    ).toBe("0.000");
    expect(resolveItemCardCurrentStock("2.000", [])).toBe("2.000");
  });
});
