import { getDb } from "./db/connection";
import { and, asc, eq, inArray } from "drizzle-orm";
import { disbursements, items, itemWarehouseBalances, settings as settingsTable } from "../drizzle/schema";

type ItemRow = { id?: number; code: string; name: string; currentStock: unknown; unit?: string | null; unitPrice?: unknown; warehouseId?: number | null; createdAt?: Date | null; reorderLevel?: unknown };
type DisbursementRow = { itemCode: string; quantity: unknown; unitPrice?: unknown; totalValue?: unknown; date: string; warehouseId?: number | null };
export type ForecastSeverity = "critical" | "warning" | "watch" | "ok";
export type ForecastRow = { id?: number; code: string; name: string; unit: string | null; currentStock: number; dailyRate: number; dailyRate30: number; dailyRate90: number; daysOfCover: number | null; severity: ForecastSeverity; suggestedOrderQty: number; abcClass: "A" | "B" | "C"; lastDisbursementDate: string | null; lowConfidence: boolean; stagnant: boolean; warehouseId: number | null; consumptionValue90: number; outlierQuantity90: number; reorderLevel?: number; daysSinceLastDisbursement?: number | null; isInactiveZero?: boolean };
export type ForecastSettings = { leadTimeDays: number; safetyStockDays: number };

const DAY = 86_400_000;
const asNumber = (value: unknown) => Number(value ?? 0) || 0;
function parseDate(value: unknown): Date | null {
  const text = String(value ?? "").trim();
  if (!/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(text)) return null;
  const [year, month, day] = text.split(/[-/.]/).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return Number.isNaN(date.getTime()) ? null : date;
}
function dateKey(date: Date) { return date.toISOString().slice(0, 10); }
function mean(values: number[]) { return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0; }
function stddev(values: number[]) { const avg = mean(values); return Math.sqrt(mean(values.map(value => (value - avg) ** 2))); }
export function classifySeverity(days: number | null, currentStock: number): ForecastSeverity {
  if (currentStock <= 0 || (days !== null && days <= 3)) return "critical";
  if (days !== null && days <= 7) return "warning";
  if (days !== null && days <= 14) return "watch";
  return "ok";
}
export function classifyAbc(rows: Array<{ code: string; value: number }>) {
  const sorted = [...rows].sort((a, b) => b.value - a.value);
  const total = sorted.reduce((sum, row) => sum + row.value, 0);
  let cumulative = 0;
  const result = new Map<string, "A" | "B" | "C">();
  for (const row of sorted) { cumulative += row.value; const ratio = total ? cumulative / total : 1; result.set(row.code, ratio <= 0.8 ? "A" : ratio <= 0.95 ? "B" : "C"); }
  return result;
}
export function buildForecast(itemsRows: ItemRow[], movementRows: DisbursementRow[], now = new Date(), settings: ForecastSettings = { leadTimeDays: 7, safetyStockDays: 3 }) {
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const start30 = end - 30 * DAY, start90 = end - 90 * DAY;
  const grouped = new Map<string, Array<{ date: Date; quantity: number; value: number }>>();
  for (const row of movementRows) {
    const date = parseDate(row.date); const quantity = asNumber(row.quantity);
    if (!date || date.getTime() < start90 || date.getTime() > end || quantity <= 0) continue;
    const list = grouped.get(row.itemCode) ?? [];
    const unitPrice = row.unitPrice != null ? asNumber(row.unitPrice) : quantity ? asNumber(row.totalValue) / quantity : 0;
    list.push({ date, quantity, value: quantity * unitPrice }); grouped.set(row.itemCode, list);
  }
  const abc = classifyAbc(Array.from(grouped, ([code, rows]) => ({ code, value: rows.reduce((sum, row) => sum + row.value, 0) })));
  return itemsRows.map(item => {
    const movements = grouped.get(item.code) ?? [];
    const quantities = movements.map(row => row.quantity);
    const deviation = stddev(quantities); const average = mean(quantities);
    const filtered = deviation > 0 ? movements.filter(row => row.quantity <= average + 3 * deviation) : movements;
    const lastDate = movements.length ? movements.reduce((latest, row) => row.date > latest ? row.date : latest, movements[0].date) : null;
    const sumBetween = (from: number) => filtered.filter(row => row.date.getTime() >= from).reduce((sum, row) => sum + row.quantity, 0);
    const recent30 = sumBetween(start30) / 30, recent90 = sumBetween(start90) / 90;
    const lowConfidence = !item.createdAt || (end - new Date(item.createdAt).getTime()) < 30 * DAY;
    const dailyRate = lowConfidence && recent90 === 0 ? recent30 : (recent30 * 0.6 + recent90 * 0.4);
    const currentStock = asNumber(item.currentStock); const daysOfCover = dailyRate > 0 ? currentStock / dailyRate : null;
    const reorderLevel = asNumber(item.reorderLevel);
    const daysSinceLastDisbursement = lastDate ? Math.max(0, Math.floor((end - lastDate.getTime()) / DAY)) : null;
    const isInactiveZero = currentStock <= 0 && reorderLevel <= 0 && (!lastDate || lastDate.getTime() < start90);
    const severity = classifySeverity(daysOfCover, currentStock);
    const suggestedOrderQty = Math.max(0, Math.ceil(dailyRate * (settings.leadTimeDays + settings.safetyStockDays) - currentStock));
    const stagnant = currentStock > 0 && (!lastDate || lastDate.getTime() < start90);
    return { id: item.id, code: item.code, name: item.name, unit: item.unit ?? null, currentStock, dailyRate, dailyRate30: recent30, dailyRate90: recent90, daysOfCover, severity, suggestedOrderQty, abcClass: abc.get(item.code) ?? "C", lastDisbursementDate: lastDate ? dateKey(lastDate) : null, lowConfidence, stagnant, warehouseId: item.warehouseId ?? null, consumptionValue90: movements.reduce((sum, row) => sum + row.value, 0), outlierQuantity90: quantities.filter(quantity => deviation > 0 && quantity > average + 3 * deviation).reduce((sum, quantity) => sum + quantity, 0), reorderLevel, daysSinceLastDisbursement, isInactiveZero } satisfies ForecastRow;
  }).sort((a, b) => ({ critical: 0, warning: 1, watch: 2, ok: 3 }[a.severity] - ({ critical: 0, warning: 1, watch: 2, ok: 3 }[b.severity]) || Number(a.daysOfCover ?? -1) - Number(b.daysOfCover ?? -1) || a.name.localeCompare(b.name, "ar")));
}
let cached: { at: number; key: string; rows: ForecastRow[] } | null = null;
export function invalidateForecastCache() { cached = null; }
export async function getForecastRows(allowedWarehouseIds: number[] = [], settings: ForecastSettings = { leadTimeDays: 7, safetyStockDays: 3 }, projectId?: number | null) {
  const cacheKey = `${settings.leadTimeDays}:${settings.safetyStockDays}:${allowedWarehouseIds.join(",")}:${projectId ?? "all"}`;
  if (!allowedWarehouseIds.length && cached && cached.key === cacheKey && Date.now() - cached.at < 5 * 60_000) return cached.rows;
  const db = await getDb();
  if (!db) return [];
  const itemWhere = and(allowedWarehouseIds.length ? inArray(items.warehouseId, allowedWarehouseIds) : undefined, projectId != null ? eq(items.projectId, projectId) : undefined);
  const movementWhere = and(allowedWarehouseIds.length ? inArray(disbursements.warehouseId, allowedWarehouseIds) : undefined, projectId != null ? eq(disbursements.projectId, projectId) : undefined);
  const [itemRows, movementRows] = await Promise.all([db.select({ id: items.id, code: items.code, name: items.name, currentStock: items.currentStock, unit: items.unit, unitPrice: items.unitPrice, warehouseId: items.warehouseId, createdAt: items.createdAt, reorderLevel: items.reorderLevel }).from(items).where(itemWhere), db.select({ itemCode: disbursements.itemCode, quantity: disbursements.quantity, unitPrice: disbursements.unitPrice, totalValue: disbursements.totalValue, date: disbursements.date, warehouseId: disbursements.warehouseId }).from(disbursements).where(movementWhere)]);
  const itemIds = itemRows.map(item => item.id).filter((id): id is number => typeof id === "number");
  const balanceRows = itemIds.length
    ? await db
        .select({
          itemId: itemWarehouseBalances.itemId,
          warehouseId: itemWarehouseBalances.warehouseId,
          currentStock: itemWarehouseBalances.currentStock,
        })
        .from(itemWarehouseBalances)
        .where(
          allowedWarehouseIds.length
            ? and(inArray(itemWarehouseBalances.itemId, itemIds), inArray(itemWarehouseBalances.warehouseId, allowedWarehouseIds))
            : inArray(itemWarehouseBalances.itemId, itemIds)
        )
    : [];
  const balanceMap = new Map<number, number>();
  const hasBalanceRow = new Set<number>();
  for (const bal of balanceRows) {
    hasBalanceRow.add(bal.itemId);
    const stock = Number(bal.currentStock ?? 0);
    const scaled = Number.isFinite(stock) ? Math.round(stock * 1000) : 0;
    balanceMap.set(bal.itemId, (balanceMap.get(bal.itemId) ?? 0) + scaled);
  }
  const resolvedItemsRows = itemRows.map(item =>
    typeof item.id === "number" && hasBalanceRow.has(item.id)
      ? { ...item, currentStock: ((balanceMap.get(item.id) ?? 0) / 1000).toFixed(3) }
      : item
  );
  const [archivedRow] = await db.select({ value: settingsTable.value }).from(settingsTable).where(eq(settingsTable.key, "archived_item_ids")).limit(1); let archivedIds = new Set<number>(); try { const parsed = JSON.parse(archivedRow?.value || "[]"); if (Array.isArray(parsed)) archivedIds = new Set(parsed.filter((value): value is number => Number.isInteger(value) && value > 0)); } catch {} const activeItemsRows = archivedIds.size ? resolvedItemsRows.filter(item => typeof item.id !== "number" || !archivedIds.has(item.id)) : resolvedItemsRows; const rows = buildForecast(activeItemsRows, movementRows, new Date(), settings);
  if (!allowedWarehouseIds.length) cached = { at: Date.now(), key: cacheKey, rows };
  return rows;
}
