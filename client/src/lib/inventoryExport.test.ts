import { describe, expect, it } from "vitest";
import { calculateCartonCount, calculatePalletCount, isLotusReturnsWarehouse, sortInventoryRowsByCategory, type InventoryExportItem } from "./inventoryExport";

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

describe("calculatePalletCount", () => {
  it("divides square-meter stock by the pallet reference area", () => {
    expect(calculatePalletCount(1382.52, "م²", 69.12)).toBe(20.002);
  });

  it("returns null when the unit or pallet area is not usable", () => {
    expect(calculatePalletCount(1382.52, "قطعة", 69.12)).toBeNull();
    expect(calculatePalletCount(1382.52, "م²", 0)).toBeNull();
    expect(calculatePalletCount(1382.52, "م²", undefined)).toBeNull();
  });
});

describe("calculateCartonCount", () => {
  it("multiplies calculated pallets by cartons per pallet", () => {
    expect(calculateCartonCount(1382.52, "م²", 69.12, 10)).toBe(200.02);
  });

  it("returns null when cartons per pallet is missing", () => {
    expect(calculateCartonCount(1382.52, "م²", 69.12, null)).toBeNull();
  });
});
