import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArrowDownRight,
  ArrowUpRight,
  Download,
  GitCompare,
  Lock,
  Minus,
  Printer,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

export interface MonthlyAuditSnapshotWarehouse {
  id: number;
  name: string;
}

export interface MonthlyAuditSnapshotRow {
  itemId: number;
  code: string;
  name: string;
  unit: string;
  totalStock: number;
  warehouseBalances: { warehouseId: number; currentStock: number }[];
}

export interface MonthlyAuditSnapshotsProps {
  projectId: number | null;
  warehouses: MonthlyAuditSnapshotWarehouse[];
  rows: MonthlyAuditSnapshotRow[];
}

export interface MonthlyAuditSnapshot {
  id: string;
  projectId: number | null;
  monthKey: string;
  label: string;
  note: string;
  locked: true;
  createdAt: string;
  items: MonthlyAuditSnapshotRow[];
  warehouseTotals: { warehouseId: number; name: string; totalStock: number }[];
  totalStock: number;
}

type DiffStatus = "increase" | "decrease" | "unchanged";
type DiffFilter = "all" | "changed" | "decrease" | "increase" | "unchanged";

const LIVE_CURRENT_ID = "__LIVE_CURRENT__";
const STORAGE_PREFIX = "viva-monthly-audit-snapshots-v1:";

function getCurrentMonthKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

function getStorageKey(projectId: number | null): string {
  return `${STORAGE_PREFIX}${projectId ?? "global"}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatNumber(value: number): string {
  return Number.isFinite(value)
    ? value.toLocaleString("ar-EG", { maximumFractionDigits: 3 })
    : "0";
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("ar-EG", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function computeWarehouseTotals(
  warehouses: MonthlyAuditSnapshotWarehouse[],
  rows: MonthlyAuditSnapshotRow[]
): { warehouseId: number; name: string; totalStock: number }[] {
  const totalsMap = new Map<number, number>();
  for (const w of warehouses) {
    totalsMap.set(w.id, 0);
  }
  for (const row of rows) {
    for (const bal of row.warehouseBalances) {
      totalsMap.set(
        bal.warehouseId,
        (totalsMap.get(bal.warehouseId) ?? 0) + (Number(bal.currentStock) || 0)
      );
    }
  }
  return warehouses.map((w) => ({
    warehouseId: w.id,
    name: w.name,
    totalStock: totalsMap.get(w.id) ?? 0,
  }));
}

function isValidSnapshot(value: unknown): value is MonthlyAuditSnapshot {
  if (!value || typeof value !== "object") return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.id === "string" &&
    typeof obj.monthKey === "string" &&
    typeof obj.label === "string" &&
    typeof obj.createdAt === "string" &&
    obj.locked === true &&
    Array.isArray(obj.items) &&
    typeof obj.totalStock === "number"
  );
}

export function MonthlyAuditSnapshots({
  projectId,
  warehouses,
  rows,
}: MonthlyAuditSnapshotsProps) {
  const storageKey = useMemo(() => getStorageKey(projectId), [projectId]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [snapshots, setSnapshots] = useState<MonthlyAuditSnapshot[]>([]);
  const [monthKey, setMonthKey] = useState<string>(() => getCurrentMonthKey());
  const [note, setNote] = useState<string>("");

  const [baseSnapshotId, setBaseSnapshotId] = useState<string>("");
  const [compareSnapshotId, setCompareSnapshotId] =
    useState<string>(LIVE_CURRENT_ID);
  const [diffFilter, setDiffFilter] = useState<DiffFilter>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) {
        setSnapshots([]);
        return;
      }
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const valid = parsed
          .filter(isValidSnapshot)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        setSnapshots(valid);
      } else {
        setSnapshots([]);
      }
    } catch {
      setSnapshots([]);
      toast.error("تعذر قراءة أرشيف اللقطات الشهرية من التخزين المحلي.");
    }
  }, [storageKey]);

  useEffect(() => {
    if (snapshots.length === 0) {
      setBaseSnapshotId("");
      setCompareSnapshotId(LIVE_CURRENT_ID);
      return;
    }
    const baseExists = snapshots.some((s) => s.id === baseSnapshotId);
    if (!baseExists) {
      setBaseSnapshotId(snapshots[0].id);
    }
    const compareExists =
      compareSnapshotId === LIVE_CURRENT_ID ||
      snapshots.some((s) => s.id === compareSnapshotId);
    if (!compareExists) {
      setCompareSnapshotId(LIVE_CURRENT_ID);
    }
  }, [snapshots, baseSnapshotId, compareSnapshotId]);

  const persistSnapshots = (next: MonthlyAuditSnapshot[]) => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
      setSnapshots(next);
    } catch {
      toast.error("تعذر حفظ اللقطة في التخزين المحلي. قد تكون المساحة ممتلئة.");
    }
  };

  const handleCloseSnapshot = () => {
    const trimmedMonth = monthKey.trim();
    if (!/^\d{4}-\d{2}$/.test(trimmedMonth)) {
      toast.error("يرجى اختيار شهر صحيح أولاً.");
      return;
    }

    const clonedItems: MonthlyAuditSnapshotRow[] = rows.map((row) => ({
      itemId: row.itemId,
      code: row.code,
      name: row.name,
      unit: row.unit,
      totalStock: Number(row.totalStock) || 0,
      warehouseBalances: row.warehouseBalances.map((b) => ({
        warehouseId: b.warehouseId,
        currentStock: Number(b.currentStock) || 0,
      })),
    }));

    const totalStock = clonedItems.reduce((sum, r) => sum + r.totalStock, 0);
    const warehouseTotals = computeWarehouseTotals(warehouses, clonedItems);
    const trimmedNote = note.trim();
    const label = trimmedNote
      ? `جرد ${trimmedMonth} - ${trimmedNote}`
      : `جرد ${trimmedMonth}`;

    const newSnapshot: MonthlyAuditSnapshot = {
      id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      projectId,
      monthKey: trimmedMonth,
      label,
      note: trimmedNote,
      locked: true,
      createdAt: new Date().toISOString(),
      items: clonedItems,
      warehouseTotals,
      totalStock,
    };

    const next = [newSnapshot, ...snapshots];
    persistSnapshots(next);
    setNote("");
    setBaseSnapshotId(newSnapshot.id);
    setCompareSnapshotId(LIVE_CURRENT_ID);
    toast.success(`تم إقفال وحفظ لقطة الجرد لشهر ${trimmedMonth} بنجاح.`);
  };

  const handleExportSnapshot = (snapshot: MonthlyAuditSnapshot) => {
    try {
      const json = JSON.stringify(snapshot, null, 2);
      const blob = new Blob([json], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `audit-snapshot-${snapshot.monthKey}-${snapshot.projectId ?? "global"}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      toast.success("تم تصدير لقطة الجرد بصيغة JSON.");
    } catch {
      toast.error("حدث خطأ أثناء تصدير الملف.");
    }
  };

  const handleDeleteSnapshot = (snapshot: MonthlyAuditSnapshot) => {
    const confirmed = window.confirm(
      `هل أنت متأكد من حذف لقطة الجرد المقفلة "${snapshot.label}"؟ لا يمكن التراجع عن هذا الإجراء.`
    );
    if (!confirmed) return;
    const next = snapshots.filter((s) => s.id !== snapshot.id);
    persistSnapshots(next);
    toast.success("تم حذف لقطة الجرد.");
  };

  const handleImportFile = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      const candidates = Array.isArray(parsed) ? parsed : [parsed];
      const validImports = candidates.filter(isValidSnapshot);

      if (validImports.length === 0) {
        toast.error("الملف المحدد لا يحتوي على لقطة جرد صالحة.");
        return;
      }

      const existingIds = new Set(snapshots.map((s) => s.id));
      let addedCount = 0;
      const merged = [...snapshots];

      for (const snap of validImports) {
        const normalized: MonthlyAuditSnapshot = {
          ...snap,
          id: existingIds.has(snap.id)
            ? `snap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
            : snap.id,
          locked: true,
        };
        merged.push(normalized);
        addedCount += 1;
      }

      merged.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      persistSnapshots(merged);
      toast.success(`تم استيراد ${addedCount} لقطة جرد بنجاح.`);
    } catch {
      toast.error("تعذر قراءة ملف JSON. يرجى التحقق من صحة الملف.");
    }
  };

  const baseSnapshot = useMemo(
    () => snapshots.find((s) => s.id === baseSnapshotId) ?? null,
    [snapshots, baseSnapshotId]
  );

  const compareSnapshot = useMemo(() => {
    if (compareSnapshotId === LIVE_CURRENT_ID) return null;
    return snapshots.find((s) => s.id === compareSnapshotId) ?? null;
  }, [snapshots, compareSnapshotId]);

  const compareLabel =
    compareSnapshotId === LIVE_CURRENT_ID
      ? "الرصيد الحالي المباشر"
      : compareSnapshot?.label ?? "—";

  const comparisonRows = useMemo(() => {
    if (!baseSnapshot) return [];
    const targetItems =
      compareSnapshotId === LIVE_CURRENT_ID
        ? rows
        : compareSnapshot?.items ?? [];

    const byKey = new Map<
      string,
      {
        code: string;
        name: string;
        unit: string;
        baseQty: number;
        compareQty: number;
      }
    >();

    for (const item of baseSnapshot.items) {
      const key = `${item.itemId}:${item.code}`;
      byKey.set(key, {
        code: item.code,
        name: item.name,
        unit: item.unit,
        baseQty: Number(item.totalStock) || 0,
        compareQty: 0,
      });
    }

    for (const item of targetItems) {
      const key = `${item.itemId}:${item.code}`;
      const existing = byKey.get(key);
      if (existing) {
        existing.compareQty = Number(item.totalStock) || 0;
        if (!existing.name) existing.name = item.name;
        if (!existing.unit) existing.unit = item.unit;
      } else {
        byKey.set(key, {
          code: item.code,
          name: item.name,
          unit: item.unit,
          baseQty: 0,
          compareQty: Number(item.totalStock) || 0,
        });
      }
    }

    return Array.from(byKey.values())
      .map((entry) => {
        const diff = Number((entry.compareQty - entry.baseQty).toFixed(4));
        let status: DiffStatus = "unchanged";
        if (diff > 0) status = "increase";
        else if (diff < 0) status = "decrease";
        return { ...entry, diff, status };
      })
      .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
  }, [baseSnapshot, compareSnapshot, compareSnapshotId, rows]);

  const summary = useMemo(() => {
    let increased = 0;
    let decreased = 0;
    let unchanged = 0;
    for (const r of comparisonRows) {
      if (r.status === "increase") increased += 1;
      else if (r.status === "decrease") decreased += 1;
      else unchanged += 1;
    }
    return {
      changed: increased + decreased,
      increased,
      decreased,
      unchanged,
    };
  }, [comparisonRows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return comparisonRows.filter((row) => {
      if (diffFilter === "changed" && row.status === "unchanged") return false;
      if (diffFilter === "increase" && row.status !== "increase") return false;
      if (diffFilter === "decrease" && row.status !== "decrease") return false;
      if (diffFilter === "unchanged" && row.status !== "unchanged") return false;
      if (q) {
        const matchesName = row.name.toLowerCase().includes(q);
        const matchesCode = row.code.toLowerCase().includes(q);
        return matchesName || matchesCode;
      }
      return true;
    });
  }, [comparisonRows, diffFilter, searchQuery]);

  const handlePrintComparison = () => {
    if (!baseSnapshot) {
      toast.error("يرجى اختيار لقطة الأساس أولاً.");
      return;
    }
    const printWindow = window.open("", "_blank", "width=1024,height=768");
    if (!printWindow) {
      toast.error("يرجى السماح بالنوافذ المنبثقة لفتح معاينة الطباعة.");
      return;
    }

    const tableRowsHtml = filteredRows
      .map((row) => {
        const statusText =
          row.status === "increase"
            ? "زيادة"
            : row.status === "decrease"
              ? "نقص"
              : "ثابت";
        const diffSign = row.diff > 0 ? "+" : "";
        return `<tr>
          <td>${escapeHtml(row.code)}</td>
          <td style="text-align:right">${escapeHtml(row.name)}</td>
          <td>${escapeHtml(row.unit)}</td>
          <td>${escapeHtml(formatNumber(row.baseQty))}</td>
          <td>${escapeHtml(formatNumber(row.compareQty))}</td>
          <td dir="ltr">${diffSign}${escapeHtml(formatNumber(row.diff))}</td>
          <td>${statusText}</td>
        </tr>`;
      })
      .join("");

    const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>محضر مقارنة جرد شهري</title>
  <style>
    @page { size: A4; margin: 14mm; }
    body { font-family: Tahoma, Arial, sans-serif; color: #111827; margin: 0; padding: 12px; }
    h1 { font-size: 20px; margin: 0 0 6px; text-align: center; }
    .meta { font-size: 12px; color: #374151; margin-bottom: 14px; text-align: center; }
    .summary { display: flex; gap: 10px; justify-content: center; margin-bottom: 16px; }
    .summary-card { border: 1px solid #d1d5db; border-radius: 6px; padding: 8px 14px; text-align: center; min-width: 90px; }
    .summary-card strong { display: block; font-size: 16px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { border: 1px solid #d1d5db; padding: 6px 8px; text-align: center; }
    th { background: #f3f4f6; font-weight: bold; }
    .signatures { display: flex; justify-content: space-between; margin-top: 38px; padding: 0 24px; font-size: 13px; }
    .sig-box { width: 220px; text-align: center; }
    .sig-line { margin-top: 36px; border-top: 1px solid #111827; padding-top: 6px; }
    @media print { .no-print { display: none; } }
  </style>
</head>
<body>
  <div class="no-print" style="margin-bottom:12px;text-align:left">
    <button onclick="window.print()" style="padding:6px 14px;cursor:pointer">طباعة</button>
  </div>
  <h1>محضر مقارنة جرد شهري</h1>
  <div class="meta">
    الأساس: <strong>${escapeHtml(baseSnapshot.label)}</strong> |
    المقارنة: <strong>${escapeHtml(compareLabel)}</strong> |
    تاريخ الطباعة: ${escapeHtml(formatDateTime(new Date().toISOString()))}
  </div>
  <div class="summary">
    <div class="summary-card"><span>أصناف متغيرة</span><strong>${summary.changed}</strong></div>
    <div class="summary-card"><span>زيادة</span><strong>${summary.increased}</strong></div>
    <div class="summary-card"><span>نقص</span><strong>${summary.decreased}</strong></div>
    <div class="summary-card"><span>ثابتة</span><strong>${summary.unchanged}</strong></div>
  </div>
  <table>
    <thead>
      <tr>
        <th>الكود</th>
        <th>الصنف</th>
        <th>الوحدة</th>
        <th>الأساس</th>
        <th>المقارنة</th>
        <th>الفرق</th>
        <th>الحالة</th>
      </tr>
    </thead>
    <tbody>
      ${tableRowsHtml || '<tr><td colspan="7">لا توجد أصناف مطابقة للتصفية الحالية</td></tr>'}
    </tbody>
  </table>
  <div class="signatures">
    <div class="sig-box"><div class="sig-line">أمين المخزن</div></div>
    <div class="sig-box"><div class="sig-line">اعتماد مدير المشروع</div></div>
  </div>
</body>
</html>`;

    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  };

  return (
    <div className="space-y-6" dir="rtl">
      {/* إقفال جرد الشهر */}
      <Card className="border-slate-200 dark:border-slate-800">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-lg">
            <Lock className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
            إقفال جرد الشهر
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="space-y-1.5">
              <label
                htmlFor="audit-month-input"
                className="block text-sm font-medium text-slate-700 dark:text-slate-300"
              >
                شهر الجرد
              </label>
              <Input
                id="audit-month-input"
                type="month"
                value={monthKey}
                onChange={(e) => setMonthKey(e.target.value)}
              />
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <label
                htmlFor="audit-note-input"
                className="block text-sm font-medium text-slate-700 dark:text-slate-300"
              >
                ملاحظة / اسم الإقفال (اختياري)
              </label>
              <Input
                id="audit-note-input"
                type="text"
                placeholder="مثال: إقفال نهاية الشهر بعد الجرد الفعلي"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              عدد الأصناف الحالية: {formatNumber(rows.length)} | تُحفظ النسخة كسجل
              مقفل غير قابل للتعديل.
            </p>
            <Button onClick={handleCloseSnapshot} className="gap-2">
              <Lock className="h-4 w-4" />
              إقفال وحفظ لقطة الجرد
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* أرشيف اللقطات الشهرية */}
      <Card className="border-slate-200 dark:border-slate-800">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 pb-3">
          <CardTitle className="flex items-center gap-2 text-lg">
            <Archive className="h-5 w-5 text-blue-600 dark:text-blue-400" />
            أرشيف اللقطات الشهرية
          </CardTitle>
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={handleImportFile}
            />
            <Button
              variant="outline"
              size="sm"
              className="gap-2"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="h-4 w-4" />
              استيراد لقطة JSON
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {snapshots.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
              لا توجد لقطات جرد شهرية محفوظة بعد. يمكنك إقفال جرد الشهر أعلاه أو
              استيراد ملف JSON.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {snapshots.map((snapshot) => (
                <div
                  key={snapshot.id}
                  className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {snapshot.label}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                        <Lock className="h-3 w-3" />
                        مقفل
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-400">
                      الشهر: {snapshot.monthKey} | تاريخ الإقفال:{" "}
                      {formatDateTime(snapshot.createdAt)}
                    </div>
                    <div className="text-xs text-slate-700 dark:text-slate-300">
                      عدد الأصناف: {formatNumber(snapshot.items.length)} | إجمالي
                      الرصيد: {formatNumber(snapshot.totalStock)}
                    </div>
                    {snapshot.note ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        ملاحظة: {snapshot.note}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1.5"
                      onClick={() => handleExportSnapshot(snapshot)}
                    >
                      <Download className="h-3.5 w-3.5" />
                      تصدير JSON
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1.5 text-red-600 hover:bg-red-50 hover:text-red-700 dark:text-red-400 dark:hover:bg-red-950/40"
                      onClick={() => handleDeleteSnapshot(snapshot)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      حذف
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* مقارنة لقطتين */}
      <Card className="border-slate-200 dark:border-slate-800">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 pb-3">
          <CardTitle className="flex items-center gap-2 text-lg">
            <GitCompare className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
            مقارنة لقطتين
          </CardTitle>
          <Button
            variant="outline"
            size="sm"
            className="gap-2"
            disabled={!baseSnapshot}
            onClick={handlePrintComparison}
          >
            <Printer className="h-4 w-4" />
            طباعة محضر المقارنة
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {snapshots.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              احفظ لقطة جرد واحدة على الأقل لتفعيل مقارنة الأرصدة.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="audit-base-select"
                    className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                  >
                    اللقطة الأولى (الأساس)
                  </label>
                  <select
                    id="audit-base-select"
                    value={baseSnapshotId}
                    onChange={(e) => setBaseSnapshotId(e.target.value)}
                    className="flex h-9 w-full rounded-md border border-slate-200 bg-white px-3 py-1 text-sm text-slate-900 shadow-sm focus:outline-none focus:ring-2 focus:ring-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    {snapshots.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label} ({s.monthKey})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="audit-compare-select"
                    className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                  >
                    اللقطة الثانية (المقارنة)
                  </label>
                  <select
                    id="audit-compare-select"
                    value={compareSnapshotId}
                    onChange={(e) => setCompareSnapshotId(e.target.value)}
                    className="flex h-9 w-full rounded-md border border-slate-200 bg-white px-3 py-1 text-sm text-slate-900 shadow-sm focus:outline-none focus:ring-2 focus:ring-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    <option value={LIVE_CURRENT_ID}>الرصيد الحالي المباشر</option>
                    {snapshots
                      .filter((s) => s.id !== baseSnapshotId)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.label} ({s.monthKey})
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              {/* 4 بطاقات ملخص */}
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-center dark:border-slate-800 dark:bg-slate-900">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    أصناف متغيرة
                  </p>
                  <p className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100">
                    {formatNumber(summary.changed)}
                  </p>
                </div>
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-center dark:border-emerald-900/60 dark:bg-emerald-950/30">
                  <p className="text-xs text-emerald-700 dark:text-emerald-300">
                    زيادة
                  </p>
                  <p className="mt-1 text-xl font-bold text-emerald-800 dark:text-emerald-200">
                    {formatNumber(summary.increased)}
                  </p>
                </div>
                <div className="rounded-lg border border-red-200 bg-red-50/70 p-3 text-center dark:border-red-900/60 dark:bg-red-950/30">
                  <p className="text-xs text-red-700 dark:text-red-300">نقص</p>
                  <p className="mt-1 text-xl font-bold text-red-800 dark:text-red-200">
                    {formatNumber(summary.decreased)}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-3 text-center dark:border-slate-800 dark:bg-slate-900/50">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    ثابتة
                  </p>
                  <p className="mt-1 text-xl font-bold text-slate-700 dark:text-slate-200">
                    {formatNumber(summary.unchanged)}
                  </p>
                </div>
              </div>

              {/* التصفية والبحث */}
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { key: "all", label: "الكل" },
                      { key: "changed", label: "متغير فقط" },
                      { key: "decrease", label: "نقص" },
                      { key: "increase", label: "زيادة" },
                      { key: "unchanged", label: "ثابت" },
                    ] as const
                  ).map((item) => (
                    <Button
                      key={item.key}
                      size="sm"
                      variant={diffFilter === item.key ? "default" : "outline"}
                      onClick={() => setDiffFilter(item.key)}
                    >
                      {item.label}
                    </Button>
                  ))}
                </div>
                <div className="relative w-full md:w-72">
                  <Search className="pointer-events-none absolute right-2.5 top-2.5 h-4 w-4 text-slate-400" />
                  <Input
                    type="text"
                    placeholder="ابحث بالاسم أو الكود..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pr-8"
                  />
                </div>
              </div>

              {/* جدول للكمبيوتر */}
              <div className="hidden overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800 md:block">
                <table className="w-full text-sm">
                  <thead className="bg-slate-100 text-slate-700 dark:bg-slate-900 dark:text-slate-300">
                    <tr>
                      <th className="px-3 py-2 text-right font-medium">الكود</th>
                      <th className="px-3 py-2 text-right font-medium">الصنف</th>
                      <th className="px-3 py-2 text-center font-medium">الوحدة</th>
                      <th className="px-3 py-2 text-center font-medium">الأساس</th>
                      <th className="px-3 py-2 text-center font-medium">المقارنة</th>
                      <th className="px-3 py-2 text-center font-medium">الفرق</th>
                      <th className="px-3 py-2 text-center font-medium">الحالة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {filteredRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={7}
                          className="px-3 py-6 text-center text-slate-500 dark:text-slate-400"
                        >
                          لا توجد أصناف مطابقة لخيارات البحث والتصفية.
                        </td>
                      </tr>
                    ) : (
                      filteredRows.map((row) => (
                        <tr
                          key={`${row.code}-${row.name}`}
                          className="hover:bg-slate-50 dark:hover:bg-slate-900/50"
                        >
                          <td className="px-3 py-2 font-mono text-xs text-slate-600 dark:text-slate-400">
                            {row.code}
                          </td>
                          <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">
                            {row.name}
                          </td>
                          <td className="px-3 py-2 text-center text-slate-600 dark:text-slate-400">
                            {row.unit}
                          </td>
                          <td className="px-3 py-2 text-center">
                            {formatNumber(row.baseQty)}
                          </td>
                          <td className="px-3 py-2 text-center">
                            {formatNumber(row.compareQty)}
                          </td>
                          <td
                            dir="ltr"
                            className={`px-3 py-2 text-center font-semibold ${
                              row.status === "increase"
                                ? "text-emerald-600 dark:text-emerald-400"
                                : row.status === "decrease"
                                  ? "text-red-600 dark:text-red-400"
                                  : "text-slate-500 dark:text-slate-400"
                            }`}
                          >
                            {row.diff > 0 ? "+" : ""}
                            {formatNumber(row.diff)}
                          </td>
                          <td className="px-3 py-2 text-center">
                            {row.status === "increase" ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                                <ArrowUpRight className="h-3 w-3" />
                                زيادة
                              </span>
                            ) : row.status === "decrease" ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800 dark:bg-red-900/40 dark:text-red-300">
                                <ArrowDownRight className="h-3 w-3" />
                                نقص
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                <Minus className="h-3 w-3" />
                                ثابت
                              </span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* بطاقات للموبايل */}
              <div className="space-y-2.5 md:hidden">
                {filteredRows.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-slate-300 p-4 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
                    لا توجد أصناف مطابقة لخيارات البحث والتصفية.
                  </p>
                ) : (
                  filteredRows.map((row) => (
                    <div
                      key={`${row.code}-${row.name}`}
                      className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900/50"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {row.name}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {row.code} • {row.unit}
                          </div>
                        </div>
                        {row.status === "increase" ? (
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                            زيادة
                          </span>
                        ) : row.status === "decrease" ? (
                          <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800 dark:bg-red-900/40 dark:text-red-300">
                            نقص
                          </span>
                        ) : (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            ثابت
                          </span>
                        )}
                      </div>
                      <div className="mt-2 grid grid-cols-3 gap-2 text-center text-xs">
                        <div className="rounded bg-slate-50 p-1.5 dark:bg-slate-800/70">
                          <div className="text-slate-500 dark:text-slate-400">
                            الأساس
                          </div>
                          <div className="font-semibold">
                            {formatNumber(row.baseQty)}
                          </div>
                        </div>
                        <div className="rounded bg-slate-50 p-1.5 dark:bg-slate-800/70">
                          <div className="text-slate-500 dark:text-slate-400">
                            المقارنة
                          </div>
                          <div className="font-semibold">
                            {formatNumber(row.compareQty)}
                          </div>
                        </div>
                        <div className="rounded bg-slate-50 p-1.5 dark:bg-slate-800/70">
                          <div className="text-slate-500 dark:text-slate-400">
                            الفرق
                          </div>
                          <div
                            dir="ltr"
                            className={`font-semibold ${
                              row.status === "increase"
                                ? "text-emerald-600 dark:text-emerald-400"
                                : row.status === "decrease"
                                  ? "text-red-600 dark:text-red-400"
                                  : "text-slate-600 dark:text-slate-300"
                            }`}
                          >
                            {row.diff > 0 ? "+" : ""}
                            {formatNumber(row.diff)}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default MonthlyAuditSnapshots;
