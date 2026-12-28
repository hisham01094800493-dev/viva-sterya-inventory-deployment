import { describe, expect, it } from "vitest";
import { buildItemCardExportFileName, buildWarehouseCardsZipFileName, sanitizeExportFileName } from "./inventoryExportFiles";

describe("تسمية ملفات تصدير كروت الأصناف", () => {
  it("ينظف الأحرف غير الصالحة في أسماء الملفات", () => {
    expect(sanitizeExportFileName(`مخزن/الكهرباء: *? "صندوق" <1> |`)).toBe("مخزن الكهرباء صندوق 1");
    expect(sanitizeExportFileName("   ...  ", "بدون-اسم")).toBe("بدون-اسم");
  });

  it("يبني اسم ملف ZIP باسم المخزن", () => {
    expect(buildWarehouseCardsZipFileName("مخزن الكهرباء")).toBe("كروت صنف مخزن الكهرباء.zip");
    expect(buildWarehouseCardsZipFileName("مخزن/أجهزة:1")).toBe("كروت صنف مخزن أجهزة 1.zip");
  });

  it("يبني أسماء PDF فريدة من الكود والاسم دون تكرار", () => {
    const used = new Set<string>();
    const card = (code: string, name: string) => ({ item: { code, name } });
    expect(buildItemCardExportFileName(card("10001", "لوحة كهرباء"), used)).toBe("10001-لوحة كهرباء.pdf");
    expect(buildItemCardExportFileName(card("10001", "لوحة كهرباء"), used)).toBe("10001-لوحة كهرباء-2.pdf");
    expect(buildItemCardExportFileName(card("10001/أ", "لوحة:كهرباء"), used)).toBe("10001 أ-لوحة كهرباء.pdf");
  });
});
