import { describe, expect, it } from "vitest";
import { formatQuantity, formatQuantityWithUnit } from "../client/src/lib/numberFormat";

describe("تنسيق الكميات", () => {
  it("يحذف الأصفار الزائدة ويحافظ على الكسور المهمة حتى ثلاث منازل", () => {
    expect(formatQuantity(1)).toBe("1");
    expect(formatQuantity(1.25)).toBe("1.25");
    expect(formatQuantity(1.234)).toBe("1.234");
    expect(formatQuantity(1250)).toBe("1,250");
  });

  it("يضيف الوحدة دون تحويل الكمية", () => {
    expect(formatQuantityWithUnit(1.25, "طن")).toBe("1.25 طن");
    expect(formatQuantityWithUnit(10, "متر")).toBe("10 متر");
  });
});
