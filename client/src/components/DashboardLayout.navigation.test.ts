import { describe, expect, it } from "vitest";
import { buildGovernanceNavigationItems, buildMobileNavigationItems, buildNavigationGroups, canAccessMigrationImport, canAccessProjectDailyWork, GEMINI_URL, isNavigationPathActive, SIDEBAR_VISUAL_CLASSES } from "./DashboardLayout";

describe("Gemini search shortcut", () => {
  it("opens Gemini directly from the home banner button", () => {
    expect(GEMINI_URL).toBe("https://gemini.google.com/app");
  });
});

describe("buildGovernanceNavigationItems", () => {
  it("exposes the migration import link to admins only", () => {
    expect(buildGovernanceNavigationItems("admin").some(item => item.path === "/migration-import")).toBe(true);
    expect(buildGovernanceNavigationItems("manager").some(item => item.path === "/migration-import")).toBe(false);
    expect(buildGovernanceNavigationItems("user").some(item => item.path === "/migration-import")).toBe(false);
  });

  it("keeps the settings import shortcut restricted to administrators", () => {
    expect(canAccessMigrationImport("admin")).toBe(true);
    expect(canAccessMigrationImport("manager")).toBe(false);
    expect(canAccessMigrationImport("user")).toBe(false);
  });

  it("retains the semantic hooks for the transparent, high-contrast sidebar", () => {
    expect(SIDEBAR_VISUAL_CLASSES.surface).toBe("smart-sidebar-surface");
    expect(SIDEBAR_VISUAL_CLASSES.navigationItem).toBe("smart-sidebar-nav-item");
    expect(SIDEBAR_VISUAL_CLASSES.activeNavigationItem).toBe("smart-sidebar-nav-item-active");
    expect(SIDEBAR_VISUAL_CLASSES.icon).toBe("smart-sidebar-nav-icon");
  });

  it("organizes real routes into focused expandable sections", () => {
    const items = [
      { icon: () => null, label: "الرئيسية", path: "/" },
      { icon: () => null, label: "الأصناف", path: "/items" },
      { icon: () => null, label: "المخازن", path: "/warehouses" },
      { icon: () => null, label: "التقارير", path: "/reports" },
    ];
    const groups = buildNavigationGroups(items);
    expect(groups.map(group => group.id)).toEqual(["home", "inventory", "reports"]);
    expect(groups.find(group => group.id === "inventory")?.items.map(item => item.path)).toEqual(["/items", "/warehouses"]);
  });

  it("shows one project daily-work link and allows any relevant movement permission", () => {
    const items = [
      { icon: () => null, label: "مركز العمل اليومي للمشروع", path: "/project-work-center" },
    ];
    const group = buildNavigationGroups(items).find(item => item.id === "project-daily-work");
    expect(group?.items.map(item => item.path)).toEqual(["/project-work-center"]);
    expect(canAccessProjectDailyWork(["additions"])).toBe(true);
    expect(canAccessProjectDailyWork(["transfers"])).toBe(true);
    expect(canAccessProjectDailyWork(["disbursements"])).toBe(true);
    expect(canAccessProjectDailyWork(["reports"])).toBe(false);
  });

  it("recognizes nested routes while keeping query shortcuts exact", () => {
    expect(isNavigationPathActive("/warehouses", "/warehouses/2")).toBe(true);
    expect(isNavigationPathActive("/governance?tab=backups", "/governance?tab=backups")).toBe(true);
    expect(isNavigationPathActive("/governance?tab=backups", "/governance?tab=backup-center")).toBe(false);
  });
});

describe("buildMobileNavigationItems", () => {
  it("shows the five daily operational destinations in the bottom dock", () => {
    const items = buildMobileNavigationItems();
    expect(items.map(({ mobileLabel, path }) => [mobileLabel, path])).toEqual([
      ["الرئيسية", "/"],
      ["الأصناف", "/items"],
      ["إضافة", "/additions"],
      ["صرف", "/disbursements"],
      ["الجرد", "/inventory-audit"],
    ]);
    expect(items).toHaveLength(5);
  });

  it("keeps reporting and settings out of the bottom dock", () => {
    const items = buildMobileNavigationItems();
    expect(items.some(({ path }) => ["/reports", "/settings", "/warehouses"].includes(path))).toBe(false);
  });

  it("gives every dock destination a label and a short hint", () => {
    for (const item of buildMobileNavigationItems()) {
      expect(item.mobileLabel?.length).toBeGreaterThan(0);
      expect(item.mobileHint?.length).toBeGreaterThan(0);
    }
  });
});
