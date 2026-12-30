import { normalizeMeasurementUnit } from "./measurementUnits";

export type InventoryExportItem = {
  id?: number;
  code: string;
  name: string;
  category: string;
  unit: string;
  currentStock: number;
  reorderLevel: number;
  unitPrice: number;
  imageUrl?: string | null;
  documentImageUrl?: string | null;
  condition?: "used_return" | null;
  itemStatus?: string | null;
  tilesPerCarton?: number | string | null;
  quantityPerCarton?: number | string | null;
  palletAreaM2?: number | string | null;
  areaPerCarton?: number | string | null;
  cartonsPerPallet?: number | string | null;
  cartonCount?: number | null;
  palletCount?: number | null;
};

export const USED_RETURN_CONDITION_LABEL = "مستعمل / مرتجع قديم";

export function getInventoryItemStatusLabel(itemStatus?: string | null, condition?: InventoryExportItem["condition"]) {
  const status = String(itemStatus ?? "").trim();
  if (status && !(status === "جديد" && condition === "used_return")) return status;
  if (condition === "used_return") return USED_RETURN_CONDITION_LABEL;
  return status || "جديد";
}

export const inventoryPdfColumnLabels: Record<string, string> = { code: "كود الصنف", name: "اسم الصنف", category: "التصنيف", unit: "الوحدة", currentStock: "الرصيد الحالي", cartonCount: "عدد الكراتين", palletCount: "عدد البالتات", reorderLevel: "حد الطلب", unitPrice: "سعر الوحدة", totalValue: "قيمة المخزون", image: "صورة الصنف", itemStatus: "حالة الصنف" };

export function buildInventoryExportRow(item: Partial<InventoryExportItem> & { code?: string | number; name?: string }) {
  const row: InventoryExportItem = {
    code: String(item.code ?? ""),
    name: String(item.name ?? ""),
    category: String(item.category || "بدون تصنيف"),
    unit: String(item.unit || "وحدة"),
    currentStock: Number(item.currentStock ?? 0),
    reorderLevel: Number(item.reorderLevel ?? 0),
    unitPrice: Number(item.unitPrice ?? 0),
    imageUrl: item.imageUrl ?? null,
    condition: item.condition === "used_return" ? "used_return" : null,
    itemStatus: getInventoryItemStatusLabel(item.itemStatus, item.condition),
    tilesPerCarton: item.tilesPerCarton ?? null,
    areaPerCarton: item.areaPerCarton ?? null,
    cartonsPerPallet: item.cartonsPerPallet ?? null,
    palletAreaM2: item.palletAreaM2 ?? null,
  };
  return { ...row, ...calculateInventoryPackaging(row) };
}

export function calculateInventoryPackaging(item: Pick<InventoryExportItem, "currentStock" | "unit" | "tilesPerCarton" | "quantityPerCarton" | "palletAreaM2" | "areaPerCarton" | "cartonsPerPallet">) {
  const stock = Number(item.currentStock ?? 0);
  const tilesPerCarton = Number(item.tilesPerCarton ?? 0);
  const quantityPerCarton = Number(item.quantityPerCarton ?? 0);
  const palletAreaM2 = Number(item.palletAreaM2 ?? 0);
  const areaPerCarton = Number(item.areaPerCarton ?? 0);
  const cartonsPerPallet = Number(item.cartonsPerPallet ?? 0);
  const unit = String(item.unit ?? "").toLowerCase().replace(/[\s‎‏]/g, "");
  const isArea = ["م2", "م٢", "م²", "مترمربع", "متر²"].includes(unit);
  const epsilon = 1e-9;
  const hasStock = Number.isFinite(stock) && stock > 0;
  const derivedAreaPerCarton =
    areaPerCarton > 0
      ? areaPerCarton
      : isArea && palletAreaM2 > 0 && cartonsPerPallet > 0
        ? palletAreaM2 / cartonsPerPallet
        : 0;
  const packageQuantity = isArea
    ? derivedAreaPerCarton
    : quantityPerCarton > 0
      ? quantityPerCarton
      : tilesPerCarton;
  const cartonCount =
    hasStock && packageQuantity > 0
      ? Math.floor((stock + epsilon) / packageQuantity)
      : null;
  const palletCount =
    isArea && palletAreaM2 > 0 && hasStock
      ? Math.floor((stock + epsilon) / palletAreaM2)
      : cartonCount != null && cartonsPerPallet > 0
        ? Math.floor((cartonCount + epsilon) / cartonsPerPallet)
        : null;
  return { cartonCount, palletCount };
}

const normalizeInventoryContext = (value: unknown) => String(value ?? "").trim().toLocaleLowerCase("ar-EG").replace(/[\s_-]+/g, "");

export function isLotusReturnsWarehouse(projectName: unknown, warehouseName: unknown) {
  const project = normalizeInventoryContext(projectName);
  const warehouse = normalizeInventoryContext(warehouseName);
  const lotusProject = project.includes("lotus") || project.includes("louts") || project.includes("لوتس");
  const returnsWarehouse = warehouse.includes("مرتجع") || warehouse.includes("مرتجعات") || warehouse.includes("return");
  return lotusProject && returnsWarehouse;
}

export function shouldAutoSelectDefaultInventoryWarehouse(
  selectedWarehouseId: number | null | undefined,
  hasUserSelectedWarehouse: boolean,
  warehouseCount: number,
) {
  return !hasUserSelectedWarehouse && selectedWarehouseId == null && warehouseCount > 0;
}

export function mapInventoryReportStocks(
  selectedWarehouseId: number | null | undefined,
  selectedWarehouseRows: Array<{ id: number; currentStock: unknown }> | null | undefined,
  allWarehouseRows: Array<{ id: number; currentStock: unknown }> | null | undefined,
) {
  const rows = selectedWarehouseId != null ? selectedWarehouseRows : allWarehouseRows;
  return new Map((rows ?? []).map(row => [row.id, Number(row.currentStock ?? 0)]));
}

export function resolveInventoryReportStock(
  item: { id: number; warehouseId?: number | null; currentStock?: unknown },
  selectedWarehouseId: number | null | undefined,
  stockByItemId: ReadonlyMap<number, number>,
) {
  if (stockByItemId.has(item.id)) return stockByItemId.get(item.id) ?? 0;
  if (selectedWarehouseId == null || item.warehouseId === selectedWarehouseId) {
    return Number(item.currentStock ?? 0);
  }
  return 0;
}

export function prioritizeInventoryRowsForWarehouse<T extends { id: number; warehouseId?: number | null }>(
  items: T[],
  selectedWarehouseId: number | null | undefined,
  itemIdsWithWarehouseStock: ReadonlySet<number>,
) {
  if (selectedWarehouseId == null) return items;
  const priority = (item: T) => (itemIdsWithWarehouseStock.has(item.id) ? 2 : 0) + (item.warehouseId === selectedWarehouseId ? 1 : 0);
  return [...items].sort((left, right) => priority(right) - priority(left));
}

const compareInventoryText = (left: string, right: string) => left.localeCompare(right, "ar", { numeric: true, sensitivity: "base" });

/** يعيد نسخة مرتبة دون تعديل مصفوفة البيانات الأصلية أو أرصدة الأصناف. */
export function sortInventoryRowsByCategory(items: InventoryExportItem[]) {
  return [...items].sort((left, right) => {
    const leftCategory = String(left.category ?? "").trim() || "بدون تصنيف";
    const rightCategory = String(right.category ?? "").trim() || "بدون تصنيف";
    const leftUncategorized = leftCategory === "بدون تصنيف";
    const rightUncategorized = rightCategory === "بدون تصنيف";
    return (leftUncategorized ? 1 : 0) - (rightUncategorized ? 1 : 0)
      || compareInventoryText(leftCategory, rightCategory)
      || compareInventoryText(String(left.name ?? ""), String(right.name ?? ""))
      || compareInventoryText(String(left.code ?? ""), String(right.code ?? ""));
  });
}

/**
 * التقارير تعرض الصنف مرة واحدة لكل كود. قد تحتوي قواعد البيانات القديمة
 * على أكثر من سجل للصنف نفسه، لذلك لا نرسل الصفوف الخام إلى PDF/Excel.
 * لا يتم جمع الرصيد بين السجلات المكررة؛ لأن السجلات تمثل نفس الصنف
 * وليست مخازن مستقلة. نحتفظ برصيد السجل الأول حتى لا يتحول 210 إلى 420.
 */
export function consolidateInventoryRows(items: InventoryExportItem[]) {
  const rowsByCode = new Map<string, InventoryExportItem>();
  for (const item of items) {
    const key = String(item.code ?? "").trim().toUpperCase();
    if (!key) continue;
    const existing = rowsByCode.get(key);
    if (!existing) {
      rowsByCode.set(key, { ...item, currentStock: Number(item.currentStock ?? 0) || 0 });
      continue;
    }
    if (!existing.imageUrl && item.imageUrl) existing.imageUrl = item.imageUrl;
  }
  return Array.from(rowsByCode.values());
}

/** يطبق نطاق شاشة تقرير المخزون قبل إنشاء PDF أو Excel. */
export function filterInventoryExportRows(
  items: InventoryExportItem[],
  options: { category?: string | string[]; search?: string; excludeZeroStock?: boolean } = {},
) {
  const rawCategories = Array.isArray(options.category) ? options.category : [options.category];
  const selectedCategories = rawCategories.map(category => String(category ?? "").trim()).filter(Boolean);
  const includesAllCategories = selectedCategories.includes("all");
  const selectedCategoryNames = selectedCategories.filter(category => category !== "all");
  const search = String(options.search ?? "").trim().toLocaleLowerCase("ar-EG");
  const excludeZeroStock = options.excludeZeroStock !== false;
  return items.filter(item => {
    const categoryMatches = includesAllCategories || selectedCategoryNames.length === 0 || selectedCategoryNames.includes(String(item.category ?? "").trim());
    const searchable = `${String(item.code ?? "")} ${String(item.name ?? "")}`.toLocaleLowerCase("ar-EG");
    const searchMatches = !search || searchable.includes(search);
    const stock = Number(item.currentStock ?? 0);
    const stockMatches = !excludeZeroStock || !Number.isFinite(stock) || Math.abs(stock) > 0.000001;
    return categoryMatches && searchMatches && stockMatches;
  });
}

const COUNT_MEASUREMENT_UNITS = new Set(["عدد", "قطعة", "قطعه", "حبة", "حبه", "وحدة", "وحده", "pc", "pcs", "piece", "pieces"]);

export function summarizeInventoryBalanceTotals(rows: Array<{ unit?: string | null; currentStock?: unknown }>) {
  let count = 0;
  let meters = 0;
  for (const row of rows) {
    const unit = normalizeMeasurementUnit(row.unit).trim().toLocaleLowerCase("ar-EG").replace(/[\s\u200e\u200f]/g, "");
    const stock = Number(row.currentStock ?? 0);
    if (!Number.isFinite(stock)) continue;
    if (COUNT_MEASUREMENT_UNITS.has(unit)) count += stock;
    else if (unit === "م" || unit === "م²") meters += stock;
  }
  return { count, meters };
}

export function buildInventoryExportRows(items: InventoryExportItem[]) {
  return items.map(item => ({
    "كود الصنف": item.code,
    "اسم الصنف": item.name,
    "التصنيف": item.category,
    "الوحدة": item.unit,
    "الرصيد الحالي": item.currentStock,
    "حد الطلب": item.reorderLevel,
    "سعر الوحدة": item.unitPrice,
    "قيمة المخزون": Number((item.currentStock * item.unitPrice).toFixed(2)),
    "عدد الكراتين": item.cartonCount ?? calculateInventoryPackaging(item).cartonCount ?? "",
    "عدد البالتات": item.palletCount ?? calculateInventoryPackaging(item).palletCount ?? "",
    "رابط الصورة": item.imageUrl || "",
  }));
}

export function buildInventoryPdfRows(items: InventoryExportItem[], format: (value: number) => string) {
  return items.map(item => [
    item.code,
    item.name,
    item.category,
    item.unit,
    format(item.currentStock),
    format(item.reorderLevel),
    format(item.unitPrice),
    format(item.currentStock * item.unitPrice),
    item.imageUrl ? `<img src="${item.imageUrl}" alt="${item.name}" style="width:48px;height:48px;object-fit:cover;border-radius:8px" />` : "—",
  ]);
}

const TONNE_UNITS = new Set(["طن", "ton", "tons", "tonne", "tonnes", "metricton"]);

export function isTonneMeasurementUnit(value: unknown) {
  const unit = normalizeMeasurementUnit(value).toLocaleLowerCase("en").replace(/[\s\u200e\u200f]/g, "");
  return TONNE_UNITS.has(unit);
}

/** quantityPerCarton is stored in the item's stock unit; the form uses kg for tonne-based items. */
export function packagingQuantityInputToBase(value: unknown, itemUnit: unknown) {
  const quantity = Number(value);
  if (!Number.isFinite(quantity) || quantity <= 0) return null;
  return isTonneMeasurementUnit(itemUnit) ? quantity / 1000 : quantity;
}

export function packagingQuantityBaseToInput(value: unknown, itemUnit: unknown) {
  const quantity = Number(value);
  if (!Number.isFinite(quantity) || quantity <= 0) return "";
  return String(isTonneMeasurementUnit(itemUnit) ? quantity * 1000 : quantity);
}

export function itemPackagingLabels(item: Pick<InventoryExportItem, "unit" | "category"> & { itemType?: string | null }) {
  const unit = normalizeMeasurementUnit(item.unit);
  const compactUnit = unit.toLocaleLowerCase("ar-EG").replace(/[\s\u200e\u200f]/g, "");
  const isArea = ["م²", "م2", "م٢", "مترمربع", "متر²"].includes(compactUnit);
  const isCement = isTonneMeasurementUnit(unit);
  const packageName = item.itemType === "ceramic" || isArea ? "كرتونة" : isCement ? "شكارة" : "عبوة";
  const packageUnit = isCement ? "كجم" : unit || "وحدة";
  return { itemUnit: unit || "وحدة", hasItemUnit: Boolean(unit), packageName, packageUnit, isArea, isTonne: isCement };
}

/** Exact decomposition for the item-card balance; unlike report estimates, never rounds up. */
export function calculateItemCardPackaging(item: Pick<InventoryExportItem,
  "currentStock" | "unit" | "category" | "quantityPerCarton" | "tilesPerCarton" | "areaPerCarton" | "palletAreaM2" | "cartonsPerPallet"
> & { itemType?: string | null }) {
  const labels = itemPackagingLabels(item);
  const stock = Number(item.currentStock ?? 0);
  const cartonsPerPallet = Number(item.cartonsPerPallet ?? 0);
  const palletAreaM2 = Number(item.palletAreaM2 ?? 0);
  const areaPerCarton = Number(item.areaPerCarton ?? 0);
  const quantityPerCarton = Number(item.quantityPerCarton ?? 0);
  const tilesPerCarton = Number(item.tilesPerCarton ?? 0);
  const derivedAreaPerCarton = areaPerCarton > 0
    ? areaPerCarton
    : labels.isArea && palletAreaM2 > 0 && cartonsPerPallet > 0
      ? palletAreaM2 / cartonsPerPallet
      : 0;
  const packageQuantity = labels.isArea
    ? derivedAreaPerCarton || quantityPerCarton
    : quantityPerCarton || tilesPerCarton;
  const hasPackageData = Number.isFinite(packageQuantity) && packageQuantity > 0;
  const positiveStock = Number.isFinite(stock) && stock > 0 ? stock : 0;
  const epsilon = 1e-9;
  const fullPackages = hasPackageData ? Math.floor((positiveStock + epsilon) / packageQuantity) : null;
  const fullPallets = fullPackages !== null && cartonsPerPallet > 0
    ? Math.floor(fullPackages / cartonsPerPallet)
    : null;
  const loosePackages = fullPackages !== null
    ? fullPallets === null ? fullPackages : fullPackages - fullPallets * cartonsPerPallet
    : null;
  const remainder = fullPackages !== null
    ? Math.max(0, Number((positiveStock - fullPackages * packageQuantity).toFixed(9)))
    : null;
  return {
    ...labels,
    stock,
    hasPackageData,
    packageQuantity: hasPackageData ? packageQuantity : null,
    displayPackageQuantity: hasPackageData ? (labels.isTonne ? packageQuantity * 1000 : packageQuantity) : null,
    tilesPerPackage: tilesPerCarton > 0 ? tilesPerCarton : null,
    packagesPerPallet: cartonsPerPallet > 0 ? cartonsPerPallet : null,
    fullPackages,
    fullPallets,
    loosePackages,
    remainder,
  };
}

export function getItemCardPackagingCardVisibility(summary: ReturnType<typeof calculateItemCardPackaging>) {
  const hasRemainingBalance = summary.stock < 0
    || (summary.fullPackages ?? 0) > 0
    || (summary.remainder ?? 0) > 0.000001;
  return {
    balance: summary.hasPackageData && hasRemainingBalance,
    contents: summary.hasPackageData || summary.tilesPerPackage !== null || summary.packagesPerPallet !== null,
    unit: summary.hasItemUnit,
  };
}
