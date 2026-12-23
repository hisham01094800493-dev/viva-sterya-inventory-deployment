import { readFileSync } from "node:fs";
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
});
