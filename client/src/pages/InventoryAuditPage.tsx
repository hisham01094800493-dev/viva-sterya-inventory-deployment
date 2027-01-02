import DashboardLayout from "@/components/DashboardLayout";
import BarcodeScanner from "@/components/BarcodeScanner";
import MonthlyAuditSnapshots from "@/components/MonthlyAuditSnapshots";import StockReconciliationCard from "@/components/StockReconciliationCard"; import ConvertInitialStockCard from "@/components/ConvertInitialStockCard"; import MergeCategoriesCard from "@/components/MergeCategoriesCard";
import { useAuth } from "@/_core/hooks/useAuth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { buildCompanyInventoryAuditPdf } from "@/lib/inventoryExportFiles";
import { resolveCompanyLogoUrl } from "@/lib/brandAssets";
import { trpc } from "@/lib/trpc";
import { useActiveProjectState } from "@/components/ProjectSwitcher";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Download,
  FileText,
  Loader2,
  Lock,
  PackageCheck,
  Printer,
  RefreshCcw,
  ScanBarcode,
  Search,
  Share2,
  Trash2,
  Warehouse,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { formatQuantity } from "@/lib/numberFormat";
import { toast } from "sonner";

const pdfColumnOptions = [
  { key: "code", label: "الكود" },
  { key: "name", label: "اسم الصنف" },
  { key: "unit", label: "الوحدة" },
  { key: "warehouses", label: "أرصدة المخازن" },
  { key: "total", label: "الإجمالي" },
] as const;
type PdfColumnKey = (typeof pdfColumnOptions)[number]["key"];

type QuickAuditEntry = {
  actual: string;
  note: string;
};
type QuickAuditFilter = "all" | "diff" | "shortage" | "surplus" | "matched" | "uncounted";
type QuickAuditStatus = "uncounted" | "matched" | "shortage" | "surplus";

const quickFilterOptions: ReadonlyArray<{ key: QuickAuditFilter; label: string }> = [
  { key: "all", label: "الكل" },
  { key: "diff", label: "فروقات فقط" },
  { key: "shortage", label: "عجز" },
  { key: "surplus", label: "زيادة" },
  { key: "matched", label: "مطابق" },
  { key: "uncounted", label: "لم يُعد" },
];

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function parseQuickAuditDraft(raw: string | null): Record<number, QuickAuditEntry> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: Record<number, QuickAuditEntry> = {};
    for (const [key, value] of Object.entries(parsed)) {
      const id = Number(key);
      if (!Number.isInteger(id) || !value || typeof value !== "object") continue;
      const entry = value as Partial<QuickAuditEntry>;
      result[id] = {
        actual: typeof entry.actual === "string" ? entry.actual : "",
        note: typeof entry.note === "string" ? entry.note : "",
      };
    }
    return result;
  } catch {
    return {};
  }
}

const warehouseToneClasses = [
  { card: "border-[#b9d4d9] bg-[#f7fbfc]", header: "border-[#b9d4d9] bg-[#e8f1f2]", badge: "border-[#9bcbd2] bg-[#e8f7f6] text-[#0d4f62]", chip: "bg-[#d9f0ed] text-[#0d4f62]", icon: "text-[#0d7180]", bar: "bg-[#0d7180]" },
  { card: "border-[#d6c5ee] bg-[#fbf8ff]", header: "border-[#d6c5ee] bg-[#f1e9ff]", badge: "border-[#c8a9e8] bg-[#f1e9ff] text-[#6d3f91]", chip: "bg-[#eadcff] text-[#6d3f91]", icon: "text-[#7b4aa0]", bar: "bg-[#7b4aa0]" },
  { card: "border-[#f1d1a7] bg-[#fffaf5]", header: "border-[#f1d1a7] bg-[#fff1df]", badge: "border-[#e7b978] bg-[#fff1df] text-[#a96821]", chip: "bg-[#ffe6c2] text-[#9a5b19]", icon: "text-[#b56f22]", bar: "bg-[#b56f22]" },
  { card: "border-[#c5d9ef] bg-[#f7faff]", header: "border-[#c5d9ef] bg-[#e8f1fb]", badge: "border-[#9cbde1] bg-[#e8f1fb] text-[#35669a]", chip: "bg-[#dceaff] text-[#35669a]", icon: "text-[#3975ae]", bar: "bg-[#3975ae]" },
  { card: "border-[#efc6cf] bg-[#fff8fa]", header: "border-[#efc6cf] bg-[#ffecef]", badge: "border-[#e2a2b0] bg-[#ffecef] text-[#a43f58]", chip: "bg-[#ffdce4] text-[#a43f58]", icon: "text-[#b94b68]", bar: "bg-[#b94b68]" },
] as const;

export default function InventoryAuditPage() {
  const [, setLocation] = useLocation();const { user } = useAuth(); const [showReconciliation, setShowReconciliation] = useState(false); const [showConvertInitial, setShowConvertInitial] = useState(false); const [showMergeCategories, setShowMergeCategories] = useState(false);
  const activeProjectState = useActiveProjectState();
  const activeProjectId = activeProjectState.resolved.project?.id ?? null;
  const audit = trpc.reports.inventoryAudit.useQuery(
    { projectId: activeProjectId },
    { enabled: !activeProjectState.isLoading, refetchOnWindowFocus: false },
  );
  const settings = trpc.settings.list.useQuery();
  const [previewOpen, setPreviewOpen] = useState(false);
  const [building, setBuilding] = useState(false);
  const [reportUrl, setReportUrl] = useState<string | null>(null);
  const [pendingPdfAction, setPendingPdfAction] = useState<"print" | "share" | null>(null);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<number | null>(null);
  const [pdfColumns, setPdfColumns] = useState<PdfColumnKey[]>(pdfColumnOptions.map(column => column.key));
  const [expandedWarehouses, setExpandedWarehouses] = useState<Set<number>>(() => new Set());
  const [quickMode, setQuickMode] = useState(false);
  const [snapshotsOpen, setSnapshotsOpen] = useState(false);
  const [quickWarehouseId, setQuickWarehouseId] = useState<number | "all" | null>(null);
  const [quickSearch, setQuickSearch] = useState("");
  const [quickFilter, setQuickFilter] = useState<QuickAuditFilter>("all");
  const [scannerOpen, setScannerOpen] = useState(false);
  const [quickEntries, setQuickEntries] = useState<Record<number, QuickAuditEntry>>({});
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const loadedStorageKeyRef = useRef<string | null>(null);
  const companyLogo = resolveCompanyLogoUrl(settings.data?.find(item => item.key === "company_logo_url")?.value);
  const watermarkEnabled = settings.data?.find(item => item.key === "report_watermark_enabled")?.value !== "false";
  const watermarkOpacity = Number(settings.data?.find(item => item.key === "report_watermark_opacity")?.value ?? "0.08");
  const watermarkScale = Number(settings.data?.find(item => item.key === "report_watermark_scale")?.value ?? "0.42");
  const watermarkPosition = (settings.data?.find(item => item.key === "report_watermark_position")?.value ?? "center") as "center" | "top" | "bottom";
  const watermarkRepeat = settings.data?.find(item => item.key === "report_watermark_repeat")?.value === "true";

  useEffect(() => {
    setSelectedWarehouseId(null);
    setExpandedWarehouses(new Set());
    setQuickWarehouseId(null);
    setQuickSearch("");
    setQuickFilter("all");
  }, [activeProjectId]);
  const summary = audit.data?.summary;
  const warehouseTotalById = useMemo(() => new Map((audit.data?.warehouses ?? []).map(warehouse => [warehouse.id, (audit.data?.rows ?? []).reduce((total, row) => total + (row.warehouseBalances.find(balance => Number(balance.warehouseId) === Number(warehouse.id))?.currentStock ?? 0), 0)])), [audit.data]);
  const nonEmptyWarehouses = useMemo(() => (audit.data?.warehouses ?? []).filter(warehouse => Math.abs(Number(warehouseTotalById.get(warehouse.id) ?? 0)) > 0.000001), [audit.data?.warehouses, warehouseTotalById]);
  const quickWarehouses = useMemo(
    () => (nonEmptyWarehouses.length > 0 ? nonEmptyWarehouses : (audit.data?.warehouses ?? [])),
    [nonEmptyWarehouses, audit.data?.warehouses],
  );
  const activeQuickWarehouse = useMemo(
    () => (quickWarehouseId === "all" ? null : quickWarehouses.find(warehouse => Number(warehouse.id) === Number(quickWarehouseId)) ?? null),
    [quickWarehouses, quickWarehouseId],
  );
  const quickStorageKey = quickWarehouseId !== null ? `viva-quick-audit-v1:${activeProjectId ?? "global"}:${quickWarehouseId}` : null;

  useEffect(() => {
    if (!quickMode && quickWarehouseId !== null) return; if (!quickWarehouses.length) return;
    if (quickWarehouseId === "all") return; if (quickWarehouseId !== null && quickWarehouses.some(warehouse => Number(warehouse.id) === Number(quickWarehouseId))) return;
    if (selectedWarehouseId !== null && quickWarehouses.some(warehouse => warehouse.id === selectedWarehouseId)) {
      setQuickWarehouseId(selectedWarehouseId);
      return;
    }
    setQuickWarehouseId(quickWarehouses[0].id);
  }, [quickMode, quickWarehouses, quickWarehouseId, selectedWarehouseId]);

  useEffect(() => {
    if (!quickStorageKey) {
      loadedStorageKeyRef.current = null;
      setQuickEntries({});
      return;
    }
    try {
      const saved = window.localStorage.getItem(quickStorageKey);
      setQuickEntries(parseQuickAuditDraft(saved));
    } catch {
      setQuickEntries({});
    }
    loadedStorageKeyRef.current = quickStorageKey;
  }, [quickStorageKey]);

  useEffect(() => {
    if (!quickStorageKey || loadedStorageKeyRef.current !== quickStorageKey) return;
    try {
      window.localStorage.setItem(quickStorageKey, JSON.stringify(quickEntries));
    } catch {
      // Ignore storage quota errors silently
    }
  }, [quickStorageKey, quickEntries]);

  const quickItems = useMemo(() => {
    if (quickWarehouseId === null) return [];
    return (audit.data?.rows ?? []).map(row => {
      const bookStock = quickWarehouseId === "all" ? Number(row.warehouseBalances.reduce((sum, balance) => sum + Number(balance.currentStock ?? 0), 0).toFixed(3)) : Number(row.warehouseBalances.find(balance => Number(balance.warehouseId) === Number(quickWarehouseId))?.currentStock ?? 0);
      const entry = quickEntries[row.id] ?? { actual: "", note: "" };
      const trimmed = entry.actual.trim();
      const parsed = trimmed === "" ? null : Number(trimmed);
      const actualValue = parsed !== null && Number.isFinite(parsed) ? parsed : null;
      const diff = actualValue !== null ? Number((actualValue - bookStock).toFixed(6)) : null;
      let status: QuickAuditStatus = "uncounted";
      if (diff !== null) {
        if (Math.abs(diff) <= 0.000001) status = "matched";
        else if (diff < 0) status = "shortage";
        else status = "surplus";
      }
      return {
        id: row.id,
        code: row.code,
        name: row.name,
        unit: row.unit || "بدون وحدة",
        bookStock,
        actualRaw: entry.actual,
        actualValue,
        note: entry.note,
        diff,
        status,
      };
    });
  }, [audit.data?.rows, quickWarehouseId, quickEntries]);

  const quickSummary = useMemo(() => {
    let counted = 0;
    let shortage = 0;
    let surplus = 0;
    let matched = 0;
    for (const item of quickItems) {
      if (item.status === "uncounted") continue;
      counted += 1;
      if (item.status === "shortage") shortage += 1;
      else if (item.status === "surplus") surplus += 1;
      else matched += 1;
    }
    return { total: quickItems.length, counted, shortage, surplus, matched };
  }, [quickItems]);

  const filteredQuickItems = useMemo(() => {
    const query = quickSearch.trim().toLowerCase();
    return quickItems.filter(item => {
      if (query) {
        const matchesText = item.name.toLowerCase().includes(query) || item.code.toLowerCase().includes(query);
        if (!matchesText) return false;
      }
      switch (quickFilter) {
        case "diff":
          return item.status === "shortage" || item.status === "surplus";
        case "shortage":
          return item.status === "shortage";
        case "surplus":
          return item.status === "surplus";
        case "matched":
          return item.status === "matched";
        case "uncounted":
          return item.status === "uncounted";
        default:
          return true;
      }
    });
  }, [quickItems, quickSearch, quickFilter]);

  const updateQuickEntry = (itemId: number, patch: Partial<QuickAuditEntry>) => {
    setQuickEntries(current => {
      const prev = current[itemId] ?? { actual: "", note: "" };
      const nextEntry: QuickAuditEntry = {
        actual: patch.actual !== undefined ? patch.actual : prev.actual,
        note: patch.note !== undefined ? patch.note : prev.note,
      };
      if (nextEntry.actual === "" && nextEntry.note === "") {
        const rest = { ...current };
        delete rest[itemId];
        return rest;
      }
      return { ...current, [itemId]: nextEntry };
    });
  };

  const handleClearQuickDraft = () => {
    if (!window.confirm("هل تريد بالتأكيد مسح مسودة الجرد السريع لهذا المخزن؟")) return;
    setQuickEntries({});
    if (quickStorageKey) {
      try {
        window.localStorage.removeItem(quickStorageKey);
      } catch {
        // Ignore storage errors silently
      }
    }
    toast.success("تم مسح مسودة الجرد لهذا المخزن");
  };

  const handlePrintVarianceReport = () => {
    const countedItems = quickItems.filter(item => item.status !== "uncounted");
    if (!countedItems.length) {
      toast.info("لا توجد أصناف معدودة لطباعة محضر الفروقات بعد");
      return;
    }
    const popup = window.open("", "_blank", "width=1024,height=800");
    if (!popup) {
      toast.error("تعذر فتح نافذة الطباعة — يرجى السماح بالنوافذ المنبثقة لهذا الموقع");
      return;
    }
    const warehouseName = quickWarehouseId === "all" ? "كل المخازن" : (activeQuickWarehouse?.name ?? "المخزن المحدد");
    const projectName = activeProjectState.resolved.project?.name ?? "";
    const dateText = new Date().toLocaleString("ar-EG", { dateStyle: "medium", timeStyle: "short" });
    const rowsHtml = countedItems
      .map(item => {
        const statusLabel = item.status === "matched" ? "مطابق" : item.status === "shortage" ? "عجز" : "زيادة";
        const statusColor = item.status === "matched" ? "#047857" : item.status === "shortage" ? "#b91c1c" : "#b45309";
        const diffFormatted = item.diff === null ? "—" : `${item.diff > 0 ? "+" : ""}${formatQuantity(item.diff)}`;
        return `<tr>
          <td style="font-family:monospace;font-size:11px;">${escapeHtml(item.code)}</td>
          <td style="font-weight:700;">${escapeHtml(item.name)}</td>
          <td>${escapeHtml(item.unit)}</td>
          <td style="text-align:center;">${escapeHtml(formatQuantity(item.bookStock))}</td>
          <td style="text-align:center;font-weight:700;">${escapeHtml(formatQuantity(item.actualValue ?? 0))}</td>
          <td style="text-align:center;font-weight:700;color:${statusColor};">${escapeHtml(diffFormatted)}</td>
          <td style="text-align:center;font-weight:700;color:${statusColor};">${statusLabel}</td>
          <td>${escapeHtml(item.note || "—")}</td>
        </tr>`;
      })
      .join("");

    const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>محضر فروقات الجرد — ${escapeHtml(warehouseName)}</title>
  <style>
    @page { size: A4 portrait; margin: 14mm; }
    * { box-sizing: border-box; }
    body { font-family: "Cairo", "Segoe UI", Tahoma, Arial, sans-serif; color: #102a43; margin: 0; padding: 16px; background: #fff; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0d4f62; padding-bottom: 12px; margin-bottom: 14px; }
    .title { margin: 0; font-size: 20px; font-weight: 800; color: #0d4f62; }
    .subtitle { margin: 4px 0 0; font-size: 12px; color: #475569; }
    .notice { background: #fff7ed; border: 1px solid #fdba74; color: #9a3412; padding: 8px 12px; border-radius: 8px; font-size: 12px; font-weight: 700; margin-bottom: 14px; }
    .summary { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 14px; }
    .card { border: 1px solid #dce7ee; border-radius: 8px; padding: 8px 10px; text-align: center; }
    .card span { display: block; font-size: 11px; color: #64748b; }
    .card strong { font-size: 16px; color: #0d4f62; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: right; vertical-align: top; }
    thead th { background: #e8f1f2; color: #0d4f62; font-weight: 800; }
    tbody tr:nth-child(even) { background: #f8fafc; }
    .signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 32px; margin-top: 40px; }
    .sig-box { border-top: 1px dashed #64748b; padding-top: 10px; text-align: center; font-size: 12px; font-weight: 700; color: #1e293b; }
    .sig-line { margin-top: 28px; color: #64748b; font-size: 11px; }
    .actions { margin-top: 18px; text-align: left; }
    @media print { .actions { display: none; } body { padding: 0; } }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1 class="title">محضر فروقات الجرد السريع</h1>
      <p class="subtitle">${projectName ? `المشروع: ${escapeHtml(projectName)} — ` : ""}المخزن: <strong>${escapeHtml(warehouseName)}</strong></p>
    </div>
    <div style="text-align:left;font-size:11px;color:#475569;">
      <div>تاريخ الطباعة: ${escapeHtml(dateText)}</div>
    </div>
  </div>
  <div class="notice">مسودة مقارنة — لا تغيّر الرصيد الرسمي إلا بعد الاعتماد</div>
  <div class="summary">
    <div class="card"><span>إجمالي الأصناف</span><strong>${escapeHtml(formatQuantity(quickSummary.total))}</strong></div>
    <div class="card"><span>تم عدّها</span><strong>${escapeHtml(formatQuantity(quickSummary.counted))}</strong></div>
    <div class="card"><span>عجز</span><strong style="color:#b91c1c;">${escapeHtml(formatQuantity(quickSummary.shortage))}</strong></div>
    <div class="card"><span>زيادة</span><strong style="color:#b45309;">${escapeHtml(formatQuantity(quickSummary.surplus))}</strong></div>
  </div>
  <table>
    <thead>
      <tr>
        <th>الكود</th>
        <th>اسم الصنف</th>
        <th>الوحدة</th>
        <th style="text-align:center;">الرصيد الدفتري</th>
        <th style="text-align:center;">العدد الفعلي</th>
        <th style="text-align:center;">الفرق</th>
        <th style="text-align:center;">الحالة</th>
        <th>ملاحظة</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <div class="signatures">
    <div class="sig-box">
      <div>أمين المخزن / القائم بالجرد</div>
      <div class="sig-line">الاسم والتوقيع: ........................................</div>
    </div>
    <div class="sig-box">
      <div>اعتماد مدير المشروع</div>
      <div class="sig-line">الاسم والتوقيع: ........................................</div>
    </div>
  </div>
  <div class="actions">
    <button type="button" onclick="window.print()" style="padding:8px 18px;background:#0d4f62;color:#fff;border:none;border-radius:8px;font-weight:700;cursor:pointer;">طباعة المحضر</button>
  </div>
</body>
</html>`;

    popup.document.open();
    popup.document.write(html);
    popup.document.close();
  };

  const warehouseDetails = useMemo(() => (audit.data?.warehouses ?? []).map(warehouse => {
    const items = (audit.data?.rows ?? []).map(row => ({
      id: row.id,
      code: row.code,
      name: row.name,
      unit: row.unit || "بدون وحدة",
      quantity: row.warehouseBalances.find(balance => Number(balance.warehouseId) === Number(warehouse.id))?.currentStock ?? 0,
    })).filter(item => item.quantity !== 0);
    const unitTotals = Array.from(items.reduce((totals, item) => totals.set(item.unit, (totals.get(item.unit) ?? 0) + item.quantity), new Map<string, number>()), ([unit, quantity]) => ({ unit, quantity }));
    return { ...warehouse, items, unitTotals };
  }), [audit.data]);
  const selectedWarehouse = audit.data?.warehouses.find(warehouse => warehouse.id === selectedWarehouseId) ?? null;
  const visibleWarehouses = selectedWarehouse ? [selectedWarehouse] : (audit.data?.warehouses ?? []);
  const visibleRows = useMemo(() => {
    if (!selectedWarehouseId) return audit.data?.rows ?? [];
    return (audit.data?.rows ?? []).filter(row => (row.warehouseBalances.find(balance => balance.warehouseId === selectedWarehouseId)?.currentStock ?? 0) !== 0);
  }, [audit.data, selectedWarehouseId]);
  const pdfReport = useMemo(() => {
    if (!audit.data) return audit.data;
    if (!selectedWarehouseId || !selectedWarehouse) return { ...audit.data, warehouses: nonEmptyWarehouses };
    return {
      ...audit.data,
      warehouses: [selectedWarehouse],
      rows: visibleRows.map(row => ({
        ...row,
        totalCurrentStock: row.warehouseBalances.find(balance => balance.warehouseId === selectedWarehouseId)?.currentStock ?? 0,
      })),
      summary: {
        totalItems: visibleRows.length,
        totalCompanyBalance: warehouseTotalById.get(selectedWarehouseId) ?? 0,
      },
    };
  }, [audit.data, nonEmptyWarehouses, selectedWarehouse, selectedWarehouseId, visibleRows, warehouseTotalById]);
  const toggleWarehouse = (warehouseId: number) => {
    setSelectedWarehouseId(current => current === warehouseId ? null : warehouseId);
    setExpandedWarehouses(current => { const next = new Set(current); if (next.has(warehouseId)) next.delete(warehouseId); else next.add(warehouseId); return next; });
  };
  const togglePdfColumn = (column: PdfColumnKey) => setPdfColumns(current => current.includes(column) ? current.filter(item => item !== column) : [...current, column]);
  const openWarehousePdf = (warehouseId: number, action: "print" | "share") => { setSelectedWarehouseId(warehouseId); setPendingPdfAction(action); setPreviewOpen(true); };

  useEffect(() => {
    let active = true;
    if (!previewOpen || !pdfReport) { setReportUrl(null); setBuilding(false); return; }
    setBuilding(true);
    void buildCompanyInventoryAuditPdf(pdfReport, { logo: companyLogo, columns: pdfColumns, watermarkEnabled, watermarkOpacity, watermarkScale, watermarkPosition, watermarkRepeat }).then(doc => {
      if (!active) return;
      setReportUrl(URL.createObjectURL(doc.output("blob")));
      setBuilding(false);
    }).catch(error => { if (active) { setBuilding(false); toast.error(error?.message || "تعذر إنشاء تقرير الجرد الشامل"); } });
    return () => { active = false; setReportUrl(current => { if (current) URL.revokeObjectURL(current); return null; }); };
  }, [previewOpen, pdfReport, pdfColumns, companyLogo, watermarkEnabled, watermarkOpacity, watermarkScale, watermarkPosition, watermarkRepeat]);

  useEffect(() => {
    if (!reportUrl || !pendingPdfAction) return;
    const action = pendingPdfAction;
    setPendingPdfAction(null);
    if (action === "print") { window.setTimeout(() => printReport(), 250); return; }
    void (async () => {
      try {
        const blob = await fetch(reportUrl).then(response => response.blob());
        const fileName = selectedWarehouse ? `smart-inventory-${selectedWarehouse.name}-audit.pdf` : "smart-inventory-company-inventory-audit.pdf";
        const file = new File([blob], fileName, { type: "application/pdf" });
        if (navigator.share && (!navigator.canShare || navigator.canShare({ files: [file] }))) await navigator.share({ title: `تقرير جرد ${selectedWarehouse?.name ?? "الشركة"}`, text: "تقرير أرصدة المخزن", files: [file] });
        else { const link = document.createElement("a"); link.href = reportUrl; link.download = fileName; link.click(); toast.info("المشاركة غير متاحة على هذا الجهاز، تم تنزيل ملف PDF بدلًا منها"); }
      } catch (error) { if ((error as Error)?.name !== "AbortError") toast.error("تعذرت مشاركة تقرير المخزن"); }
    })();
  }, [reportUrl, pendingPdfAction, selectedWarehouse]);

  const downloadReport = () => { if (!reportUrl) return; const link = document.createElement("a"); link.href = reportUrl; link.download = selectedWarehouse ? `smart-inventory-${selectedWarehouse.name}-audit.pdf` : "smart-inventory-company-inventory-audit.pdf"; link.click(); };
  const printReport = () => { iframeRef.current?.contentWindow?.focus(); iframeRef.current?.contentWindow?.print(); };

  return <DashboardLayout><div className="inventory-audit-page mx-auto w-full min-w-0 max-w-[1500px] space-y-6">
    <section className="flex flex-col justify-between gap-4 rounded-[1.5rem] border border-[#dce7ee] bg-white p-5 shadow-[0_18px_50px_rgba(18,44,84,0.06)] dark:border-slate-800 dark:bg-slate-900 md:flex-row md:items-end"><div><p className="mb-2 text-[10px] font-black uppercase tracking-[0.27em] text-[#d08a3b]">COMPANY INVENTORY AUDIT</p><h2 className="text-3xl font-black tracking-tight text-[#102a43] dark:text-slate-100">تقرير الجرد الشامل</h2><p className="mt-2 max-w-2xl text-sm leading-7 text-slate-500 dark:text-slate-400">يعرض الرصيد الفعلي لكل صنف موزعًا على المخزن الرئيسي والفروع ومخزن الهالك، مع إجمالي الشركة.</p></div><div className="flex flex-wrap gap-2"><Button type="button" variant={quickMode ? "default" : "outline"} onClick={() => setQuickMode(current => { const next = !current; if (next) setSnapshotsOpen(false); return next; })} className={quickMode ? "rounded-xl bg-[#0d806c] text-white hover:bg-[#0a6b5a]" : "rounded-xl border-[#0d806c]/40 text-[#0d4f62] hover:bg-[#e8f7f6] dark:border-teal-500/40 dark:text-teal-300 dark:hover:bg-teal-950/40"}><ClipboardCheck className="ml-2 h-4 w-4" />الجرد السريع (موبايل)</Button><Button type="button" variant={snapshotsOpen ? "default" : "outline"} onClick={() => setSnapshotsOpen(current => { const next = !current; if (next) setQuickMode(false); return next; })} className={snapshotsOpen ? "rounded-xl bg-[#0d806c] text-white hover:bg-[#0a6b5a]" : "rounded-xl border-[#0d806c]/40 text-[#0d4f62] hover:bg-[#e8f7f6] dark:border-teal-500/40 dark:text-teal-300 dark:hover:bg-teal-950/40"}><Lock className="ml-2 h-4 w-4" />الإقفال الشهري (لقطات)</Button>{user?.role === "admin" ? <Button type="button" size="sm" variant={showReconciliation ? "default" : "outline"} onClick={() => setShowReconciliation(current => !current)} className={showReconciliation ? "rounded-xl bg-[#0d806c] text-white hover:bg-[#0a6b5a]" : "rounded-xl border-[#0d806c]/40 text-[#0d4f62] hover:bg-[#e8f7f6] dark:border-teal-500/40 dark:text-teal-300 dark:hover:bg-teal-950/40"}>فحص ومصالحة الأرصدة</Button> : null}{user?.role === "admin" ? <Button type="button" size="sm" variant={showConvertInitial ? "default" : "outline"} onClick={() => setShowConvertInitial(current => !current)} className={showConvertInitial ? "rounded-xl bg-[#0d806c] text-white hover:bg-[#0a6b5a]" : "rounded-xl border-[#0d806c]/40 text-[#0d4f62] hover:bg-[#e8f7f6] dark:border-teal-500/40 dark:text-teal-300 dark:hover:bg-teal-950/40"}>تحويل رصيد أول لأذون ارتجاع</Button> : null}{user?.role === "admin" ? <Button type="button" size="sm" variant={showMergeCategories ? "default" : "outline"} onClick={() => setShowMergeCategories(current => !current)} className={showMergeCategories ? "rounded-xl bg-[#0d806c] text-white hover:bg-[#0a6b5a]" : "rounded-xl border-[#0d806c]/40 text-[#0d4f62] hover:bg-[#e8f7f6] dark:border-teal-500/40 dark:text-teal-300 dark:hover:bg-teal-950/40"}>دمج التصنيفات</Button> : null}<Button type="button" variant="outline" onClick={() => setLocation("/warehouses")} className="rounded-xl"><ArrowRight className="ml-2 h-4 w-4" />المخازن</Button><Button type="button" variant="outline" onClick={() => void audit.refetch()} disabled={audit.isFetching} className="rounded-xl"><RefreshCcw className={`ml-2 h-4 w-4 ${audit.isFetching ? "animate-spin" : ""}`} />تحديث</Button><Button type="button" onClick={() => setPreviewOpen(true)} disabled={!audit.data || audit.isFetching} className="rounded-xl bg-[#0d4f62] text-white hover:bg-[#0a4150]"><FileText className="ml-2 h-4 w-4" />معاينة وتصدير PDF</Button></div></section>{user?.role === "admin" && showReconciliation ? <StockReconciliationCard projectId={activeProjectId ?? null} /> : null}{user?.role === "admin" && showConvertInitial ? <ConvertInitialStockCard projectId={activeProjectId ?? null} /> : null}{user?.role === "admin" && showMergeCategories ? <MergeCategoriesCard projectId={activeProjectId ?? null} /> : null}
    {snapshotsOpen ? (
      <MonthlyAuditSnapshots
        projectId={activeProjectId ?? null}
        warehouses={(audit.data?.warehouses ?? []).map(w => ({ id: Number(w.id), name: String(w.name ?? "") }))}
        rows={(audit.data?.rows ?? []).map(row => ({
          itemId: Number(row.id),
          code: String(row.code ?? ""),
          name: String(row.name ?? ""),
          unit: String(row.unit ?? ""),
          totalStock: Number(row.totalCurrentStock ?? 0),
          warehouseBalances: (row.warehouseBalances ?? []).map(b => ({
            warehouseId: Number(b.warehouseId),
            currentStock: Number(b.currentStock ?? 0),
          })),
        }))}
      />
    ) : null}

    {quickMode ? (
      <section className="space-y-4 rounded-[1.5rem] border border-[#b9d4d9] bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900 sm:p-5">
        <div className="flex flex-col gap-3 border-b border-[#edf2f5] pb-4 dark:border-slate-800 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h3 className="flex items-center gap-2 text-xl font-black text-[#102a43] dark:text-slate-100">
              <ClipboardCheck className="h-5 w-5 text-[#0d806c]" />
              وضع الجرد السريع بالموبايل
            </h3>
            <div className="mt-2 inline-flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>مسودة مقارنة — لا تغيّر الرصيد الرسمي إلا بعد الاعتماد</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={handleClearQuickDraft} disabled={quickSummary.counted === 0 && Object.keys(quickEntries).length === 0} className="rounded-xl border-red-200 text-red-700 hover:bg-red-50 dark:border-red-900/60 dark:text-red-300 dark:hover:bg-red-950/40">
              <Trash2 className="ml-2 h-4 w-4" />
              مسح المسودة
            </Button>
            <Button type="button" onClick={handlePrintVarianceReport} disabled={quickSummary.counted === 0} className="rounded-xl bg-[#0d4f62] text-white hover:bg-[#0a4150]">
              <Printer className="ml-2 h-4 w-4" />
              طباعة محضر الفروقات
            </Button>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-12">
          <div className="md:col-span-4">
            <label htmlFor="quick-audit-warehouse" className="mb-1.5 block text-xs font-black text-slate-600 dark:text-slate-300">
              المخزن المطلوب جرده
            </label>
            <select
              id="quick-audit-warehouse"
              value={quickWarehouseId ?? ""}
              onChange={event => setQuickWarehouseId(event.target.value === "all" ? "all" : event.target.value ? Number(event.target.value) : null)}
              className="h-11 w-full rounded-xl border border-[#cbd5e1] bg-white px-3 text-sm font-bold text-[#102a43] outline-none focus:border-[#0d806c] focus:ring-2 focus:ring-[#0d806c]/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <option value="all">كل المخازن (إجمالي الشركة)</option> {quickWarehouses.length === 0 ? <option value="">لا توجد مخازن متاحة</option> : null}
              {quickWarehouses.map(warehouse => (
                <option key={warehouse.id} value={warehouse.id}>
                  {warehouse.name}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-8">
            <label htmlFor="quick-audit-search" className="mb-1.5 block text-xs font-black text-slate-600 dark:text-slate-300">
              بحث بالاسم أو الكود أو مسح الباركود
            </label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="quick-audit-search"
                  type="text"
                  value={quickSearch}
                  onChange={event => setQuickSearch(event.target.value)}
                  placeholder="ابحث باسم الصنف أو الكود..."
                  className="h-11 w-full rounded-xl border border-[#cbd5e1] bg-white pl-9 pr-10 text-sm font-semibold text-[#102a43] outline-none placeholder:text-slate-400 focus:border-[#0d806c] focus:ring-2 focus:ring-[#0d806c]/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
                {quickSearch ? (
                  <button
                    type="button"
                    onClick={() => setQuickSearch("")}
                    aria-label="مسح البحث"
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => setScannerOpen(true)}
                className="h-11 shrink-0 rounded-xl border-[#0d806c]/40 px-3 text-xs font-black text-[#0d4f62] hover:bg-[#e8f7f6] dark:border-teal-500/40 dark:text-teal-300 dark:hover:bg-teal-950/40 sm:px-4"
              >
                <ScanBarcode className="ml-1.5 h-4 w-4" />
                <span className="hidden sm:inline">مسح باركود</span>
              </Button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-2xl border border-[#dce7ee] bg-[#f7fbfc] p-3.5 dark:border-slate-700 dark:bg-slate-800/70">
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400">إجمالي الأصناف</span>
            <strong className="mt-1 block text-2xl font-black text-[#0d4f62] dark:text-sky-300">{formatQuantity(quickSummary.total)}</strong>
          </div>
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 dark:border-emerald-900/60 dark:bg-emerald-950/30">
            <span className="text-xs font-bold text-emerald-700 dark:text-emerald-300">تم عدّها</span>
            <strong className="mt-1 block text-2xl font-black text-emerald-700 dark:text-emerald-300">{formatQuantity(quickSummary.counted)}</strong>
          </div>
          <div className="rounded-2xl border border-red-200 bg-red-50/70 p-3.5 dark:border-red-900/60 dark:bg-red-950/30">
            <span className="text-xs font-bold text-red-700 dark:text-red-300">عجز</span>
            <strong className="mt-1 block text-2xl font-black text-red-700 dark:text-red-300">{formatQuantity(quickSummary.shortage)}</strong>
          </div>
          <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 dark:border-amber-900/60 dark:bg-amber-950/30">
            <span className="text-xs font-bold text-amber-700 dark:text-amber-300">زيادة</span>
            <strong className="mt-1 block text-2xl font-black text-amber-700 dark:text-amber-300">{formatQuantity(quickSummary.surplus)}</strong>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[#0d806c]/30 bg-[#e8f7f6] px-3 py-1.5 text-xs font-black text-[#0d4f62] dark:border-teal-500/40 dark:bg-teal-950/40 dark:text-teal-300"><Warehouse className="h-3.5 w-3.5" /><span>{quickWarehouseId === "all" ? "المخزن النشط: كل المخازن" : activeQuickWarehouse ? `المخزن النشط: ${activeQuickWarehouse.name}` : "لم يُختر مخزن"}</span></div> {quickFilterOptions.map(option => {
            const active = quickFilter === option.key;
            return (
              <button
                key={option.key}
                type="button"
                onClick={() => setQuickFilter(option.key)}
                className={`rounded-full border px-3.5 py-1.5 text-xs font-black transition ${
                  active
                    ? "border-[#0d4f62] bg-[#0d4f62] text-white dark:border-teal-500 dark:bg-teal-600"
                    : "border-[#dce7ee] bg-white text-slate-600 hover:bg-[#f7fbfc] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>

        {audit.isLoading ? (
          <div className="flex items-center justify-center gap-2 p-10 text-sm font-bold text-slate-500 dark:text-slate-400">
            <Loader2 className="h-5 w-5 animate-spin" />
            جارٍ تحميل أصناف المخزن...
          </div>
        ) : quickWarehouseId == null ? (<div className="rounded-2xl border border-dashed border-[#cbd5e1] p-10 text-center text-sm font-bold text-slate-500 dark:border-slate-700 dark:text-slate-400">اختر المخزن أولاً لعرض الرصيد الدفتري الصحيح وبدء الجرد.</div>) : filteredQuickItems.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#cbd5e1] p-10 text-center text-sm font-bold text-slate-400 dark:border-slate-700">
            لا توجد أصناف مطابقة للبحث أو التصفية الحالية.
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {filteredQuickItems.map(item => {
              const statusBadge =
                item.status === "matched" ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-black text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    مطابق
                  </span>
                ) : item.status === "shortage" ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-1 text-[11px] font-black text-red-800 dark:bg-red-950/60 dark:text-red-300">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    عجز ({formatQuantity(item.diff)})
                  </span>
                ) : item.status === "surplus" ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-black text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    زيادة (+{formatQuantity(item.diff)})
                  </span>
                ) : (
                  <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                    لم يُعد
                  </span>
                );

              return (
                <div
                  key={`quick-${item.id}`}
                  className="rounded-2xl border border-[#dce7ee] bg-[#fbfdfe] p-4 shadow-sm transition dark:border-slate-700 dark:bg-slate-800/50"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-mono text-[11px] font-bold text-slate-400 dark:text-slate-500">{item.code}</p>
                      <h4 className="mt-0.5 break-words text-sm font-black text-[#102a43] dark:text-slate-100">{item.name}</h4>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 font-bold text-slate-600 dark:bg-slate-700 dark:text-slate-300">{item.unit}</span>
                        <span className="font-bold text-slate-500 dark:text-slate-400">
                          الرصيد الدفتري:{" "}
                          <strong className="font-black text-[#0d4f62] dark:text-sky-300">{formatQuantity(item.bookStock)}</strong>
                        </span>
                      </div>
                    </div>
                    <div className="shrink-0">{statusBadge}</div>
                  </div>

                  <div className="mt-3 grid gap-2.5 sm:grid-cols-12">
                    <div className="sm:col-span-5">
                      <label htmlFor={`actual-${item.id}`} className="mb-1 block text-[11px] font-black text-slate-600 dark:text-slate-300">
                        العدد الفعلي
                      </label>
                      <input
                        id={`actual-${item.id}`}
                        type="number"
                        inputMode="decimal"
                        step="any"
                        value={item.actualRaw}
                        onChange={event => updateQuickEntry(item.id, { actual: event.target.value })}
                        placeholder="أدخل العدد"
                        className="h-12 w-full rounded-xl border border-[#cbd5e1] bg-white px-3 text-base font-black text-[#102a43] outline-none placeholder:text-sm placeholder:font-normal placeholder:text-slate-400 focus:border-[#0d806c] focus:ring-2 focus:ring-[#0d806c]/20 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div className="sm:col-span-7">
                      <label htmlFor={`note-${item.id}`} className="mb-1 block text-[11px] font-black text-slate-600 dark:text-slate-300">
                        ملاحظة (اختياري)
                      </label>
                      <input
                        id={`note-${item.id}`}
                        type="text"
                        value={item.note}
                        onChange={event => updateQuickEntry(item.id, { note: event.target.value })}
                        placeholder="سبب الفرق أو موقع الصنف..."
                        className="h-12 w-full rounded-xl border border-[#cbd5e1] bg-white px-3 text-sm font-semibold text-[#102a43] outline-none placeholder:text-slate-400 focus:border-[#0d806c] focus:ring-2 focus:ring-[#0d806c]/20 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <p className="text-[11px] font-bold text-slate-400 dark:text-slate-500">
          يتم الحفظ التلقائي لمسودة الجرد على هذا الجهاز فقط مرتبطًا بالمشروع والمخزن المحددين.
        </p>

        <BarcodeScanner
          open={scannerOpen}
          onOpenChange={setScannerOpen}
          onDetected={value => {
            setQuickSearch(value);
            toast.success(`تمت قراءة الباركود: ${value}`);
          }}
        />
      </section>
    ) : null}

    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3"><Card className="border-[#dce7ee] bg-white"><CardContent className="flex items-center justify-between p-4"><span className="text-sm font-black text-slate-500">إجمالي الأصناف</span><strong className="text-2xl font-black text-[#0d4f62]">{formatQuantity(summary?.totalItems)}</strong></CardContent></Card><Card className="border-[#b9d4d9] bg-[#f7fbfc]"><CardContent className="p-4"><div className="flex items-center justify-between gap-3"><span className="text-sm font-black text-[#0d4f62]">إجمالي رصيد الشركة</span><strong className="text-2xl font-black text-[#0d806c]">{formatQuantity(summary?.totalCompanyBalance)}</strong></div><p className="mt-1 text-[10px] font-bold text-slate-400">إجمالي تجميعي للعرض فقط — التفاصيل حسب المخزن والوحدة بالأسفل</p></CardContent></Card><Card className="border-[#f1d1a7] bg-[#fffaf5]"><CardContent className="flex items-center gap-2 p-4 text-sm font-black text-[#a96821]"><PackageCheck className="h-5 w-5" />الأرصدة موزعة حسب كل مخزن وصنف</CardContent></Card></section>
    <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{warehouseDetails.map((warehouse, index) => { const expanded = expandedWarehouses.has(warehouse.id); const selected = selectedWarehouseId === warehouse.id; const tone = warehouseToneClasses[index % warehouseToneClasses.length]; const totalUnitCount = warehouse.unitTotals.reduce((sum, total) => sum + Number(total.quantity), 0); const maxUnitQuantity = Math.max(1, ...warehouse.unitTotals.map(total => Number(total.quantity))); return <Card key={warehouse.id} className={`report-warehouse-card group relative overflow-hidden border shadow-sm transition ${tone.card} ${selected ? "is-selected border-[#0d806c] ring-2 ring-[#0d806c]/20" : ""}`}><CardHeader className={`report-warehouse-header relative border-b px-4 py-3 ${tone.header}`}><span className={`report-warehouse-accent ${tone.bar}`} aria-hidden="true" /><button type="button" onClick={() => toggleWarehouse(warehouse.id)} className="w-full text-right" aria-expanded={expanded} aria-label={`فتح أو إغلاق تفاصيل ${warehouse.name}`}><div className="flex items-center justify-between gap-3"><CardTitle className="report-warehouse-primary-text flex items-center gap-2 text-base font-black text-[#102a43]"><Warehouse className={`h-4 w-4 ${tone.icon}`} />{warehouse.name}<ChevronDown className={`h-4 w-4 text-[#0d4f62] transition-transform ${expanded ? "rotate-180" : ""}`} /></CardTitle><Badge variant="outline" className={`rounded-full text-[10px] font-black ${tone.badge}`}>{warehouse.items.length} صنف برصيد</Badge></div><div className="mt-2 flex flex-wrap gap-1.5">{warehouse.unitTotals.length ? warehouse.unitTotals.map(total => <span key={total.unit} className={`rounded-full px-2 py-1 text-[10px] font-black ${tone.chip}`}>{formatQuantity(total.quantity)} {total.unit}</span>) : <span className="text-[10px] font-bold text-slate-400">لا يوجد رصيد في هذا المخزن</span>}</div><div className="mt-3 grid grid-cols-2 gap-1.5 text-center"><div className="rounded-lg bg-white/55 px-1.5 py-1.5"><strong className={`block text-xs font-black ${tone.icon}`}>{formatQuantity(totalUnitCount)}</strong><span className="text-[9px] font-bold text-slate-400">إجمالي الرصيد</span></div><div className="rounded-lg bg-white/55 px-1.5 py-1.5"><strong className="report-warehouse-primary-text block text-xs font-black text-[#102a43]">{warehouse.items.length}</strong><span className="text-[9px] font-bold text-slate-400">صنف برصيد</span></div></div><div className="mt-3 space-y-1.5" role="img" aria-label={`رسم مصغر لتوزيع رصيد ${warehouse.name} حسب الوحدة`}>{warehouse.unitTotals.length ? warehouse.unitTotals.map(total => <div key={`bar-${total.unit}`} className="flex items-center gap-2"><span className="w-14 truncate text-[9px] font-bold text-slate-500">{total.unit}</span><span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/60"><span className={`block h-full rounded-full ${tone.bar}`} style={{ width: `${Math.max(6, (Number(total.quantity) / maxUnitQuantity) * 100)}%` }} /></span><span className="w-14 text-left text-[9px] font-black text-slate-500">{formatQuantity(total.quantity)}</span></div>) : <span className="text-[9px] font-bold text-slate-400">لا يوجد توزيع لعرضه</span>}</div><p className="mt-2 text-[10px] font-bold text-[#0d4f62]">{selected ? "الجدول مفلتر على هذا المخزن" : "اضغط لعرض التفاصيل وتصفية الجدول"}</p></button></CardHeader><div className="flex gap-2 border-b border-black/5 px-3 py-2"><Button type="button" variant="outline" onClick={() => openWarehousePdf(warehouse.id, "print")} className="h-8 flex-1 rounded-lg px-2 text-[10px] font-black"><Printer className="ml-1 h-3.5 w-3.5" />طباعة</Button><Button type="button" variant="outline" onClick={() => openWarehousePdf(warehouse.id, "share")} className="h-8 flex-1 rounded-lg px-2 text-[10px] font-black"><Share2 className="ml-1 h-3.5 w-3.5" />مشاركة</Button></div>{expanded ? <CardContent className="max-h-72 overflow-y-auto p-3">{warehouse.items.length ? <div className="space-y-1.5">{warehouse.items.map(item => <div key={`${warehouse.id}-${item.id}`} className="flex items-center justify-between gap-3 rounded-lg border border-[#eef3f5] px-2.5 py-2"><div className="min-w-0"><p className="truncate text-xs font-black text-[#102a43]">{item.name}</p><p className="mt-0.5 font-mono text-[10px] text-slate-400">{item.code}</p></div><strong className={`shrink-0 text-xs font-black ${tone.icon}`}>{formatQuantity(item.quantity)} <span className="font-bold text-slate-400">{item.unit}</span></strong></div>)}</div> : <p className="py-5 text-center text-xs font-bold text-slate-400">لا توجد أصناف ذات رصيد مسجل</p>}</CardContent> : null}</Card>; })}</section>
    <Card className="overflow-hidden border-[#dce7ee] bg-white shadow-sm"><CardHeader className="border-b border-[#edf2f5]"><div className="flex flex-wrap items-center justify-between gap-3"><CardTitle className="flex items-center gap-2 text-lg font-black text-[#102a43]"><Warehouse className="h-5 w-5 text-[#0d806c]" />{selectedWarehouse ? `أصناف ${selectedWarehouse.name}` : "توزيع الأصناف حسب المخازن"}</CardTitle>{selectedWarehouse ? <Button type="button" variant="outline" onClick={() => setSelectedWarehouseId(null)} className="h-8 rounded-lg px-3 text-xs font-black"><X className="ml-1 h-3.5 w-3.5" />عرض كل المخازن</Button> : null}</div><p className="mt-1 text-xs font-bold text-slate-400">{selectedWarehouse ? `يظهر ${visibleRows.length} صنفًا له رصيد في ${selectedWarehouse.name}` : "اضغط على بطاقة أي مخزن لتصفية الجدول حسب أصنافه"}</p></CardHeader><CardContent className="p-0">{audit.isLoading ? <div className="flex items-center justify-center gap-2 p-12 text-sm font-bold text-slate-500"><Loader2 className="h-5 w-5 animate-spin" />جارٍ تحميل جرد المخازن...</div> : visibleRows.length ? <div className="overflow-x-auto"><table className="w-full min-w-[780px] text-right text-sm"><thead className="bg-[#f7fbfc] text-xs font-black text-[#536b78]"><tr><th className="px-4 py-4">الكود</th><th className="px-4 py-4">اسم الصنف</th><th className="px-4 py-4">الوحدة</th>{visibleWarehouses.map(warehouse => <th key={warehouse.id} className="px-4 py-4 text-center">{warehouse.name}</th>)}<th className="bg-[#e8f1f2] px-4 py-4 text-center text-[#0d4f62]">إجمالي الشركة</th></tr></thead><tbody className="divide-y divide-[#eef3f5]">{visibleRows.map(row => <tr key={row.id} className="hover:bg-[#fbfdff]"><td className="px-4 py-3 font-mono text-xs text-slate-500">{row.code}</td><td className="px-4 py-3 font-black text-[#102a43]">{row.name}</td><td className="px-4 py-3 text-slate-500">{row.unit || "—"}</td>{visibleWarehouses.map(warehouse => <td key={warehouse.id} className={`px-4 py-3 text-center font-black ${selectedWarehouseId === warehouse.id ? "bg-[#e8f7f6] text-[#0d4f62]" : "text-[#0d806c]"}`}>{formatQuantity(row.warehouseBalances.find(balance => Number(balance.warehouseId) === Number(warehouse.id))?.currentStock)}</td>)}<td className="bg-[#f7fbfc] px-4 py-3 text-center text-base font-black text-[#0d4f62]">{formatQuantity(row.totalCurrentStock)}</td></tr>)}<tr className="bg-[#e8f1f2] font-black text-[#0d4f62]"><td colSpan={3} className="px-4 py-4">إجمالي أرصدة المخازن</td>{visibleWarehouses.map(warehouse => <td key={warehouse.id} className="px-4 py-4 text-center">{formatQuantity(warehouseTotalById.get(warehouse.id))}</td>)}<td className="px-4 py-4 text-center">{selectedWarehouseId ? formatQuantity(visibleRows.reduce((total, row) => total + row.totalCurrentStock, 0)) : formatQuantity(summary?.totalCompanyBalance)}</td></tr></tbody></table></div> : <div className="p-12 text-center text-sm text-slate-400">لا توجد أصناف ذات رصيد في المخزن المحدد.</div>}</CardContent></Card>
    <Dialog open={previewOpen} onOpenChange={setPreviewOpen}><DialogContent className="max-w-6xl rounded-2xl p-3" dir="rtl"><DialogHeader className="px-3 pt-3"><DialogTitle className="flex items-center gap-2 text-xl font-black text-[#102a43]"><FileText className="h-5 w-5 text-[#0d4f62]" />{selectedWarehouse ? `معاينة PDF — ${selectedWarehouse.name}` : "معاينة PDF الموحد للجرد"}</DialogTitle><DialogDescription>{selectedWarehouse ? `تقرير موحد لأصناف ${selectedWarehouse.name} ذات الرصيد، مع الكمية والوحدة قبل التنزيل أو الطباعة.` : "تقرير موحد لأرصدة جميع الأصناف موزعة حسب المخازن وإجمالي الشركة قبل التنزيل أو الطباعة."}</DialogDescription></DialogHeader><div className="mb-3 rounded-xl border border-[#dce7ee] bg-[#f7fbfc] px-3 py-2"><div className="mb-2 flex flex-wrap items-center justify-between gap-2"><span className="text-xs font-black text-[#102a43]">اختيار أعمدة PDF</span><button type="button" onClick={() => setPdfColumns(pdfColumnOptions.map(column => column.key))} className="text-[11px] font-black text-[#0d7180]">تحديد الكل</button></div><div className="flex flex-wrap gap-2">{pdfColumnOptions.map(column => { const checked = pdfColumns.includes(column.key); return <label key={column.key} className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition ${checked ? "border-[#0d806c] bg-[#e8f7f6] text-[#0d4f62]" : "border-[#dce7ee] bg-white text-slate-400"}`}><input type="checkbox" checked={checked} onChange={() => togglePdfColumn(column.key)} className="accent-[#0d806c]" />{column.label}</label>; })}</div>{pdfColumns.length === 0 ? <p className="mt-2 text-[10px] font-bold text-[#bd5147]">اختر عمودًا واحدًا على الأقل لإنشاء المعاينة.</p> : null}</div><div className="min-h-[60vh] overflow-hidden rounded-xl border border-[#dce7ee] bg-slate-100">{building ? <div className="flex h-[60vh] items-center justify-center gap-2 text-sm font-bold text-slate-500"><Loader2 className="h-5 w-5 animate-spin" />جارٍ تجهيز ملف PDF العربي...</div> : reportUrl ? <iframe ref={iframeRef} src={reportUrl} title="معاينة تقرير الجرد الشامل PDF" className="h-[60vh] w-full bg-white" /> : <div className="flex h-[60vh] items-center justify-center text-sm text-slate-500">لا توجد بيانات متاحة للتقرير.</div>}</div><DialogFooter className="pdf-action-toolbar flex flex-col gap-2 px-3 pb-2"><Button type="button" variant="outline" onClick={() => setPreviewOpen(false)} className="rounded-xl">إغلاق</Button><Button type="button" variant="outline" onClick={printReport} disabled={!reportUrl} className="rounded-xl"><Printer className="ml-2 h-4 w-4" />طباعة</Button><Button type="button" onClick={downloadReport} disabled={!reportUrl} className="rounded-xl bg-[#0d4f62] text-white hover:bg-[#0a4150]"><Download className="ml-2 h-4 w-4" />تنزيل PDF</Button></DialogFooter></DialogContent></Dialog>
  </div></DashboardLayout>;
}
