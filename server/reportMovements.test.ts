import { describe, expect, it } from "vitest";
import { buildOutboundReturnRows } from "../client/src/lib/reportMovements";

describe("report movement item names", () => {
  it("prefers the saved movement name when an item code is shared by projects", () => {
    const rows = buildOutboundReturnRows(
      [],
      [],
      [{ code: "110001", name: "اسم من مشروع آخر", unitPrice: 10 }],
      [{
        id: 120243,
        date: "2026-10-21",
        eznNum: "0037",
        itemCode: "110001",
        itemName: "رخام تريستا هوند 130*30سم",
        quantity: "32.760",
      }],
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]?.name).toBe("رخام تريستا هوند 130*30سم");
  });

  it("falls back to the project item name only when the movement name is empty", () => {
    const rows = buildOutboundReturnRows(
      [],
      [],
      [{ code: "40001", name: "اسم الصنف من جدول المشروع" }],
      [{
        id: 120160,
        date: "2026-10-21",
        eznNum: "0038",
        itemCode: "40001",
        itemName: "  ",
        quantity: 1,
      }],
    );

    expect(rows[0]?.name).toBe("اسم الصنف من جدول المشروع");
  });
});
