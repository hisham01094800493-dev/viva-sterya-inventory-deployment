import { describe, expect, it } from "vitest";
import { buildInventoryExportRow, calculateInventoryPackaging, calculateItemCardPackaging, filterInventoryExportRows, getInventoryItemStatusLabel, getItemCardPackagingCardVisibility, inventoryPdfColumnLabels, isLotusReturnsWarehouse, packagingQuantityBaseToInput, packagingQuantityInputToBase, sortInventoryRowsByCategory, summarizeInventoryBalanceTotals, type InventoryExportItem } from "./inventoryExport";

const row = (code: string, name: string, category?: string): InventoryExportItem => ({
  code, name, category: category ?? "", unit: "قطعة", currentStock: 1, reorderLevel: 0, unitPrice: 1,
});

describe("getInventoryItemStatusLabel", () => {
  it("keeps the saved item status", () => {
    expect(getInventoryItemStatusLabel("يحتاج صيانة")).toBe("يحتاج صيانة");
    expect(getInventoryItemStatusLabel("حالة مخصصة")).toBe("حالة مخصصة");
  });

  it("maps old return records to the shared status when no distinct status was saved", () => {
    expect(getInventoryItemStatusLabel("جديد", "used_return")).toBe("مستعمل / مرتجع قديم");
    expect(getInventoryItemStatusLabel(null, "used_return")).toBe("مستعمل / مرتجع قديم");
    expect(getInventoryItemStatusLabel("مستعمل", "used_return")).toBe("مستعمل");
    expect(getInventoryItemStatusLabel(null, null)).toBe("جديد");
  });
});

describe("inventory screen export status", () => {
  it("carries the saved item status into PDF and Excel rows", () => {
    expect(buildInventoryExportRow({ code: "A-1", name: "صنف", itemStatus: "يحتاج صيانة" }).itemStatus).toBe("يحتاج صيانة");
  });

  it("shows the matching label next to the PDF item-status column option", () => {
    expect(inventoryPdfColumnLabels.itemStatus).toBe("حالة الصنف");
  });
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

describe("calculateItemCardPackaging", () => {
  it("decomposes ceramic balance into full cartons and an exact square-meter remainder", () => {
    expect(calculateItemCardPackaging({ currentStock: 10, unit: "م²", itemType: "ceramic", areaPerCarton: 1.44, tilesPerCarton: 8, cartonsPerPallet: 48 })).toMatchObject({
      packageName: "كرتونة",
      packageUnit: "م²",
      fullPackages: 6,
      fullPallets: 0,
      loosePackages: 6,
      remainder: 1.36,
      tilesPerPackage: 8,
    });
  });

  it("converts explicitly entered kg per cement sack into stored tonnes and exact bags/pallets", () => {
    const storedQuantity = packagingQuantityInputToBase(50, "طن");
    expect(storedQuantity).toBe(0.05);
    expect(packagingQuantityBaseToInput(storedQuantity, "طن")).toBe("50");
    expect(calculateItemCardPackaging({ currentStock: 1.27, unit: "طن", quantityPerCarton: storedQuantity, cartonsPerPallet: 20 })).toMatchObject({
      packageName: "شكارة",
      packageUnit: "كجم",
      displayPackageQuantity: 50,
      fullPackages: 25,
      fullPallets: 1,
      loosePackages: 5,
      remainder: 0.02,
    });
  });

  it("does not infer a package size from a unit or stock balance alone", () => {
    expect(calculateItemCardPackaging({ currentStock: 10, unit: "طن" })).toMatchObject({
      packageName: "شكارة",
      hasPackageData: false,
      fullPackages: null,
      fullPallets: null,
      remainder: null,
    });
  });

  it("derives legacy ceramic carton area from explicit pallet area and carton count", () => {
    expect(calculateItemCardPackaging({ currentStock: 100, unit: "م²", palletAreaM2: 50, cartonsPerPallet: 40 })).toMatchObject({
      packageQuantity: 1.25,
      fullPackages: 80,
      fullPallets: 2,
      loosePackages: 0,
    });
  });

  it("hides empty balance/content cards and keeps only a real registered unit", () => {
    const summary = calculateItemCardPackaging({ currentStock: 0, unit: "طن" });
    expect(getItemCardPackagingCardVisibility(summary)).toEqual({ balance: false, contents: false, unit: true });
    const emptySummary = calculateItemCardPackaging({ currentStock: 0, unit: "" });
    expect(getItemCardPackagingCardVisibility(emptySummary)).toEqual({ balance: false, contents: false, unit: false });
  });

  it("shows only the content card when a package entry exists but the balance is zero", () => {
    const summary = calculateItemCardPackaging({ currentStock: 0, unit: "طن", quantityPerCarton: 0.05 });
    expect(getItemCardPackagingCardVisibility(summary)).toEqual({ balance: false, contents: true, unit: true });
  });

  it("shows the remaining-balance card when package data and stock are both present", () => {
    const summary = calculateItemCardPackaging({ currentStock: 0.15, unit: "طن", quantityPerCarton: 0.05 });
    expect(getItemCardPackagingCardVisibility(summary)).toEqual({ balance: true, contents: true, unit: true });
  });
});
