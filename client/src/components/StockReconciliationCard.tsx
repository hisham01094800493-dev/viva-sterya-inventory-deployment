import { useState } from "react";
import { RefreshCw, CheckCircle2, AlertTriangle, Trash2, ArrowLeftRight, Warehouse } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";

interface StockReconciliationCardProps {
  projectId?: number | null;
}

function formatQty(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return Number.isInteger(value) ? String(value) : value.toFixed(3).replace(/\.?0+$/, "");
}

export function StockReconciliationCard({ projectId = null }: StockReconciliationCardProps) {
  const [syncingItemId, setSyncingItemId] = useState<number | null>(null);

  const report = trpc.reconciliation.report.useQuery({ projectId: projectId ?? null });

  const syncMismatches = trpc.reconciliation.syncMismatches.useMutation({
    onSuccess: (res) => {
      toast.success(`تمت مزامنة ${res.updatedCount} صنف بنجاح`);
      setSyncingItemId(null);
      void report.refetch();
    },
    onError: (err) => {
      toast.error(err.message || "حدث خطأ أثناء مزامنة الفروقات");
      setSyncingItemId(null);
    },
  });

  const cleanZeroRows = trpc.reconciliation.cleanZeroRows.useMutation({
    onSuccess: (res) => {
      toast.success(`تم تنظيف ${res.deletedCount} صف صفري بنجاح`);
      void report.refetch();
    },
    onError: (err) => {
      toast.error(err.message || "حدث خطأ أثناء تنظيف الصفوف الصفرية");
    },
  });

  const mismatches = report.data?.mismatches ?? [];
  const multiWarehouse = report.data?.multiWarehouse ?? [];
  const zeroRowsCount = report.data?.zeroRowsCount ?? 0;

  const isBusy = report.isFetching || syncMismatches.isPending || cleanZeroRows.isPending;

  return (
    <section
      dir="rtl"
      className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6 dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            مطابقة أرصدة المخزون
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            فحص الفروقات بين رصيد جدول الأصناف وأرصدة المخازن واكتشاف الأصناف الموزعة على أكثر من مخزن
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void report.refetch()}
            disabled={isBusy}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <RefreshCw className={`h-4 w-4 ${report.isFetching ? "animate-spin" : ""}`} />
            إعادة الفحص
          </button>

          <button
            type="button"
            onClick={() => syncMismatches.mutate({ projectId })}
            disabled={mismatches.length === 0 || syncMismatches.isPending}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-blue-500 dark:hover:bg-blue-600"
          >
            <ArrowLeftRight className="h-4 w-4" />
            مزامنة جميع الفروقات
          </button>

          <button
            type="button"
            onClick={() => cleanZeroRows.mutate()}
            disabled={zeroRowsCount === 0 || cleanZeroRows.isPending}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-3 py-2 text-sm font-medium text-white transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-amber-500 dark:hover:bg-amber-600"
          >
            <Trash2 className="h-4 w-4" />
            تنظيف الصفوف الصفرية
          </button>
        </div>
      </div>

      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-800/60">
          <p className="text-sm font-medium text-slate-600 dark:text-slate-400">فروقات الرصيد</p>
          <p
            className={`mt-1 text-2xl font-bold ${
              mismatches.length > 0
                ? "text-rose-600 dark:text-rose-400"
                : "text-emerald-600 dark:text-emerald-400"
            }`}
          >
            {mismatches.length}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-800/60">
          <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
            أصناف في أكثر من مخزن
          </p>
          <p
            className={`mt-1 text-2xl font-bold ${
              multiWarehouse.length > 0
                ? "text-amber-600 dark:text-amber-400"
                : "text-emerald-600 dark:text-emerald-400"
            }`}
          >
            {multiWarehouse.length}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-800/60">
          <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
            صفوف صفرية متبقية
          </p>
          <p
            className={`mt-1 text-2xl font-bold ${
              zeroRowsCount > 0
                ? "text-slate-800 dark:text-slate-200"
                : "text-emerald-600 dark:text-emerald-400"
            }`}
          >
            {zeroRowsCount}
          </p>
        </div>
      </div>

      {report.isLoading ? (
        <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
          جارٍ فحص أرصدة المخزون...
        </div>
      ) : report.isError ? (
        <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{report.error.message || "تعذر تحميل تقرير المطابقة"}</span>
        </div>
      ) : (
        <div className="space-y-6">
          <div>
            <h3 className="mb-3 flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
              <AlertTriangle className="h-4 w-4 text-rose-500" />
              فروقات الرصيد
            </h3>

            {mismatches.length === 0 ? (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>لا توجد فروقات بين رصيد جدول الأصناف وأرصدة المخازن.</span>
              </div>
            ) : (
              <>
                <div className="hidden overflow-x-auto rounded-lg border border-slate-200 md:block dark:border-slate-800">
                  <table className="w-full min-w-[640px] border-collapse text-right text-sm">
                    <thead className="bg-slate-50 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      <tr>
                        <th className="px-4 py-3 font-semibold">اسم الصنف</th>
                        <th className="px-4 py-3 font-semibold">الكود</th>
                        <th className="px-4 py-3 font-semibold">رصيد جدول الأصناف</th>
                        <th className="px-4 py-3 font-semibold">رصيد المخازن</th>
                        <th className="px-4 py-3 font-semibold">الفرق</th>
                        <th className="px-4 py-3 font-semibold">إجراء</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {mismatches.map((item) => (
                        <tr key={item.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100">
                            {item.name}
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-slate-600 dark:text-slate-400">
                            {item.code}
                          </td>
                          <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                            {formatQty(item.itemsStock)}
                            {item.unit ? ` ${item.unit}` : ""}
                          </td>
                          <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                            {formatQty(item.balancesStock)}
                            {item.unit ? ` ${item.unit}` : ""}
                          </td>
                          <td className="px-4 py-3 font-semibold text-rose-600 dark:text-rose-400">
                            {item.diff > 0 ? `+${formatQty(item.diff)}` : formatQty(item.diff)}
                          </td>
                          <td className="px-4 py-3">
                            <button
                              type="button"
                              onClick={() => {
                                setSyncingItemId(item.id);
                                syncMismatches.mutate({ projectId, itemIds: [item.id] });
                              }}
                              disabled={syncMismatches.isPending}
                              className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-blue-500 dark:hover:bg-blue-600"
                            >
                              {syncingItemId === item.id && syncMismatches.isPending
                                ? "جارٍ المزامنة..."
                                : "مزامنة"}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="grid grid-cols-1 gap-3 md:hidden">
                  {mismatches.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-800/50"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-semibold text-slate-900 dark:text-slate-100">{item.name}</p>
                          <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                            الكود: {item.code}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSyncingItemId(item.id);
                            syncMismatches.mutate({ projectId, itemIds: [item.id] });
                          }}
                          disabled={syncMismatches.isPending}
                          className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-blue-500 dark:hover:bg-blue-600"
                        >
                          {syncingItemId === item.id && syncMismatches.isPending
                            ? "جارٍ المزامنة..."
                            : "مزامنة"}
                        </button>
                      </div>
                      <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
                        <div>
                          <span className="block text-slate-500 dark:text-slate-400">الأصناف</span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {formatQty(item.itemsStock)}
                          </span>
                        </div>
                        <div>
                          <span className="block text-slate-500 dark:text-slate-400">المخازن</span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {formatQty(item.balancesStock)}
                          </span>
                        </div>
                        <div>
                          <span className="block text-slate-500 dark:text-slate-400">الفرق</span>
                          <span className="font-semibold text-rose-600 dark:text-rose-400">
                            {item.diff > 0 ? `+${formatQty(item.diff)}` : formatQty(item.diff)}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>

          <div>
            <h3 className="mb-3 flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
              <Warehouse className="h-4 w-4 text-amber-500" />
              الأصناف الموجودة في أكثر من مخزن برصيد موجب
            </h3>

            {multiWarehouse.length === 0 ? (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>لا توجد أصناف موزعة على أكثر من مخزن برصيد موجب.</span>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {multiWarehouse.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-lg border border-amber-200 bg-amber-50/50 p-4 dark:border-amber-900/50 dark:bg-amber-950/20"
                  >
                    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                      <p className="font-semibold text-slate-900 dark:text-slate-100">{item.name}</p>
                      <span className="rounded bg-white px-2 py-0.5 font-mono text-xs text-slate-600 ring-1 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700">
                        {item.code}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {item.warehouses.map((wh) => (
                        <span
                          key={wh.warehouseId}
                          className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-xs font-medium text-slate-800 ring-1 ring-amber-200 dark:bg-slate-800 dark:text-slate-200 dark:ring-amber-800"
                        >
                          {wh.warehouseName}: {formatQty(wh.stock)}
                          {item.unit ? ` ${item.unit}` : ""}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

export default StockReconciliationCard;
