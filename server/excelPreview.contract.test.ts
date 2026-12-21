import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const reportsPageSource = readFileSync(new URL("../client/src/pages/ReportsPage.tsx", import.meta.url), "utf8");
const excelExportSource = readFileSync(new URL("../client/src/lib/inventoryExportFiles.ts", import.meta.url), "utf8");

describe("تنسيق معاينة وتصدير Excel للنصوص الطويلة", () => {
  it("يلتف اسم الصنف داخل عموده ويتيح التمرير الأفقي دون تداخل الرصيد في المعاينة", () => {
    expect(reportsPageSource).toContain("const previewColumnClass = (column: ExportColumnKey)");
    expect(reportsPageSource).toContain("w-[18rem] min-w-[15rem] max-w-[22rem] whitespace-normal break-words align-top");
    expect(reportsPageSource).toContain("min-w-[7.5rem] whitespace-nowrap text-center tabular-nums");
    expect(reportsPageSource).toContain("w-max min-w-full table-auto text-right text-xs");
    expect(reportsPageSource).toContain("overflow-x-auto overflow-y-auto touch-pan-x");
    expect(reportsPageSource).toContain("${previewColumnClass(column)} px-3 py-3");
  });

  it("يرفع صف XLSX بما يكفي لعرض الأسماء والتصنيفات الملتفة", () => {
    expect(excelExportSource).toContain("const wrappedLineCount = keys.reduce");
    expect(excelExportSource).toContain("Math.max(28, wrappedLineCount * 15 + 8)");
    expect(excelExportSource).toContain('vertical: "middle", wrapText: true');
  });
});
