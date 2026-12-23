import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { toPositiveInteger } from "./scale";

describe("toPositiveInteger", () => {
  it("يقبل عددًا صحيحًا موجبًا كرقم أو نص", () => {
    expect(toPositiveInteger(48)).toBe(48);
    expect(toPositiveInteger("48")).toBe(48);
    expect(toPositiveInteger("48.0")).toBe(48);
  });

  it("يرفض القيم الكسرية والصفر والسالبة وغير الرقمية", () => {
    for (const value of [10.5, "10.5", 0, -3, "abc", null, undefined]) {
      expect(() => toPositiveInteger(value as any)).toThrowError(/عدد الكراتين/);
    }
  });

  it("لا يحوّل عدد الكراتين في البالتة إلى نص عشري قبل الحفظ في عمود int", () => {
    const dbSource = readFileSync("server/db.ts", "utf8");
    expect(dbSource).not.toMatch(/cartonsPerPallet[^;\n]*fromScaled\(toScaled\(/);
    expect(dbSource).toContain("toPositiveInteger(input.cartonsPerPallet)");
    expect(dbSource).toContain("toPositiveInteger(row.cartonsPerPallet)");
  });
});
