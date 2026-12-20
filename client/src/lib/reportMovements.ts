import type { MovementExportItem } from "./inventoryExportFiles";
import { inventoryDateKey } from "./inventoryDate";
import { calculateInventoryPackaging } from "./inventoryExport";

type MovementInput = { id: number; date: unknown; eznNum: string; itemCode: string; itemName?: string | null; category?: string | null; quantity: unknown; unitPrice?: unknown; totalValue?: unknown; customerId?: number | null; customerName?: string | null; customer?: string | null; supplier?: string | null; destination?: string | null; purpose?: string | null; disburseType?: string | null; notes?: string | null; documentImageUrl?: string | null; store?: string | null; buildingName?: string | null; buildingCode?: string | null; fromStore?: string | null; toStore?: string | null; transferType?: string | null };
type ItemInput = { code: string; name?: string | null; category?: string | null; imageUrl?: string | null; unit?: string | null; unitPrice?: unknown; tilesPerCarton?: unknown; quantityPerCarton?: unknown; palletAreaM2?: unknown; areaPerCarton?: unknown; cartonsPerPallet?: unknown };
const dateOnly = (value: unknown) => inventoryDateKey(value);
const isReturn = (value: unknown) => ["return", "مرتجع", "استلام مرتجع", "مرتجع من عميل", "مرتجع للمخزن"].includes(String(value ?? "").trim().toLowerCase());
const returnLabel = (value: unknown) => {
  const normalized = String(value ?? "").trim();
  if (normalized === "مرتجع من عميل") return "مرتجع من عميل";
  if (normalized === "مرتجع للمخزن") return "مرتجع للمخزن";
  return "مرتجع";
};
const price = (row: MovementInput, item?: ItemInput) => Number(row.unitPrice ?? item?.unitPrice ?? 0);
const rowValue = (row: MovementInput, item?: ItemInput) => { const unitPrice = price(row, item); return Number(row.totalValue ?? (Number(row.quantity) * unitPrice).toFixed(2)); };
const packaging = (row: MovementInput, item?: ItemInput) => calculateInventoryPackaging({ currentStock: Math.abs(Number(row.quantity)), unit: item?.unit ?? "", tilesPerCarton: item?.tilesPerCarton as number | string | null | undefined, quantityPerCarton: item?.quantityPerCarton as number | string | null | undefined, palletAreaM2: item?.palletAreaM2 as number | string | null | undefined, areaPerCarton: item?.areaPerCarton as number | string | null | undefined, cartonsPerPallet: item?.cartonsPerPallet as number | string | null | undefined });
/** Movement names are authoritative because item codes are only project-scoped. */
export const movementItemName = (row: Pick<MovementInput, "itemCode" | "itemName">, itemByCode: Map<string, ItemInput>) => {
  const savedName = row.itemName?.trim();
  return savedName || itemByCode.get(row.itemCode)?.name?.trim() || row.itemCode;
};
const movementCategory = (row: Pick<MovementInput, "itemCode" | "category">, itemByCode: Map<string, ItemInput>) => String(row.category ?? itemByCode.get(row.itemCode)?.category ?? "").trim() || "بدون تصنيف";
const compareMovementText = (left: string, right: string) => left.localeCompare(right, "ar", { numeric: true, sensitivity: "base" });
const party = (value?: string | null) => value || "—";
const disbursementParty = (row: MovementInput, fallback?: string) => {
  const customer = party(row.customerName || row.customer || row.destination || row.store || fallback);
  const building = String(row.buildingName || row.buildingCode || "").trim().replace(/^مبنى\s*/, "");
  return building ? `${customer} — المبنى: ‎${building}‎` : customer;
};
const isLegacyReturn = (row: MovementInput) => {
  const permit = String(row.eznNum ?? "").trim();
  const type = String(row.disburseType ?? "").trim().toLowerCase();
  if (Number(row.quantity ?? 0) < 0) return false;
  if (permit === "5207" || /تصحيح|عكس موثق|إلغاء موثق/.test(type)) return false;
  return ["18", "19"].includes(permit) || /مرتجع|ارتجاع|return/i.test(`${row.disburseType ?? ""} ${row.notes ?? ""}`);
};

export function buildOutboundReturnRows(disbursements: MovementInput[], transfers: MovementInput[], items: ItemInput[], additions: MovementInput[] = [], defaults: { supplier?: string; customer?: string } = {}) {
  const itemByCode = new Map(items.map(item => [item.code, item]));
  const useDescriptiveParty = Boolean(defaults.supplier || defaults.customer);
  const normalDisbursements = disbursements.filter(row => !isLegacyReturn(row));
  const legacyReturns = disbursements.filter(isLegacyReturn);
  return [
    ...additions.map(row => ({ ...packaging(row, itemByCode.get(row.itemCode)), id: row.id, type: useDescriptiveParty ? `توريد من: ${party(row.supplier || row.store || defaults.supplier)}` : "إضافة", date: dateOnly(row.date), eznNum: row.eznNum, itemCode: row.itemCode, name: movementItemName(row, itemByCode), category: movementCategory(row, itemByCode), unit: itemByCode.get(row.itemCode)?.unit ?? null, quantity: Number(row.quantity), isNegativeCorrection: Number(row.quantity) < 0, detail: `وارد من: ${party(row.supplier || row.store || defaults.supplier)}`, purpose: row.purpose || null, additionPurpose: row.purpose || null, disbursementPurpose: null, unitPrice: price(row, itemByCode.get(row.itemCode)), totalValue: rowValue(row, itemByCode.get(row.itemCode)), imageUrl: itemByCode.get(row.itemCode)?.imageUrl, documentImageUrl: row.documentImageUrl })),
    ...normalDisbursements.map(row => ({ ...packaging(row, itemByCode.get(row.itemCode)), id: row.id, type: useDescriptiveParty ? `صرف إلى: ${disbursementParty(row, defaults.customer)}` : "صرف", date: dateOnly(row.date), eznNum: row.eznNum, itemCode: row.itemCode, name: movementItemName(row, itemByCode), category: movementCategory(row, itemByCode), unit: itemByCode.get(row.itemCode)?.unit ?? null, quantity: Number(row.quantity), isNegativeCorrection: Number(row.quantity) < 0, detail: `منصرف إلى: ${disbursementParty(row, defaults.customer)}`, purpose: row.disburseType || null, additionPurpose: null, disbursementPurpose: row.disburseType || null, unitPrice: price(row, itemByCode.get(row.itemCode)), totalValue: rowValue(row, itemByCode.get(row.itemCode)), imageUrl: itemByCode.get(row.itemCode)?.imageUrl, documentImageUrl: row.documentImageUrl })),
    ...legacyReturns.map(row => ({ ...packaging(row, itemByCode.get(row.itemCode)), id: row.id, type: "مرتجع", date: dateOnly(row.date), eznNum: row.eznNum, itemCode: row.itemCode, name: movementItemName(row, itemByCode), category: movementCategory(row, itemByCode), unit: itemByCode.get(row.itemCode)?.unit ?? null, quantity: Math.abs(Number(row.quantity)), isNegativeCorrection: false, detail: `مرتجع من: ${party(row.destination || row.store)} إلى: المخزن`, purpose: row.disburseType || row.notes || null, additionPurpose: null, disbursementPurpose: null, returnPurpose: row.disburseType || row.notes || null, unitPrice: price(row, itemByCode.get(row.itemCode)), totalValue: Math.abs(rowValue(row, itemByCode.get(row.itemCode))), imageUrl: itemByCode.get(row.itemCode)?.imageUrl, documentImageUrl: row.documentImageUrl })),
    ...transfers.filter(row => isReturn(row.transferType)).map(row => ({ ...packaging(row, itemByCode.get(row.itemCode)), id: row.id, type: returnLabel(row.transferType), date: dateOnly(row.date), eznNum: row.eznNum, itemCode: row.itemCode, name: movementItemName(row, itemByCode), category: movementCategory(row, itemByCode), unit: itemByCode.get(row.itemCode)?.unit ?? null, quantity: Number(row.quantity), isNegativeCorrection: Number(row.quantity) < 0, detail: `${returnLabel(row.transferType)} من: ${party(row.fromStore)} إلى: ${party(row.toStore)}`, additionPurpose: null, disbursementPurpose: null, returnPurpose: row.notes || null, unitPrice: price(row, itemByCode.get(row.itemCode)), totalValue: rowValue(row, itemByCode.get(row.itemCode)), imageUrl: itemByCode.get(row.itemCode)?.imageUrl, documentImageUrl: row.documentImageUrl })),
    ...(useDescriptiveParty ? transfers.filter(row => !isReturn(row.transferType)).map(row => ({ ...packaging(row, itemByCode.get(row.itemCode)), id: row.id, type: `تحويل داخلي إلى: ${party(row.toStore || defaults.customer)}`, date: dateOnly(row.date), eznNum: row.eznNum, itemCode: row.itemCode, name: movementItemName(row, itemByCode), category: movementCategory(row, itemByCode), unit: itemByCode.get(row.itemCode)?.unit ?? null, quantity: Number(row.quantity), isNegativeCorrection: Number(row.quantity) < 0, detail: `تحويل من: ${party(row.fromStore)} إلى: ${party(row.toStore || defaults.customer)}`, additionPurpose: null, disbursementPurpose: null, unitPrice: price(row, itemByCode.get(row.itemCode)), totalValue: rowValue(row, itemByCode.get(row.itemCode)), imageUrl: itemByCode.get(row.itemCode)?.imageUrl, documentImageUrl: row.documentImageUrl })) : []),
  ].sort((left, right) => compareMovementText(String(left.category), String(right.category)) || compareMovementText(String(left.name), String(right.name)) || right.date.localeCompare(left.date) || right.id - left.id);
}
