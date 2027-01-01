import { useEffect, useMemo, useState } from "react";
import { Barcode, CheckSquare, Printer, QrCode, Search, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

export interface QrStickerItem {
  id: number;
  code: string;
  name: string;
  unit?: string | null;
  category?: string | null;
  warehouseName?: string | null;
}

export interface QrStickersDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: QrStickerItem[];
  warehouseName?: string;
}

type CodeMode = "qr" | "barcode";
type LayoutId = "8" | "12" | "18";

interface LayoutOption {
  id: LayoutId;
  label: string;
  cols: number;
  rows: number;
  perPage: number;
  qrSizePx: number;
  barcodeHeightPx: number;
}

const LAYOUT_OPTIONS: LayoutOption[] = [
  {
    id: "8",
    label: "8 ملصقات/ورقة (2×4 كبيرة)",
    cols: 2,
    rows: 4,
    perPage: 8,
    qrSizePx: 120,
    barcodeHeightPx: 54,
  },
  {
    id: "12",
    label: "12 ملصق/ورقة (3×4 متوسطة)",
    cols: 3,
    rows: 4,
    perPage: 12,
    qrSizePx: 96,
    barcodeHeightPx: 46,
  },
  {
    id: "18",
    label: "18 ملصق/ورقة (3×6 صغيرة)",
    cols: 3,
    rows: 6,
    perPage: 18,
    qrSizePx: 68,
    barcodeHeightPx: 34,
  },
];

// Code-39 encoding patterns (w = wide 3, n = narrow 1). Always bar-space alternating.
const CODE39_PATTERNS: Record<string, string> = {
  "0": "nnnwwnwnn",
  "1": "wnnwnnnnw",
  "2": "nnwwnnnnw",
  "3": "wnwwnnnnn",
  "4": "nnnwwnnnw",
  "5": "wnnwwnnnn",
  "6": "nnwwwnnnn",
  "7": "nnnwnnwnw",
  "8": "wnnwnnwnn",
  "9": "nnwwnnwnn",
  A: "wnnnnwnnw",
  B: "nnwnnwnnw",
  C: "wnwnnwnnn",
  D: "nnnnwwnnw",
  E: "wnnnwwnnn",
  F: "nnwnwwnnn",
  G: "nnnnnwwnw",
  H: "wnnnnwwnn",
  I: "nnwnnwwnn",
  J: "nnnnwwwnn",
  K: "wnnnnnnww",
  L: "nnwnnnnww",
  M: "wnwnnnnwn",
  N: "nnnnwnnww",
  O: "wnnnwnnwn",
  P: "nnwnwnnwn",
  Q: "nnnnnnwww",
  R: "wnnnnnwwn",
  S: "nnwnnnwwn",
  T: "nnnnwnwwn",
  U: "wwnnnnnnw",
  V: "nwwnnnnnw",
  W: "wwwnnnnnn",
  X: "nwnnwnnnw",
  Y: "wwnnwnnnn",
  Z: "nwwnwnnnn",
  "-": "nwnnnnwnw",
  ".": "wwnnnnwnn",
  " ": "nwwnnnwnn",
  $: "nwnwnwnnn",
  "/": "nwnwnnnwn",
  "+": "nwnnnwnwn",
  "%": "nnnwnwnwn",
  "*": "nwnnwnwnn",
};

function sanitizeCode39Value(raw: string): string {
  const upper = raw.toUpperCase().trim();
  const filtered = upper
    .split("")
    .filter(ch => ch !== "*" && Boolean(CODE39_PATTERNS[ch]))
    .join("");
  return filtered || "0";
}

export function generateCode39Svg(rawValue: string, height = 46): string {
  const value = sanitizeCode39Value(rawValue);
  const full = `*${value}*`;
  const narrow = 1;
  const wide = 2.6;
  const quietZone = 8;
  const rects: string[] = [];
  let x = quietZone;

  for (let i = 0; i < full.length; i += 1) {
    const pattern = CODE39_PATTERNS[full[i]] ?? CODE39_PATTERNS["0"];
    for (let j = 0; j < pattern.length; j += 1) {
      const width = pattern[j] === "w" ? wide : narrow;
      if (j % 2 === 0) {
        rects.push(`<rect x="${x.toFixed(2)}" y="0" width="${width.toFixed(2)}" height="${height}" fill="#0f172a"/>`);
      }
      x += width;
    }
    x += narrow; // inter-character narrow space
  }

  const totalWidth = x + quietZone;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth.toFixed(2)} ${height}" width="100%" height="${height}" preserveAspectRatio="xMidYMid meet" shape-rendering="crispEdges" role="img" aria-label="barcode ${escapeHtml(value)}">${rects.join("")}</svg>`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildQrImageUrl(code: string): string {
  return `https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=4&data=${encodeURIComponent(code)}`;
}

export function QrStickersDialog({
  open,
  onOpenChange,
  items,
  warehouseName,
}: QrStickersDialogProps) {
  const [codeMode, setCodeMode] = useState<CodeMode>("qr");
  const [layoutId, setLayoutId] = useState<LayoutId>("12");
  const [searchTerm, setSearchTerm] = useState("");
  const [copies, setCopies] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [printError, setPrintError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setSelectedIds(new Set(items.map(item => item.id)));
      setSearchTerm("");
      setPrintError(null);
    }
  }, [open, items]);

  const filteredItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return items;
    return items.filter(item => {
      const code = (item.code ?? "").toLowerCase();
      const name = (item.name ?? "").toLowerCase();
      const category = (item.category ?? "").toLowerCase();
      return code.includes(q) || name.includes(q) || category.includes(q);
    });
  }, [items, searchTerm]);

  const selectedLayout = useMemo(
    () => LAYOUT_OPTIONS.find(option => option.id === layoutId) ?? LAYOUT_OPTIONS[1],
    [layoutId],
  );

  const selectedFilteredItems = useMemo(
    () => filteredItems.filter(item => selectedIds.has(item.id)),
    [filteredItems, selectedIds],
  );

  const totalStickers = selectedFilteredItems.length * copies;
  const totalPages = totalStickers > 0 ? Math.ceil(totalStickers / selectedLayout.perPage) : 0;

  const toggleItem = (id: number) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllFiltered = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      filteredItems.forEach(item => next.add(item.id));
      return next;
    });
  };

  const clearAllFiltered = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      filteredItems.forEach(item => next.delete(item.id));
      return next;
    });
  };

  const handlePrint = () => {
    setPrintError(null);
    const expanded: QrStickerItem[] = [];
    for (const item of selectedFilteredItems) {
      for (let i = 0; i < copies; i += 1) {
        expanded.push(item);
      }
    }
    if (!expanded.length) {
      setPrintError("اختر صنفًا واحدًا على الأقل للطباعة.");
      return;
    }

    const popup = window.open("", "_blank", "width=1024,height=800");
    if (!popup) {
      setPrintError("تعذر فتح نافذة الطباعة. اسمح بالنوافذ المنبثقة لهذا الموقع ثم أعد المحاولة.");
      return;
    }

    const pagesHtml: string[] = [];
    for (let start = 0; start < expanded.length; start += selectedLayout.perPage) {
      const chunk = expanded.slice(start, start + selectedLayout.perPage);
      const cardsHtml = chunk
        .map(item => {
          const safeCode = escapeHtml(item.code || String(item.id));
          const safeName = escapeHtml(item.name || "صنف بدون اسم");
          const metaParts: string[] = [];
          if (item.unit) metaParts.push(item.unit);
          const wh = item.warehouseName || warehouseName;
          if (wh) metaParts.push(wh);
          const metaText = escapeHtml(metaParts.join(" / ") || "مخزون عام");
          const barcodeSvg = generateCode39Svg(item.code || String(item.id), selectedLayout.barcodeHeightPx);
          const qrUrl = buildQrImageUrl(item.code || String(item.id));
          const encodedFallback = btoa(unescape(encodeURIComponent(barcodeSvg)));

          const graphicHtml =
            codeMode === "barcode"
              ? `<div class="barcode-wrap">${barcodeSvg}</div>`
              : `<div class="qr-wrap" data-fallback-b64="${encodedFallback}"><img src="${escapeHtml(qrUrl)}" alt="${safeCode}" width="${selectedLayout.qrSizePx}" height="${selectedLayout.qrSizePx}" onerror="this.parentNode.innerHTML=decodeURIComponent(escape(atob(this.parentNode.getAttribute('data-fallback-b64'))));" /></div>`;

          return `<div class="sticker">
            ${graphicHtml}
            <div class="code">${safeCode}</div>
            <div class="name">${safeName}</div>
            <div class="meta">${metaText}</div>
          </div>`;
        })
        .join("");

      pagesHtml.push(
        `<section class="sheet" style="grid-template-columns:repeat(${selectedLayout.cols},minmax(0,1fr));grid-template-rows:repeat(${selectedLayout.rows},minmax(0,1fr));">${cardsHtml}</section>`,
      );
    }

    const titleText = escapeHtml(
      `ملصقات ${codeMode === "qr" ? "QR" : "باركود"} - ${warehouseName || "كل المخازن"}`,
    );

    const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${titleText}</title>
  <style>
    @page { size: A4 portrait; margin: 8mm; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      font-family: "Segoe UI", Tahoma, Arial, sans-serif;
      background: #f8fafc;
      color: #0f172a;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .toolbar {
      position: sticky;
      top: 0;
      z-index: 10;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 16px;
      background: #0d4f62;
      color: #fff;
      font-size: 13px;
    }
    .toolbar button {
      border: 0;
      border-radius: 8px;
      background: #fff;
      color: #0d4f62;
      font-weight: 700;
      padding: 7px 14px;
      cursor: pointer;
    }
    .sheet {
      width: 194mm;
      height: 281mm;
      margin: 8mm auto;
      background: #fff;
      display: grid;
      gap: 3mm;
      padding: 2mm;
      page-break-after: always;
      break-after: page;
    }
    .sheet:last-of-type {
      page-break-after: auto;
      break-after: auto;
    }
    .sticker {
      border: 1px dashed #cbd5e1;
      border-radius: 6px;
      padding: 3mm;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      overflow: hidden;
      gap: 2mm;
      background: #fff;
    }
    .qr-wrap img {
      display: block;
      max-width: 100%;
      object-fit: contain;
    }
    .barcode-wrap, .qr-wrap svg {
      width: 100%;
      max-width: 96%;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .code {
      font-weight: 800;
      font-size: ${layoutId === "18" ? "11px" : layoutId === "12" ? "13px" : "15px"};
      letter-spacing: 0.4px;
      color: #0f172a;
      word-break: break-all;
    }
    .name {
      font-weight: 700;
      font-size: ${layoutId === "18" ? "10px" : layoutId === "12" ? "11.5px" : "13px"};
      color: #1e293b;
      line-height: 1.25;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .meta {
      font-size: ${layoutId === "18" ? "9px" : "10.5px"};
      color: #475569;
      line-height: 1.2;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    @media print {
      html, body { background: #fff; }
      .toolbar { display: none !important; }
      .sheet { margin: 0; width: 100%; height: 281mm; padding: 0; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <div>${titleText} — ${expanded.length} ملصق في ${pagesHtml.length} ورقة A4</div>
    <button type="button" onclick="window.print()">طباعة الآن</button>
  </div>
  ${pagesHtml.join("")}
  <script>
    window.addEventListener("load", function () {
      setTimeout(function () {
        try { window.print(); } catch (e) {}
      }, 350);
    });
  </script>
</body>
</html>`;

    popup.document.open();
    popup.document.write(html);
    popup.document.close();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-hidden bg-white p-0 dark:bg-slate-900" dir="rtl">
        <DialogHeader className="border-b border-slate-200 px-6 py-4 text-right dark:border-slate-700">
          <DialogTitle className="flex items-center gap-2 text-lg font-black text-[#0d4f62] dark:text-cyan-300">
            <QrCode className="h-5 w-5" />
            طباعة ملصقات QR / باركود (ورق A4)
          </DialogTitle>
          <DialogDescription className="text-sm text-slate-600 dark:text-slate-300">
            جهّز ملصقات قابلة للقص أو الطباعة على ورق ستيكر A4 جاهز، بدون أي برامج إضافية.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[62vh] space-y-4 overflow-y-auto px-6 py-4">
          <div className="grid gap-3 md:grid-cols-3">
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
                وضع الرمز
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setCodeMode("qr")}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-bold transition ${
                    codeMode === "qr"
                      ? "border-[#0d4f62] bg-[#0d4f62] text-white dark:border-cyan-500 dark:bg-cyan-600"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  }`}
                >
                  <QrCode className="h-3.5 w-3.5" />
                  QR Code
                </button>
                <button
                  type="button"
                  onClick={() => setCodeMode("barcode")}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-bold transition ${
                    codeMode === "barcode"
                      ? "border-[#0d4f62] bg-[#0d4f62] text-white dark:border-cyan-500 dark:bg-cyan-600"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  }`}
                >
                  <Barcode className="h-3.5 w-3.5" />
                  باركود (أوفلاين)
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="qr-layout-select"
                className="block text-xs font-bold text-slate-700 dark:text-slate-200"
              >
                توزيع الورقة A4
              </label>
              <select
                id="qr-layout-select"
                value={layoutId}
                onChange={event => setLayoutId(event.target.value as LayoutId)}
                className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                {LAYOUT_OPTIONS.map(option => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="qr-copies-input"
                className="block text-xs font-bold text-slate-700 dark:text-slate-200"
              >
                عدد النسخ لكل صنف (1 - 10)
              </label>
              <Input
                id="qr-copies-input"
                type="number"
                min={1}
                max={10}
                value={copies}
                onChange={event => {
                  const next = Number(event.target.value);
                  if (!Number.isFinite(next)) return;
                  setCopies(Math.max(1, Math.min(10, Math.round(next))));
                }}
                className="h-9 rounded-xl text-xs font-bold"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200">
            <span>
              المحدد: <strong>{selectedFilteredItems.length}</strong> صنف — إجمالي الملصقات:{" "}
              <strong>{totalStickers}</strong> ({totalPages} ورقة A4)
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={selectAllFiltered}
                className="h-7 rounded-lg px-2.5 text-xs font-bold"
              >
                <CheckSquare className="ml-1 h-3.5 w-3.5" />
                تحديد الكل
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={clearAllFiltered}
                className="h-7 rounded-lg px-2.5 text-xs font-bold"
              >
                <Square className="ml-1 h-3.5 w-3.5" />
                إلغاء الكل
              </Button>
            </div>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input
              value={searchTerm}
              onChange={event => setSearchTerm(event.target.value)}
              placeholder="بحث سريع بالكود أو اسم الصنف أو التصنيف..."
              className="h-9 rounded-xl pr-9 text-sm"
            />
          </div>

          <div className="max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 dark:divide-slate-700/70 dark:border-slate-700">
            {filteredItems.length === 0 ? (
              <div className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                لا توجد أصناف مطابقة للبحث.
              </div>
            ) : (
              filteredItems.map(item => {
                const checked = selectedIds.has(item.id);
                return (
                  <label
                    key={item.id}
                    className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-800/60"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleItem(item.id)}
                      className="h-4 w-4 shrink-0 accent-[#0d4f62]"
                    />
                    <span className="min-w-0 flex-1 truncate font-bold text-slate-800 dark:text-slate-100">
                      {item.name}
                    </span>
                    <span className="shrink-0 rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs font-bold text-[#0d4f62] dark:bg-slate-800 dark:text-cyan-300">
                      {item.code || `#${item.id}`}
                    </span>
                    {item.unit ? (
                      <span className="hidden shrink-0 text-xs text-slate-500 sm:inline dark:text-slate-400">
                        {item.unit}
                      </span>
                    ) : null}
                  </label>
                );
              })
            )}
          </div>

          {codeMode === "qr" ? (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              ملاحظة: في وضع QR Code يتم توليد الرمز عبر الإنترنت مع تحويل تلقائي إلى باركود Code-39 SVG إذا تعذر الاتصال.
            </p>
          ) : null}

          {printError ? (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              {printError}
            </p>
          ) : null}
        </div>

        <DialogFooter className="border-t border-slate-200 px-6 py-3 dark:border-slate-700">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            className="rounded-xl font-bold"
          >
            إغلاق
          </Button>
          <Button
            type="button"
            onClick={handlePrint}
            disabled={totalStickers === 0}
            className="rounded-xl bg-[#0d4f62] font-bold text-white hover:bg-[#0a4150] dark:bg-cyan-600 dark:hover:bg-cyan-500"
          >
            <Printer className="ml-2 h-4 w-4" />
            طباعة ملصقات A4
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
