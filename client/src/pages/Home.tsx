import DashboardLayout, { GeminiSearchButton } from "@/components/DashboardLayout";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { RawMaterialsCalculator } from "@/components/RawMaterialsCalculator";
import { MorningSitePulseCard } from "@/components/MorningSitePulseCard";
import { Skeleton } from "@/components/ui/skeleton";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { dashboardQueryOptions, inventoryQueryOptions } from "@/lib/queryOptions";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Boxes,
  ClipboardList,
  Calculator,
  CalendarDays,
  CalendarCheck,
  Clock3,
  Delete,
  Download,
  ChevronLeft,
  ChevronDown,
  Eye,
  ArrowUpRight,
  Plus,
  PackagePlus,
  RefreshCcw,
  RotateCcw,
  Warehouse,
  FileText,
  Loader2,
  Printer,
  Search,
  Share2,
} from "lucide-react";
import { useLocation } from "wouter";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CartesianGrid, Area, AreaChart, Bar, BarChart, Line, LineChart, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useActiveProjectState } from "@/components/ProjectSwitcher";
import { projectLabel } from "@/lib/projectSelection";
import { buildCompanyInventoryAuditPdf, type CompanyInventoryAuditPdfData } from "@/lib/inventoryExportFiles";
import { toast } from "sonner";

const ItemCardPreviewDialog = lazy(() => import("@/pages/InventoryPages").then(module => ({ default: module.ItemCardPreviewDialog })));

const numberFormatter = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
const formatNumber = (value: number | string | null | undefined) => numberFormatter.format(Number(value ?? 0));
const formatChartDate = (value: string) => {
  const parsed = new Date(`${value}T00:00:00`);
  return Number.isNaN(parsed.getTime())
    ? value
    : new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short" }).format(parsed);
};

export function formatHomeBannerTime(value: Date, locale = "en-US", timeZone?: string) {
  return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", second: "2-digit", ...(timeZone ? { timeZone } : {}) }).format(value);
}

export function calculateQuickExpression(rawExpression: string): number | null {
  const expression = rawExpression.replaceAll("×", "*").replaceAll("÷", "/").replaceAll(" ", "");
  if (!/^\d+(?:\.\d+)?(?:[+\-*/]\d+(?:\.\d+)?)*$/.test(expression)) return null;
  const values = expression.split(/[+\-*/]/).map(Number);
  const operators = expression.match(/[+\-*/]/g) ?? [];
  let total = 0;
  let current = values[0];
  for (let index = 0; index < operators.length; index += 1) {
    const next = values[index + 1];
    if (operators[index] === "*") current *= next;
    else if (operators[index] === "/") {
      if (next === 0) return null;
      current /= next;
    } else if (operators[index] === "+") {
      total += current;
      current = next;
    } else {
      total += current;
      current = -next;
    }
  }
  const result = total + current;
  return Number.isFinite(result) ? Number(result.toFixed(8)) : null;
}

function formatAbsenceDate(value: string | null | undefined) {
  const raw = value?.trim() ?? "";
  const parsed = new Date(raw + "T00:00:00");
  return raw && !Number.isNaN(parsed.getTime()) ? new Intl.DateTimeFormat("ar-EG", { day: "numeric", month: "long", year: "numeric" }).format(parsed) : raw;
}
function getAbsenceEndDate(startDate: string, days: number) {
  const end = new Date(startDate + "T00:00:00");
  if (Number.isNaN(end.getTime()) || !Number.isFinite(days) || days < 1) return "";
  end.setDate(end.getDate() + days - 1);
  return end.toISOString().slice(0, 10);
}
function HomeHeroDateTime() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(interval);
  }, []);
  return <div className="home-hero-datetime mb-4 space-y-1.5"><div className="home-hero-date flex items-center gap-2"><CalendarDays className="h-4 w-4" style={{ color: "#ffffff" }} /><span className="text-xs font-bold" style={{ color: "#ffffff" }}>{new Intl.DateTimeFormat("en-US", { dateStyle: "full" }).format(now)}</span></div><div className="home-hero-time mr-6 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-black" aria-live="polite" aria-label="الوقت الحالي"><Clock3 className="h-3.5 w-3.5" /><span className="font-mono" dir="ltr">{formatHomeBannerTime(now)}</span></div></div>;
}

function QuickCalculator() {
  const [open, setOpen] = useState(false);
  const [expression, setExpression] = useState("0");
  const [calculatorTab, setCalculatorTab] = useState("quick");
  const isOperator = (value: string) => ["+", "-", "×", "÷"].includes(value);
  const appendNumber = (value: string) => setExpression(current => {
    if (current === "خطأ") return value === "." ? "0." : value;
    const lastTerm = current.split(/[+\-×÷]/).at(-1) ?? "";
    if (value === "." && lastTerm.includes(".")) return current;
    if (current === "0") return value === "." ? "0." : value;
    if (lastTerm === "0" && value !== ".") return `${current.slice(0, -1)}${value}`;
    return `${current}${value}`;
  });
  const appendOperator = (operator: string) => setExpression(current => {
    if (current === "خطأ") return "0";
    if (isOperator(current.at(-1) ?? "")) return `${current.slice(0, -1)}${operator}`;
    return `${current}${operator}`;
  });
  const calculate = () => setExpression(current => {
    const result = calculateQuickExpression(current);
    return result === null ? "خطأ" : String(result);
  });
  const clear = () => setExpression("0");
  const erase = () => setExpression(current => current === "خطأ" || current.length <= 1 ? "0" : current.slice(0, -1));
  const display = expression.replaceAll("*", "×").replaceAll("/", "÷");
  const press = (key: string) => key === "=" ? calculate() : isOperator(key) ? appendOperator(key) : appendNumber(key);

  return <Dialog open={open} onOpenChange={setOpen}>
    <Button type="button" variant="outline" onClick={() => setOpen(true)} className="home-calculator-trigger home-quick-action home-quick-calculator h-11 gap-2 rounded-xl border-white/35 bg-white/10 px-3 text-sm font-bold text-white shadow-sm backdrop-blur-sm transition hover:-translate-y-0.5 hover:bg-white/20 hover:text-white active:translate-y-0 sm:px-3.5 lg:h-12 lg:px-4 lg:text-[15px]" aria-label="فتح الآلة الحاسبة" title="آلة حاسبة"><span className="home-quick-action-icon home-quick-calculator-icon flex h-7 w-7 shrink-0 items-center justify-center rounded-lg shadow-inner lg:h-8 lg:w-8"><Calculator className="h-4 w-4 lg:h-5 lg:w-5" strokeWidth={2.4} /></span>آلة حاسبة</Button>
    <DialogContent className="home-calculator-dialog max-h-[92dvh] w-[calc(100vw-1rem)] max-w-3xl overflow-y-auto rounded-[2rem] border p-3 shadow-2xl sm:w-[calc(100vw-2rem)] sm:p-5" dir="rtl">
      <div className="home-calculator-handle" aria-hidden="true" />
      <DialogHeader className="sr-only"><DialogTitle>الآلة الحاسبة</DialogTitle><DialogDescription>آلة حاسبة سريعة وحاسبة للخامات تشمل السيراميك والحديد.</DialogDescription></DialogHeader>
      <Tabs value={calculatorTab} onValueChange={setCalculatorTab}>
        <TabsList className="grid h-auto w-full grid-cols-2 gap-1 bg-muted p-1">
          <TabsTrigger value="quick" className="min-h-10 rounded-lg font-bold">آلة حاسبة سريعة</TabsTrigger>
          <TabsTrigger value="materials" className="min-h-10 rounded-lg font-bold">حاسبة الخامات</TabsTrigger>
        </TabsList>
        <TabsContent value="quick" className="mx-auto mt-3 w-full max-w-[31rem]">
          <output aria-live="polite" className="home-calculator-display block min-h-32 break-all rounded-[1.5rem] border border-border px-5 py-6 text-left font-mono text-4xl font-black tracking-wide" dir="ltr">{display}</output>
          <div className="home-calculator-functions mt-3 grid grid-cols-5 gap-2 px-2" dir="ltr">{[")", "!", "^", "π", "√"].map(symbol => <button key={symbol} type="button" className="home-calculator-function" aria-label={`رمز ${symbol}`}>{symbol}</button>)}</div>
          <div className="mt-2 grid grid-cols-4 gap-2 sm:gap-2.5">
            <button type="button" onClick={clear} className="home-calculator-key home-calculator-key--clear">AC</button><button type="button" className="home-calculator-key">( )</button><button type="button" className="home-calculator-key">%</button><button type="button" onClick={() => appendOperator("÷")} className="home-calculator-key home-calculator-key--operator">÷</button>
            {["7", "8", "9"].map(key => <button key={key} type="button" onClick={() => press(key)} className="home-calculator-key">{key}</button>)}<button type="button" onClick={() => appendOperator("×")} className="home-calculator-key home-calculator-key--operator">×</button>
            {["4", "5", "6"].map(key => <button key={key} type="button" onClick={() => press(key)} className="home-calculator-key">{key}</button>)}<button type="button" onClick={() => appendOperator("-")} className="home-calculator-key home-calculator-key--operator">−</button>
            {["1", "2", "3"].map(key => <button key={key} type="button" onClick={() => press(key)} className="home-calculator-key">{key}</button>)}<button type="button" onClick={() => appendOperator("+")} className="home-calculator-key home-calculator-key--operator">+</button>
            <button type="button" onClick={() => press("0")} className="home-calculator-key">0</button><button type="button" onClick={() => press(".")} className="home-calculator-key">.</button><button type="button" onClick={erase} className="home-calculator-key" aria-label="حذف الرقم الأخير"><Delete className="h-5 w-5" /></button><button type="button" onClick={calculate} className="home-calculator-key home-calculator-key--equal">=</button>
          </div>
        </TabsContent>
        <TabsContent value="materials" className="mt-3"><RawMaterialsCalculator /></TabsContent>
      </Tabs>
      <Button type="button" variant="ghost" onClick={() => setOpen(false)} className="mt-3 w-full rounded-xl text-xs font-bold text-muted-foreground hover:bg-muted"><RotateCcw className="ml-1.5 h-3.5 w-3.5" />إغلاق</Button>
    </DialogContent>
  </Dialog>;
}

const movementChartConfig = {
  additions: { label: "الوارد", color: "#0d806c" },
  disbursements: { label: "المنصرف", color: "#bd5147" },
  transfers: { label: "التحويلات", color: "#d08a3b" },
};

const warehousePdfColumnOptions = [
  { key: "code", label: "الكود" },
  { key: "name", label: "اسم الصنف" },
  { key: "unit", label: "الوحدة" },
  { key: "warehouses", label: "رصيد المخزن" },
  { key: "total", label: "الإجمالي" },
] as const;
type WarehousePdfColumnKey = (typeof warehousePdfColumnOptions)[number]["key"];

type WarehouseSummaryInput = { id: number; slot: number; name: string };
type InventoryBalanceInput = { warehouseId?: number | null; currentStock?: unknown; reorderLevel?: unknown };
type CurrentBalanceItem = { id?: number; warehouseId?: number | null; code?: string | null; name?: string | null; unit?: string | null; currentStock?: unknown };
type CurrentBalanceCardItem = { id?: number; code: string; name: string };
type WarehouseItemCountInput = { warehouseId?: number | null; count?: number | string | null };
type WarehouseItemCountDetail = { id?: number; name: string; count: number };
type LatestPermit = { eznNum?: string | null; date?: string | null } | null | undefined;
export type MovementSeriesPoint = { additions?: number | string | null; disbursements?: number | string | null; transfers?: number | string | null };

export function getMovementSeriesTotals(series: MovementSeriesPoint[]): { additions: number; disbursements: number; transfers: number } {
  return series.reduce<{ additions: number; disbursements: number; transfers: number }>(
    (totals, point) => ({
      additions: totals.additions + Number(point.additions ?? 0),
      disbursements: totals.disbursements + Number(point.disbursements ?? 0),
      transfers: totals.transfers + Number(point.transfers ?? 0),
    }),
    { additions: 0, disbursements: 0, transfers: 0 },
  );
}

export function summarizeWarehouseBalances(warehouses: WarehouseSummaryInput[], inventory: InventoryBalanceInput[]) {
  return warehouses.map(warehouse => { const rows = inventory.filter(item => item.warehouseId === warehouse.id); return { ...warehouse, itemCount: rows.length, balance: rows.reduce((total, item) => total + Number(item.currentStock ?? 0), 0), lowCount: rows.filter(item => Number(item.currentStock ?? 0) <= Number(item.reorderLevel ?? 0)).length }; });
}

function isLaterItemCode(candidate: CurrentBalanceItem, current: CurrentBalanceItem) {
  const candidateCode = candidate.code?.trim() ?? "";
  const currentCode = current.code?.trim() ?? "";
  const candidateNumber = Number(candidateCode.replace(/\D/g, ""));
  const currentNumber = Number(currentCode.replace(/\D/g, ""));
  if (Number.isFinite(candidateNumber) && Number.isFinite(currentNumber) && candidateNumber !== currentNumber) return candidateNumber > currentNumber;
  return candidateCode.localeCompare(currentCode, "en", { numeric: true }) > 0;
}

export function getWarehouseItemCountDetails(warehouses: WarehouseSummaryInput[], counts: WarehouseItemCountInput[]) {
  const countByWarehouseId = new Map<number, number>();
  let unassignedCount = 0;
  counts.forEach(entry => {
    const count = Number(entry.count ?? 0);
    if (!Number.isFinite(count) || count <= 0) return;
    if (entry.warehouseId == null) unassignedCount += count;
    else countByWarehouseId.set(entry.warehouseId, (countByWarehouseId.get(entry.warehouseId) ?? 0) + count);
  });
  const details: WarehouseItemCountDetail[] = warehouses
    .map(warehouse => ({ id: warehouse.id, name: warehouse.name, count: countByWarehouseId.get(warehouse.id) ?? 0 }))
    .filter(warehouse => warehouse.count > 0);
  if (unassignedCount > 0) details.push({ name: "دون مخزن محدد", count: unassignedCount });
  return details;
}

function formatPermitDate(value: string | null | undefined) {
  const raw = value?.trim() ?? "";
  const parsed = new Date(`${raw}T00:00:00`);
  return raw && !Number.isNaN(parsed.getTime())
    ? new Intl.DateTimeFormat("ar-EG", { day: "numeric", month: "short", year: "numeric" }).format(parsed)
    : raw;
}

export function getLatestPermitCardDetail(type: "incoming" | "outgoing", permit: LatestPermit) {
  const movementLabel = type === "incoming" ? "الوارد" : "الصرف";
  if (!permit?.eznNum || !permit.date) return `لا يوجد إذن ${movementLabel} مسجل`;
  return `آخر إذن ${movementLabel}: ${permit.eznNum} · ${formatPermitDate(permit.date)}`;
}

export function getDashboardLatestPermitDetails(latestPermits?: { addition?: LatestPermit; disbursement?: LatestPermit }) {
  return {
    incoming: getLatestPermitCardDetail("incoming", latestPermits?.addition),
    outgoing: getLatestPermitCardDetail("outgoing", latestPermits?.disbursement),
  };
}

export function getCurrentBalanceCardDetails(items: CurrentBalanceItem[]) {
  const inStock = items.filter(item => Number(item.currentStock ?? 0) > 0);
  const total = inStock.reduce((sum, item) => sum + Number(item.currentStock ?? 0), 0);
  const units = Array.from(new Set(inStock.map(item => item.unit?.trim() || "وحدة")));
  const unit = units.length === 1 ? units[0] : null;
  const itemsWithBalance: CurrentBalanceCardItem[] = inStock.slice(0, 3).map(item => ({ id: item.id, code: item.code?.trim() || "—", name: item.name?.trim() || "صنف بدون اسم" }));
  return { value: unit ? `${formatNumber(total)} ${unit}` : formatNumber(total), detail: unit ? `${unit} متاحة` : inStock.length ? "رصيد بوحدات متعددة" : "لا رصيد متاح", itemsWithBalance, extraItemsCount: Math.max(0, inStock.length - itemsWithBalance.length) };
}

function StatCard({ label, value, detail, icon: Icon, tone, onClick }: { label: string; value: string; detail: string; icon: typeof Boxes; tone: "teal" | "gold" | "rose" | "blue"; onClick?: () => void }) {
  const tones = {
    teal: "home-stat-icon--teal",
    gold: "home-stat-icon--gold",
    rose: "home-stat-icon--rose",
    blue: "home-stat-icon--blue",
  };
  return (
    <Card onClick={onClick} onKeyDown={event => { if (onClick && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); onClick(); } }} tabIndex={onClick ? 0 : undefined} role={onClick ? "button" : undefined} className={`home-stat-card home-surface h-full border border-[#dce7ee] bg-white shadow-[0_8px_22px_rgba(18,44,84,0.045)] ${onClick ? "cursor-pointer transition-all hover:-translate-y-0.5 hover:border-[#9fcbd0] hover:shadow-[0_12px_28px_rgba(18,44,84,0.1)] focus:outline-none focus:ring-2 focus:ring-[#0d7180] focus:ring-offset-2" : ""}`}>
      <CardContent className="p-3 sm:p-4">
        <div className="flex items-start justify-between gap-3">
          <div className={`home-stat-icon ${tones[tone]} flex h-10 w-10 shrink-0 items-center justify-center rounded-xl lg:h-11 lg:w-11`}><Icon className="h-[18px] w-[18px] lg:h-5 lg:w-5" strokeWidth={2.4} /></div>
          <span className="text-right text-[10px] font-bold text-slate-400 sm:text-[11px]">{detail}</span>
        </div>
        <p className="mt-2.5 text-[11px] font-bold leading-5 text-slate-600 sm:mt-3 sm:text-sm">{label}</p>
        <p className="home-stat-value mt-0.5 text-xl font-black tracking-tight text-[#102a43] sm:text-[1.7rem]">{value}</p>
      </CardContent>
    </Card>
  );
}

function EmptyState({ label }: { label: string }) {
  return <div className="rounded-2xl border border-dashed border-[#d7e5eb] bg-[#fbfdff] p-10 text-center text-sm text-slate-400">{label}</div>;
}

type WarehouseLowItem = { id: number; code: string; name: string; unit: string | null; currentStock: string; reorderLevel: string };

function LowStockItems({ items }: { items: WarehouseLowItem[] }) {
  return <><p className="mb-2 text-[10px] font-black text-[#9d3028]">أصناف تحت الحد الأدنى</p><div className="space-y-1.5">{items.slice(0, 5).map(item => <div key={item.id} className="flex items-center justify-between gap-2 border-b border-[#fff0ed] pb-1.5 last:border-0 last:pb-0"><span className="min-w-0"><span className="block truncate text-[11px] font-bold text-[#102a43]">{item.name}</span><span className="font-mono text-[9px] text-slate-400">{item.code}</span></span><span className="shrink-0 text-left"><strong className="block text-[11px] font-black text-[#bd5147]">{formatNumber(item.currentStock)} {item.unit || ""}</strong><span className="block text-[9px] text-slate-400">حد الطلب: {formatNumber(item.reorderLevel)}</span></span></div>)}</div>{items.length > 5 ? <p className="mt-2 text-[10px] font-bold text-slate-400">و{items.length - 5} أصناف أخرى تحتاج متابعة</p> : null}</>;
}

function SmartWatchCard({ count, rows, onOpen }: { count: number; rows: Array<{ code: string; name: string; daysOfCover: number | null; unit?: string | null }>; onOpen: () => void }) {
  return <Card onClick={onOpen} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onOpen(); } }} tabIndex={0} role="button" className="group overflow-hidden rounded-[1.5rem] border border-[#b9dfe0] bg-gradient-to-l from-[#e7f7f5] via-white to-[#f7fbfc] shadow-[0_12px_34px_rgba(13,113,128,0.08)] transition-all hover:-translate-y-0.5 hover:border-[#75bec1] hover:shadow-[0_18px_42px_rgba(13,113,128,0.14)] focus:outline-none focus:ring-2 focus:ring-[#0d7180] focus:ring-offset-2 dark:border-[#315f68] dark:bg-gradient-to-l dark:from-[#183c45] dark:via-[#172b35] dark:to-[#14262f] dark:shadow-[0_14px_36px_rgba(0,0,0,0.22)]">
    <CardContent className="relative p-4 sm:p-5">
      <div className="pointer-events-none absolute -left-8 -top-12 h-32 w-32 rounded-full border-[18px] border-[#0d7180]/10 dark:border-[#7dd3cf]/10" />
      <div className="relative flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-start gap-3"><span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#0d7180] text-white shadow-lg shadow-[#0d7180]/20 dark:bg-[#2c9c9c]"><Eye className="h-5 w-5" /></span><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><p className="text-[10px] font-black uppercase tracking-[0.2em] text-[#0d7180] dark:text-[#8ed3d1]">SMART WATCH</p><span className="rounded-full bg-[#d8f1ef] px-2 py-0.5 text-[10px] font-black text-[#0d7180] dark:bg-[#214e57] dark:text-[#a8ece5]">مراقبة</span></div><h3 className="mt-1 text-lg font-black text-[#102a43] dark:text-[#f1fbfc]">مراقبة الأصناف بذكاء</h3><p className="mt-1 text-xs leading-6 text-slate-500 dark:text-slate-300">توقع مبكر للأصناف التي تحتاج متابعة قبل أن تتحول إلى نقص.</p></div></div>
        <div className="flex items-center gap-4 rounded-2xl border border-[#cce6e5] bg-white/75 px-4 py-3 dark:border-[#315f68] dark:bg-[#203d47]/75"><div><p className="text-[11px] font-bold text-slate-500 dark:text-slate-300">أصناف تحت المراقبة</p><p className="mt-0.5 text-2xl font-black text-[#0d7180] dark:text-[#8ed3d1]">{count.toLocaleString("ar-EG")}</p></div><div className="h-10 w-px bg-[#dcebee] dark:bg-[#315f68]" /><div className="text-left"><p className="text-[11px] font-bold text-slate-500 dark:text-slate-300">التركيز</p><p className="mt-0.5 text-sm font-black text-[#102a43] dark:text-[#f1fbfc]">قبل النقص</p></div></div>
      </div>
      <div className="relative mt-4 grid gap-2 sm:grid-cols-2">{rows.length ? rows.slice(0, 2).map(row => <div key={row.code} className="flex min-w-0 items-center justify-between gap-3 rounded-xl border border-[#dcebea] bg-white/80 px-3 py-2.5 dark:border-[#315f68] dark:bg-[#203d47]/70"><div className="min-w-0"><p className="truncate text-sm font-black text-[#102a43] dark:text-[#f1fbfc]">{row.name}</p><p className="mt-0.5 truncate font-mono text-[10px] text-slate-400">{row.code} · {row.unit || "وحدة"}</p></div><div className="shrink-0 text-left"><p className="text-sm font-black text-[#0d7180] dark:text-[#8ed3d1]">{row.daysOfCover == null ? "—" : `${row.daysOfCover.toFixed(1)} يوم`}</p><p className="text-[10px] text-slate-400">تغطية متوقعة</p></div></div>) : <p className="rounded-xl border border-dashed border-[#b9d4d9] px-3 py-3 text-xs font-bold text-slate-500 dark:border-[#315f68] dark:text-slate-300">لا توجد أصناف للمراقبة حالياً — الوضع مستقر.</p>}</div>
      <div className="relative mt-4 flex items-center justify-between gap-3 border-t border-[#dcebea] pt-3 dark:border-[#315f68]"><span className="text-[11px] font-bold text-slate-500 dark:text-slate-300">التصنيفات الأخرى: حرج · تحذير · راكد داخل التنبيهات</span><Button type="button" variant="ghost" onClick={event => { event.stopPropagation(); onOpen(); }} className="h-8 shrink-0 rounded-lg px-2 text-xs font-black text-[#0d7180] hover:bg-[#d8f1ef] hover:text-[#0d4f62] dark:text-[#a8ece5] dark:hover:bg-[#214e57] dark:hover:text-white">كل التنبيهات<ArrowUpRight className="mr-1 h-3.5 w-3.5" /></Button></div>
    </CardContent>
  </Card>;
}

function WarehouseBranchCard({ warehouse, lowItems, onOpen }: { warehouse: { id: number; slot: number; name: string; itemCount: number; balance: number; incoming?: number }; lowItems: WarehouseLowItem[]; onOpen: () => void }) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const damaged = warehouse.name.includes("هالك");
  const isEmpty = warehouse.itemCount === 0;
  const needsAttention = !damaged && lowItems.length > 0;
  const statusLabel = damaged ? "مخزن هالك" : needsAttention ? `${lowItems.length} صنف تحت الحد` : isEmpty ? "لا أصناف بعد" : "مستقر";
  const statusTone = damaged ? "text-[#9a4f25] bg-[#fff1e6]" : needsAttention ? "text-[#bd5147] bg-[#fff0ed]" : isEmpty ? "text-slate-500 bg-slate-100" : "text-[#0d806c] bg-[#e7f3f1]";
  const iconTone = needsAttention ? "bg-[#bd5147]" : damaged ? "bg-[#d08a3b]" : isEmpty ? "bg-slate-400" : "bg-[#0d806c]";
  return <div className={`relative rounded-lg border px-2.5 py-2 text-right transition hover:shadow-sm ${damaged ? "border-[#f2d2bf] bg-[#fffaf5] hover:border-[#d08a3b]" : needsAttention ? "border-[#f2c8c2] bg-[#fffafa] hover:border-[#bd5147]" : "border-[#e0ebef] bg-white hover:border-[#0d7180]"}`}>
    <button type="button" onClick={onOpen} className="flex w-full items-start justify-between gap-2 text-right"><span className="min-w-0"><span className={`block truncate text-[11px] font-black ${damaged ? "text-[#9a4f25]" : needsAttention ? "text-[#9d3028]" : "text-[#102a43]"}`}>{warehouse.name}</span><span className="mt-0.5 block text-[9px] text-slate-400">{formatNumber(warehouse.itemCount)} صنف</span></span><span className="text-left"><strong className={`block text-xs font-black ${damaged ? "text-[#9a4f25]" : needsAttention ? "text-[#bd5147]" : "text-[#0d806c]"}`}>الرصيد: {formatNumber(warehouse.balance)}</strong><span className="mt-0.5 block text-[9px] font-bold text-[#a96821]">الوارد: {formatNumber(warehouse.incoming)}</span></span></button>
    <div className="mt-1.5 flex items-center justify-between gap-2"><span className="text-[9px] text-slate-400">{needsAttention ? "مرّر أو المس التفاصيل" : ""}</span>{needsAttention ? <div className="relative"><Tooltip><TooltipTrigger asChild><button type="button" aria-label={`عرض أصناف ${warehouse.name} المنخفضة`} aria-expanded={detailsOpen} onClick={() => setDetailsOpen(value => !value)} className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-black ${statusTone}`}><span className={`h-1.5 w-1.5 rounded-full ${iconTone}`} />{statusLabel}</button></TooltipTrigger><TooltipContent side="top" align="start" className="w-64 rounded-xl border border-[#f2c8c2] bg-white p-3 text-right shadow-xl"><LowStockItems items={lowItems} /></TooltipContent></Tooltip>{detailsOpen ? <div className="mt-2 rounded-xl border border-[#f2c8c2] bg-white p-3 text-right shadow-sm sm:hidden"><LowStockItems items={lowItems} /></div> : null}</div> : <span className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-black ${statusTone}`}><span className={`h-1.5 w-1.5 rounded-full ${iconTone}`} />{statusLabel}</span>}</div>
  </div>;
}

export default function Home() {
  const [location, setLocation] = useLocation();
  const { user } = useAuth();
  const activeProjectState = useActiveProjectState();
  const activeProject = activeProjectState.resolved.project;
  const projectDataEnabled = !activeProjectState.projectsAvailable || Boolean(activeProject);
  const [previewReadOnly, setPreviewReadOnly] = useState<boolean | null>(() => { try { const raw = window.localStorage.getItem("smart-inventory-preview-permissions"); return raw ? Boolean(JSON.parse(raw)?.readOnly) : null; } catch { return null; } });
  useEffect(() => { const syncPreview = () => { try { const raw = window.localStorage.getItem("smart-inventory-preview-permissions"); setPreviewReadOnly(raw ? Boolean(JSON.parse(raw)?.readOnly) : null); } catch { setPreviewReadOnly(null); } }; window.addEventListener("smart-inventory-preview", syncPreview); return () => window.removeEventListener("smart-inventory-preview", syncPreview); }, []);
  const isReadOnly = previewReadOnly ?? ["viewer", "reviewer", "reports"].includes(user?.role ?? "");
  const summary = trpc.dashboard.summary.useQuery(undefined, { ...dashboardQueryOptions, enabled: projectDataEnabled });
  const absences = trpc.governance.absenceList.useQuery(undefined, { enabled: Boolean(user), refetchInterval: 30_000, refetchOnWindowFocus: true });
  const [absenceDetailsOpen, setAbsenceDetailsOpen] = useState(false);
  const absenceDays = (absences.data ?? []).reduce((total, row) => total + Number(row.days ?? 0), 0);
  const warehouses = trpc.warehouses.list.useQuery(undefined, { ...inventoryQueryOptions, enabled: projectDataEnabled });
  const permissions = trpc.permissions.mine.useQuery(undefined, { ...inventoryQueryOptions, refetchOnMount: "always" });
  const allowedWarehouseIds = permissions.data?.allowedWarehouseIds ?? [];
  const visibleWarehouses = permissions.data ? (allowedWarehouseIds.length ? (warehouses.data ?? []).filter(item => allowedWarehouseIds.includes(item.id)) : warehouses.data ?? []) : [];
  const inventory = trpc.items.list.useQuery(undefined, { ...inventoryQueryOptions, enabled: projectDataEnabled });
  const visibleInventory = allowedWarehouseIds.length ? (inventory.data ?? []).filter(item => item.warehouseId == null || allowedWarehouseIds.includes(item.warehouseId)) : inventory.data ?? [];
  const warehouseLowStock = trpc.items.warehouseLowStock.useQuery(undefined, { ...inventoryQueryOptions, enabled: projectDataEnabled });
  const warehouseBalanceSummary = trpc.items.warehouseBalanceSummaries.useQuery(undefined, { ...inventoryQueryOptions, enabled: projectDataEnabled });
  const totalItems = Number(summary.data?.stats.totalItems ?? 0);
  const lowStockCount = Number(summary.data?.stats.lowStockCount ?? 0);
  const healthPercent = totalItems ? Math.max(0, Math.round(((totalItems - lowStockCount) / totalItems) * 100)) : 0;
  const [movementRange, setMovementRange] = useState<7 | 30 | 90>(30);
  const [timelineWarehouseId, setTimelineWarehouseId] = useState<number | "all">("all");
  const [warehousePdfPreviewOpen, setWarehousePdfPreviewOpen] = useState(false);
  const [warehousePdfBuilding, setWarehousePdfBuilding] = useState(false);
  const [warehousePdfUrl, setWarehousePdfUrl] = useState<string | null>(null);
  const [warehousePdfColumns, setWarehousePdfColumns] = useState<WarehousePdfColumnKey[]>(warehousePdfColumnOptions.map(column => column.key));
  const [warehouseCardsExpanded, setWarehouseCardsExpanded] = useState(false);
  const [workCenterView, setWorkCenterView] = useState<"summary" | "movement" | "stagnant" | "operations">("summary");
  useEffect(() => {
    const params = new URLSearchParams(location.split("?")[1] ?? "");
    if (params.get("focus") !== "daily-work-center") return;
    setWorkCenterView("summary");
    window.requestAnimationFrame(() => document.getElementById("daily-work-center")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }, [location]);
  const [itemCardLookupOpen, setItemCardLookupOpen] = useState(false);
  const [itemCardSearch, setItemCardSearch] = useState("");
  const [selectedItemCardId, setSelectedItemCardId] = useState<number>();
  const [itemCardOpen, setItemCardOpen] = useState(false);
  const itemCardResults = trpc.items.list.useQuery(
    { search: itemCardSearch.trim() || undefined, warehouseId: timelineWarehouseId === "all" ? undefined : timelineWarehouseId },
    { ...inventoryQueryOptions, enabled: projectDataEnabled && itemCardLookupOpen && Boolean(itemCardSearch.trim()) },
  );
  const analytics = summary.data?.analytics;
  const timelineAnalyticsInput = useMemo(() => ({ warehouseId: timelineWarehouseId === "all" ? null : timelineWarehouseId }), [timelineWarehouseId]);
  const timelineAnalytics = trpc.dashboard.movementAnalytics.useQuery(timelineAnalyticsInput, { ...dashboardQueryOptions, enabled: projectDataEnabled });
  const timelineWarehouseStockInput = useMemo(() => ({ warehouseId: timelineWarehouseId === "all" ? 1 : timelineWarehouseId }), [timelineWarehouseId]);
  const timelineWarehouseStocks = trpc.items.warehouseStocks.useQuery(timelineWarehouseStockInput, { ...inventoryQueryOptions, enabled: projectDataEnabled && timelineWarehouseId !== "all" });
  const smartWatchInput = useMemo(() => ({ severity: "watch" as const, page: 1, pageSize: 3 }), []);
  const smartWatch = trpc.alerts.smartForecast.useQuery(smartWatchInput, { ...dashboardQueryOptions, enabled: projectDataEnabled });
  const selectedTimelineWarehouse = timelineWarehouseId === "all" ? null : visibleWarehouses.find(warehouse => warehouse.id === timelineWarehouseId) ?? null;
  const timelineLabel = selectedTimelineWarehouse?.name ?? "كل المخازن";
  const timelineWarehousePdfReport = useMemo<CompanyInventoryAuditPdfData | null>(() => {
    if (!selectedTimelineWarehouse || !timelineWarehouseStocks.data) return null;
    const rows = timelineWarehouseStocks.data.map(item => {
      const currentStock = Number(item.currentStock ?? 0);
      return {
        id: item.id,
        code: item.code,
        name: item.name,
        unit: item.unit ?? null,
        totalCurrentStock: currentStock,
        warehouseBalances: [{ warehouseId: selectedTimelineWarehouse.id, slot: selectedTimelineWarehouse.slot, name: selectedTimelineWarehouse.name, currentStock }],
      };
    });
    return {
      warehouses: [selectedTimelineWarehouse],
      rows,
      summary: { totalItems: rows.length, totalCompanyBalance: rows.reduce((total, row) => total + row.totalCurrentStock, 0) },
    };
  }, [selectedTimelineWarehouse, timelineWarehouseStocks.data]);
  useEffect(() => {
    let active = true;
    if (!warehousePdfPreviewOpen || !timelineWarehousePdfReport) {
      setWarehousePdfBuilding(false);
      setWarehousePdfUrl(current => { if (current) URL.revokeObjectURL(current); return null; });
      return;
    }
    setWarehousePdfBuilding(true);
    setWarehousePdfUrl(current => { if (current) URL.revokeObjectURL(current); return null; });
    void buildCompanyInventoryAuditPdf(timelineWarehousePdfReport, { columns: warehousePdfColumns }).then(doc => {
      if (!active) return;
      setWarehousePdfUrl(URL.createObjectURL(doc.output("blob")));
      setWarehousePdfBuilding(false);
    }).catch(error => {
      if (!active) return;
      setWarehousePdfBuilding(false);
      toast.error(error instanceof Error ? error.message : "تعذر إنشاء تقرير جرد المخزن");
    });
    return () => { active = false; };
  }, [timelineWarehousePdfReport, warehousePdfColumns, warehousePdfPreviewOpen]);
  const toggleWarehousePdfColumn = (column: WarehousePdfColumnKey) => setWarehousePdfColumns(current => current.includes(column) ? current.filter(item => item !== column) : [...current, column]);
  const warehousePdfFileName = selectedTimelineWarehouse ? `جرد-${selectedTimelineWarehouse.name.trim().replace(/[\\/:*?"<>|]/g, "-") || "المخزن"}.pdf` : "جرد-المخزن.pdf";
  const downloadWarehousePdf = () => { if (!warehousePdfUrl) return; const link = document.createElement("a"); link.href = warehousePdfUrl; link.download = warehousePdfFileName; link.click(); };
  const printWarehousePdf = () => { if (!warehousePdfUrl) return; const printWindow = window.open(warehousePdfUrl, "_blank", "noopener,noreferrer"); if (printWindow) window.setTimeout(() => printWindow.print(), 700); else toast.error("تعذر فتح نافذة الطباعة؛ اسمح بالنوافذ المنبثقة ثم حاول مرة أخرى"); };
  const openWarehousePdf = () => { if (!warehousePdfUrl) return; window.open(warehousePdfUrl, "_blank", "noopener,noreferrer"); };
  const shareWarehousePdf = async () => {
    if (!warehousePdfUrl) return;
    try {
      const blob = await fetch(warehousePdfUrl).then(response => response.blob());
      const file = new File([blob], warehousePdfFileName, { type: "application/pdf" });
      if (navigator.share && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
        await navigator.share({ title: `تقرير جرد ${selectedTimelineWarehouse?.name ?? "المخزن"}`, text: "تقرير جرد المخزن", files: [file] });
      } else {
        downloadWarehousePdf();
        toast.info("المشاركة غير متاحة على هذا الجهاز، تم تنزيل ملف PDF بدلًا منها");
      }
    } catch (error) {
      if ((error as Error)?.name !== "AbortError") toast.error("تعذرت مشاركة تقرير المخزن");
    }
  };
  const movementSeries = useMemo(
    () => (timelineAnalytics.data?.series ?? analytics?.series ?? []).slice(-movementRange),
    [analytics?.series, movementRange, timelineAnalytics.data?.series],
  );
  const movementTotals = useMemo(() => getMovementSeriesTotals(movementSeries), [movementSeries]); const [chartMode, setChartMode] = useState<"bar" | "area">("bar"); const [visibleSeries, setVisibleSeries] = useState({ additions: true, disbursements: true, transfers: true }); const toggleSeries = (key: "additions" | "disbursements" | "transfers") => { setVisibleSeries(current => { const next = { ...current, [key]: !current[key] }; if (!next.additions && !next.disbursements && !next.transfers) return current; return next; }); }; const formatMovementValue = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 }); const movementNet = movementTotals.additions - movementTotals.disbursements; const disbursementRatio = movementTotals.additions > 0 ? (movementTotals.disbursements / movementTotals.additions) * 100 : 0; const avgDailyDisbursement = movementSeries.length > 0 ? movementTotals.disbursements / movementSeries.length : 0; const peakActivityDay = useMemo(() => { if (!movementSeries.length) return null; return movementSeries.reduce((best, row) => { const score = Number(row.additions ?? 0) + Number(row.disbursements ?? 0) + Number(row.transfers ?? 0); const bestScore = Number(best.additions ?? 0) + Number(best.disbursements ?? 0) + Number(best.transfers ?? 0); return score > bestScore ? row : best; }, movementSeries[0]); }, [movementSeries]);
  const warehouseBalances = useMemo(() => {
    const summaries = warehouseBalanceSummary.data ?? summarizeWarehouseBalances(visibleWarehouses, visibleInventory);
    const itemCounts = new Map<number, number>();
    for (const item of inventory.data ?? []) {
      if (item.warehouseId != null) itemCounts.set(item.warehouseId, (itemCounts.get(item.warehouseId) ?? 0) + 1);
    }
    return summaries.map(warehouse => ({ ...warehouse, itemCount: itemCounts.get(warehouse.id) ?? 0 }));
  }, [visibleInventory, warehouseBalanceSummary.data, visibleWarehouses]);
  const latestItemsByWarehouse = useMemo(() => {
    const latest = new Map<number, CurrentBalanceItem>();
    for (const item of visibleInventory) {
      if (item.warehouseId == null) continue;
      const current = latest.get(item.warehouseId);
      if (!current || isLaterItemCode(item, current)) latest.set(item.warehouseId, item);
    }
    return warehouseBalances
      .map(warehouse => ({ warehouse, item: latest.get(warehouse.id) }))
      .filter((entry): entry is { warehouse: (typeof warehouseBalances)[number]; item: CurrentBalanceItem } => Boolean(entry.item));
  }, [visibleInventory, warehouseBalances]);
  const lowStockByWarehouse = useMemo(() => new Map((warehouseLowStock.data ?? []).map(entry => [entry.warehouseId, entry.lowItems])), [warehouseLowStock.data]);
  const dailyStagnantItems = useMemo(() => (smartWatch.data?.rows ?? []).filter(row => row.stagnant).slice(0, 5), [smartWatch.data?.rows]);
  const dailyRecentMovements = useMemo(() => [
    ...(summary.data?.recentMovements.additions ?? []).map(row => ({ id: `a${row.id}`, label: "إضافة", itemName: row.itemName, permit: row.eznNum, quantity: Number(row.quantity ?? 0), tone: "text-[#0d806c]" })),
    ...(summary.data?.recentMovements.disbursements ?? []).map(row => ({ id: `d${row.id}`, label: "صرف", itemName: row.itemName, permit: row.eznNum, quantity: -Number(row.quantity ?? 0), tone: "text-[#bd5147]" })),
    ...(summary.data?.recentMovements.transfers ?? []).map(row => ({ id: `t${row.id}`, label: "تحويل", itemName: row.itemName, permit: row.eznNum, quantity: Number(row.quantity ?? 0), tone: "text-[#a96821]" })),
  ].sort((left, right) => right.id.localeCompare(left.id)).slice(0, 5), [summary.data?.recentMovements]);
  const cardDefinitions = useMemo(() => [
    { key: "items", label: "إجمالي الأصناف", value: formatNumber(summary.data?.stats.totalItems), detail: "صنف مسجل · اضغط لفتح المخزون", icon: Boxes, tone: "teal" as const, onClick: () => setLocation("/items") },
    { key: "attention", label: "أصناف تحتاج متابعة", value: formatNumber(summary.data?.stats.lowStockCount), detail: `تحت ${summary.data?.thresholdPercentage ?? 20}% · اضغط للتفاصيل`, icon: AlertTriangle, tone: "rose" as const, onClick: () => setLocation("/alerts") },
    { key: "health", label: "استقرار المخزون", value: `${healthPercent}%`, detail: lowStockCount ? "يتطلب متابعة · اضغط للمخازن" : "مستقر · اضغط للمخازن", icon: Warehouse, tone: "blue" as const, onClick: () => setLocation("/warehouses") },
    { key: "audit", label: "الجرد الشامل", value: "عرض الجرد", detail: "أرصدة الأصناف حسب المخزن · اضغط للفتح", icon: ClipboardList, tone: "gold" as const, onClick: () => setLocation("/inventory-audit") },
  ], [healthPercent, lowStockCount, setLocation, summary.data]);

  return (
    <DashboardLayout>
      <div className="home-dashboard mx-auto max-w-[1500px] space-y-5 lg:space-y-6">
        {isReadOnly && <section className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-amber-900 shadow-sm"><p className="text-sm font-black">لوحة متابعة للقراءة فقط</p><p className="mt-1 text-xs leading-6">هذا الحساب مخصص لمشاهدة الأرصدة والتقارير والتنبيهات. لا يمكنه إضافة أو تعديل أو حذف بيانات المخزون.</p></section>}
        <section className="home-hero relative overflow-hidden rounded-[1.6rem] bg-[#0d4f62] px-4 py-4 text-white shadow-[0_20px_50px_rgba(13,79,98,0.2)] md:px-7 md:py-7">
          <div className="absolute -left-16 -top-20 h-64 w-64 rounded-full border-[28px] border-white/5" />
          <div className="absolute -bottom-28 right-24 h-72 w-72 rounded-full border-[36px] border-[#d08a3b]/10" />
          <div className="relative z-10 flex flex-col justify-between gap-3 md:gap-5 md:flex-row md:items-end">
            <div>
              <HomeHeroDateTime />
              <div className="flex flex-wrap items-center gap-2"><p className="text-xs font-black uppercase tracking-[0.28em] text-[#f5c27b]">SMART INVENTORY</p>{activeProject ? <span className="rounded-full border border-white/20 bg-white/10 px-2.5 py-1 text-[10px] font-black text-white/90">المشروع النشط: {projectLabel(activeProject)}</span> : activeProjectState.projectsAvailable ? <span className="rounded-full border border-amber-200/40 bg-amber-100/15 px-2.5 py-1 text-[10px] font-black text-amber-100">جارٍ تحديد المشروع...</span> : null}</div>
              <h2 className="mt-2 text-2xl font-black tracking-tight md:text-3xl">لوحة تشغيل المخزون</h2>
              <p className="mt-2 max-w-xl text-sm leading-6 text-white/70">ملخص اليوم، حركة المخازن، والتنبيهات المهمة في مكان واحد.</p>
            </div>
            <div className="flex flex-col items-start gap-3 md:items-end">
              <button type="button" onClick={() => setAbsenceDetailsOpen(true)} className="w-full max-w-sm rounded-2xl border border-white/15 bg-white/10 px-4 py-3 text-right shadow-inner backdrop-blur-sm transition hover:bg-white/15 focus:outline-none focus:ring-2 focus:ring-[#f5c27b]/70" dir="rtl" aria-label="فتح تفاصيل أيام الغياب"><div className="flex items-center gap-2"><span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#f5c27b]/20 text-[#f5c27b]"><CalendarCheck className="h-4 w-4" /></span><p className="text-xs font-black text-white">ملخص الغياب</p><span className="mr-auto rounded-full bg-[#f5c27b] px-3 py-1 text-sm font-black text-[#102a43]">{absenceDays} {absenceDays === 1 ? "يوم" : "أيام"}</span></div><p className="mt-2 text-[11px] text-white/60">اضغط لعرض تفاصيل التواريخ المسجلة</p></button>
              <Dialog open={absenceDetailsOpen} onOpenChange={setAbsenceDetailsOpen}><DialogContent className="smart-dialog-surface max-h-[85vh] max-w-lg overflow-y-auto" dir="rtl"><DialogHeader className="smart-dialog-header -mx-6 -mt-6 mb-5 px-6 py-5"><DialogTitle className="text-xl font-black text-[#102a43]">تفاصيل أيام الغياب</DialogTitle><DialogDescription>الفترات المسجلة لحسابك وإجماليها {absenceDays} يوم.</DialogDescription></DialogHeader><div className="space-y-3">{(absences.data ?? []).length ? [...(absences.data ?? [])].sort((a, b) => String(b.startDate).localeCompare(String(a.startDate))).map(row => <div key={row.id} className="rounded-2xl border border-[#dcebee] bg-[#f7fbfc] p-4"><div className="flex items-center justify-between gap-3"><span className="text-sm font-black text-[#102a43]">{formatAbsenceDate(row.startDate)}</span><span className="rounded-full bg-[#e8f7f6] px-3 py-1 text-xs font-black text-[#0d7180]">{row.days} {row.days === 1 ? "يوم" : "أيام"}</span></div><p className="mt-2 text-xs text-slate-500">حتى {formatAbsenceDate(getAbsenceEndDate(row.startDate, Number(row.days)))}</p></div>) : <div className="rounded-2xl bg-slate-50 p-6 text-center text-sm text-slate-500">لا توجد فترات غياب مسجلة حتى الآن.</div>}</div></DialogContent></Dialog>
              <div className="flex flex-wrap gap-2">
                <Dialog open={itemCardLookupOpen} onOpenChange={setItemCardLookupOpen}>
                  <Button type="button" variant="outline" onClick={() => setItemCardLookupOpen(true)} className="h-10 rounded-xl border-[#f5c27b]/55 bg-[#f5c27b]/15 px-3.5 text-sm font-bold text-white hover:bg-[#f5c27b]/25 hover:text-white" title="فتح كارت صنف">
                    <FileText className="ml-1.5 h-4 w-4" />كارت صنف
                  </Button>
                  <DialogContent className="w-[calc(100vw-2rem)] max-w-xl rounded-[1.5rem]" dir="rtl">
                    <DialogHeader>
                      <DialogTitle className="flex items-center gap-2 text-xl font-black text-[#102a43]"><FileText className="h-5 w-5 text-[#0d7180]" />فتح كارت صنف</DialogTitle>
                      <DialogDescription>ابحث باسم الصنف أو الكود، ثم اختر الصنف لعرض الكارت التفصيلي والحركات والرصيد.</DialogDescription>
                    </DialogHeader>
                    <div className="relative">
                      <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <Input autoFocus value={itemCardSearch} onChange={event => setItemCardSearch(event.target.value)} placeholder="اكتب اسم الصنف أو الكود..." className="h-11 rounded-xl border-[#b9d4d9] pr-10" />
                    </div>
                    <div className="max-h-80 space-y-2 overflow-y-auto">
                      {!itemCardSearch.trim() ? <p className="rounded-xl bg-[#f7fbfc] p-5 text-center text-sm text-slate-500">ابدأ بكتابة اسم الصنف أو الكود.</p> : itemCardResults.isLoading ? <p className="p-5 text-center text-sm text-slate-500">جارٍ البحث...</p> : itemCardResults.error ? <p className="rounded-xl bg-red-50 p-5 text-center text-sm text-red-600">تعذر البحث عن الصنف.</p> : (itemCardResults.data ?? []).length ? (itemCardResults.data ?? []).slice(0, 20).map(item => <button key={item.id} type="button" onClick={() => { setSelectedItemCardId(item.id); setItemCardLookupOpen(false); setItemCardOpen(true); }} className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#e5eef1] bg-white p-3 text-right transition hover:border-[#0d7180] hover:bg-[#f7fbfc]"><span className="min-w-0"><span className="block truncate font-black text-[#102a43]">{item.name}</span><span className="mt-1 block font-mono text-xs text-slate-400">{item.code}</span></span><span className="shrink-0 rounded-lg bg-[#e8f7f6] px-2 py-1 text-xs font-black text-[#0d7180]">الرصيد {formatNumber(item.currentStock)}</span></button>) : <p className="rounded-xl bg-[#f7fbfc] p-5 text-center text-sm text-slate-500">لا يوجد صنف بهذا الاسم أو الكود.</p>}
                    </div>
                  </DialogContent>
                </Dialog>
              </div>
              {!isReadOnly && <div className="home-quick-actions flex flex-wrap gap-2 lg:gap-2.5">
                <Button onClick={() => setLocation("/additions")} className="home-quick-action home-quick-addition h-11 gap-2 rounded-xl bg-white px-3 text-sm font-bold text-[#0d4f62] shadow-sm transition hover:-translate-y-0.5 hover:bg-[#f5f7f8] active:translate-y-0 sm:px-3.5 lg:h-12 lg:px-4 lg:text-[15px]"><span className="home-quick-action-icon home-quick-addition-icon flex h-7 w-7 shrink-0 items-center justify-center rounded-lg shadow-inner lg:h-8 lg:w-8"><ArrowDownToLine className="h-4 w-4 lg:h-5 lg:w-5" strokeWidth={2.4} /></span>إضافة وارد</Button>
                <Button onClick={() => setLocation("/disbursements")} variant="outline" className="home-quick-action home-quick-disbursement h-11 gap-2 rounded-xl border-white/25 bg-white/10 px-3 text-sm font-bold text-white shadow-sm backdrop-blur-sm transition hover:-translate-y-0.5 hover:bg-white/20 hover:text-white active:translate-y-0 sm:px-3.5 lg:h-12 lg:px-4 lg:text-[15px]"><span className="home-quick-action-icon home-quick-disbursement-icon flex h-7 w-7 shrink-0 items-center justify-center rounded-lg shadow-inner lg:h-8 lg:w-8"><ArrowUpFromLine className="h-4 w-4 lg:h-5 lg:w-5" strokeWidth={2.4} /></span>إذن صرف</Button>
                <Button onClick={() => setLocation("/items?create=1")} variant="outline" className="home-quick-action home-quick-new-item h-11 gap-2 rounded-xl border-[#f5c27b]/55 bg-[#f5c27b]/15 px-3 text-sm font-bold text-white shadow-sm backdrop-blur-sm transition hover:-translate-y-0.5 hover:bg-[#f5c27b]/25 hover:text-white active:translate-y-0 sm:px-3.5 lg:h-12 lg:px-4 lg:text-[15px]"><span className="home-quick-action-icon home-quick-new-item-icon flex h-7 w-7 shrink-0 items-center justify-center rounded-lg shadow-inner lg:h-8 lg:w-8"><PackagePlus className="h-4 w-4 lg:h-5 lg:w-5" strokeWidth={2.4} /></span>إضافة صنف جديد</Button>
                <QuickCalculator />
                <div className="flex items-center gap-2 rounded-xl border border-violet-300/50 bg-violet-500/20 px-2 py-1.5 text-white"><GeminiSearchButton /><span className="hidden text-xs font-black sm:inline">Gemini</span></div>
              </div>}
              <Suspense fallback={null}>
                <ItemCardPreviewDialog itemId={selectedItemCardId} open={itemCardOpen} onOpenChange={setItemCardOpen} />
              </Suspense>
            </div>
          </div>
        </section>

        <details className="home-latest-ticker home-surface group overflow-hidden rounded-2xl border border-[#dce7ee] bg-white shadow-[0_8px_22px_rgba(18,44,84,0.045)]" dir="rtl">
          <summary className="flex cursor-pointer list-none items-center gap-3 border-b border-[#edf2f5] px-4 py-2.5 marker:content-none sm:px-5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#e7f3f1] text-[#0d7180]"><Clock3 className="h-4 w-4" /></span>
            <div className="min-w-0"><h3 className="text-sm font-black text-[#102a43]">آخر صنف في كل مخزن</h3><p className="mt-0.5 text-[11px] text-slate-400">يتحدث تلقائياً مع إضافة أو تعديل الأصناف</p></div>
            <ChevronDown className="mr-auto h-4 w-4 shrink-0 text-[#0d4f62] transition-transform group-open:rotate-180" />
          </summary>
          {latestItemsByWarehouse.length ? <div className="home-latest-ticker__viewport"><div className="home-latest-ticker__track">
            {[...latestItemsByWarehouse, ...latestItemsByWarehouse].map(({ warehouse, item }, index) => <button key={`${warehouse.id}-${item.id ?? index}-${index}`} type="button" onClick={() => setLocation(`/warehouses/${warehouse.slot}`)} className="home-latest-ticker__item text-right" aria-label={`فتح ${warehouse.name}، آخر صنف ${item.name ?? "بدون اسم"}`}>
              <span className="home-latest-ticker__warehouse"><Warehouse className="h-3.5 w-3.5" />{warehouse.name}</span>
              <span className="home-latest-ticker__code">{item.code ?? "—"}</span>
              <span className="home-latest-ticker__name">{item.name ?? "صنف بدون اسم"}</span>
              <span className="home-latest-ticker__stock">الرصيد {formatNumber(Number(item.currentStock ?? 0))}</span>
            </button>)}
          </div></div> : <div className="px-5 py-5 text-center text-sm text-slate-400">لا توجد أصناف مرتبطة بالمخازن حتى الآن.</div>}
        </details>

        <section id="daily-work-center" className="scroll-mt-24 rounded-[1.5rem] border border-[#b9d4d9] bg-gradient-to-br from-[#f7fbfc] via-white to-[#eef8f7] p-4 shadow-[0_12px_36px_rgba(18,44,84,0.055)]" dir="rtl" aria-label="مركز العمل اليومي">
          <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-base font-black text-[#102a43]">مركز العمل اليومي</h3><p className="mt-0.5 text-[11px] text-slate-500">ملخص سريع؛ اختر القسم لعرض تفاصيله.</p></div><span className={`rounded-full px-3 py-1.5 text-xs font-black ${lowStockCount ? "bg-[#fff0ed] text-[#bd5147]" : "bg-[#e7f3f1] text-[#0d806c]"}`}>{lowStockCount ? `${formatNumber(lowStockCount)} أصناف تحتاج متابعة` : "المخزون مستقر حالياً"}</span></div>
          <div className="mt-3 flex gap-1 overflow-x-auto rounded-xl bg-[#f5f8f9] p-1" role="group" aria-label="أقسام مركز العمل اليومي">{([{ id: "summary", label: "نظرة سريعة" }, { id: "movement", label: "الحركة" }, { id: "stagnant", label: "الراكد" }, { id: "operations", label: "المتابعة" }] as const).map(tab => <button key={tab.id} type="button" aria-pressed={workCenterView === tab.id} onClick={() => setWorkCenterView(tab.id)} className={`shrink-0 rounded-lg px-3 py-2 text-[11px] font-black transition-all duration-200 sm:flex-1 ${workCenterView === tab.id ? "bg-white text-[#0d4f62] shadow-sm ring-1 ring-[#dce7ee]" : "text-slate-500 hover:bg-white/70 hover:text-[#0d4f62]"}`}>{tab.label}</button>)}</div>
          <AnimatePresence mode="wait" initial={false}><motion.div key={workCenterView} initial={{ opacity: 0, y: 7 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.18 }} className="mt-3 min-h-[66px] rounded-xl border border-[#e3ecef] bg-white/80 p-3">
            {workCenterView === "summary" ? <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs font-semibold text-slate-600">{lowStockCount ? "راجع الأصناف التي وصلت إلى حد الطلب قبل إصدار إذن صرف جديد." : "لا توجد تنبيهات حد طلب حالياً."}</p><Button type="button" size="sm" variant="outline" onClick={() => setLocation("/alerts")} className="h-8 rounded-lg border-[#b9d4d9] px-3 text-[11px] font-black text-[#0d4f62]">فتح التنبيهات</Button></div> : null}
            {workCenterView === "movement" ? <div><div className="mb-1 flex items-center justify-between gap-2"><h4 className="text-xs font-black text-[#102a43]">آخر الحركات</h4><button type="button" onClick={() => setLocation("/reports")} className="text-[11px] font-black text-[#0d7180]">التقارير</button></div>{dailyRecentMovements.length ? <div className="divide-y divide-[#eef3f5]">{dailyRecentMovements.map(row => <div key={row.id} className="flex items-center justify-between gap-3 py-2 text-xs"><span className="min-w-0 truncate font-bold text-[#102a43]">{row.itemName} <span className="font-normal text-slate-400">· {row.label} · {row.permit}</span></span><strong className={`shrink-0 ${row.tone}`}>{row.quantity > 0 ? "+" : ""}{formatNumber(row.quantity)}</strong></div>)}</div> : <p className="text-xs text-slate-400">لا توجد حركات حديثة.</p>}</div> : null}
            {workCenterView === "stagnant" ? <div><div className="mb-1 flex items-center justify-between gap-2"><h4 className="text-xs font-black text-[#102a43]">أصناف لم تتحرك منذ فترة</h4><button type="button" onClick={() => setLocation("/alerts")} className="text-[11px] font-black text-[#0d7180]">التنبيهات</button></div>{dailyStagnantItems.length ? <div className="divide-y divide-[#eef3f5]">{dailyStagnantItems.map(row => <div key={row.code} className="flex items-center justify-between gap-3 py-2 text-xs"><span className="min-w-0 truncate font-bold text-[#102a43]">{row.name} <span className="font-mono font-normal text-slate-400">· {row.code}</span></span><span className="shrink-0 rounded-full bg-[#fff4df] px-2 py-1 text-[10px] font-black text-[#a96821]">راكد</span></div>)}</div> : <p className="text-xs text-slate-400">لا توجد أصناف راكدة ضمن النتائج الحالية.</p>}</div> : null}
            {workCenterView === "operations" ? <div className="grid gap-2 text-xs sm:grid-cols-3"><div className="flex items-center justify-between gap-2 rounded-lg bg-[#f8fbfc] px-3 py-2"><span className="font-bold text-slate-600">الاعتمادات</span><span className="font-black text-slate-400">غير مفعّلة</span></div><button type="button" onClick={() => setLocation("/inventory-audit")} className="flex items-center justify-between gap-2 rounded-lg bg-[#f8fbfc] px-3 py-2 text-right"><span className="font-bold text-slate-600">تقرير الجرد</span><span className="font-black text-[#0d7180]">فتح</span></button><div className="flex items-center justify-between gap-2 rounded-lg bg-[#f8fbfc] px-3 py-2"><span className="font-bold text-slate-600">المزامنة الفاشلة</span><span className="font-black text-[#0d806c]">0</span></div></div> : null}
          </motion.div></AnimatePresence>
        </section>
        {summary.isLoading && !summary.data ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">{Array.from({ length: 5 }).map((_, index) => <Skeleton key={index} className="home-skeleton-card h-28 rounded-2xl bg-white" />)}</div>
        ) : summary.error && !summary.data ? (
          <Card className="border-red-100 bg-red-50"><CardContent className="flex items-center gap-3 p-5 text-sm font-bold text-red-700"><AlertTriangle className="h-5 w-5" />تعذر تحميل ملخص المخزون حالياً. اتصل بالإنترنت مرة واحدة لحفظ بيانات لوحة التحكم محلياً.</CardContent></Card>
        ) : (
          <>
            <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
              {cardDefinitions.map(({ key, ...card }) => <StatCard key={key} {...card} />)}
            </section>
            <MorningSitePulseCard
              projectId={activeProject?.id ?? null}
              projectName={activeProject?.name}
              lowStockCount={Number(summary.data?.stats.lowStockCount ?? 0)}
              lowStockItems={(summary.data?.lowStock ?? []).slice(0, 5).map(item => ({
                name: item.name,
                code: item.code,
                currentStock: item.currentStock,
                unit: item.unit,
              }))}
            />

            <section className="home-surface overflow-hidden rounded-2xl border border-[#dce7ee] bg-white shadow-[0_10px_30px_rgba(18,44,84,0.055)]">
              <div className="p-4 sm:p-5">
                <div className="flex flex-col justify-between gap-4 md:flex-row md:items-start">
                    <div>
                      <div className="flex items-center gap-2"><span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#e7f3f1] text-[#0d806c]"><ArrowLeftRight className="h-4 w-4" /></span><h3 className="text-base font-black text-[#102a43] sm:text-lg">حركة المخزون عبر الزمن</h3></div>
                  <p className="mt-1.5 text-xs leading-5 text-slate-400 sm:text-sm">قارن الوارد والمنصرف والتحويلات للمشروع النشط، واضغط على أي مؤشر بالأسفل لإخفائه أو إظهاره.</p>   </div>
                  <div className="flex flex-col items-stretch gap-2 sm:items-end">
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <label className="flex items-center gap-2 text-xs font-bold text-slate-600"><Warehouse className="h-4 w-4 text-[#0d806c]" /><span>المخزن</span><select value={timelineWarehouseId} onChange={event => setTimelineWarehouseId(event.target.value === "all" ? "all" : Number(event.target.value))} className="home-timeline-select h-9 rounded-lg border border-[#b9d4d9] bg-white px-2 text-xs font-black text-[#102a43] outline-none"><option value="all">كل المخازن</option>{warehouses.data?.map(warehouse => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}</select></label>
                      <Button type="button" size="sm" variant="outline" onClick={() => setWarehousePdfPreviewOpen(true)} disabled={!selectedTimelineWarehouse || timelineWarehouseStocks.isLoading || timelineWarehouseStocks.isFetching || !timelineWarehousePdfReport || warehousePdfBuilding} className="h-9 rounded-lg border-[#0d7180] bg-white px-3 text-xs font-black text-[#0d4f62] hover:bg-[#e8f7f6]" title={selectedTimelineWarehouse ? `معاينة جرد ${selectedTimelineWarehouse.name}` : "اختر مخزنًا أولاً"}>
                        {warehousePdfBuilding ? <RefreshCcw className="ml-1.5 h-3.5 w-3.5 animate-spin" /> : <FileText className="ml-1.5 h-3.5 w-3.5" />}
                        {warehousePdfBuilding ? "جارٍ تجهيز PDF..." : "مشاهدة PDF قبل الطباعة"}
                      </Button>
                    </div>
                  <div className="flex flex-wrap items-center justify-end gap-2">   <div className="home-timeline-range flex rounded-xl bg-[#f5f8f9] p-1" dir="rtl">
                      {[7, 30, 90].map(days => (
                        <button
                          key={days}
                          type="button"
                          onClick={() => setMovementRange(days as 7 | 30 | 90)}
                          className={`rounded-lg px-3 py-1.5 text-xs font-black transition-colors ${movementRange === days ? "bg-[#0d4f62] text-white shadow-sm" : "text-slate-400 hover:text-[#0d4f62]"}`}
                        >
                          {days} يوم
                        </button>
                      ))}
                    </div> <div className="flex rounded-xl bg-[#f5f8f9] p-1 dark:bg-[#1f3945]" dir="rtl" role="group" aria-label="نوع الرسم البياني">{([{ id: "bar", label: "أعمدة" }, { id: "area", label: "منحنى" }] as const).map(option => <button key={option.id} type="button" onClick={() => setChartMode(option.id)} className={`rounded-lg px-2.5 py-1.5 text-xs font-black transition-colors ${chartMode === option.id ? "bg-white text-[#0d4f62] shadow-sm dark:bg-[#0d4f62] dark:text-white" : "text-slate-400 hover:text-[#0d4f62] dark:text-slate-300"}`}>{option.label}</button>)}</div></div>
                  </div>
                </div>
       <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4"><div className="home-timeline-metric home-timeline-metric--incoming rounded-xl border border-[#d6ece7] bg-[#f4fbf9] p-3 text-center dark:border-[#245952] dark:bg-[#13322f]"><span className="block text-[11px] font-bold text-[#0d806c] dark:text-[#7ee0ce]">إجمالي الوارد</span><strong className="mt-1 block text-base font-black text-[#0a5f51] dark:text-white">{formatMovementValue(movementTotals.additions)}</strong></div><div className="home-timeline-metric home-timeline-metric--outgoing rounded-xl border border-[#f5d5d1] bg-[#fff7f6] p-3 text-center dark:border-[#633633] dark:bg-[#321c1b]"><span className="block text-[11px] font-bold text-[#bd5147] dark:text-[#f29b92]">إجمالي المنصرف</span><strong className="mt-1 block text-base font-black text-[#9c3f36] dark:text-white">{formatMovementValue(movementTotals.disbursements)}</strong></div><div className={`rounded-xl border p-3 text-center ${movementNet >= 0 ? "border-[#d6ece7] bg-[#f4fbf9] dark:border-[#245952] dark:bg-[#13322f]" : "border-[#f5d5d1] bg-[#fff7f6] dark:border-[#633633] dark:bg-[#321c1b]"}`}><span className={`block text-[11px] font-bold ${movementNet >= 0 ? "text-[#0d806c] dark:text-[#7ee0ce]" : "text-[#bd5147] dark:text-[#f29b92]"}`}>الصافي (وارد − صرف)</span><strong className={`mt-1 block text-base font-black ${movementNet >= 0 ? "text-[#0d806c] dark:text-[#7ee0ce]" : "text-[#bd5147] dark:text-[#f29b92]"}`} dir="ltr">{movementNet >= 0 ? "+" : ""}{formatMovementValue(movementNet)}</strong></div><div className="home-timeline-metric home-timeline-metric--transfer rounded-xl border border-[#f1dfc5] bg-[#fffaf2] p-3 text-center dark:border-[#6b502a] dark:bg-[#332717]"><span className="block text-[11px] font-bold text-[#a96821] dark:text-[#f0be7d]">التحويلات</span><strong className="mt-1 block text-base font-black text-[#8f5719] dark:text-white">{formatMovementValue(movementTotals.transfers)}</strong></div></div><div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] font-bold text-slate-600 dark:text-slate-200" dir="rtl"><span className="rounded-lg border border-[#e3ecef] bg-[#f8fbfc] px-2.5 py-1.5 dark:border-[#315f68] dark:bg-[#1d343f]">نسبة الصرف للوارد: <strong className="text-[#0d4f62] dark:text-[#8ed3d1]">{disbursementRatio.toLocaleString("en-US", { maximumFractionDigits: 1 })}%</strong></span><span className="rounded-lg border border-[#e3ecef] bg-[#f8fbfc] px-2.5 py-1.5 dark:border-[#315f68] dark:bg-[#1d343f]">متوسط الصرف اليومي: <strong className="text-[#bd5147] dark:text-[#f29b92]">{formatMovementValue(avgDailyDisbursement)}</strong></span><span className="rounded-lg border border-[#e3ecef] bg-[#f8fbfc] px-2.5 py-1.5 dark:border-[#315f68] dark:bg-[#1d343f]">أعلى يوم نشاط: <strong className="text-[#0d806c] dark:text-[#7ee0ce]">{peakActivityDay ? formatChartDate(String(peakActivityDay.date)) : "—"}</strong></span></div>          {timelineAnalytics.isLoading && timelineWarehouseId !== "all" ? <div className="mt-4 flex h-[240px] items-center justify-center text-sm font-bold text-slate-400">جارٍ تحميل حركة {timelineLabel}...</div> : movementSeries.length ? (
                  <ChartContainer config={movementChartConfig} className="mt-4 h-[240px] min-h-[240px] w-full aspect-auto sm:h-[280px] sm:min-h-[280px]">
       {(() => { const tooltipContent = ({ active, payload, label }: { active?: boolean; payload?: Array<{ dataKey?: string; value?: number }>; label?: string }) => { if (!active || !payload?.length) return null; const row = payload.reduce((acc, entry) => { const key = String(entry.dataKey ?? ""); acc[key] = Number(entry.value ?? 0); return acc; }, {} as Record<string, number>); const additions = row.additions ?? 0; const disbursements = row.disbursements ?? 0; const transfers = row.transfers ?? 0; const net = additions - disbursements; return (<div dir="rtl" className="min-w-[190px] rounded-xl border border-[#dce7ee] bg-white/95 p-3 text-right text-xs shadow-lg backdrop-blur dark:border-[#315f68] dark:bg-[#172b35]/95 dark:text-[#f1fbfc]"><p className="mb-2 border-b border-[#edf2f5] pb-1.5 font-black text-[#102a43] dark:border-[#315f68] dark:text-[#f1fbfc]">{formatChartDate(String(label ?? ""))}</p><div className="space-y-1"><div className="flex items-center justify-between gap-4"><span className="text-[#0d806c] dark:text-[#7ee0ce]">الوارد</span><strong className="font-black">{formatMovementValue(additions)}</strong></div><div className="flex items-center justify-between gap-4"><span className="text-[#bd5147] dark:text-[#f29b92]">المنصرف</span><strong className="font-black">{formatMovementValue(disbursements)}</strong></div><div className="flex items-center justify-between gap-4"><span className="text-[#a96821] dark:text-[#f0be7d]">التحويلات</span><strong className="font-black">{formatMovementValue(transfers)}</strong></div><div className="my-1.5 border-t border-[#edf2f5] dark:border-[#315f68]" /><div className="flex items-center justify-between gap-4"><span className="font-bold text-[#102a43] dark:text-[#f1fbfc]">الصافي</span><strong dir="ltr" className={`font-black ${net >= 0 ? "text-[#0d806c] dark:text-[#7ee0ce]" : "text-[#bd5147] dark:text-[#f29b92]"}`}>{net >= 0 ? "+" : ""}{formatMovementValue(net)}</strong></div></div></div>); }; return chartMode === "bar" ? (<BarChart accessibilityLayer data={movementSeries} margin={{ top: 10, right: 8, left: -18, bottom: 0 }}><CartesianGrid vertical={false} stroke="#edf2f5" /><XAxis dataKey="date" tickLine={false} axisLine={false} tickMargin={8} tickFormatter={formatChartDate} minTickGap={28} /><YAxis domain={[0, "auto"]} tickLine={false} axisLine={false} tickMargin={8} tickFormatter={value => formatMovementValue(Number(value))} width={46} /><ChartTooltip cursor={{ fill: "rgba(13, 79, 98, 0.06)" }} content={tooltipContent as never} />{visibleSeries.additions ? <Bar dataKey="additions" fill="var(--color-additions)" radius={[4, 4, 0, 0]} /> : null}{visibleSeries.disbursements ? <Bar dataKey="disbursements" fill="var(--color-disbursements)" radius={[4, 4, 0, 0]} /> : null}{visibleSeries.transfers ? <Bar dataKey="transfers" fill="var(--color-transfers)" radius={[4, 4, 0, 0]} /> : null}</BarChart>) : (<AreaChart accessibilityLayer data={movementSeries} margin={{ top: 10, right: 8, left: -18, bottom: 0 }}><CartesianGrid vertical={false} stroke="#edf2f5" /><XAxis dataKey="date" tickLine={false} axisLine={false} tickMargin={8} tickFormatter={formatChartDate} minTickGap={28} /><YAxis domain={[0, "auto"]} tickLine={false} axisLine={false} tickMargin={8} tickFormatter={value => formatMovementValue(Number(value))} width={46} /><ChartTooltip cursor={{ stroke: "#b9d4d9", strokeDasharray: "4 4" }} content={tooltipContent as never} />{visibleSeries.additions ? <Area type="monotone" dataKey="additions" stroke="var(--color-additions)" fill="var(--color-additions)" fillOpacity={0.18} strokeWidth={2.5} /> : null}{visibleSeries.disbursements ? <Area type="monotone" dataKey="disbursements" stroke="var(--color-disbursements)" fill="var(--color-disbursements)" fillOpacity={0.18} strokeWidth={2.5} /> : null}{visibleSeries.transfers ? <Area type="monotone" dataKey="transfers" stroke="var(--color-transfers)" fill="var(--color-transfers)" fillOpacity={0.18} strokeWidth={2.5} strokeDasharray="5 5" /> : null}</AreaChart>); })()}            <
                    /ChartContainer>
                ) : <EmptyState label="لا توجد بيانات حركة كافية لبناء الرسم البياني حالياً." />}
                <div className="mt-3 flex flex-wrap justify-center gap-x-5 gap-y-2 text-[11px] font-bold text-slate-500 sm:text-xs">
                {Object.entries(movementChartConfig).map(([key, item]) => { const typedKey = key as "additions" | "disbursements" | "transfers"; const active = visibleSeries[typedKey]; return <button key={key} type="button" onClick={() => toggleSeries(typedKey)} aria-pressed={active} className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 transition-all ${active ? "border-[#b9d4d9] bg-white text-[#102a43] shadow-sm dark:border-[#315f68] dark:bg-[#1f3945] dark:text-white" : "border-transparent bg-slate-100 text-slate-400 opacity-60 line-through dark:bg-[#172b35] dark:text-slate-500"}`}><span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color }} />{item.label}</button>; })} </div>
              </div>
            </section>

            <section className="home-surface rounded-2xl border border-[#dce7ee] bg-white p-4 shadow-[0_8px_22px_rgba(18,44,84,0.045)]">
              <div className="flex items-center justify-between gap-3"><div className="flex items-center gap-2.5"><div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#e8f1f2] text-[#0d4f62]"><Warehouse className="h-4 w-4" /></div><div><h3 className="text-sm font-black text-[#102a43]">المخازن والفروع</h3><p className="mt-0.5 text-[11px] font-semibold text-slate-400">{warehouseBalances.length} مخزن · افتح التفاصيل عند الحاجة</p></div></div><Button type="button" variant="outline" size="sm" onClick={() => setWarehouseCardsExpanded(value => !value)} aria-expanded={warehouseCardsExpanded} className="rounded-xl border-[#b9d4d9] text-xs font-black text-[#0d4f62]"><ChevronDown className={`ml-1 h-4 w-4 transition-transform ${warehouseCardsExpanded ? "rotate-180" : ""}`} />{warehouseCardsExpanded ? "إخفاء" : "عرض الفروع"}</Button></div>
              {warehouseCardsExpanded ? <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{warehouseBalances.map(warehouse => <WarehouseBranchCard key={`summary-${warehouse.id}`} warehouse={warehouse} lowItems={lowStockByWarehouse.get(warehouse.id) ?? []} onOpen={() => setLocation(`/warehouses/${warehouse.slot}`)} />)}</div> : null}
            </section>

            <details className="home-surface group rounded-2xl border border-[#dce7ee] bg-white shadow-[0_8px_22px_rgba(18,44,84,0.045)] dark:border-[#315f68] dark:bg-[#172b35]">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 marker:content-none"><div><h3 className="text-sm font-black text-[#102a43] dark:text-[#f1fbfc]">تفاصيل المتابعة</h3><p className="mt-0.5 text-[11px] text-slate-400">المراقبة الذكية، الأصناف المنخفضة وآخر الحركات</p></div><ChevronDown className="h-4 w-4 text-[#0d4f62] transition-transform group-open:rotate-180 dark:text-[#8ed3d1]" /></summary>
              <div className="space-y-5 border-t border-[#edf2f5] p-4 dark:border-[#315f68]">
                <SmartWatchCard count={smartWatch.data?.total ?? 0} rows={(smartWatch.data?.rows ?? []).map(row => ({ code: row.code, name: row.name, daysOfCover: row.daysOfCover, unit: row.unit }))} onOpen={() => setLocation("/alerts")} />
                <div className="grid gap-5 xl:grid-cols-[1.15fr_0.85fr]">
              <Card className="modern-card border-0 bg-white/85 shadow-[0_10px_30px_rgba(18,44,84,0.055)] backdrop-blur-sm">
                <CardContent className="p-0">
                  <div className="flex items-center justify-between border-b border-[#edf2f5] px-6 py-5">
                    <div><p className="text-lg font-black text-[#102a43]">الأصناف التي تحتاج متابعة</p><p className="mt-1 text-xs text-slate-400">تنبيه تلقائي حسب نسبة حد الطلب الحالية</p></div>
                    <Button variant="ghost" onClick={() => setLocation("/alerts")} className="rounded-lg text-xs font-bold text-[#0d4f62] hover:bg-[#e8f1f2]">عرض الكل<ChevronLeft className="mr-1 h-4 w-4" /></Button>
                  </div>
                  <div className="p-4 md:p-6">
                    {!summary.data?.lowStock.length ? <EmptyState label="لا توجد أصناف منخفضة المخزون حالياً. الوضع مستقر." /> : (
                      <div className="overflow-x-auto"><table className="w-full min-w-[600px] text-right"><thead><tr className="text-[11px] font-black text-slate-400"><th className="pb-3 pr-2">الصنف</th><th className="pb-3">الكود</th><th className="pb-3">الرصيد الحالي</th><th className="pb-3">حد الطلب</th><th className="pb-3">الحالة</th></tr></thead><tbody className="divide-y divide-[#f0f4f6]">{summary.data.lowStock.slice(0, 7).map(item => <tr key={item.id} className="text-sm"><td className="py-4 pr-2 font-bold text-[#102a43]">{item.name}</td><td className="py-4 font-mono text-xs text-slate-400">{item.code}</td><td className="py-4 font-black text-[#bd5147]">{formatNumber(item.currentStock)}</td><td className="py-4 text-slate-500">{formatNumber(item.reorderLevel)}</td><td className="py-4"><span className="inline-flex items-center gap-1.5 rounded-full bg-[#fff0ed] px-2.5 py-1 text-[11px] font-bold text-[#bd5147]"><span className="h-1.5 w-1.5 rounded-full bg-[#bd5147]" />يحتاج طلب</span></td></tr>)}</tbody></table></div>
                    )}
                  </div>
                </CardContent>
              </Card>

              <Card className="modern-card border-0 bg-white/85 shadow-[0_10px_30px_rgba(18,44,84,0.055)] backdrop-blur-sm">
                <CardContent className="p-0">
                  <div className="flex items-center justify-between border-b border-[#edf2f5] px-6 py-5"><div><p className="text-lg font-black text-[#102a43]">آخر الحركات</p><p className="mt-1 text-xs text-slate-400">ملخص سريع للنشاط الأخير</p></div><RefreshCcw className="h-4 w-4 text-slate-300" /></div>
                  <div className="divide-y divide-[#f0f4f6] px-6">{[
                    ...(summary.data?.recentMovements.additions ?? []).map(row => ({ id: `a${row.id}`, title: "إضافة مخزون", subtitle: `${row.itemName} • ${row.eznNum}`, quantity: `+${formatNumber(row.quantity)}`, icon: ArrowDownToLine, tone: "text-[#0d806c] bg-[#e7f3f1]" })),
                    ...(summary.data?.recentMovements.disbursements ?? []).map(row => ({ id: `d${row.id}`, title: "إذن صرف", subtitle: `${row.itemName} • ${row.eznNum}`, quantity: `-${formatNumber(row.quantity)}`, icon: ArrowUpFromLine, tone: "text-[#bd5147] bg-[#fff0ed]" })),
                    ...(summary.data?.recentMovements.transfers ?? []).map(row => ({ id: `t${row.id}`, title: "تحويل / مرتجع", subtitle: `${row.itemName} • ${row.eznNum}`, quantity: formatNumber(row.quantity), icon: ArrowLeftRight, tone: "text-[#a96821] bg-[#fff4df]" })),
                  ].slice(0, 6).map(row => <div key={row.id} className="flex items-center gap-3 py-4"><div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${row.tone}`}><row.icon className="h-4 w-4" /></div><div className="min-w-0 flex-1"><p className="truncate text-sm font-bold text-[#102a43]">{row.title}</p><p className="mt-1 truncate text-[11px] text-slate-400">{row.subtitle}</p></div><span className={`text-sm font-black ${row.quantity.startsWith("-") ? "text-[#bd5147]" : "text-[#0d806c]"}`}>{row.quantity}</span></div>)}{!summary.data?.recentMovements.additions.length && !summary.data?.recentMovements.disbursements.length && !summary.data?.recentMovements.transfers.length ? <div className="py-12 text-center text-sm text-slate-400">لا توجد حركات مسجلة بعد.</div> : null}</div>
                  <Button variant="ghost" onClick={() => setLocation("/items")} className="mb-4 mr-4 rounded-lg text-xs font-bold text-[#0d4f62] hover:bg-[#e8f1f2]">استعراض المخزون<ChevronLeft className="mr-1 h-4 w-4" /></Button>
                </CardContent>
              </Card>
                </div>
              </div>
            </details>
          </>
        )}
      </div>
      <Dialog open={warehousePdfPreviewOpen} onOpenChange={setWarehousePdfPreviewOpen}>
        <DialogContent className="max-h-[94vh] w-[calc(100vw-1rem)] max-w-6xl rounded-2xl p-3 sm:w-[calc(100vw-2rem)]" dir="rtl">
          <DialogHeader className="px-3 pt-3">
            <DialogTitle className="flex items-center gap-2 text-xl font-black text-[#102a43]"><FileText className="h-5 w-5 text-[#0d4f62]" />معاينة PDF — {selectedTimelineWarehouse?.name ?? "المخزن"}</DialogTitle>
            <DialogDescription>راجع التقرير واختر الأعمدة قبل الطباعة أو تنزيل ملف الجرد.</DialogDescription>
          </DialogHeader>
          <div className="mb-2 rounded-xl border border-[#dce7ee] bg-[#f7fbfc] px-3 py-2">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><span className="text-xs font-black text-[#102a43]">اختيار أعمدة PDF</span><button type="button" onClick={() => setWarehousePdfColumns(warehousePdfColumnOptions.map(column => column.key))} className="text-[11px] font-black text-[#0d7180]">تحديد الكل</button></div>
            <div className="flex flex-wrap gap-2">{warehousePdfColumnOptions.map(column => { const checked = warehousePdfColumns.includes(column.key); return <label key={column.key} className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition ${checked ? "border-[#0d806c] bg-[#e8f7f6] text-[#0d4f62]" : "border-[#dce7ee] bg-white text-slate-400"}`}><input type="checkbox" checked={checked} onChange={() => toggleWarehousePdfColumn(column.key)} className="accent-[#0d806c]" />{column.label}</label>; })}</div>
            {!warehousePdfColumns.length ? <p className="mt-2 text-[10px] font-bold text-[#bd5147]">اختر عمودًا واحدًا على الأقل لإنشاء المعاينة.</p> : null}
          </div>
          <div className="min-h-[55vh] overflow-hidden rounded-xl border border-[#dce7ee] bg-slate-100">{warehousePdfBuilding ? <div className="flex h-[55vh] items-center justify-center gap-2 text-sm font-bold text-slate-500"><Loader2 className="h-5 w-5 animate-spin" />جارٍ تجهيز ملف PDF العربي...</div> : warehousePdfUrl ? <object data={warehousePdfUrl} type="application/pdf" aria-label={`معاينة جرد ${selectedTimelineWarehouse?.name ?? "المخزن"}`} className="h-[55vh] w-full bg-white"><div className="flex h-[55vh] flex-col items-center justify-center gap-3 p-6 text-center text-sm text-slate-500"><p>لم يعرض المتصفح ملف PDF داخل النافذة.</p><Button type="button" variant="outline" onClick={openWarehousePdf} className="rounded-xl border-[#0d7180] text-[#0d4f62]">فتح PDF في نافذة جديدة</Button></div></object> : <div className="flex h-[55vh] items-center justify-center text-sm text-slate-500">اختر عمودًا واحدًا على الأقل لعرض التقرير.</div>}</div>
          <DialogFooter className="flex flex-col gap-2 px-3 pb-2 sm:flex-row sm:justify-start"><Button type="button" variant="outline" onClick={openWarehousePdf} disabled={!warehousePdfUrl} className="rounded-xl"><FileText className="ml-2 h-4 w-4" />فتح في نافذة جديدة</Button><Button type="button" variant="outline" onClick={printWarehousePdf} disabled={!warehousePdfUrl} className="rounded-xl"><Printer className="ml-2 h-4 w-4" />طباعة</Button><Button type="button" variant="outline" onClick={() => void shareWarehousePdf()} disabled={!warehousePdfUrl} className="rounded-xl"><Share2 className="ml-2 h-4 w-4" />مشاركة</Button><Button type="button" onClick={downloadWarehousePdf} disabled={!warehousePdfUrl} className="rounded-xl bg-[#0d4f62] text-white hover:bg-[#0a4150]"><Download className="ml-2 h-4 w-4" />تنزيل PDF</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </DashboardLayout>
  );
}
