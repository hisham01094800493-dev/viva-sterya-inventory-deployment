import { describe, expect, it } from "vitest";
import { calculateInventoryPackaging, filterInventoryExportRows, isLotusReturnsWarehouse, sortInventoryRowsByCategory, summarizeInventoryBalanceTotals, type InventoryExportItem } from "./inventoryExport";

const row = (code: string, name: string, category?: string): InventoryExportItem => ({
  code, name, category: category ?? "", unit: "قطعة", currentStock: 1, reorderLevel: 0, unitPrice: 1,
});

describe("sortInventoryRowsByCategory", () => {
  it("sorts by Arabic category, then name, then code without mutating input", () => {
    const input = [row("20", "زجاج", "تشطيبات"), row("2", "ألف", "كهرباء"), row("1", "ألف", "كهرباء"), row("3", "حديد")];
    const sorted = sortInventoryRowsByCategory(input);
    expect(sorted.map(item => item.code)).toEqual(["20", "1", "2", "3"]);
    expect(input.map(item => item.code)).toEqual(["20", "2", "1", "3"]);
  });

  it("uses بدون تصنيف for missing categories", () => {
    const sorted = sortInventoryRowsByCategory([row("1", "صنف", ""), row("2", "صنف", "كهرباء")]);
    expect(sorted.map(item => item.category)).toEqual(["كهرباء", ""]);
  });
});

describe("filterInventoryExportRows", () => {
  it("filters by category and removes zero stock while keeping negative balances", () => {
    const rows = [
      { ...row("CER-1", "سيراميك أرضيات", "سيراميك"), currentStock: 12 },
      { ...row("CER-2", "سيراميك حوائط", "سيراميك"), currentStock: 0 },
      { ...row("ELE-1", "كشاف", "كهرباء"), currentStock: 5 },
      { ...row("CER-3", "سيراميك مرتجع", "سيراميك"), currentStock: -2 },
    ];
    expect(filterInventoryExportRows(rows, { category: "سيراميك" }).map(item => item.code)).toEqual(["CER-1", "CER-3"]);
    expect(filterInventoryExportRows(rows, { category: "سيراميك", excludeZeroStock: false }).map(item => item.code)).toEqual(["CER-1", "CER-2", "CER-3"]);
  });

  it("filters by multiple selected categories", () => {
    const rows = [row("CER-1", "بلاط", "سيراميك"), row("ELE-1", "كشاف", "كهرباء"), row("STE-1", "حديد", "حديد")];
    expect(filterInventoryExportRows(rows, { category: ["سيراميك", "كهرباء"] }).map(item => item.code)).toEqual(["CER-1", "ELE-1"]);
  });
});

describe("summarizeInventoryBalanceTotals", () => {
  it("aggregates count and meter stocks while ignoring unrelated units", () => {
    expect(summarizeInventoryBalanceTotals([
      { unit: "عدد", currentStock: 3370 },
      { unit: "قطعة", currentStock: 12 },
      { unit: "متر", currentStock: 100.288 },
      { unit: "م²", currentStock: 23625 },
      { unit: "طن", currentStock: 8 },
      { unit: "عدد", currentStock: Number.NaN },
    ])).toEqual({ count: 3382, meters: 23725.288 });
  });
});

describe("isLotusReturnsWarehouse", () => {
  it.each([
    ["Lotus", "مرتجعات Lotus"],
    ["Louts", "مخزن المرتجع"],
    ["LOTUS", "Lotus Returns"],
    ["مشروع لوتس", "مرتجعات"],
  ])("marks %s returns warehouse as used", (project, warehouse) => {
    expect(isLotusReturnsWarehouse(project, warehouse)).toBe(true);
  });

  it("does not mark a normal Lotus warehouse", () => {
    expect(isLotusReturnsWarehouse("Lotus", "المخزن الرئيسي")).toBe(false);
  });

  it("does not mark a returns warehouse in another project", () => {
    expect(isLotusReturnsWarehouse("Viva", "مرتجعات")).toBe(false);
  });

  it("does not mark all warehouses when no warehouse is selected", () => {
    expect(isLotusReturnsWarehouse("Lotus", "")).toBe(false);
    expect(isLotusReturnsWarehouse("Lotus", "كل المخازن")).toBe(false);
  });
});

describe("calculateInventoryPackaging", () => {
  it("calculates cartons from square-meter stock and pallets", () => {
    expect(calculateInventoryPackaging({ currentStock: 10, unit: "م²", areaPerCarton: 1.44, cartonsPerPallet: 48, tilesPerCarton: null })).toEqual({ cartonCount: 7, palletCount: 1 });
  });

  it("calculates cartons from piece stock", () => {
    expect(calculateInventoryPackaging({ currentStock: 17, unit: "قطعة", tilesPerCarton: 8, cartonsPerPallet: 10, areaPerCarton: null })).toEqual({ cartonCount: 3, palletCount: 1 });
  });

  it("uses quantity per carton for regular unit stock", () => {
    expect(calculateInventoryPackaging({ currentStock: 25, unit: "عدد", quantityPerCarton: 12, tilesPerCarton: null, cartonsPerPallet: 10, areaPerCarton: null })).toEqual({ cartonCount: 3, palletCount: 1 });
  });

  it("keeps calculating legacy square-meter packaging from pallet area", () => {
    expect(calculateInventoryPackaging({ currentStock: 100, unit: "م²", palletAreaM2: 50, cartonsPerPallet: 40, areaPerCarton: null, tilesPerCarton: null })).toEqual({ cartonCount: 80, palletCount: 2 });
  });

  it("returns null when packaging data is incomplete", () => {
    expect(calculateInventoryPackaging({ currentStock: 20, unit: "م²", areaPerCarton: null, tilesPerCarton: null, cartonsPerPallet: null })).toEqual({ cartonCount: null, palletCount: null });
    expect(calculateInventoryPackaging({ currentStock: 0, unit: "قطعة", tilesPerCarton: 8, cartonsPerPallet: 10, areaPerCarton: null })).toEqual({ cartonCount: null, palletCount: null });
  });
});
