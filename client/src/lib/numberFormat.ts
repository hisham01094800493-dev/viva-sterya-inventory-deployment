export function formatQuantity(value: unknown) {
  const numeric = Number(value ?? 0);
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 3,
    minimumFractionDigits: 0,
    useGrouping: true,
  }).format(Number.isFinite(numeric) ? numeric : 0);
}

export function formatQuantityWithUnit(value: unknown, unit?: string | null) {
  const quantity = formatQuantity(value);
  return unit ? `${quantity} ${unit}` : quantity;
}
