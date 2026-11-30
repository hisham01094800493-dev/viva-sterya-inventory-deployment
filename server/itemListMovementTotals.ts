import { fromScaled, toScaled } from "./db/scale";

type ItemMovementRow = {
  projectId?: number | null;
  itemCode?: string | null;
  quantity?: string | number | null;
};

type ItemListRow = {
  code: string;
  projectId?: number | null;
};

function movementKey(projectId: number | null | undefined, itemCode: string | null | undefined) {
  const normalizedCode = String(itemCode ?? "").trim().toUpperCase();
  return `${Number(projectId ?? 0)}::${normalizedCode}`;
}

function sumByItem(rows: ItemMovementRow[]) {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const code = String(row.itemCode ?? "").trim();
    if (!code) continue;
    const key = movementKey(row.projectId, code);
    totals.set(key, (totals.get(key) ?? 0) + toScaled(row.quantity));
  }
  return totals;
}

export function resolveItemListMovementTotals<
  T extends ItemListRow
>(
  items: T[],
  additionRows: ItemMovementRow[],
  disbursementRows: ItemMovementRow[]
) {
  const incomingByItem = sumByItem(additionRows);
  const outgoingByItem = sumByItem(disbursementRows);

  return items.map(item => {
    const key = movementKey(item.projectId, item.code);
    return {
      ...item,
      incomingStock: fromScaled(incomingByItem.get(key) ?? 0),
      outgoingStock: fromScaled(outgoingByItem.get(key) ?? 0),
    };
  });
}
