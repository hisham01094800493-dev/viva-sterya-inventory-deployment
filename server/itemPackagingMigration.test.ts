import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("item packaging database migration", () => {
  it("registers the item packaging columns migration with Drizzle", () => {
    const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8"));
    const migration = readFileSync("drizzle/0045_add_item_packaging_fields.sql", "utf8");

    expect(journal.entries).toContainEqual(expect.objectContaining({
      tag: "0045_add_item_packaging_fields",
      idx: 43,
    }));
    expect(migration).toContain("ADD COLUMN `tiles_per_carton`");
    expect(migration).toContain("ADD COLUMN `area_per_carton`");
    expect(migration).not.toMatch(/\bUPDATE\b/i);
    expect(migration).not.toMatch(/\bDELETE\b/i);
  });

  it("registers a catch-up migration that repairs every packaging column", () => {
    const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8"));
    const migration = readFileSync("drizzle/0046_repair_item_packaging_columns.sql", "utf8");
    const packaging = journal.entries.find((entry: any) => entry.tag === "0045_add_item_packaging_fields");
    const repair = journal.entries.find((entry: any) => entry.tag === "0046_repair_item_packaging_columns");

    expect(repair).toBeTruthy();
    expect(repair.idx).toBe(44);
    // يجب أن يكون وقت الترحيل الجديد أكبر من آخر ترحيل مطبق حتى ينفّذه Drizzle.
    expect(repair.when).toBeGreaterThan(packaging.when);
    for (const column of ["pallet_area_m2", "cartons_per_pallet", "quantity_per_carton", "tiles_per_carton", "area_per_carton"]) {
      expect(migration).toContain(`ADD COLUMN \`${column}\``);
    }
    expect(migration).not.toMatch(/\bUPDATE\b/i);
    expect(migration).not.toMatch(/\bDELETE\b/i);
    expect(migration).not.toMatch(/\bDROP\b/i);
  });

  it("keeps every SQL migration file registered or explicitly excepted", () => {
    const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8"));
    const registeredTags = new Set(journal.entries.map((entry: any) => entry.tag));

    // ملفات موجودة على القرص لكنها غير مسجلة عمدًا:
    // - 0043 و0044: أعمدتهما يغطيها ترحيل الإصلاح المسجل 0046.
    // - 0037: قيود buildings الفريدة تحتاج فحص تكرار مسبق على قاعدة الإنتاج.
    const unregisteredExceptions = new Set([
      "0037_project_building_uniques",
      "0043_add_pallet_area_m2",
      "0044_add_quantity_per_carton",
    ]);

    const sqlFiles = readdirSync("drizzle")
      .filter((file: string) => file.endsWith(".sql"))
      .map((file: string) => file.replace(/\.sql$/, ""));
    const unregistered = sqlFiles.filter((tag: string) => !registeredTags.has(tag) && !unregisteredExceptions.has(tag));
    expect(unregistered).toEqual([]);

    for (const entry of journal.entries) {
      expect(existsSync(`drizzle/${entry.tag}.sql`)).toBe(true);
    }
    const idxValues = journal.entries.map((entry: any) => entry.idx);
    expect(new Set(idxValues).size).toBe(idxValues.length);
    expect(idxValues).toEqual([...idxValues].sort((a: number, b: number) => a - b));
  });
});
