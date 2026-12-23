import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const homeSource = readFileSync("client/src/pages/Home.tsx", "utf8");
const inventorySource = readFileSync("client/src/pages/InventoryPages.tsx", "utf8");
const projectAdditionsSource = readFileSync("client/src/pages/ProjectAdditionsCenterPage.tsx", "utf8");
const dashboardSource = readFileSync("client/src/components/DashboardLayout.tsx", "utf8");
const cssSource = readFileSync("client/src/index.css", "utf8");

describe("quick action icons", () => {
  it("يعرض الآلة الحاسبة كزر واضح بالاسم والأيقونة مش أيقونة صغيرة لوحدها", () => {
    expect(homeSource).toContain("home-quick-calculator");
    expect(homeSource).toContain("home-quick-calculator-icon");
    expect(homeSource).toContain("<Calculator");
    expect(homeSource).toContain(">آلة حاسبة</Button>");
  });

  it("يستخدم أيقونات مميزة للإضافة والصرف وإضافة صنف جديد", () => {
    expect(homeSource).toContain("home-quick-addition-icon");
    expect(homeSource).toContain("<ArrowDownToLine");
    expect(homeSource).toContain("home-quick-disbursement-icon");
    expect(homeSource).toContain("<ArrowUpFromLine");
    expect(homeSource).toContain("home-quick-new-item-icon");
    expect(homeSource).toContain("<PackagePlus");
    expect(homeSource).toContain("إضافة صنف جديد</Button>");
  });

  it("يكبر الأزرار والأيقونات على الشاشات الكبيرة", () => {
    expect(homeSource).toContain("lg:h-12");
    expect(homeSource).toContain("lg:h-8 lg:w-8");
    expect(inventorySource).toContain("lg:h-12");
    expect(cssSource).toContain("@media (min-width: 1024px)");
  });

  it("يحافظ على ألوان شارات الأيقونات في الوضع الليلي", () => {
    expect(cssSource).toContain(".dark .home-quick-calculator-icon");
    expect(cssSource).toContain(".dark .home-quick-new-item-icon");
    expect(cssSource).toContain(".dark .home-quick-addition-icon");
    expect(cssSource).toContain(".dark .home-quick-disbursement-icon");
    expect(cssSource).toContain(".dark .movement-action-icon");
  });

  it("يستخدم أيقونة الصنف وأيقونة الحركة داخل صفحات المخزون", () => {
    expect(inventorySource).toContain("inventory-new-item-icon");
    expect(inventorySource).toContain("<PackagePlus");
    expect(inventorySource).toContain("movement-action-icon");
    expect(inventorySource).toContain("<Icon");
    expect(inventorySource).toContain("{meta.button}</Button>");
  });

  it("يستخدم أيقونة سهم الإضافة في زر إذن إضافة جديد بمركز المشروع", () => {
    expect(projectAdditionsSource).toContain("project-addition-icon");
    expect(projectAdditionsSource).toContain("<ArrowDownToLine");
    expect(projectAdditionsSource).not.toContain("<Plus className=\"h-4 w-4\" />إذن إضافة جديد");
  });
});

describe("unified app icon system", () => {
  it("يعطي كروت الإحصائيات أيقونات ملونة مميزة لكل معنى", () => {
    expect(homeSource).toContain("home-stat-icon--teal");
    expect(homeSource).toContain("home-stat-icon--gold");
    expect(homeSource).toContain("home-stat-icon--rose");
    expect(homeSource).toContain("home-stat-icon--blue");
    expect(homeSource).toContain("h-10 w-10");
    expect(homeSource).toContain("lg:h-11 lg:w-11");
    expect(cssSource).toContain(".home-stat-icon--teal");
    expect(cssSource).toContain(".home-stat-icon--gold");
    expect(cssSource).toContain(".home-stat-icon--rose");
    expect(cssSource).toContain(".home-stat-icon--blue");
  });

  it("يعطي عناصر السايدبار الفرعية شارة أيقونة موحدة بدل خلفية بيضاء باهتة", () => {
    expect(dashboardSource).toContain("smart-sidebar-subicon");
    expect(dashboardSource).not.toContain("bg-white/45");
    expect(dashboardSource).toContain("h-6 w-6");
    expect(dashboardSource).toContain("lg:h-7 lg:w-7");
    expect(cssSource).toContain(".smart-sidebar-subicon");
    expect(cssSource).toContain(".dark .smart-sidebar-subicon");
    expect(cssSource).toContain(".dark .home-stat-icon--gold");
    expect(cssSource).toContain(".dark .home-stat-icon--rose");
  });

  it("يكبر أيقونات مجموعات السايدبار على الشاشات الكبيرة بشكل متوازن", () => {
    expect(dashboardSource).toContain("h-9 w-9");
    expect(dashboardSource).toContain("lg:h-10 lg:w-10");
    expect(dashboardSource).toContain("lg:h-5 lg:w-5");
  });

  it("يحافظ على أحجام متوازنة مش كبيرة أوي في كل الأيقونات", () => {
    expect(homeSource).not.toContain("lg:h-12 lg:w-12");
    expect(dashboardSource).not.toContain("lg:h-[22px]");
    expect(dashboardSource).not.toContain("lg:h-11 lg:w-11");
  });
});
