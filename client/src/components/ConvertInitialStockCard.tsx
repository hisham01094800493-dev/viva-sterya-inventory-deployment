import React, { useEffect, useMemo, useState } from "react";
import { ShieldCheck, RefreshCw, ArrowRightLeft, PackagePlus, CheckSquare, Square } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";

export interface ConvertInitialStockCardProps {
  projectId: number | null;
  projectName?: string;
}

type TargetType = "return_transfer" | "used_asset_addition";
type PermitMode = "single" | "sequential";
type ItemCondition = "good" | "needs_repair" | "damaged";

const DEFAULT_SOURCE_LOCATION = "مرتجع مستعمل / عهدة قديمة";

export default function ConvertInitialStockCard({
  projectId,
  projectName,
}: ConvertInitialStockCardProps) {
  const [targetType, setTargetType] = useState<TargetType>("return_transfer");
  const [permitNumber, setPermitNumber] = useState("");
  const [permitMode, setPermitMode] = useState<PermitMode>("single");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [sourceLocation, setSourceLocation] = useState(DEFAULT_SOURCE_LOCATION);
  const [itemCondition, setItemCondition] = useState<ItemCondition>("good");
  const [notes, setNotes] = useState("");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);

  const previewQuery = trpc.reconciliation.initialStockPreview.useQuery({
    projectId: projectId ?? null,
  });

  const items = useMemo(() => {
    const raw = previewQuery.data ?? [];
    return raw.filter((item) => Number(item.initialStock ?? 0) > 0);
  }, [previewQuery.data]);

  useEffect(() => {
    setSelectedIds(items.map((item) => item.id));
  }, [items]);

  const convertMutation = trpc.reconciliation.convertInitialStockToPermits.useMutation({
    onSuccess: async (res) => {
      const converted = res?.convertedCount ?? selectedIds.length;
      const qty = Number(res?.totalQty ?? 0).toLocaleString("en-US", {
        maximumFractionDigits: 3,
      });
      toast.success(`تم تحويل ${converted} صنف بإجمالي كمية ${qty} بنجاح.`);
      setPermitNumber("");
      setNotes("");
      await previewQuery.refetch();
    },
    onError: (err) => {
      toast.error(err?.message || "حدث خطأ أثناء تحويل رصيد أول المدة.");
    },
  });

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allSelected = items.length > 0 && selectedIds.length === items.length;

  const selectedItems = useMemo(
    () => items.filter((item) => selectedSet.has(item.id)),
    [items, selectedSet]
  );

  const totalSelectedQty = useMemo(
    () => selectedItems.reduce((sum, item) => sum + Number(item.initialStock ?? 0), 0),
    [selectedItems]
  );

  const toggleAll = () => {
    if (allSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(items.map((item) => item.id));
    }
  };

  const toggleOne = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((itemId) => itemId !== id) : [...prev, id]
    );
  };

  const handleConvert = () => {
    const trimmedPermit = permitNumber.trim();
    if (!trimmedPermit) {
      toast.error("يرجى إدخال رقم الإذن أو بداية التسلسل.");
      return;
    }
    if (!date.trim()) {
      toast.error("يرجى تحديد التاريخ.");
      return;
    }
    if (selectedItems.length === 0) {
      toast.error("يرجى تحديد صنف واحد على الأقل للتحويل.");
      return;
    }

    const formattedQty = totalSelectedQty.toLocaleString("en-US", {
      maximumFractionDigits: 3,
    });
    const actionLabel =
      targetType === "return_transfer"
        ? "إذن ارتجاع — مرتجع مستعمل (جدول المرتجعات)"
        : "استلام موجودات مستعملة (جدول الإضافات)";

    const confirmed = window.confirm(
      `هل أنت متأكد من تحويل ${selectedItems.length} صنف بإجمالي كمية ${formattedQty} إلى:\n${actionLabel}\n\nلن يتغير الرصيد الحالي في المخازن، وسيتم فقط تصفير رصيد أول وإنشاء أذون فعلية بنفس الكمية.`
    );
    if (!confirmed) return;

    convertMutation.mutate({
      projectId: projectId ?? null,
      itemIds: selectedItems.map((item) => item.id),
      targetType,
      permitNumber: trimmedPermit,
      permitMode,
      date: date.trim(),
      sourceLocation: sourceLocation.trim() || DEFAULT_SOURCE_LOCATION,
      itemCondition: targetType === "used_asset_addition" ? itemCondition : undefined,
      notes: notes.trim() || undefined,
    });
  };

  return (
    <Card
      dir="rtl"
      className="border-teal-200 bg-white text-slate-900 shadow-sm dark:border-teal-900/60 dark:bg-slate-900 dark:text-slate-100"
    >
      <CardHeader className="space-y-3 border-b border-slate-200/80 pb-4 dark:border-slate-800">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="text-lg font-bold text-slate-900 dark:text-slate-100">
            تحويل رصيد أول المدة إلى أذون فعلية
            {projectName ? (
              <span className="mr-2 text-sm font-normal text-slate-500 dark:text-slate-400">
                — {projectName}
              </span>
            ) : null}
          </CardTitle>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => previewQuery.refetch()}
            disabled={previewQuery.isFetching}
            className="w-fit gap-1.5 border-slate-300 dark:border-slate-700 dark:text-slate-200"
          >
            <RefreshCw className={`h-4 w-4 ${previewQuery.isFetching ? "animate-spin" : ""}`} />
            تحديث المعاينة
          </Button>
        </div>

        <div className="flex items-start gap-2.5 rounded-lg border border-teal-300 bg-teal-50 p-3 text-sm font-medium text-teal-900 dark:border-teal-800 dark:bg-teal-950/50 dark:text-teal-200">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-teal-600 dark:text-teal-400" />
          <p>
            آمن 100%: الرصيد الحالي في المخازن لن يتغير (يتم تصفير رصيد أول وإنشاء أذون فعلية بنفس الكمية فقط في عملية واحدة).
          </p>
        </div>
      </CardHeader>

      <CardContent className="space-y-6 pt-5">
        <div className="space-y-2">
          <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200">
            نوع التحويل
          </label>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <button
              type="button"
              onClick={() => setTargetType("return_transfer")}
              className={`flex items-center gap-3 rounded-lg border p-3 text-right transition ${
                targetType === "return_transfer"
                  ? "border-teal-600 bg-teal-50 text-teal-950 ring-1 ring-teal-600 dark:border-teal-500 dark:bg-teal-950/60 dark:text-teal-100"
                  : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300 dark:hover:bg-slate-800"
              }`}
            >
              <ArrowRightLeft className="h-5 w-5 shrink-0 text-teal-600 dark:text-teal-400" />
              <span className="text-sm font-semibold">
                إذن ارتجاع — مرتجع مستعمل (جدول المرتجعات)
              </span>
            </button>

            <button
              type="button"
              onClick={() => setTargetType("used_asset_addition")}
              className={`flex items-center gap-3 rounded-lg border p-3 text-right transition ${
                targetType === "used_asset_addition"
                  ? "border-teal-600 bg-teal-50 text-teal-950 ring-1 ring-teal-600 dark:border-teal-500 dark:bg-teal-950/60 dark:text-teal-100"
                  : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300 dark:hover:bg-slate-800"
              }`}
            >
              <PackagePlus className="h-5 w-5 shrink-0 text-teal-600 dark:text-teal-400" />
              <span className="text-sm font-semibold">
                استلام موجودات مستعملة (جدول الإضافات)
              </span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-1.5">
            <label
              htmlFor="convert-permit-number"
              className="block text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              رقم الإذن / بداية التسلسل <span className="text-rose-500">*</span>
            </label>
            <Input
              id="convert-permit-number"
              value={permitNumber}
              onChange={(e) => setPermitNumber(e.target.value)}
              placeholder="مثال: RTN-2027-001"
              className="dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="convert-permit-mode"
              className="block text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              نمط الترقيم
            </label>
            <select
              id="convert-permit-mode"
              value={permitMode}
              onChange={(e) => setPermitMode(e.target.value as PermitMode)}
              className="flex h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="single">رقم واحد مجمّع لكل الأصناف</option>
              <option value="sequential">ترقيم متسلسل لكل صنف</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="convert-date"
              className="block text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              التاريخ
            </label>
            <Input
              id="convert-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div className="space-y-1.5 sm:col-span-2 lg:col-span-1">
            <label
              htmlFor="convert-source-location"
              className="block text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              المصدر / الجهة المُرجِعة
            </label>
            <Input
              id="convert-source-location"
              value={sourceLocation}
              onChange={(e) => setSourceLocation(e.target.value)}
              placeholder={DEFAULT_SOURCE_LOCATION}
              className="dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          {targetType === "used_asset_addition" && (
            <div className="space-y-1.5">
              <label
                htmlFor="convert-item-condition"
                className="block text-sm font-medium text-slate-700 dark:text-slate-200"
              >
                حالة الصنف
              </label>
              <select
                id="convert-item-condition"
                value={itemCondition}
                onChange={(e) => setItemCondition(e.target.value as ItemCondition)}
                className="flex h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-500 focus:outline-none focus:ring-1 focus:ring-teal-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="good">جيدة وتعمل</option>
                <option value="needs_repair">تحتاج صيانة</option>
                <option value="damaged">تالفة للفحص</option>
              </select>
            </div>
          )}

          <div
            className={`space-y-1.5 ${
              targetType === "used_asset_addition" ? "sm:col-span-2 lg:col-span-1" : "sm:col-span-2"
            }`}
          >
            <label
              htmlFor="convert-notes"
              className="block text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              ملاحظات (اختياري)
            </label>
            <Input
              id="convert-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="ملاحظات إضافية تظهر في الأذون المنشأة"
              className="dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={toggleAll}
                disabled={items.length === 0}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-teal-700 hover:text-teal-800 disabled:opacity-50 dark:text-teal-400 dark:hover:text-teal-300"
              >
                {allSelected ? (
                  <CheckSquare className="h-4 w-4" />
                ) : (
                  <Square className="h-4 w-4" />
                )}
                {allSelected ? "إلغاء تحديد الكل" : "تحديد الكل"}
              </button>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                (المحدد: {selectedItems.length} من {items.length} صنف — إجمالي الكمية:{" "}
                {totalSelectedQty.toLocaleString("en-US", { maximumFractionDigits: 3 })})
              </span>
            </div>

            <Button
              type="button"
              onClick={handleConvert}
              disabled={
                convertMutation.isPending ||
                previewQuery.isLoading ||
                selectedItems.length === 0
              }
              className="w-full bg-teal-600 text-white hover:bg-teal-700 sm:w-auto dark:bg-teal-600 dark:hover:bg-teal-500"
            >
              {convertMutation.isPending
                ? "جاري التحويل..."
                : `تحويل المحدد (${selectedItems.length} صنف)`}
            </Button>
          </div>

          {previewQuery.isLoading ? (
            <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
              جاري تحميل الأصناف ذات رصيد أول أكبر من صفر...
            </div>
          ) : previewQuery.isError ? (
            <div className="rounded-lg border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
              تعذر تحميل معاينة رصيد أول المدة. تأكد من صلاحيات المسؤول وحاول مرة أخرى.
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
              لا توجد أصناف عليها رصيد أول أكبر من صفر حالياً.
            </div>
          ) : (
            <>
              <div className="hidden overflow-x-auto rounded-lg border border-slate-200 md:block dark:border-slate-800">
                <table className="w-full text-right text-sm">
                  <thead className="bg-slate-50 text-slate-700 dark:bg-slate-800/80 dark:text-slate-200">
                    <tr>
                      <th className="w-10 px-3 py-2.5 text-center">
                        <input
                          type="checkbox"
                          checked={allSelected}
                          onChange={toggleAll}
                          aria-label="تحديد جميع الأصناف"
                          className="h-4 w-4 rounded border-slate-300 accent-teal-600"
                        />
                      </th>
                      <th className="px-3 py-2.5 font-semibold">اسم الصنف</th>
                      <th className="px-3 py-2.5 font-semibold">الكود</th>
                      <th className="px-3 py-2.5 font-semibold">المخزن</th>
                      <th className="px-3 py-2.5 font-semibold">رصيد أول</th>
                      <th className="px-3 py-2.5 font-semibold">الرصيد الحالي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {items.map((item) => {
                      const isChecked = selectedSet.has(item.id);
                      return (
                        <tr
                          key={item.id}
                          onClick={() => toggleOne(item.id)}
                          className={`cursor-pointer transition ${
                            isChecked
                              ? "bg-teal-50/40 dark:bg-teal-950/20"
                              : "hover:bg-slate-50 dark:hover:bg-slate-800/40"
                          }`}
                        >
                          <td className="px-3 py-2.5 text-center">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleOne(item.id)}
                              onClick={(e) => e.stopPropagation()}
                              aria-label={`تحديد الصنف ${item.name}`}
                              className="h-4 w-4 rounded border-slate-300 accent-teal-600"
                            />
                          </td>
                          <td className="px-3 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                            {item.name}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-xs text-slate-600 dark:text-slate-300">
                            {item.code}
                          </td>
                          <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">
                            {item.warehouseName || "—"}
                          </td>
                          <td className="px-3 py-2.5 font-semibold text-teal-700 dark:text-teal-400">
                            {Number(item.initialStock).toLocaleString("en-US", {
                              maximumFractionDigits: 3,
                            })}
                          </td>
                          <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300">
                            {Number(item.currentStock).toLocaleString("en-US", {
                              maximumFractionDigits: 3,
                            })}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-1 gap-3 md:hidden">
                {items.map((item) => {
                  const isChecked = selectedSet.has(item.id);
                  return (
                    <label
                      key={item.id}
                      className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition ${
                        isChecked
                          ? "border-teal-500 bg-teal-50/50 dark:border-teal-700 dark:bg-teal-950/30"
                          : "border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleOne(item.id)}
                        className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300 accent-teal-600"
                      />
                      <div className="min-w-0 flex-1 space-y-1 text-sm">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {item.name}
                        </div>
                        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                          <span className="font-mono">الكود: {item.code}</span>
                          <span>المخزن: {item.warehouseName || "—"}</span>
                        </div>
                        <div className="flex flex-wrap gap-4 pt-1 text-xs">
                          <span className="font-semibold text-teal-700 dark:text-teal-400">
                            رصيد أول:{" "}
                            {Number(item.initialStock).toLocaleString("en-US", {
                              maximumFractionDigits: 3,
                            })}
                          </span>
                          <span className="text-slate-700 dark:text-slate-300">
                            الرصيد الحالي:{" "}
                            {Number(item.currentStock).toLocaleString("en-US", {
                              maximumFractionDigits: 3,
                            })}
                          </span>
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
