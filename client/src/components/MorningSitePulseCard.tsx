import React, { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import {
  AlertTriangle,
  ClipboardCopy,
  Clock,
  MessageCircle,
  PackageOpen,
  Sun,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";

export interface MorningSitePulseCardProps {
  projectId: number | null;
  projectName?: string;
  lowStockCount: number;
  lowStockItems?: {
    name?: string | null;
    code?: string | null;
    currentStock?: number | string | null;
    unit?: string | null;
  }[];
}

interface CustodyLikeRecord {
  status?: string;
  expectedReturnDate?: string;
}

interface DeliveryLikeRecord {
  quantity?: number;
}

interface OrderLineLikeRecord {
  orderedQty?: number;
  deliveries?: DeliveryLikeRecord[];
}

interface PartialOrderLikeRecord {
  expectedDate?: string;
  lines?: OrderLineLikeRecord[];
}

interface PulseCounts {
  activeCustody: number;
  overdueCustody: number;
  openDeliveries: number;
  overdueDeliveries: number;
}

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function readJsonArray<T>(key: string): T[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function computePulseCounts(projectId: number | null, todayIso: string, serverCustodyRecords?: CustodyLikeRecord[]): PulseCounts {
  const scope = projectId ?? "global";
  const custodyRecords = Array.isArray(serverCustodyRecords) ? serverCustodyRecords : readJsonArray<CustodyLikeRecord>(
    `viva-equipment-custody-v1:${scope}`
  );

  let activeCustody = 0;
  let overdueCustody = 0;
  for (const record of custodyRecords) {
    if (!record || typeof record !== "object") continue;
    if (record.status === "active") {
      activeCustody += 1;
      const expected = String(record.expectedReturnDate ?? "").trim();
      if (expected && expected < todayIso) {
        overdueCustody += 1;
      }
    }
  }

  const orders = readJsonArray<PartialOrderLikeRecord>(
    `viva-partial-deliveries-v1:${scope}`
  );

  let openDeliveries = 0;
  let overdueDeliveries = 0;
  for (const order of orders) {
    if (!order || typeof order !== "object" || !Array.isArray(order.lines)) continue;
    const hasRemaining = order.lines.some((line) => {
      const orderedQty = Math.max(0, Number(line?.orderedQty) || 0);
      const deliveredQty = (Array.isArray(line?.deliveries) ? line.deliveries : []).reduce(
        (sum, d) => sum + (Number.isFinite(Number(d?.quantity)) ? Number(d?.quantity) : 0),
        0
      );
      const remainingQty = Math.max(0, Number((orderedQty - deliveredQty).toFixed(3)));
      return remainingQty > 0;
    });

    if (hasRemaining) {
      openDeliveries += 1;
      const expectedDate = String(order.expectedDate ?? "").trim();
      if (expectedDate && expectedDate < todayIso) {
        overdueDeliveries += 1;
      }
    }
  }

  return {
    activeCustody,
    overdueCustody,
    openDeliveries,
    overdueDeliveries,
  };
}

export function MorningSitePulseCard({
  projectId,
  projectName,
  lowStockCount,
  lowStockItems = [],
}: MorningSitePulseCardProps) {
  const [, setLocation] = useLocation();
  const todayIso = useMemo(() => getTodayIso(), []);
  const custodyQuery = trpc.custody.list.useQuery({ projectId: projectId ?? null });
  const serverCustodyRecords = Array.isArray(custodyQuery.data) ? (custodyQuery.data as CustodyLikeRecord[]) : undefined;
  const [counts, setCounts] = useState<PulseCounts>(() =>
    computePulseCounts(projectId, todayIso, serverCustodyRecords)
  );

  useEffect(() => {
    const refresh = () => setCounts(computePulseCounts(projectId, todayIso, serverCustodyRecords));
    refresh();
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [projectId, todayIso, serverCustodyRecords]);

  const safeLowStockCount = Math.max(0, Number(lowStockCount) || 0);

  const summaryText = useMemo(() => {
    const dateLabel = new Date().toLocaleDateString("ar-EG", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    });
    const projectLabel = projectName?.trim() || "جميع المشاريع / المشروع النشط";
    const lines: string[] = [
      `نبض الموقع الصباحي`,
      `التاريخ: ${dateLabel} (${todayIso})`,
      `المشروع: ${projectLabel}`,
      ``,
      `• أصناف تحت حد الطلب: ${safeLowStockCount}`,
      `• عُهد متأخرة: ${counts.overdueCustody} (من إجمالي ${counts.activeCustody} عهدة نشطة)`,
      `• توريدات مفتوحة / جزئية: ${counts.openDeliveries} (متأخرة: ${counts.overdueDeliveries})`,
    ];

    const topItems = lowStockItems.slice(0, 5).filter((item) => item?.name || item?.code);
    if (topItems.length > 0) {
      lines.push(``);
      lines.push(`أهم الأصناف الناقصة:`);
      topItems.forEach((item, index) => {
        const name = item.name?.trim() || item.code?.trim() || "صنف";
        const codePart = item.code?.trim() ? ` (${item.code.trim()})` : "";
        const stockVal =
          item.currentStock !== null && item.currentStock !== undefined && item.currentStock !== ""
            ? ` — الرصيد: ${item.currentStock}${item.unit ? ` ${item.unit}` : ""}`
            : "";
        lines.push(`${index + 1}. ${name}${codePart}${stockVal}`);
      });
    }

    return lines.join("\n");
  }, [counts, lowStockItems, projectName, safeLowStockCount, todayIso]);

  const handleCopy = async () => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(summaryText);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = summaryText;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        document.execCommand("copy");
        document.body.removeChild(textarea);
      }
      toast.success("تم نسخ ملخص نبض الموقع الصباحي للواتساب");
    } catch {
      toast.error("تعذر نسخ الملخص تلقائياً");
    }
  };

  const handleWhatsApp = () => {
    const url = `https://wa.me/?text=${encodeURIComponent(summaryText)}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  return (
    <section
      dir="rtl"
      aria-label="نبض الموقع الصباحي"
      className="rounded-2xl border border-[#b9d4d9] bg-gradient-to-br from-[#f8fcfc] via-white to-[#eef7f6] p-4 shadow-[0_10px_28px_rgba(18,44,84,0.055)] dark:border-[#2c555f] dark:from-[#12262e] dark:via-[#152d36] dark:to-[#10252b]"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
            <Sun className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-black text-[#102a43] dark:text-[#eef9fa] sm:text-base">
              نبض الموقع الصباحي
            </h3>
            <p className="truncate text-[11px] font-medium text-slate-500 dark:text-slate-300">
              {projectName ? `${projectName} · ` : ""}
              {todayIso}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleCopy}
            className="h-8 rounded-lg border-[#b9d4d9] bg-white px-3 text-[11px] font-black text-[#0d4f62] hover:bg-[#eaf6f6] dark:border-[#315f68] dark:bg-[#19353f] dark:text-[#9ad8d7] dark:hover:bg-[#204552]"
          >
            <ClipboardCopy className="ml-1.5 h-3.5 w-3.5" />
            نسخ ملخص للواتساب
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={handleWhatsApp}
            className="h-8 rounded-lg bg-[#128c7e] px-3 text-[11px] font-black text-white hover:bg-[#0e7368] dark:bg-[#169b8b] dark:hover:bg-[#128274]"
          >
            <MessageCircle className="ml-1.5 h-3.5 w-3.5" />
            إرسال واتساب
          </Button>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <button
          type="button"
          onClick={() => setLocation("/alerts")}
          className="flex items-center justify-between gap-3 rounded-xl border border-[#e3ecef] bg-white/90 px-3.5 py-2.5 text-right transition hover:border-[#e6b3ab] hover:bg-[#fff8f6] dark:border-[#2a515a] dark:bg-[#18313a]/80 dark:hover:border-rose-700/70 dark:hover:bg-[#252630]"
        >
          <div className="min-w-0">
            <p className="truncate text-[11px] font-bold text-slate-500 dark:text-slate-300">
              أصناف تحت حد الطلب
            </p>
            <p
              className={`mt-0.5 text-lg font-black ${
                safeLowStockCount > 0
                  ? "text-[#bd5147] dark:text-rose-400"
                  : "text-[#0d806c] dark:text-emerald-400"
              }`}
            >
              {safeLowStockCount}
            </p>
          </div>
          <span
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
              safeLowStockCount > 0
                ? "bg-[#fff0ed] text-[#bd5147] dark:bg-rose-950/60 dark:text-rose-300"
                : "bg-[#e7f3f1] text-[#0d806c] dark:bg-emerald-950/50 dark:text-emerald-300"
            }`}
          >
            <AlertTriangle className="h-4 w-4" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => setLocation("/equipment-custody")}
          className="flex items-center justify-between gap-3 rounded-xl border border-[#e3ecef] bg-white/90 px-3.5 py-2.5 text-right transition hover:border-[#f0cd92] hover:bg-[#fffaf0] dark:border-[#2a515a] dark:bg-[#18313a]/80 dark:hover:border-amber-700/70 dark:hover:bg-[#2a2820]"
        >
          <div className="min-w-0">
            <p className="truncate text-[11px] font-bold text-slate-500 dark:text-slate-300">
              عُهد متأخرة
            </p>
            <div className="mt-0.5 flex items-baseline gap-1.5">
              <span
                className={`text-lg font-black ${
                  counts.overdueCustody > 0
                    ? "text-[#b86512] dark:text-amber-300"
                    : "text-[#102a43] dark:text-[#eef9fa]"
                }`}
              >
                {counts.overdueCustody}
              </span>
              <span className="text-[11px] font-semibold text-slate-400 dark:text-slate-400">
                / {counts.activeCustody} نشطة
              </span>
            </div>
          </div>
          <span
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
              counts.overdueCustody > 0
                ? "bg-[#fff4df] text-[#b86512] dark:bg-amber-950/60 dark:text-amber-300"
                : "bg-[#eef4f6] text-[#0d4f62] dark:bg-slate-800/70 dark:text-sky-300"
            }`}
          >
            <Clock className="h-4 w-4" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => setLocation("/partial-deliveries")}
          className="flex items-center justify-between gap-3 rounded-xl border border-[#e3ecef] bg-white/90 px-3.5 py-2.5 text-right transition hover:border-[#9ed1d6] hover:bg-[#f2fbfb] dark:border-[#2a515a] dark:bg-[#18313a]/80 dark:hover:border-teal-700/70 dark:hover:bg-[#17383d]"
        >
          <div className="min-w-0">
            <p className="truncate text-[11px] font-bold text-slate-500 dark:text-slate-300">
              توريدات مفتوحة / متأخرة
            </p>
            <div className="mt-0.5 flex items-baseline gap-1.5">
              <span className="text-lg font-black text-[#0d4f62] dark:text-[#8ed3d1]">
                {counts.openDeliveries}
              </span>
              <span
                className={`text-[11px] font-bold ${
                  counts.overdueDeliveries > 0
                    ? "text-[#bd5147] dark:text-rose-400"
                    : "text-slate-400 dark:text-slate-400"
                }`}
              >
                ({counts.overdueDeliveries} متأخرة)
              </span>
            </div>
          </div>
          <span
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
              counts.overdueDeliveries > 0
                ? "bg-[#fff0ed] text-[#bd5147] dark:bg-rose-950/60 dark:text-rose-300"
                : "bg-[#e7f3f1] text-[#0d7180] dark:bg-teal-950/60 dark:text-teal-300"
            }`}
          >
            <PackageOpen className="h-4 w-4" />
          </span>
        </button>
      </div>
    </section>
  );
}

export default MorningSitePulseCard;
