export type StockCondition = "new" | "used";

export function formatStockCondition(value: unknown): string {
  if (value === "new") return "جديد";
  if (value === "used") return "مستعمل";
  if (value === "used_return") return "مستعمل / مرتجع قديم";
  return "غير محدد";
}
