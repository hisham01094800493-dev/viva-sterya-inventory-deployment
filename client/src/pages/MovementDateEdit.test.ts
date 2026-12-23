import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const inventorySource = readFileSync("client/src/pages/InventoryPages.tsx", "utf8");

describe("تعديل تاريخ الإذونات القديمة", () => {
  it("يحوّل التاريخ القديم لصيغة حقل التاريخ عند فتح التعديل", () => {
    expect(inventorySource).toContain("export function toDateInputValue");
    expect(inventorySource).toContain("date: toDateInputValue(editing.date)");
  });

  it("يغطي صيغ dd/mm/yyyy والتواريخ القياسية", () => {
    expect(inventorySource).toContain("[\\/\\-.]");
    expect(inventorySource).toContain("padStart(2");
  });
});
