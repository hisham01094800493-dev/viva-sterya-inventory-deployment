import type { jsPDF } from "jspdf";

type PdfTools = { jsPDF: typeof import("jspdf").jsPDF; autoTable: typeof import("jspdf-autotable").default };
type ExcelJsModule = typeof import("exceljs");
let pdfToolsPromise: Promise<PdfTools> | null = null;
let excelJsPromise: Promise<ExcelJsModule> | null = null;
export const loadPdfTools = () => { void fetchArabicFontData(); return pdfToolsPromise ??= Promise.all([import("jspdf"), import("jspdf-autotable")]).then(([jspdf, table]) => ({ jsPDF: jspdf.jsPDF, autoTable: table.default })); };
export const loadExcelJs = () => excelJsPromise ??= import("exceljs");
import type { InventoryExportItem } from "./inventoryExport";
import { buildInventoryPdfRows, filterInventoryExportRows, getInventoryItemStatusLabel, sortInventoryRowsByCategory, summarizeInventoryBalanceTotals } from "./inventoryExport";
import { downloadBlobFile, getExportImageExtension, savePdfFile } from "./inventoryExportRuntime";
import { formatInventoryDate, inventoryDateKey } from "./inventoryDate";
import { formatQuantity } from "./numberFormat";
import { formatDisbursementPurpose, splitMixedArabicLatinForPdf } from "./movementPurpose";
import { calculateInventoryPackaging, calculateItemCardPackaging, getItemCardPackagingCardVisibility } from "./inventoryExport";
import type { StockVarianceRow } from "./stockVariance";
import type { AccountItemSummary } from "./accountStatementGrouping";

export type MovementExportItem = { id?: number; currentStock?: number; category?: string | null; unit?: string | null; tilesPerCarton?: number | string | null; quantityPerCarton?: number | string | null; palletAreaM2?: number | string | null; areaPerCarton?: number | string | null; cartonsPerPallet?: number | string | null; cartonCount?: number | null; palletCount?: number | null; type: string; date: string; eznNum: string; itemCode: string; name?: string; quantity: number; detail: string; purpose?: string | null; additionPurpose?: string | null; disbursementPurpose?: string | null; returnPurpose?: string | null; unitPrice: number; totalValue: number; imageUrl?: string | null; documentImageUrl?: string | null; isNegativeCorrection?: boolean };
export const inventoryExportColumns = ["code", "name", "category", "unit", "currentStock", "cartonCount", "palletCount", "reorderLevel", "unitPrice", "totalValue", "image", "itemStatus"] as const;
export const movementExportColumns = ["name", "category", "type", "date", "eznNum", "itemCode", "quantity", "cartonCount", "palletCount", "additionPurpose", "disbursementPurpose", "returnPurpose", "unitPrice", "totalValue", "image", "documentImage", "detail"] as const;
export type ExportColumnKey = typeof inventoryExportColumns[number] | typeof movementExportColumns[number];
export const movementPdfExportColumns = ["name", "category", "type", "date", "eznNum", "itemCode", "quantity", "cartonCount", "palletCount", "additionPurpose", "disbursementPurpose", "returnPurpose", "unitPrice", "totalValue", "documentImage", "detail"] as const;
export const movementPdfExportColumnsWithoutDetail = movementPdfExportColumns.filter(column => column !== "detail") as readonly Exclude<typeof movementPdfExportColumns[number], "detail">[];
export const movementExportColumnsWithoutDetail = movementExportColumns.filter(column => column !== "detail") as readonly Exclude<typeof movementExportColumns[number], "detail">[];
const labels: Record<ExportColumnKey, string> = { code: "كود الصنف", name: "اسم الصنف", category: "التصنيف", unit: "الوحدة", currentStock: "الرصيد الحالي", cartonCount: "عدد الكراتين", palletCount: "عدد البالتات", reorderLevel: "حد الطلب", unitPrice: "سعر الوحدة", totalValue: "قيمة المخزون/الحركة", image: "صورة الصنف", itemStatus: "حالة الصنف", documentImage: "صورة الإذن", type: "الحركة", date: "التاريخ", eznNum: "رقم الإذن", itemCode: "كود الصنف", quantity: "الكمية", additionPurpose: "لِزوم الإضافة", disbursementPurpose: "لِزوم الصرف", returnPurpose: "لِزوم الارتجاع", detail: "التفاصيل" };
const movementDetail = (row: MovementExportItem) => `${row.isNegativeCorrection ? "تصحيح سالب — " : ""}${row.detail}`;

export async function blobToDataUrl(blob: Blob) { return await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(blob); }); }
export async function convertWebpToPng(blob: Blob) { const bitmap = await createImageBitmap(blob); const canvas = document.createElement("canvas"); canvas.width = bitmap.width; canvas.height = bitmap.height; canvas.getContext("2d")?.drawImage(bitmap, 0, 0); bitmap.close(); return await new Promise<Blob>((resolve, reject) => canvas.toBlob(result => result ? resolve(result) : reject(new Error("تعذر تحويل الصورة")), "image/png")); }
export async function fetchImageAsset(url?: string | null) { if (!url) return null; try { const response = await fetch(url); if (!response.ok) return null; const source = await response.blob(); const isWebp = source.type === "image/webp" || url.toLowerCase().includes(".webp"); const blob = isWebp ? await convertWebpToPng(source) : source; const extension = isWebp ? "png" as const : getExportImageExtension(source.type, url) === "png" ? "png" as const : "jpeg" as const; return { buffer: await blob.arrayBuffer(), dataUrl: await blobToDataUrl(blob), extension }; } catch { return null; } }

// Bundle the font with the app so PDF generation does not depend on a CDN
// response or a browser-specific fallback font. DejaVu also contains common
// measurement symbols such as ×, *, +, °, and ±.
export const ARABIC_PDF_FONT_URL = "/fonts/DejaVuSans.ttf";
let arabicFontDataPromise: Promise<string | null> | null = null;
const arabicPdfDocs = new WeakSet<object>();
const PDF_FONT_NAME = "DejaVuSans";

async function fetchArabicFontData() {
  if (!arabicFontDataPromise) arabicFontDataPromise = fetch(ARABIC_PDF_FONT_URL).then(async response => { if (!response.ok) return null; const contentType = response.headers.get("content-type")?.toLowerCase() ?? ""; if (contentType.includes("image/") || contentType.includes("text/html")) return null; return response.arrayBuffer(); }).then(buffer => buffer ? Array.from(new Uint8Array(buffer), byte => String.fromCharCode(byte)).join("") : null).then(binary => binary ? btoa(binary) : null).catch(() => null);
  return arabicFontDataPromise;
}

export async function configureArabicPdf(doc: jsPDF) {
  const rtlDoc = doc as jsPDF & { setR2L?: (value: boolean) => void; setLanguage?: (value: string) => void };
  // processArabic يعيد النص العربي مشكلاً بالترتيب المنطقي؛ jsPDF يسبب عكساً إضافياً عند R2L=true.
  // نستخدم المحاذاة إلى اليمين يدوياً بدلاً من عكس النص مرة ثانية.
  rtlDoc.setR2L?.(false);
  rtlDoc.setLanguage?.("ar");
  const fontData = await fetchArabicFontData();
  if (fontData) {
    try {
      doc.addFileToVFS("DejaVuSans.ttf", fontData);
      doc.addFont("DejaVuSans.ttf", PDF_FONT_NAME, "normal");
      doc.addFont("DejaVuSans.ttf", PDF_FONT_NAME, "bold");
      doc.setFont(PDF_FONT_NAME, "normal");
      arabicPdfDocs.add(doc);
    } catch {
      doc.setFont("helvetica", "normal");
    }
  }
  return doc;
}

export function normalizePdfMixedArabicText(value: string) {
  return String(value);
}

/**
 * Keep Latin words, model numbers, and short codes in their visual position
 * when they appear inside an Arabic item name. jsPDF shapes Arabic glyphs but
 * does not always preserve mixed-direction runs without explicit marks.
 */
export function isolatePdfLatinRuns(value: unknown) {
  return String(value ?? "").replace(/[A-Za-z0-9][A-Za-z0-9._+&/()\-×xX*]*(?:\s*[×xX*]\s*[A-Za-z0-9][A-Za-z0-9._+&/()\-×xX*]*)?/g, match => `\u200E${match}\u200E`);
}

/**
 * Prepare item names for jsPDF's Arabic shaping. Product names commonly mix
 * Arabic with dimensions, model numbers, and Latin codes; adding spaces at
 * script boundaries and isolating the complete dimension keeps the visual
 * order readable in the generated PDF.
 */
export function formatPdfItemName(value: unknown) {
  const text = String(value ?? "").trim().replace(/\s+/g, " ");
  if (!text) return "—";
  const spaced = text
    .replace(/([\u0600-\u06FF])(?=[A-Za-z0-9])/g, "$1 ")
    .replace(/([A-Za-z0-9])(?=[\u0600-\u06FF])/g, "$1 ");
  // jsPDF's Arabic shaping paints mixed RTL/LTR runs in the opposite token
  // order. Put the measurement run first in the source string so it appears
  // after the Arabic description in the PDF. Also normalize entries where
  // the unit was typed before the dimensions, such as "سم 59.5*59.5".
  const measurementPattern = /(?:(?:سم|م²|م3|م٣|م2|م٢|مم|م)\s*)?\d+(?:[.,]\d+)?\s*[×xX*]\s*\d+(?:[.,]\d+)?(?:\s*(?:سم|م²|م3|م٣|م2|م٢|مم|م))?/gi;
  const measurements: string[] = [];
  let measurementMatch: RegExpExecArray | null;
  while ((measurementMatch = measurementPattern.exec(spaced)) !== null) measurements.push(measurementMatch[0].trim());
  const description = spaced.replace(measurementPattern, " ").replace(/\s+/g, " ").trim();
  const suffix = measurements.map(measurement => {
    const leadingUnit = measurement.match(/^(سم|م²|م3|م٣|م2|م٢|مم|م)\s*/)?.[1];
    const dimension = measurement.replace(/^(?:سم|م²|م3|م٣|م2|م٢|مم|م)\s*/, "").replace(/\s+(?:سم|م²|م3|م٣|م2|م٢|مم|م)$/, "").trim().replace(/\s*[×xX*]\s*/, " × ");
    const trailingUnit = measurement.match(/\s+(سم|م²|م3|م٣|م2|م٢|مم|م)$/)?.[1];
    // Keep the unit before the dimension in the source string; jsPDF's RTL
    // painting then places it after the dimension visually.
    return `${leadingUnit ?? trailingUnit ?? ""}${leadingUnit || trailingUnit ? " " : ""}${dimension}`.trim();
  }).join(" ");
  const visualSegments = description.split(/\s+/).reduce<string[][]>((groups, word) => {
    if (!word) return groups;
    const kind = /[\u0600-\u06FF]/.test(word) ? "arabic" : "latin";
    const previous = groups.at(-1);
    if (previous && previous[0] === kind) previous.push(word);
    else groups.push([kind, word]);
    return groups;
  }, []).map(group => group.slice(1).join(" "));
  if (suffix) visualSegments.push(suffix);
  // autoTable/jsPDF paints RTL runs from the opposite side. Reversing the
  // semantic segments (not the characters inside each segment) preserves
  // names such as: جهاز laser ماركة ما 30 × 60 سم.
  return isolatePdfLatinRuns(visualSegments.reverse().join(" ").trim());
}

export function shapeArabic(doc: jsPDF, value: string) {
  const normalized = normalizePdfMixedArabicText(value);
  return arabicPdfDocs.has(doc) && typeof (doc as jsPDF & { processArabic?: (text: string) => string }).processArabic === "function" ? (doc as jsPDF & { processArabic: (text: string) => string }).processArabic(normalized) : normalized;
}
export function getArabicPdfFont(doc: jsPDF) { return arabicPdfDocs.has(doc) ? PDF_FONT_NAME : "helvetica"; }
export function getPdfImageFormat(dataUrl?: string | null): "PNG" | "JPEG" { return dataUrl?.toLowerCase().startsWith("data:image/png") ? "PNG" : "JPEG"; }
export function getReportHeaderDate(date: unknown = new Date()) { return formatInventoryDate(date); }
/** Keep the currency token Latin inside PDF mixed-direction text; `ج.م` can reorder or render incorrectly in jsPDF RTL shaping. */
export function formatPdfCurrency(value: unknown) { const amount = Number(value ?? 0); return `${(Number.isFinite(amount) ? amount : 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EGP`; }
export function formatPdfMovementDate(value: unknown) { const key = inventoryDateKey(value); const match = key.match(/^(\d{4})-(\d{2})-(\d{2})$/); const raw = match ? `${match[3]} / ${match[2]} / ${match[1]}` : (() => { const display = formatInventoryDate(value); const parts = display.split(/[\/.,،؛\-\s]+/).filter(Boolean); return parts.length >= 3 ? `${parts[0].padStart(2, "0")} / ${parts[1].padStart(2, "0")} / ${parts[2]}` : display; })(); return raw; }
export function getReportHeaderLines(summary?: string | string[]) { return !summary ? [] : Array.isArray(summary) ? summary.filter(Boolean) : summary.split("\n").filter(Boolean); }
export function getReportHeaderHeight(summary?: string | string[]) { return getReportHeaderLines(summary).length ? 88 + Math.max(0, getReportHeaderLines(summary).length - 1) * 14 : 72; }
export function normalizeInventoryUnit(unit: unknown) {
  const value = String(unit ?? "").trim();
  if (!value) return "بدون وحدة";
  const compact = value.toLowerCase().replace(/[\s\u200e\u200f]/g, "");
  if (["م2", "م٢", "م²", "مترمربع", "متر²"].includes(compact)) return "م²";
  if (["م3", "م٣", "م³", "مترمكعب", "متر³"].includes(compact)) return "م³";
  if (["م", "متر", "مترطولي"].includes(compact)) return "م";
  return value;
}
export function buildInventoryUnitBalanceSummary(rows: Array<{ unit?: string | null; totalCurrentStock?: number | null }>) {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const unit = normalizeInventoryUnit(row.unit);
    totals.set(unit, (totals.get(unit) ?? 0) + Number(row.totalCurrentStock ?? 0));
  }
  if (!totals.size) return ["إجمالي الرصيد: 0"];
  return Array.from(totals, ([unit, quantity]) => `إجمالي ${unit}: ${formatQuantity(quantity)}`)
    .sort((left, right) => left.localeCompare(right, "ar"));
}
export const PDF_THEME = { navy: [13, 79, 98] as [number, number, number], teal: [13, 113, 128] as [number, number, number], ink: [16, 42, 67] as [number, number, number], muted: [106, 126, 139] as [number, number, number], line: [197, 216, 222] as [number, number, number], soft: [246, 250, 251] as [number, number, number], gold: [241, 194, 125] as [number, number, number] };
export function drawReportHeader(doc: jsPDF, title: string, logo?: string | null, date = new Date(), summary?: string | string[], dateFirst = false) { (doc as jsPDF & { setR2L?: (value: boolean) => void }).setR2L?.(false); const lines = getReportHeaderLines(summary); const pageWidth = doc.internal?.pageSize?.getWidth?.() ?? 210; const hasCanvas = Boolean(doc.internal?.pageSize); const headerRight = pageWidth - 36; if (hasCanvas) { doc.setFillColor(247, 251, 252); doc.roundedRect(24, 16, pageWidth - 48, Math.max(48, getReportHeaderHeight(summary) - 26), 8, 8, "F"); if (logo) { try { doc.addImage(logo, getPdfImageFormat(logo), 38, 27, 34, 34); } catch { /* invalid logo should not block export */ } } } if (arabicPdfDocs.has(doc)) doc.setFont(PDF_FONT_NAME, "bold"); doc.setTextColor?.(...PDF_THEME.ink); doc.setFontSize(17); doc.text(shapeArabic(doc, title), headerRight, 35, { align: "right", baseline: "middle", maxWidth: pageWidth - 118 }); doc.setFontSize(9); doc.setTextColor?.(...PDF_THEME.muted); if (dateFirst) { doc.text(getReportHeaderDate(date), headerRight, 52, { align: "right", baseline: "middle" }); if (lines.length) { doc.setFontSize(9); lines.forEach((line, index) => doc.text(shapeArabic(doc, line), headerRight, 67 + index * 14, { align: "right", baseline: "middle" })); } } else { if (lines.length) { doc.setFontSize(9); lines.forEach((line, index) => doc.text(shapeArabic(doc, line), headerRight, 52 + index * 14, { align: "right", baseline: "middle" })); } doc.setFontSize(9); doc.text(getReportHeaderDate(date), headerRight, lines.length ? 52 + lines.length * 14 : 52, { align: "right", baseline: "middle" }); } if (hasCanvas) { const ruleY = lines.length ? (dateFirst ? 72 + lines.length * 14 : 59 + lines.length * 14) : 63; doc.setDrawColor(...PDF_THEME.line); doc.setLineWidth(0.8); doc.line(36, ruleY, pageWidth - 36, ruleY); doc.setDrawColor(...PDF_THEME.teal); doc.setLineWidth(2.2); doc.line(pageWidth - 112, ruleY, pageWidth - 36, ruleY); } }
export function drawReportFooter(doc: jsPDF, title: string, date = new Date()) { const pageWidth = doc.internal.pageSize.getWidth(); const pageHeight = doc.internal.pageSize.getHeight(); const total = doc.getNumberOfPages(); for (let page = 1; page <= total; page += 1) { doc.setPage(page); doc.setFillColor(...PDF_THEME.navy); doc.rect(0, 0, pageWidth, 5, "F"); doc.setDrawColor(...PDF_THEME.line); doc.setLineWidth(0.5); doc.line(24, pageHeight - 34, pageWidth - 24, pageHeight - 34); doc.setFont(getArabicPdfFont(doc), "bold"); doc.setFontSize(7.5); doc.setTextColor(...PDF_THEME.muted); doc.text(shapeArabic(doc, `${title} · Smart Inventory · ${getReportHeaderDate(date)}`), pageWidth - 28, pageHeight - 20, { align: "right" }); doc.setFont("helvetica", "bold"); doc.setFontSize(8); doc.text(`Page ${page} of ${total}`, 28, pageHeight - 20, { align: "left" }); } return doc; }
export function finalizeReportPdf(doc: jsPDF, title: string, date = new Date()) { drawReportFooter(doc, title, date); return doc; }
function logoAndDate(doc: jsPDF, title: string, logo?: string | null, date = new Date(), summary?: string | string[], dateFirst = false) { drawReportHeader(doc, title, logo, date, summary, dateFirst); }
export type AccountStatementPdfCard = { label: string; value: string | number; tone?: "teal" | "red" | "amber" | "green" | "blue" | "slate" };
function drawAccountStatementHeader(doc: jsPDF, logo: string | null, date: Date, summary: string | string[] | undefined, recordCount: number, summaryCards?: AccountStatementPdfCard[]) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const left = 36;
  const right = pageWidth - 36;
  const lines = getReportHeaderLines(summary).filter(line => line.trim() !== "كشف رسمي");
  const entityLine = lines.find(line => line.includes(":") || line.includes("：")) ?? "المورد: —";
  const separatorIndex = Math.max(entityLine.indexOf(":"), entityLine.indexOf("："));
  const entityName = separatorIndex >= 0 ? entityLine.slice(separatorIndex + 1).trim() : entityLine;
  const isCustomer = entityLine.includes("جهة") || entityLine.includes("عميل");
  const valueOf = (line: string) => line.split(/[:：]/).slice(1).join(":").trim() || "0";
  const totalLine = lines.find(line => line.includes("إجمالي الكمية")) ?? "إجمالي الكمية: 0";
  const optionalLines = lines.filter(line => line !== entityLine && !line.includes("إجمالي الكمية"));
  const metricEntries: Array<{ label: string; value: string; color: [number, number, number]; valueColor: [number, number, number] }> = [
    { label: "عدد الحركات", value: String(recordCount), color: [246, 250, 251], valueColor: [16, 42, 67] },
    { label: "إجمالي الكمية", value: valueOf(totalLine), color: [255, 248, 235], valueColor: [169, 104, 33] },
    ...optionalLines.map(line => {
      const split = Math.max(line.indexOf(":"), line.indexOf("："));
      const label = split >= 0 ? line.slice(0, split).trim() : line;
      const value = split >= 0 ? valueOf(line) : "0";
      const financial = label.includes("القيمة") || label.includes("الصرف") || label.includes("السالب") || label.includes("المرتجع");
      return { label, value, color: financial ? [255, 248, 235] as [number, number, number] : [246, 250, 251] as [number, number, number], valueColor: financial ? [169, 104, 33] as [number, number, number] : [16, 42, 67] as [number, number, number] };
    }),
  ];
  const toneColors: Record<NonNullable<AccountStatementPdfCard["tone"]>, { color: [number, number, number]; valueColor: [number, number, number] }> = {
    teal: { color: [232, 247, 246], valueColor: [13, 79, 98] },
    red: { color: [251, 236, 235], valueColor: [189, 81, 71] },
    amber: { color: [255, 244, 223], valueColor: [169, 104, 33] },
    green: { color: [232, 247, 239], valueColor: [13, 128, 108] },
    blue: { color: [232, 242, 250], valueColor: [13, 113, 128] },
    slate: { color: [246, 250, 251], valueColor: [16, 42, 67] },
  };
  const explicitMetrics = summaryCards?.filter(card => String(card.label).trim()).map(card => ({ label: String(card.label), value: String(card.value), ...(toneColors[card.tone ?? "slate"] ?? toneColors.slate) }));
  const metrics = explicitMetrics?.length ? explicitMetrics : metricEntries;
  doc.setFillColor(13, 79, 98);
  doc.rect(0, 0, pageWidth, 8, "F");
  if (logo) {
    try { doc.addImage(logo, getPdfImageFormat(logo), left, 22, 38, 38); } catch { /* Keep report usable if logo is invalid. */ }
  }
  doc.setTextColor(16, 42, 67);
  doc.setFont(getArabicPdfFont(doc), "bold");
  doc.setFontSize(20);
  doc.text(shapeArabic(doc, isCustomer ? "كشف حساب عميل / جهة" : "كشف حساب مورد"), pageWidth / 2, 31, { align: "center" });
  doc.setFontSize(9);
  doc.setTextColor(106, 126, 139);
  doc.text(shapeArabic(doc, "تقرير تفصيلي للحركات والكميات"), pageWidth / 2, 47, { align: "center" });
  doc.setDrawColor(177, 203, 211);
  doc.setLineWidth(0.8);
  doc.line(left, 59, right, 59);
  doc.setDrawColor(13, 79, 98);
  doc.setLineWidth(2.2);
  doc.line(pageWidth / 2 - 38, 59, pageWidth / 2 + 38, 59);
  doc.setTextColor(16, 42, 67);
  doc.setFont(getArabicPdfFont(doc), "bold");
  doc.setFontSize(9);
  doc.text(shapeArabic(doc, "تاريخ التقرير"), right, 27, { align: "right" });
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text(getReportHeaderDate(date), right, 42, { align: "right" });
  doc.setFont(getArabicPdfFont(doc), "bold");
  doc.setFillColor(232, 247, 246);
  doc.setDrawColor(158, 217, 225);
  doc.roundedRect(left, 68, right - left, 48, 8, 8, "FD");
  doc.setTextColor(13, 113, 128);
  doc.setFontSize(9);
  doc.text(shapeArabic(doc, isCustomer ? "العميل / الجهة" : "المورد"), right - 14, 87, { align: "right" });
  doc.setTextColor(16, 42, 67);
  doc.setFontSize(entityName.length > 42 ? 12 : 15);
  doc.text(shapeArabic(doc, entityName || "—"), right - 14, 105, { align: "right", maxWidth: right - left - 145 });
  const metricY = 128;
  const gap = 10;
  const columnsPerRow = metrics.length > 4 ? 4 : metrics.length > 2 ? 3 : 2;
  const metricWidth = (right - left - gap * (columnsPerRow - 1)) / columnsPerRow;
  const metricHeight = 30;
  const rowGap = 8;
  metrics.forEach((metric, index) => {
    const column = index % columnsPerRow;
    const row = Math.floor(index / columnsPerRow);
    const x = left + column * (metricWidth + gap);
    const y = metricY + row * (metricHeight + rowGap);
    doc.setFillColor(...metric.color);
    doc.setDrawColor(224, 234, 237);
    doc.roundedRect(x, y, metricWidth, metricHeight, 6, 6, "FD");
    doc.setTextColor(120, 144, 156);
    doc.setFontSize(8);
    doc.text(shapeArabic(doc, metric.label), x + metricWidth - 10, y + 11, { align: "right" });
    doc.setTextColor(...metric.valueColor);
    doc.setFontSize(11);
    doc.text(shapeArabic(doc, metric.value), x + metricWidth - 10, y + 24, { align: "right" });
  });
  return metricY + Math.ceil(metrics.length / columnsPerRow) * metricHeight + (Math.ceil(metrics.length / columnsPerRow) - 1) * rowGap;
}

export function selectExportColumns(keys: readonly ExportColumnKey[], requested?: ExportColumnKey[]) { return requested?.length ? requested.filter(key => keys.some(allowed => allowed === key)) : [...keys]; }
function selected(keys: readonly ExportColumnKey[], requested?: ExportColumnKey[]) { return selectExportColumns(keys, requested); }

export async function buildInventoryExcel(rows: InventoryExportItem[], options: { columns?: ExportColumnKey[] } = {}) {
  const sortedRows = sortInventoryRowsByCategory(rows);
  const keys = selected(inventoryExportColumns, options.columns);
  const ExcelJS = await loadExcelJs();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Smart Inventory";
  workbook.created = new Date();
  workbook.modified = new Date();
  const sheet = workbook.addWorksheet("الأصناف والمخزون", {
    views: [{ rightToLeft: true, showGridLines: false, zoomScale: 90 }],
    properties: { defaultRowHeight: 22 },
  });
  const defs: Record<string, { header: string; key: string; width: number }> = {
    code: { header: labels.code, key: "code", width: 15 },
    name: { header: labels.name, key: "name", width: 38 },
    category: { header: labels.category, key: "category", width: 22 },
    itemStatus: { header: labels.itemStatus, key: "itemStatus", width: 22 },
    unit: { header: labels.unit, key: "unit", width: 13 },
    currentStock: { header: labels.currentStock, key: "currentStock", width: 17 },
    reorderLevel: { header: labels.reorderLevel, key: "reorderLevel", width: 15 },
    unitPrice: { header: labels.unitPrice, key: "unitPrice", width: 16 },
    totalValue: { header: labels.totalValue, key: "totalValue", width: 20 },
    image: { header: labels.image, key: "image", width: 15 },
    cartonCount: { header: labels.cartonCount, key: "cartonCount", width: 16 },
    palletCount: { header: labels.palletCount, key: "palletCount", width: 16 },
  };
  const titleRow = 1;
  const subtitleRow = 2;
  const headerRow = 4;
  const dataStartRow = headerRow + 1;
  const lastColumn = keys.length;
  sheet.mergeCells(titleRow, 1, titleRow, lastColumn);
  sheet.mergeCells(subtitleRow, 1, subtitleRow, lastColumn);
  const title = sheet.getCell(titleRow, 1);
  title.value = "تقرير الأصناف والمخزون - Smart Inventory";
  title.font = { name: "Arial", size: 16, bold: true, color: { argb: "FFFFFFFF" } };
  title.alignment = { horizontal: "center", vertical: "middle" };
  title.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0D4F62" } };
  sheet.getRow(titleRow).height = 32;
  const subtitle = sheet.getCell(subtitleRow, 1);
  subtitle.value = `تاريخ التقرير: ${new Date().toLocaleDateString("ar-EG")}  ·  عدد الأصناف: ${sortedRows.length}`;
  subtitle.font = { name: "Arial", size: 10, italic: true, color: { argb: "FF536B78" } };
  subtitle.alignment = { horizontal: "right", vertical: "middle" };
  subtitle.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8F1F2" } };
  sheet.getRow(subtitleRow).height = 24;
  sheet.getRow(3).height = 8;
  keys.forEach((key, index) => {
    const column = sheet.getColumn(index + 1);
    column.width = defs[key].width;
    column.key = key;
    column.header = defs[key].header;
  });
  const header = sheet.getRow(headerRow);
  header.values = keys.map(key => defs[key].header);
  header.height = 30;
  header.eachCell({ includeEmpty: false }, cell => {
    cell.font = { name: "Arial", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0D4F62" } };
    cell.border = { bottom: { style: "medium", color: { argb: "FF0D7180" } } };
  });
  const numberKeys = new Set(["currentStock", "cartonCount", "palletCount", "reorderLevel"]);
  const moneyKeys = new Set(["unitPrice", "totalValue"]);
  for (const row of sortedRows) {
    const excelRow = sheet.addRow(Object.fromEntries(keys.map(key => [
      key,
      key === "totalValue" ? Number((Number(row.currentStock ?? 0) * Number(row.unitPrice ?? 0)).toFixed(2))
        : key === "image" ? (row.imageUrl ? { text: "فتح الصورة", hyperlink: row.imageUrl, tooltip: row.imageUrl } : "—")
        : (key === "cartonCount" || key === "palletCount") ? (row[key] ?? calculateInventoryPackaging(row)[key] ?? "—")
        : key === "itemStatus" ? getInventoryItemStatusLabel(row.itemStatus, row.condition)
        : row[key as keyof InventoryExportItem] ?? "—",
    ])));
    const wrappedLineCount = keys.reduce((maxLines, key, index) => {
      if (!["name", "category", "itemStatus"].includes(key)) return maxLines;
      const textLength = String(excelRow.getCell(index + 1).value ?? "").length;
      return Math.max(maxLines, Math.ceil(Math.max(1, textLength) / defs[key].width));
    }, 1);
    excelRow.height = Math.max(28, wrappedLineCount * 15 + 8);
    excelRow.eachCell({ includeEmpty: true }, (cell, columnNumber) => {
      const key = keys[columnNumber - 1];
      cell.font = { name: "Arial", size: 10, color: { argb: "FF102A43" } };
      cell.alignment = { horizontal: key === "name" || key === "category" ? "right" : "center", vertical: "middle", wrapText: true };
      cell.border = { bottom: { style: "hair", color: { argb: "FFDCE7EE" } } };
      if (numberKeys.has(key)) cell.numFmt = "#,##0.###";
      if (moneyKeys.has(key)) cell.numFmt = '#,##0.00';
      if (key === "image") cell.font = { name: "Arial", size: 9, italic: true, color: { argb: "FF0D7180" } };
      if (excelRow.number % 2 === 0) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF6FAFB" } };
    });
    for (const imageKey of ["image"] as const) {
      const url = imageKey === "image" ? row.imageUrl : null;
      if (keys.includes(imageKey) && url) {
        const asset = await fetchImageAsset(url);
        if (asset) {
          const imageId = workbook.addImage({ buffer: asset.buffer, extension: asset.extension });
          sheet.addImage(imageId, { tl: { col: keys.indexOf(imageKey), row: excelRow.number - 1 }, ext: { width: 52, height: 52 } });
          excelRow.height = Math.max(excelRow.height ?? 28, 44);
        }
      }
    }
  }
  const totalRow = dataStartRow + sortedRows.length;
  const total = sheet.getRow(totalRow);
  total.getCell(1).value = "الإجمالي";
  keys.forEach((key, index) => {
    const cell = total.getCell(index + 1);
    if (key === "currentStock" || key === "totalValue") cell.value = { formula: `SUM(${sheet.getColumn(index + 1).letter}${dataStartRow}:${sheet.getColumn(index + 1).letter}${Math.max(dataStartRow, totalRow - 1)})` };
    cell.font = { name: "Arial", size: 10, bold: true, color: { argb: "FF0D4F62" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDCEBF0" } };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.border = { top: { style: "medium", color: { argb: "FF0D7180" } } };
    if (numberKeys.has(key)) cell.numFmt = "#,##0.###";
    if (moneyKeys.has(key)) cell.numFmt = '#,##0.00';
  });
  total.height = 28;
  sheet.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: Math.max(headerRow, totalRow - 1), column: lastColumn } };
  sheet.views = [{ rightToLeft: true, showGridLines: false, state: "frozen", ySplit: headerRow, zoomScale: 90 }];
  sheet.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.25, right: 0.25, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } };
  sheet.pageSetup.printTitlesRow = `${headerRow}:${headerRow}`;
  sheet.headerFooter.oddFooter = "&LSmart Inventory&Cصفحة &P من &N&R& D";
  return workbook;
}
export async function downloadInventoryExcel(rows: InventoryExportItem[], options: { columns?: ExportColumnKey[] } = {}) { const workbook = await buildInventoryExcel(rows, options); const output = await workbook.xlsx.writeBuffer(); downloadBlobFile(new Blob([output], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "smart-inventory-stock.xlsx"); }

export async function buildItemCardExcel(card: ItemCardPdfData, options: { movementFilter?: "all" | "إضافة" | "صرف" | "مرتجع" | "تحويل"; includePermitColumn?: boolean; includeUnitPrice?: boolean; includeTotalValue?: boolean; includeTotalsRow?: boolean } = {}) {
  const ExcelJS = await loadExcelJs(); const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("كارت الصنف", { views: [{ rightToLeft: true }] });
  sheet.addRow([`كارت صنف تفصيلي - ${card.item.name ?? "—"}`]);
  sheet.addRow(["الكود", card.item.code ?? "—", "الوحدة", card.item.unit ?? "—", "الرصيد الحالي", Number(card.item.currentStock ?? 0)]);
  sheet.addRow(["الرصيد الأولي", Number(card.item.initialStock ?? 0), "سعر الوحدة", Number(card.item.unitPrice ?? 0)]);
  const allRows = buildItemCardMovementRows(card);
  const rows = options.movementFilter && options.movementFilter !== "all" ? allRows.filter(row => row.movement === options.movementFilter) : allRows;
  const columns = ["date", "detail", "purpose", ...(options.includePermitColumn ? ["permitNumber"] : []), "movement", "openingStock", "addition", "returned", "disbursement", "runningStock", ...(options.includeUnitPrice !== false ? ["unitPrice"] : []), ...(options.includeTotalValue !== false ? ["totalValue"] : [])] as const;
  const labels: Record<typeof columns[number], string> = { date: "التاريخ", detail: "البيان", purpose: "اللُّزوم", permitNumber: "رقم الإذن", movement: "الحركة", openingStock: "الرصيد الأول", addition: "الإضافة", returned: "المرتجع", disbursement: "الصرف", runningStock: "الرصيد الإجمالي", unitPrice: "السعر", totalValue: "إجمالي السعر" };
  const values: Record<typeof columns[number], (row: ItemCardMovementPdfRow) => string | number> = { date: row => row.date, detail: row => row.detail, purpose: row => row.purpose || "—", permitNumber: row => row.permitNumber, movement: row => row.movement, openingStock: row => row.openingStock === null ? "—" : row.openingStock, addition: row => row.addition || "—", returned: row => row.returned || "—", disbursement: row => row.disbursement || "—", runningStock: row => row.runningStock === null ? "—" : row.runningStock, unitPrice: row => row.unitPrice, totalValue: row => row.totalValue };
  const headerRow = sheet.addRow(columns.map(key => labels[key]));
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0D4F62" } };
  sheet.columns = columns.map(key => ({ header: labels[key], key, width: key === "date" ? 14 : key === "detail" ? 34 : key === "permitNumber" ? 16 : key === "movement" ? 14 : 16 }));
  rows.forEach(row => { const excelRow = sheet.addRow(columns.map(key => values[key](row))); excelRow.alignment = { vertical: "middle", horizontal: "right", wrapText: true }; excelRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: row.movement === "رصيد أولي" ? "FFE8F2FA" : row.movement === "إضافة" ? "FFE8F7EF" : row.movement === "صرف" ? "FFFFE8ED" : row.movement === "مرتجع" ? "FFFFF7E0" : "FFE8F2FA" } }; });
  const excelTotals = { addition: rows.reduce((sum, row) => sum + row.addition, 0), returned: rows.reduce((sum, row) => sum + row.returned, 0), disbursement: rows.reduce((sum, row) => sum + row.disbursement, 0), totalValue: rows.reduce((sum, row) => sum + row.totalValue, 0) };
  const excelFinalStock = Number(card.item.currentStock ?? rows.at(-1)?.runningStock ?? card.item.initialStock ?? 0); const excelTotalRow = { date: "", detail: "الإجمالي", purpose: "", movement: "", openingStock: null, addition: Number(excelTotals.addition.toFixed(3)), returned: Number(excelTotals.returned.toFixed(3)), disbursement: Number(excelTotals.disbursement.toFixed(3)), runningStock: Number(excelFinalStock.toFixed(3)), unitPrice: 0, totalValue: Number(excelTotals.totalValue.toFixed(2)), permitNumber: "" } as unknown as ItemCardMovementPdfRow;
  if (options.includeTotalsRow !== false) { const totalExcelRow = sheet.addRow(columns.map(key => values[key](excelTotalRow))); totalExcelRow.font = { bold: true, color: { argb: "FF102A43" } }; totalExcelRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDCEBF0" } }; totalExcelRow.alignment = { vertical: "middle", horizontal: "right", wrapText: true }; }
  sheet.getRow(1).font = { name: "Arial", bold: true, size: 16, color: { argb: "FFFFFFFF" } };
  sheet.getRow(1).alignment = { horizontal: "center", vertical: "middle" };
  sheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0D4F62" } };
  sheet.getRow(1).height = 32;
  sheet.mergeCells(1, 1, 1, columns.length);
  sheet.mergeCells(2, 2, 2, 3);
  sheet.mergeCells(2, 5, 2, columns.length);
  sheet.mergeCells(3, 2, 3, 3);
  for (let rowNumber = 2; rowNumber <= 3; rowNumber += 1) { sheet.getRow(rowNumber).eachCell({ includeEmpty: true }, cell => { cell.font = { name: "Arial", size: 10, bold: true, color: { argb: "FF536B78" } }; cell.alignment = { horizontal: "right", vertical: "middle", wrapText: true }; cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8F1F2" } }; }); sheet.getRow(rowNumber).height = 24; }
  headerRow.height = 30; headerRow.eachCell({ includeEmpty: true }, cell => { cell.font = { name: "Arial", size: 10, bold: true, color: { argb: "FFFFFFFF" } }; cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true }; cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0D4F62" } }; cell.border = { bottom: { style: "medium", color: { argb: "FF0D7180" } } }; });
  sheet.eachRow((row, rowNumber) => { if (rowNumber < 5) return; row.eachCell({ includeEmpty: true }, cell => { cell.font = { name: "Arial", size: 10, color: { argb: "FF102A43" } }; cell.alignment = { horizontal: "right", vertical: "middle", wrapText: true }; cell.border = { bottom: { style: "hair", color: { argb: "FFDCE7EE" } } }; if (rowNumber % 2 === 1) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF6FAFB" } }; }); });
  columns.forEach((key, index) => { sheet.getColumn(index + 1).width = key === "detail" ? 38 : key === "purpose" ? 28 : key === "date" ? 14 : key === "movement" ? 14 : key === "permitNumber" ? 16 : ["unitPrice", "totalValue"].includes(key) ? 16 : 15; });
  sheet.autoFilter = { from: { row: 4, column: 1 }, to: { row: sheet.rowCount - 1, column: columns.length } }; sheet.views = [{ rightToLeft: true, showGridLines: false, state: "frozen", ySplit: 4, zoomScale: 90 }]; sheet.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.25, right: 0.25, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } }; sheet.pageSetup.printTitlesRow = "4:4"; sheet.headerFooter.oddFooter = "&LSmart Inventory&Cصفحة &P من &N&R& D";
  return workbook;
}

export async function downloadItemCardExcel(card: ItemCardPdfData, options: { movementFilter?: "all" | "إضافة" | "صرف" | "مرتجع" | "تحويل"; includePermitColumn?: boolean; includeUnitPrice?: boolean; includeTotalValue?: boolean; includeTotalsRow?: boolean; fileName?: string } = {}) { const workbook = await buildItemCardExcel(card, options); const output = await workbook.xlsx.writeBuffer(); downloadBlobFile(new Blob([output], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), options.fileName ?? `smart-inventory-item-card-${card.item.code ?? "report"}.xlsx`); }

async function downloadMovementExcelLegacy(rows: MovementExportItem[], options: { columns?: ExportColumnKey[] } = {}) { const keys = selected(movementExportColumns, options.columns); const ExcelJS = await loadExcelJs(); const workbook = new ExcelJS.Workbook(); const sheet = workbook.addWorksheet("حركات المخزون", { views: [{ rightToLeft: true }] }); const defs: Record<string, { header: string; key: string; width: number }> = { type: { header: labels.type, key: "type", width: 14 }, date: { header: labels.date, key: "date", width: 14 }, eznNum: { header: labels.eznNum, key: "eznNum", width: 16 }, itemCode: { header: labels.itemCode, key: "itemCode", width: 16 }, name: { header: labels.name, key: "name", width: 28 }, quantity: { header: labels.quantity, key: "quantity", width: 14 }, additionPurpose: { header: labels.additionPurpose, key: "additionPurpose", width: 28 }, disbursementPurpose: { header: labels.disbursementPurpose, key: "disbursementPurpose", width: 28 }, returnPurpose: { header: labels.returnPurpose, key: "returnPurpose", width: 28 }, detail: { header: labels.detail, key: "detail", width: 24 }, unitPrice: { header: labels.unitPrice, key: "unitPrice", width: 14 }, totalValue: { header: labels.totalValue, key: "totalValue", width: 18 }, image: { header: labels.image, key: "image", width: 15 }, documentImage: { header: labels.documentImage, key: "documentImage", width: 15 } }; sheet.columns = keys.map(key => defs[key]); sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } }; sheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0D4F62" } }; for (const row of rows) { const excelRow = sheet.addRow(Object.fromEntries(keys.map(key => [key, key === "totalValue" ? row.totalValue : key === "image" ? (row.imageUrl ? "مضمنة" : "—") : key === "documentImage" ? (row.documentImageUrl ? "مضمنة" : "—") : key === "detail" ? movementDetail(row) : key === "additionPurpose" ? (row.additionPurpose || "—") : key === "disbursementPurpose" ? (formatDisbursementPurpose(row.disbursementPurpose) || "—") : key === "returnPurpose" ? (row.returnPurpose || "—") : row[key as keyof MovementExportItem]]))); for (const imageKey of ["image", "documentImage"] as const) { const url = imageKey === "image" ? row.imageUrl : row.documentImageUrl; if (keys.includes(imageKey) && url) { const asset = await fetchImageAsset(url); if (asset) { const imageId = workbook.addImage({ buffer: asset.buffer, extension: asset.extension }); sheet.addImage(imageId, { tl: { col: keys.indexOf(imageKey), row: excelRow.number - 1 }, ext: { width: 58, height: 58 } }); excelRow.height = 48; } } } } const output = await workbook.xlsx.writeBuffer(); downloadBlobFile(new Blob([output], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "smart-inventory-disbursements-returns.xlsx"); }

async function pdfTable(rows: Array<Record<string, unknown>>, keys: readonly ExportColumnKey[], filename: string, title: string, logo?: string | null) { const { jsPDF, autoTable } = await loadPdfTools(); const visualKeys = [...keys].reverse(); const doc = await configureArabicPdf(new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" })); drawPdfWatermark(doc, logo); logoAndDate(doc, title, logo); autoTable(doc, { startY: 72, head: [visualKeys.map(key => shapeArabic(doc, labels[key]))], body: rows.map(row => visualKeys.map(key => key === "image" ? (row.imageUrl ? "" : "—") : key === "documentImage" ? (row.documentImageUrl ? "" : "—") : shapeArabic(doc, key === "date" ? formatPdfMovementDate(row.date) : String(key === "detail" ? movementDetail(row as MovementExportItem) : row[key] ?? "—")))), styles: { font: getArabicPdfFont(doc), fontStyle: "bold", fontSize: 8.5, cellPadding: 6, halign: "right", textColor: [16, 42, 67], lineColor: [137, 162, 172], lineWidth: 0.55}, headStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], lineColor: [0, 0, 0], lineWidth: 0.6, font: getArabicPdfFont(doc), fontStyle: "bold", fontSize: 9, halign: "center" }, willDrawPage: data => { if (data.pageNumber > 1) drawPdfWatermark(doc, logo); }, didDrawCell: data => { if (data.section === "body" && ["image", "documentImage"].includes(visualKeys[data.column.index])) { const image = data.column.index >= 0 ? (visualKeys[data.column.index] === "image" ? rows[data.row.index].imageDataUrl : rows[data.row.index].documentImageDataUrl) : null; if (image) doc.addImage(String(image), getPdfImageFormat(String(image)), data.cell.x + 3, data.cell.y + 3, 34, 34); } } }); savePdfFile(doc, filename); }

async function resolveLogo(logo?: string | null) { if (!logo) return null; if (logo.startsWith("data:")) return logo; return (await fetchImageAsset(logo))?.dataUrl ?? null; }

function drawPdfWatermark(doc: jsPDF, logo?: string | null, opacity = 0.08, scale = 0.42, position: "center" | "top" | "bottom" = "center", repeat = false) {
  if (!logo) return;
  const pdf = doc as jsPDF & { GState?: new (options: { opacity: number }) => unknown; setGState?: (state: unknown) => void; saveGraphicsState?: () => void; restoreGraphicsState?: () => void };
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const safeOpacity = Math.max(0.02, Math.min(0.25, opacity));
  const safeScale = Math.max(0.2, Math.min(0.8, scale));
  const size = Math.min(width, height) * safeScale;
  const x = (width - size) / 2;
  const y = position === "top" ? Math.max(36, height * 0.12) : position === "bottom" ? Math.max(36, height - size - height * 0.12) : (height - size) / 2;
  pdf.saveGraphicsState?.();
  if (pdf.GState && pdf.setGState) pdf.setGState(new pdf.GState({ opacity: safeOpacity }));
  doc.addImage(logo, getPdfImageFormat(logo), x, y, size, size);
  pdf.restoreGraphicsState?.();
  if (repeat) {
    const offsets = position === "center" ? [[width * 0.18, height * 0.2], [width * 0.58, height * 0.62]] : position === "top" ? [[width * 0.18, height * 0.56], [width * 0.58, height * 0.56]] : [[width * 0.18, height * 0.12], [width * 0.58, height * 0.12]];
    for (const [repeatX, repeatY] of offsets) {
      pdf.saveGraphicsState?.();
      if (pdf.GState && pdf.setGState) pdf.setGState(new pdf.GState({ opacity: safeOpacity }));
      doc.addImage(logo, "PNG", repeatX, repeatY, size * 0.52, size * 0.52);
      pdf.restoreGraphicsState?.();
    }
  }
}
export type ExecutiveForecastPdfRow = {
  code: string;
  name: string;
  daysOfCover?: number | null;
  suggestedOrderQty?: number | null;
  abcClass?: string | null;
  severity?: string | null;
};

async function cropPdfImageToSquare(dataUrl: string, size = 96) {
  try {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = size; canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context || !image.naturalWidth || !image.naturalHeight) return dataUrl;
    const scale = Math.max(size / image.naturalWidth, size / image.naturalHeight);
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    context.fillStyle = "#f1f6f7";
    context.fillRect(0, 0, size, size);
    context.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
    return canvas.toDataURL("image/jpeg", 0.82);
  } catch { return dataUrl; }
}

export async function buildInventoryPdf(rows: InventoryExportItem[] | null | undefined, options: { columns?: ExportColumnKey[]; logo?: string | null; date?: Date; title?: string; summary?: string | string[]; includeCategoryValueChart?: boolean; executiveForecasts?: ExecutiveForecastPdfRow[]; excludeZeroStock?: boolean; categoryFilter?: string | string[]; watermarkOpacity?: number; watermarkScale?: number; watermarkPosition?: "center" | "top" | "bottom"; watermarkRepeat?: boolean; watermarkEnabled?: boolean } = {}) {
  const { jsPDF, autoTable } = await loadPdfTools();
  const rawRows = Array.isArray(rows) ? rows : [];
  const safeRows = sortInventoryRowsByCategory(filterInventoryExportRows(rawRows.filter((row): row is InventoryExportItem => Boolean(row && typeof row === "object" && Object.values(row).some(value => value !== null && value !== undefined && String(value).trim() !== ""))), { category: options.categoryFilter, excludeZeroStock: options.excludeZeroStock !== false }));
  const isExecutive = Boolean(options.executiveForecasts);
  const forecastByCode = new Map((options.executiveForecasts ?? []).map(row => [String(row.code), row]));
  const keys = selected(inventoryExportColumns, options.columns);
  const executiveKeys = ["code", "name", "category", "currentStock", "coverageDays", "suggestedOrderQty", "abcClass", "image"];
  const tableKeys = (isExecutive ? executiveKeys : keys) as string[];
  const pdfLabels: Record<string, string> = { ...labels, coverageDays: "أيام التغطية", suggestedOrderQty: "الكمية المقترحة", abcClass: "ABC" };
  const includeImages = tableKeys.includes("image");
  const enriched = await Promise.all(safeRows.map(async row => {
    let imageDataUrl: string | undefined;
    if (includeImages && row.imageUrl) { try { const asset = await fetchImageAsset(row.imageUrl); imageDataUrl = asset?.dataUrl ? await cropPdfImageToSquare(asset.dataUrl) : undefined; } catch { imageDataUrl = undefined; } }
    const currentStock = Number.isFinite(Number(row.currentStock)) ? Number(row.currentStock) : 0;
    const unitPrice = Number.isFinite(Number(row.unitPrice)) ? Number(row.unitPrice) : 0;
    const forecast = forecastByCode.get(String(row.code));
    const packaging = calculateInventoryPackaging({ ...row, currentStock });
    return { ...row, currentStock, unitPrice, cartonCount: row.cartonCount ?? packaging.cartonCount, palletCount: row.palletCount ?? packaging.palletCount, totalValue: Number((currentStock * unitPrice).toFixed(2)), imageDataUrl, coverageDays: forecast?.daysOfCover ?? null, suggestedOrderQty: forecast?.suggestedOrderQty ?? null, abcClass: forecast?.abcClass ?? "—", severity: forecast?.severity ?? null };
  }));
  const severityRank: Record<string, number> = { critical: 0, warning: 1, watch: 2, ok: 3 };
  if (isExecutive) enriched.sort((left, right) => (severityRank[left.severity ?? "ok"] ?? 4) - (severityRank[right.severity ?? "ok"] ?? 4) || (Number(left.coverageDays ?? 999999) - Number(right.coverageDays ?? 999999)) || String(left.name).localeCompare(String(right.name), "ar"));
  const doc = await configureArabicPdf(new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" }));
  const resolvedLogo = await resolveLogo(options.logo);
  const watermarkLogo = options.watermarkEnabled === false ? null : resolvedLogo;
  drawPdfWatermark(doc, watermarkLogo, options.watermarkOpacity, options.watermarkScale, options.watermarkPosition, options.watermarkRepeat);
  logoAndDate(doc, options.title ?? "تقرير المخزون - Smart Inventory", resolvedLogo, options.date, options.summary);
  let contentY = getReportHeaderHeight(options.summary);
  const balanceTotals = summarizeInventoryBalanceTotals(enriched);
  const categoryFilterValues = (Array.isArray(options.categoryFilter) ? options.categoryFilter : options.categoryFilter == null ? [] : [options.categoryFilter])
    .map(category => String(category ?? "").trim()).filter(category => category && category !== "all");
  const rowCategories = Array.from(new Set(enriched.map(row => String(row.category ?? "").trim()).filter(Boolean))).sort((left, right) => left.localeCompare(right, "ar"));
  const categorySummary = categoryFilterValues.length
    ? categoryFilterValues.join("، ")
    : options.categoryFilter !== undefined ? "كل التصنيفات" : rowCategories.join("، ") || "بدون تصنيف";
  const cardGap = 8;
  const cardWidth = (doc.internal.pageSize.getWidth() - 72 - cardGap * 2) / 3;
  doc.setFont(getArabicPdfFont(doc), "bold"); doc.setFontSize(8.2);
  const categoryLines = doc.splitTextToSize(categorySummary, cardWidth - 18) as string[];
  const cardHeight = Math.max(56, 30 + categoryLines.length * 10);
  const summaryCards = [
    { kind: "balances", label: "إجمالي الرصيد", color: [255, 248, 235] as [number, number, number] },
    { kind: "categories", label: "التصنيفات المفلترة", color: [232, 247, 246] as [number, number, number] },
    { kind: "count", label: "الأصناف بعد الفلترة", color: [232, 242, 250] as [number, number, number] },
  ] as const;
  summaryCards.forEach((card, index) => {
    const x = 36 + index * (cardWidth + cardGap);
    doc.setFillColor(...card.color); doc.setDrawColor(...PDF_THEME.line); doc.roundedRect(x, contentY + 2, cardWidth, cardHeight, 6, 6, "FD");
    doc.setFont(getArabicPdfFont(doc), "bold"); doc.setFontSize(7.5); doc.setTextColor(...PDF_THEME.muted); doc.text(shapeArabic(doc, card.label), x + cardWidth / 2, contentY + 14, { align: "center" });
    doc.setTextColor(...PDF_THEME.ink);
    if (card.kind === "balances") {
      doc.setFontSize(8.8);
      doc.text(shapeArabic(doc, `إجمالي الرصيد بالعدد: ${formatQuantity(balanceTotals.count)}`), x + cardWidth / 2, contentY + 31, { align: "center", maxWidth: cardWidth - 14 });
      doc.text(shapeArabic(doc, `إجمالي الرصيد بالمتر: ${formatQuantity(balanceTotals.meters)}`), x + cardWidth / 2, contentY + 45, { align: "center", maxWidth: cardWidth - 14 });
    } else if (card.kind === "categories") {
      doc.setFontSize(categoryLines.length > 2 ? 7 : 8.2);
      categoryLines.forEach((line, lineIndex) => doc.text(shapeArabic(doc, line), x + cardWidth / 2, contentY + 30 + lineIndex * 10, { align: "center", maxWidth: cardWidth - 18 }));
    } else {
      doc.setFontSize(11);
      doc.text(shapeArabic(doc, formatQuantity(enriched.length)), x + cardWidth / 2, contentY + 36, { align: "center" });
    }
  });
  contentY += cardHeight + 12;
  if (isExecutive && options.executiveForecasts?.length) {
    const forecastRows = options.executiveForecasts.slice(0, 8);
    doc.setFont(getArabicPdfFont(doc), "bold"); doc.setFontSize(11); doc.setTextColor(16, 42, 67);
    doc.text(shapeArabic(doc, "الأصناف الحرجة المتوقعة — أعلى 8"), doc.internal.pageSize.getWidth() - 36, contentY + 8, { align: "right" });
    autoTable(doc, { startY: contentY + 16, margin: { left: 36, right: 36, bottom: 44 }, tableWidth: doc.internal.pageSize.getWidth() - 72, head: [["ABC", "الكمية المقترحة", "أيام التغطية", "الصنف", "الكود"].map(value => shapeArabic(doc, value))], body: forecastRows.map(row => [row.abcClass || "—", row.suggestedOrderQty == null ? "—" : Number(row.suggestedOrderQty).toFixed(2), row.daysOfCover == null ? "غير محدد" : Number(row.daysOfCover).toFixed(1), shapeArabic(doc, formatPdfItemName(row.name)), String(row.code)]), styles: { font: getArabicPdfFont(doc), fontSize: 8.2, fontStyle: "bold", cellPadding: 4, halign: "right", overflow: "linebreak", textColor: [16, 42, 67], lineColor: [197, 216, 222], lineWidth: 0.45 }, headStyles: { fillColor: [248, 250, 252], textColor: [16, 42, 67], lineColor: [148, 163, 184], lineWidth: 0.6, font: getArabicPdfFont(doc), fontStyle: "bold", halign: "center" }, columnStyles: { 0: { cellWidth: 48, halign: "center" }, 1: { cellWidth: 86, halign: "center" }, 2: { cellWidth: 76, halign: "center" }, 3: { cellWidth: 230, halign: "right" }, 4: { cellWidth: 70, halign: "center" } }, alternateRowStyles: { fillColor: [246, 250, 251] }, didParseCell: data => { if (data.section === "body" && data.column.index === 0) data.cell.styles.textColor = [13, 113, 128]; }, willDrawPage: data => { if (data.pageNumber > 1) drawPdfWatermark(doc, watermarkLogo, options.watermarkOpacity, options.watermarkScale, options.watermarkPosition, options.watermarkRepeat); } });
    contentY = ((doc as jsPDF & { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? contentY + 80) + 12;
  }
  if (options.includeCategoryValueChart && enriched.length) {
    const totals = new Map<string, number>();
    enriched.forEach(row => { const category = String(row.category || "بدون تصنيف"); totals.set(category, (totals.get(category) ?? 0) + Number(row.totalValue)); });
    const sorted = Array.from(totals.entries()).sort((left, right) => right[1] - left[1]);
    const chartRows = sorted.length > 7 ? [...sorted.slice(0, 6), ["أخرى", sorted.slice(6).reduce((sum, [, value]) => sum + value, 0)] as [string, number]] : sorted;
    const chartMax = Math.max(...chartRows.map(([, value]) => Math.abs(value)), 1);
    const chartLeft = 36; const chartRight = doc.internal.pageSize.getWidth() - 36; const chartTop = contentY + 4; const chartHeight = 32 + chartRows.length * 15;
    doc.setFillColor(248, 252, 253); doc.setDrawColor(220, 231, 238); doc.roundedRect(chartLeft, chartTop, chartRight - chartLeft, chartHeight, 7, 7, "FD");
    doc.setTextColor(16, 42, 67); doc.setFont(getArabicPdfFont(doc), "bold"); doc.setFontSize(10); doc.text(shapeArabic(doc, "توزيع القيمة المالية حسب التصنيف"), chartRight - 12, chartTop + 15, { align: "right" });
    const labelRight = chartRight - 12; const valueX = chartLeft + 12; const barLeft = chartLeft + 116; const barRight = chartRight - 150; const barMaxWidth = Math.max(70, barRight - barLeft);
    chartRows.forEach(([category, value], index) => { const y = chartTop + 25 + index * 15; const width = Math.max(2, (Math.abs(value) / chartMax) * barMaxWidth); doc.setFillColor(13, 113, 128); doc.roundedRect(barRight - width, y, width, 8, 3, 3, "F"); doc.setTextColor(71, 91, 105); doc.setFontSize(7.2); doc.text(shapeArabic(doc, category), labelRight, y + 6, { align: "right" }); doc.setTextColor(16, 42, 67); doc.setFont("helvetica", "bold"); doc.text(formatPdfCurrency(value), valueX, y + 6, { align: "left" }); doc.setFont(getArabicPdfFont(doc), "bold"); });
    contentY = chartTop + chartHeight + 10;
  }
  const valueFor = (row: typeof enriched[number], key: string) => key === "itemStatus" ? getInventoryItemStatusLabel(row.itemStatus, row.condition) : key === "totalValue" ? row.totalValue : (key === "cartonCount" || key === "palletCount") ? (row[key] ?? "—") : key === "image" ? (row.imageDataUrl ? "" : "—") : key === "coverageDays" ? (row.coverageDays == null ? "—" : Number(row.coverageDays).toFixed(1)) : key === "suggestedOrderQty" ? (row.suggestedOrderQty == null ? "—" : Number(row.suggestedOrderQty).toFixed(2)) : key === "abcClass" ? row.abcClass : row[key as keyof typeof row] ?? "—";
  const body = enriched.map(row => tableKeys.map(key => key === "image" ? (row.imageDataUrl ? "" : "—") : key === "code" ? isolatePdfLatinRuns(String(valueFor(row, key))) : shapeArabic(doc, key === "name" ? formatPdfItemName(valueFor(row, key)) : String(valueFor(row, key)))));
  const pageWidth = doc.internal.pageSize.getWidth(); const tableWidth = pageWidth - 72;
  const widths: Record<string, number> = isExecutive ? { code: 62, name: 178, category: 92, currentStock: 72, coverageDays: 72, suggestedOrderQty: 82, abcClass: 42, image: 38 } : {};
  const defaultWidth = (key: string) => widths[key] ?? Math.max(46, Math.min(key === "name" ? 190 : 92, 48 + Math.max(0, String(pdfLabels[key] ?? key).length - 5) * 4));
  // اسم الصنف يحتاج مساحة أكبر من الأرقام والكود. لا نضغطه عند ازدحام
  // الأعمدة؛ نضغط الأعمدة الأخرى أولًا حتى لا يتكسر الاسم إلى كلمات ضيقة.
  const preferredNameWidth = isExecutive ? defaultWidth("name") : 224;
  const otherWidthTotal = tableKeys.filter(key => key !== "name").reduce((sum, key) => sum + defaultWidth(key), 0);
  const nameWidth = Math.min(preferredNameWidth, Math.max(180, tableWidth - otherWidthTotal));
  const availableOtherWidth = Math.max(tableWidth - nameWidth, 1);
  const otherScale = otherWidthTotal > availableOtherWidth ? availableOtherWidth / otherWidthTotal : 1;
  const columnStyles = Object.fromEntries(tableKeys.map((key, index) => [index, { cellWidth: key === "name" ? nameWidth : key === "code" ? Math.max(68, defaultWidth(key) * otherScale) : defaultWidth(key) * otherScale, halign: key === "name" ? ("right" as const) : ("center" as const), valign: "middle" as const, overflow: "linebreak" as const }]));
  autoTable(doc, { startY: contentY, margin: { left: 36, right: 36, bottom: 52 }, tableWidth, rowPageBreak: "avoid", head: [tableKeys.map(key => shapeArabic(doc, pdfLabels[key] ?? key))], body, columnStyles, styles: { font: getArabicPdfFont(doc), fontStyle: "bold", fontSize: isExecutive ? 7.7 : 8.5, cellPadding: isExecutive ? 3.5 : 5, halign: "right", overflow: "linebreak", minCellHeight: includeImages ? 31 : 21, textColor: [16, 42, 67], lineColor: [137, 162, 172], lineWidth: 0.45 }, headStyles: { fillColor: [248, 250, 252], textColor: [16, 42, 67], lineColor: [148, 163, 184], lineWidth: 0.6, font: getArabicPdfFont(doc), fontStyle: "bold", fontSize: 8, halign: "center", cellPadding: 4 }, alternateRowStyles: { fillColor: [246, 250, 251] }, didParseCell: data => { if (data.section === "body" && tableKeys[data.column.index] === "image") { data.cell.styles.minCellHeight = 31; data.cell.styles.cellPadding = 2; } }, willDrawPage: data => { if (data.pageNumber > 1) drawPdfWatermark(doc, watermarkLogo, options.watermarkOpacity, options.watermarkScale, options.watermarkPosition, options.watermarkRepeat); }, didDrawCell: data => { if (data.section !== "body" || tableKeys[data.column.index] !== "image") return; const image = enriched[data.row.index]?.imageDataUrl; const size = Math.min(26, Math.max(18, data.cell.height - 5), Math.max(18, data.cell.width - 5)); const x = data.cell.x + (data.cell.width - size) / 2; const y = data.cell.y + (data.cell.height - size) / 2; if (image) { try { doc.addImage(image, getPdfImageFormat(image), x, y, size, size); return; } catch {} } doc.setFillColor(232, 241, 242); doc.roundedRect(x, y, size, size, 3, 3, "F"); doc.setTextColor(13, 79, 98); doc.setFont(getArabicPdfFont(doc), "bold"); doc.setFontSize(7); doc.text("صورة", x + size / 2, y + size / 2 + 2, { align: "center" }); } });
  return finalizeReportPdf(doc, options.title ?? "تقرير المخزون - Smart Inventory", options.date);
}
export async function downloadInventoryPdf(rows: InventoryExportItem[], options: { columns?: ExportColumnKey[]; logo?: string | null; date?: Date; title?: string; summary?: string | string[]; categoryFilter?: string | string[]; watermarkEnabled?: boolean } = {}) { const doc = await buildInventoryPdf(rows, options); savePdfFile(doc, "smart-inventory-stock.pdf"); }
async function downloadMovementPdfLegacy(rows: MovementExportItem[], options: { columns?: ExportColumnKey[]; logo?: string | null } = {}) { const keys = selected(movementPdfExportColumns, options.columns); const enriched = await Promise.all(rows.map(async row => ({ ...row, imageDataUrl: (await fetchImageAsset(row.imageUrl))?.dataUrl, documentImageDataUrl: (await fetchImageAsset(row.documentImageUrl))?.dataUrl }))); await pdfTable(enriched, keys, "smart-inventory-disbursements-returns.pdf", "تقرير حركات المخزون - Smart Inventory", await resolveLogo(options.logo)); }

export { buildInventoryPdfRows };

export async function buildMovementExcel(rows: MovementExportItem[], options: { columns?: ExportColumnKey[]; includeDetail?: boolean } = {}) {
  const columnSource = options.includeDetail === false ? movementExportColumnsWithoutDetail : movementExportColumns;
  const keys = selected(columnSource, options.columns);
  const ExcelJS = await loadExcelJs();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Smart Inventory";
  workbook.created = new Date();
  const sheet = workbook.addWorksheet("حركات المخزون", { views: [{ rightToLeft: true, showGridLines: false, zoomScale: 90 }], properties: { defaultRowHeight: 22 } });
  const defs: Record<string, { header: string; width: number }> = { type: { header: labels.type, width: 14 }, date: { header: labels.date, width: 14 }, eznNum: { header: labels.eznNum, width: 16 }, itemCode: { header: labels.itemCode, width: 16 }, name: { header: labels.name, width: 38 }, category: { header: labels.category, width: 22 }, quantity: { header: labels.quantity, width: 14 }, cartonCount: { header: labels.cartonCount, width: 16 }, palletCount: { header: labels.palletCount, width: 16 }, additionPurpose: { header: labels.additionPurpose, width: 28 }, disbursementPurpose: { header: labels.disbursementPurpose, width: 28 }, returnPurpose: { header: labels.returnPurpose, width: 28 }, detail: { header: labels.detail, width: 34 }, unitPrice: { header: labels.unitPrice, width: 16 }, totalValue: { header: labels.totalValue, width: 20 }, image: { header: labels.image, width: 15 }, documentImage: { header: labels.documentImage, width: 15 } };
  const headerRow = 4; const dataStartRow = 5; const lastColumn = keys.length;
  sheet.mergeCells(1, 1, 1, lastColumn); sheet.mergeCells(2, 1, 2, lastColumn);
  sheet.getCell(1, 1).value = "تقرير حركات المخزون - Smart Inventory";
  sheet.getCell(1, 1).font = { name: "Arial", size: 16, bold: true, color: { argb: "FFFFFFFF" } }; sheet.getCell(1, 1).alignment = { horizontal: "center", vertical: "middle" }; sheet.getCell(1, 1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0D4F62" } }; sheet.getRow(1).height = 32;
  sheet.getCell(2, 1).value = `تاريخ التقرير: ${new Date().toLocaleDateString("ar-EG")}  ·  عدد الحركات: ${rows.length}`; sheet.getCell(2, 1).font = { name: "Arial", size: 10, italic: true, color: { argb: "FF536B78" } }; sheet.getCell(2, 1).alignment = { horizontal: "right", vertical: "middle" }; sheet.getCell(2, 1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8F1F2" } }; sheet.getRow(2).height = 24; sheet.getRow(3).height = 8;
  keys.forEach((key, index) => { sheet.getColumn(index + 1).width = defs[key].width; sheet.getColumn(index + 1).key = key; });
  const header = sheet.getRow(headerRow); header.values = keys.map(key => defs[key].header); header.height = 30;
  header.eachCell({ includeEmpty: false }, cell => { cell.font = { name: "Arial", size: 10, bold: true, color: { argb: "FFFFFFFF" } }; cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true }; cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0D4F62" } }; cell.border = { bottom: { style: "medium", color: { argb: "FF0D7180" } } }; });
  const quantityKeys = new Set(["quantity", "cartonCount", "palletCount"]); const moneyKeys = new Set(["unitPrice", "totalValue"]);
  for (const row of rows) {
    const excelRow = sheet.addRow(Object.fromEntries(keys.map(key => [key, key === "totalValue" ? Number(row.totalValue ?? 0) : key === "image" ? (row.imageUrl ? "مضمنة" : "—") : key === "documentImage" ? (row.documentImageUrl ? "مضمنة" : "—") : key === "detail" ? movementDetail(row) : key === "additionPurpose" ? (row.additionPurpose || "—") : key === "disbursementPurpose" ? (formatDisbursementPurpose(row.disbursementPurpose) || "—") : key === "returnPurpose" ? (row.returnPurpose || "—") : row[key as keyof MovementExportItem] ?? "—"])));
    excelRow.height = 30; const tone = row.type === "إضافة" ? "FFE8F7EF" : row.type === "صرف" ? "FFFFE8ED" : row.type === "مرتجع" ? "FFFFF7E0" : "FFE8F2FA";
    excelRow.eachCell({ includeEmpty: true }, (cell, columnNumber) => { const key = keys[columnNumber - 1]; cell.font = { name: "Arial", size: 10, color: { argb: "FF102A43" } }; cell.alignment = { horizontal: ["name", "category", "detail", "additionPurpose", "disbursementPurpose", "returnPurpose"].includes(key) ? "right" : "center", vertical: "middle", wrapText: true }; cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: tone } }; cell.border = { bottom: { style: "hair", color: { argb: "FFDCE7EE" } } }; if (quantityKeys.has(key)) cell.numFmt = "#,##0.###"; if (moneyKeys.has(key)) cell.numFmt = "#,##0.00"; });
    for (const imageKey of ["image", "documentImage"] as const) { const url = imageKey === "image" ? row.imageUrl : row.documentImageUrl; if (keys.includes(imageKey) && url) { const asset = await fetchImageAsset(url); if (asset) { const imageId = workbook.addImage({ buffer: asset.buffer, extension: asset.extension }); sheet.addImage(imageId, { tl: { col: keys.indexOf(imageKey), row: excelRow.number - 1 }, ext: { width: 52, height: 52 } }); excelRow.height = 44; } } }
  }
  const totalRow = dataStartRow + rows.length; const total = sheet.getRow(totalRow); total.getCell(1).value = "الإجمالي";
  keys.forEach((key, index) => { const cell = total.getCell(index + 1); if (key === "quantity" || key === "totalValue") cell.value = { formula: `SUM(${sheet.getColumn(index + 1).letter}${dataStartRow}:${sheet.getColumn(index + 1).letter}${Math.max(dataStartRow, totalRow - 1)})` }; cell.font = { name: "Arial", size: 10, bold: true, color: { argb: "FF0D4F62" } }; cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDCEBF0" } }; cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true }; cell.border = { top: { style: "medium", color: { argb: "FF0D7180" } } }; if (quantityKeys.has(key)) cell.numFmt = "#,##0.###"; if (moneyKeys.has(key)) cell.numFmt = "#,##0.00"; }); total.height = 28;
  sheet.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: Math.max(headerRow, totalRow - 1), column: lastColumn } }; sheet.views = [{ rightToLeft: true, showGridLines: false, state: "frozen", ySplit: headerRow, zoomScale: 90 }]; sheet.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.25, right: 0.25, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } }; sheet.pageSetup.printTitlesRow = `${headerRow}:${headerRow}`; sheet.headerFooter.oddFooter = "&LSmart Inventory&Cصفحة &P من &N&R& D";
  return workbook;
}
export async function buildExcelFileBlob(rows: InventoryExportItem[] | MovementExportItem[], reportType: "inventory" | "movements" | "returns", options: { columns?: ExportColumnKey[]; includeDetail?: boolean } = {}) { const workbook = reportType === "inventory" ? await buildInventoryExcel(rows as InventoryExportItem[], options) : await buildMovementExcel(rows as MovementExportItem[], options); const output = await workbook.xlsx.writeBuffer(); return new Blob([output], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }); }
export async function downloadMovementExcel(rows: MovementExportItem[], options: { columns?: ExportColumnKey[] } = {}) { const blob = await buildExcelFileBlob(rows, "movements", options); downloadBlobFile(blob, "smart-inventory-disbursements-returns.xlsx"); }

export function getMovementPdfColumnWidth(key: ExportColumnKey) { return key === "additionPurpose" || key === "disbursementPurpose" || key === "returnPurpose" ? 84 : key === "detail" ? 92 : key === "name" ? 156 : key === "date" ? 72 : key === "eznNum" ? 54 : key === "itemCode" ? 58 : key === "type" ? 52 : key === "quantity" || key === "cartonCount" || key === "palletCount" ? 52 : key === "unitPrice" || key === "totalValue" ? 58 : key === "documentImage" ? 54 : 56; }

export function getMovementPdfCellValue(row: MovementExportItem | null | undefined, key: ExportColumnKey): string {
  if (!row) return "—";
  if (key === "detail") return movementDetail(row);
  if (key === "additionPurpose") return row.additionPurpose || "—";
  if (key === "disbursementPurpose") return formatDisbursementPurpose(row.disbursementPurpose) || "—";
  if (key === "returnPurpose") return row.returnPurpose || "—";
  if (key === "date") return formatPdfMovementDate(row.date);
  if (key === "documentImage") return "مضمنة";
  return String(row[key as keyof MovementExportItem] ?? "—");
}

export async function buildMovementPdf(rows: MovementExportItem[], options: { columns?: ExportColumnKey[]; includeDetail?: boolean; itemSummary?: AccountItemSummary[]; logo?: string | null; date?: Date; title?: string; summary?: string | string[]; summaryCards?: AccountStatementPdfCard[]; headerDateFirst?: boolean; accountLayout?: boolean; recordCount?: number; watermarkOpacity?: number; watermarkScale?: number; watermarkPosition?: "center" | "top" | "bottom"; watermarkRepeat?: boolean; watermarkEnabled?: boolean; monochrome?: boolean; includeHeaderLogo?: boolean } = {}) {
  const { jsPDF, autoTable } = await loadPdfTools();
  const columnSource = options.includeDetail === false ? movementPdfExportColumnsWithoutDetail : movementPdfExportColumns;
  const keys = selected(columnSource, options.columns);
  const visualKeys = [...keys].reverse();
  const safeRows = (Array.isArray(rows) ? rows : []).filter((row): row is MovementExportItem => Boolean(row && typeof row === "object"));
  const includeDocumentImages = keys.includes("documentImage");
  const enriched = await Promise.all(safeRows.map(async row => ({ ...row, documentImageDataUrl: includeDocumentImages ? (await fetchImageAsset(row.documentImageUrl))?.dataUrl : undefined })));
  const doc = await configureArabicPdf(new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" }));
  const resolvedLogo = await resolveLogo(options.logo);
  const watermarkLogo = options.watermarkEnabled === false ? null : resolvedLogo;
  drawPdfWatermark(doc, watermarkLogo, options.watermarkOpacity, options.watermarkScale, options.watermarkPosition, options.watermarkRepeat);
  let detailsStartY: number;
  if (options.accountLayout) {
    detailsStartY = drawAccountStatementHeader(doc, options.includeHeaderLogo === false ? null : resolvedLogo, options.date ?? new Date(), options.summary, options.recordCount ?? safeRows.length, options.summaryCards) + 14;
  } else {
    logoAndDate(doc, options.title ?? "تقرير حركات المخزون - Smart Inventory", resolvedLogo, options.date, options.summary, options.headerDateFirst);
    detailsStartY = getReportHeaderHeight(options.summary);
  }
  if (options.itemSummary?.length) {
    const pageWidth = doc.internal.pageSize.getWidth();
    const accountSummary = Boolean(options.accountLayout);
    const hasCurrentStock = accountSummary && options.itemSummary.some(item => item.currentStock !== undefined);
    const hasUnit = accountSummary && options.itemSummary.some(item => item.unit);
    const summaryColumnCount = 2 + (hasUnit ? 1 : 0) + (hasCurrentStock ? 1 : 0);
    const quantityColumnWidth = accountSummary ? (hasCurrentStock ? 120 : 150) : 62;
    const unitColumnWidth = hasUnit ? 72 : 0;
    const stockColumnWidth = hasCurrentStock ? 120 : 0;
    const maximumSummaryWidth = accountSummary ? pageWidth - 72 : pageWidth - 72 - 150;
    doc.setFont(getArabicPdfFont(doc), "bold");
    doc.setFontSize(accountSummary ? 8.5 : 8.2);
    const widestItemName = Math.max(...options.itemSummary.map(item => doc.getTextWidth(shapeArabic(doc, item.itemName))));
    const itemNameColumnWidth = accountSummary ? Math.max(maximumSummaryWidth - quantityColumnWidth - unitColumnWidth - stockColumnWidth, 180) : Math.min(maximumSummaryWidth - quantityColumnWidth, Math.max(74, widestItemName + 16));
    const summaryWidth = itemNameColumnWidth + quantityColumnWidth + unitColumnWidth + stockColumnWidth;
    const summaryLeft = accountSummary ? 36 : pageWidth - summaryWidth - 150;
    const summaryFontSize = accountSummary ? 9 : Math.min(8.2, Math.max(5.8, 8.2 * (itemNameColumnWidth - 12) / Math.max(widestItemName, 1)));
    autoTable(doc, {
      startY: detailsStartY,
      head: [[{ content: shapeArabic(doc, accountSummary ? "ملخص الكميات حسب الصنف" : "بيانات مجمعة"), colSpan: summaryColumnCount, styles: { fillColor: [248, 250, 252], textColor: [16, 42, 67], halign: "center", fontStyle: "bold", lineColor: [148, 163, 184], lineWidth: 0.6 } }], ["الصنف", "صافي الكمية", ...(hasUnit ? ["الوحدة"] : []), ...(hasCurrentStock ? ["الرصيد الحالي"] : [])].map(cell => shapeArabic(doc, cell))],
      body: options.itemSummary.map(item => [item.itemName, formatQuantity(item.netQuantity), ...(hasUnit ? [item.unit || "—"] : []), ...(hasCurrentStock ? [formatQuantity(item.currentStock ?? 0)] : [])].map(cell => shapeArabic(doc, cell))),
      theme: "grid",
      tableWidth: summaryWidth,
      columnStyles: { 0: { cellWidth: itemNameColumnWidth }, 1: { cellWidth: quantityColumnWidth, halign: "center" }, ...(hasUnit ? { 2: { cellWidth: unitColumnWidth, halign: "center" } } : {}), ...(hasCurrentStock ? { [hasUnit ? 3 : 2]: { cellWidth: stockColumnWidth, halign: "center" } } : {}) },
      styles: { font: getArabicPdfFont(doc), fontSize: summaryFontSize, cellPadding: accountSummary ? 5 : 3.5, halign: "right", valign: "middle", overflow: "linebreak", textColor: [16, 42, 67], lineColor: [118, 172, 180], lineWidth: 0.6 },
      headStyles: { fillColor: [248, 250, 252], textColor: [16, 42, 67], lineColor: [148, 163, 184], lineWidth: 0.6, font: getArabicPdfFont(doc), fontStyle: "bold", halign: "right" },
      alternateRowStyles: { fillColor: [241, 249, 249] },
      margin: { left: summaryLeft, right: accountSummary ? 36 : 150 },
    });
    detailsStartY = Math.max(detailsStartY, ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? detailsStartY) + 18);
    if (accountSummary) {
      doc.setFont(getArabicPdfFont(doc), "bold");
      doc.setFontSize(11);
      doc.setTextColor(13, 79, 98);
      doc.text(shapeArabic(doc, "تفاصيل حركة الصنف"), pageWidth / 2, detailsStartY, { align: "center", baseline: "middle" });
      detailsStartY += 16;
    }
  }
  const body = enriched.map(row => visualKeys.map(key => {
    if (key === "documentImage") return row.documentImageDataUrl ? "" : "—";
    const value = getMovementPdfCellValue(row, key);
    return key === "date" ? String(value) : shapeArabic(doc, String(value));
  }));
  const pageWidth = doc.internal.pageSize.getWidth();
  const maxTableWidth = pageWidth - 72;
  const cellValue = (row: typeof enriched[number] | undefined, key: ExportColumnKey) => getMovementPdfCellValue(row, key);
  const measuredWidth = (key: ExportColumnKey, value: string) => { const mixed = ["additionPurpose", "disbursementPurpose", "returnPurpose", "detail"].includes(key) ? splitMixedArabicLatinForPdf(value) : null; doc.setFont(getArabicPdfFont(doc), "bold"); doc.setFontSize(8); const arabicWidth = doc.getTextWidth(shapeArabic(doc, mixed?.arabic ?? value)); if (!mixed) return arabicWidth; doc.setFont("helvetica", "bold"); const latinWidth = doc.getTextWidth(mixed.latin); doc.setFont(getArabicPdfFont(doc), "bold"); return arabicWidth + latinWidth + 8; };
  const baseWidths = visualKeys.map(key => { const values = [labels[key], ...enriched.map(row => cellValue(row, key))]; const measured = Math.max(...values.map(value => measuredWidth(key, value))) + 16; const maximum = key === "detail" ? 250 : key === "additionPurpose" || key === "returnPurpose" ? 230 : key === "disbursementPurpose" ? 190 : key === "name" ? 260 : 118; return Math.max(getMovementPdfColumnWidth(key), Math.min(maximum, measured)); });
  const baseTotal = baseWidths.reduce((sum, width) => sum + width, 0);
  const tableWidth = Math.min(maxTableWidth, baseTotal);
  const nameColumnIndex = visualKeys.indexOf("name");
  const reservedNameWidth = nameColumnIndex < 0 ? 0 : Math.min(baseWidths[nameColumnIndex], Math.max(156, Math.min(260, maxTableWidth * 0.42)));
  const otherBaseTotal = baseTotal - (nameColumnIndex < 0 ? 0 : baseWidths[nameColumnIndex]);
  const otherAvailableWidth = Math.max(0, maxTableWidth - reservedNameWidth);
  const widthScale = baseTotal > maxTableWidth ? Math.min(1, otherAvailableWidth / Math.max(1, otherBaseTotal)) : 1;
  const columnWidths: Partial<Record<number, number>> = {};
  visualKeys.forEach((key, index) => { columnWidths[index] = Number(((index === nameColumnIndex && baseTotal > maxTableWidth ? reservedNameWidth : baseWidths[index] * widthScale)).toFixed(2)); });
  autoTable(doc, { startY: detailsStartY, head: [visualKeys.map(key => shapeArabic(doc, labels[key]))], body,
    tableWidth, margin: { left: Math.max(36, pageWidth - tableWidth - 36), right: 36 },
    columnStyles: Object.fromEntries(Object.entries(columnWidths).map(([index, width]) => [index, { cellWidth: width }])),
    styles: { font: getArabicPdfFont(doc), fontStyle: "bold", fontSize: 8.6, textColor: [16, 42, 67], cellPadding: 4.5, halign: options.accountLayout ? "center" : "right", valign: "middle", overflow: "linebreak", lineColor: options.monochrome ? [90, 90, 90] : [197, 216, 222], lineWidth: options.monochrome ? 0.55 : 0.45, minCellHeight: visualKeys.includes("documentImage") ? 48 : 25 },
    alternateRowStyles: { fillColor: options.monochrome ? [255, 255, 255] : [246, 250, 251] },
    headStyles: { fillColor: [248, 250, 252], textColor: [16, 42, 67], lineColor: [148, 163, 184], lineWidth: 0.6, font: getArabicPdfFont(doc), fontStyle: "bold", fontSize: 8, halign: "center", valign: "middle", overflow: "linebreak" },
    didParseCell: data => { const column = String(visualKeys[data.column.index]); if (data.section === "body") { data.cell.styles.textColor = [0, 0, 0]; if (options.accountLayout) data.cell.styles.halign = column === "name" ? "right" : "center"; } if (data.section === "body" && ["quantity", "openingStock", "addition", "returned", "disbursement", "runningStock"].includes(column)) { data.cell.styles.fontStyle = "bold"; data.cell.styles.fontSize = 9; } if (data.section === "body" && ["additionPurpose", "disbursementPurpose", "returnPurpose", "detail"].includes(column)) { data.cell.styles.fontSize = 8.1; data.cell.styles.cellPadding = 3.5; data.cell.styles.overflow = "linebreak"; } const mixedValue = data.section === "body" && ["additionPurpose", "disbursementPurpose", "returnPurpose", "detail"].includes(column) ? cellValue(enriched[data.row.index], column as ExportColumnKey) : null; if (data.section === "body" && mixedValue && splitMixedArabicLatinForPdf(mixedValue)) data.cell.text = []; if (data.section === "body" && column === "date") { const fullDate = formatPdfMovementDate(enriched[data.row.index]?.date).replaceAll(" / ", "-"); data.cell.text = [fullDate]; data.cell.styles.halign = "center"; data.cell.styles.font = "helvetica"; data.cell.styles.fontStyle = "bold"; data.cell.styles.fontSize = 9; data.cell.styles.cellWidth = columnWidths[data.column.index] ?? 72; } },
    willDrawPage: data => { if (data.pageNumber > 1) drawPdfWatermark(doc, watermarkLogo, options.watermarkOpacity, options.watermarkScale, options.watermarkPosition, options.watermarkRepeat); },
    bodyStyles: { minCellHeight: visualKeys.includes("documentImage") ? 48 : 24 },
    rowPageBreak: "auto",
    didDrawCell: data => { const column = visualKeys[data.column.index]; const rawValue = data.section === "body" && ["additionPurpose", "disbursementPurpose", "returnPurpose", "detail"].includes(column) ? cellValue(enriched[data.row.index], column) : null; const mixed = splitMixedArabicLatinForPdf(rawValue); if (data.section === "body" && mixed) { const y = data.cell.y + data.cell.height / 2 + 3; doc.setTextColor(0, 0, 0); doc.setFont(getArabicPdfFont(doc), "bold"); doc.setFontSize(8.1); doc.text(shapeArabic(doc, mixed.arabic), data.cell.x + data.cell.width - 4, y, { align: "right" }); const arabicWidth = doc.getTextWidth(shapeArabic(doc, mixed.arabic)); doc.setFont("helvetica", "bold"); doc.setFontSize(8.8); doc.text(mixed.latin, data.cell.x + data.cell.width - arabicWidth - 9, y, { align: "right" }); doc.setFont(getArabicPdfFont(doc), "bold"); } if (data.section === "body" && column === "documentImage") { const image = enriched[data.row.index]?.documentImageDataUrl; if (image) { try { doc.addImage(image, getPdfImageFormat(image), data.cell.x + 3, data.cell.y + 3, Math.min(40, data.cell.width - 6), Math.min(40, data.cell.height - 6)); } catch { /* Ignore one invalid image; keep the PDF usable. */ } } } }
  });
  return finalizeReportPdf(doc, options.title ?? (options.accountLayout ? "كشف الحساب" : "تقرير حركات المخزون - Smart Inventory"), options.date);
}

export async function downloadMovementPdf(rows: MovementExportItem[], options: { columns?: ExportColumnKey[]; logo?: string | null; date?: Date; title?: string; summary?: string | string[]; watermarkEnabled?: boolean; watermarkOpacity?: number; watermarkScale?: number; watermarkPosition?: "center" | "top" | "bottom"; watermarkRepeat?: boolean } = {}) { const doc = await buildMovementPdf(rows, options); savePdfFile(doc, "smart-inventory-disbursements-returns.pdf"); }

const varianceLabels = { code: "كود الصنف", name: "اسم الصنف", itemStatus: "حالة الصنف", initialStock: "الرصيد الأولي", additions: "الإضافات", disbursements: "الصرف", returns: "المرتجعات", net: "الصافي", recordedStock: "الرصيد المسجل", expectedStock: "الرصيد المتوقع", variance: "الفرق", status: "الحالة" } as const;

export async function buildStockVarianceExcel(rows: StockVarianceRow[]) {
  const ExcelJS = await loadExcelJs(); const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("فروق المخزون", { views: [{ rightToLeft: true }] });
  const keys = Object.keys(varianceLabels) as (keyof typeof varianceLabels)[];
  sheet.columns = keys.map(key => ({ header: varianceLabels[key], key, width: key === "name" ? 28 : key === "status" ? 16 : 16 }));
  sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  sheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0D4F62" } };
  rows.forEach(row => sheet.addRow(Object.fromEntries(keys.map(key => [key, typeof row[key] === "number" ? Number(Number(row[key]).toFixed(3)) : row[key]]))));
  return workbook;
}

export async function downloadStockVarianceExcel(rows: StockVarianceRow[]) {
  const workbook = await buildStockVarianceExcel(rows);
  const output = await workbook.xlsx.writeBuffer();
  downloadBlobFile(new Blob([output], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "smart-inventory-stock-variance.xlsx");
}

export async function buildStockVariancePdf(rows: StockVarianceRow[], options: { logo?: string | null; date?: Date; title?: string; watermarkOpacity?: number; watermarkScale?: number; watermarkPosition?: "center" | "top" | "bottom"; watermarkRepeat?: boolean; watermarkEnabled?: boolean } = {}) {
  const { jsPDF, autoTable } = await loadPdfTools();
  const doc = await configureArabicPdf(new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" }));
  const resolvedLogo = await resolveLogo(options.logo);
  const watermarkLogo = options.watermarkEnabled === false ? null : resolvedLogo;
  drawPdfWatermark(doc, watermarkLogo, options.watermarkOpacity, options.watermarkScale, options.watermarkPosition, options.watermarkRepeat);
  logoAndDate(doc, options.title ?? "تقرير فروق المخزون - Smart Inventory", resolvedLogo, options.date);
  const keys = Object.keys(varianceLabels) as (keyof typeof varianceLabels)[];
  autoTable(doc, { startY: 80, head: [keys.map(key => shapeArabic(doc, varianceLabels[key]))], body: rows.map(row => keys.map(key => shapeArabic(doc, String(typeof row[key] === "number" ? Number(Number(row[key]).toFixed(3)) : row[key] ?? "—")))), columnStyles: { [keys.indexOf("name")]: { cellWidth: 176, halign: "right" as const, overflow: "linebreak" as const } }, styles: { font: getArabicPdfFont(doc), fontStyle: "bold", fontSize: 8.5, textColor: [16, 42, 67], cellPadding: 6, halign: "right", overflow: "linebreak", lineColor: [197, 216, 222], lineWidth: 0.45 }, headStyles: { fillColor: [248, 250, 252], textColor: [16, 42, 67], lineColor: [148, 163, 184], lineWidth: 0.6, font: getArabicPdfFont(doc), fontStyle: "bold", fontSize: 9, halign: "center" }, alternateRowStyles: { fillColor: [246, 250, 251] }, didParseCell: data => { if (data.section === "body" && ["initialStock", "additions", "disbursements", "returns", "net", "recordedStock", "expectedStock", "variance"].includes(String(keys[data.column.index]))) { data.cell.styles.fontStyle = "bold"; data.cell.styles.fontSize = 9; data.cell.styles.textColor = [16, 42, 67]; } }, willDrawPage: data => { if (data.pageNumber > 1) drawPdfWatermark(doc, watermarkLogo, options.watermarkOpacity, options.watermarkScale, options.watermarkPosition, options.watermarkRepeat); } });
  return finalizeReportPdf(doc, options.title ?? "تقرير فروق المخزون - Smart Inventory", options.date);
}

export async function downloadStockVariancePdf(rows: StockVarianceRow[], options: { logo?: string | null; date?: Date; title?: string; watermarkOpacity?: number; watermarkScale?: number; watermarkPosition?: "center" | "top" | "bottom"; watermarkRepeat?: boolean; watermarkEnabled?: boolean } = {}) {
  const doc = await buildStockVariancePdf(rows, options);
  savePdfFile(doc, "smart-inventory-stock-variance.pdf");
}

export async function buildAccountStatementExcel(rows: MovementExportItem[], options: { columns?: ExportColumnKey[] } = {}) {
  const workbook = await buildMovementExcel(rows, { ...options, includeDetail: false, columns: options.columns?.filter(column => column !== "detail") });
  workbook.worksheets[0].name = "كشف الحساب";
  return workbook;
}

export async function downloadAccountStatementExcel(rows: MovementExportItem[], options: { columns?: ExportColumnKey[]; fileName?: string } = {}) {
  const workbook = await buildAccountStatementExcel(rows, options);
  const output = await workbook.xlsx.writeBuffer();
  downloadBlobFile(new Blob([output], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), options.fileName ?? "smart-inventory-account-statement.xlsx");
}

export async function buildAccountStatementPdf(rows: MovementExportItem[], options: { columns?: ExportColumnKey[]; itemSummary?: AccountItemSummary[]; logo?: string | null; date?: Date; title?: string; summary?: string | string[]; summaryCards?: AccountStatementPdfCard[]; watermarkOpacity?: number; watermarkScale?: number; watermarkPosition?: "center" | "top" | "bottom"; watermarkRepeat?: boolean; watermarkEnabled?: boolean; includeHeaderLogo?: boolean; fileName?: string } = {}) {
  return buildMovementPdf(rows, { ...options, includeDetail: false, columns: options.columns?.filter(column => column !== "detail"), title: "كشف الحساب", summary: options.summary, summaryCards: options.summaryCards, monochrome: false, accountLayout: true, recordCount: rows.length, headerDateFirst: true });
}
export async function downloadAccountStatementPdf(rows: MovementExportItem[], options: { columns?: ExportColumnKey[]; itemSummary?: AccountItemSummary[]; logo?: string | null; date?: Date; title?: string; summary?: string | string[]; summaryCards?: AccountStatementPdfCard[]; watermarkOpacity?: number; watermarkScale?: number; watermarkPosition?: "center" | "top" | "bottom"; watermarkRepeat?: boolean; watermarkEnabled?: boolean; includeHeaderLogo?: boolean; fileName?: string } = {}) {
  const doc = await buildAccountStatementPdf(rows, options);
  savePdfFile(doc, options.fileName ?? "smart-inventory-account-statement.pdf");
}

export type ItemCardPdfData = {
  item: InventoryExportItem & { id: number; initialStock?: number | string | null; imageUrl?: string | null; category?: string | null; unit?: string | null; currentStock?: number | string | null };
  additions: Array<Record<string, any>>;
  disbursements: Array<Record<string, any>>;
  returns: Array<Record<string, any>>;
};

export type ItemCardMovementKind = "رصيد أولي" | "إضافة" | "مرتجع" | "صرف" | "تحويل";

export function formatItemCardPdfDate(value: unknown) { return formatInventoryDate(value).replace(/\s\/\s/g, "-").replace(/\//g, "-"); }

export type ItemCardMovementPdfRow = {
  date: string;
  detail: string;
  purpose: string;
  movement: ItemCardMovementKind;
  openingStock: number | null;
  addition: number;
  returned: number;
  disbursement: number;
  runningStock: number | null;
  unitPrice: number;
  totalValue: number;
  permitNumber: string;
  rawDate?: unknown;
  stockNeutral?: boolean;
};

export function formatItemCardMovementDetail(movement: ItemCardMovementKind, row: Record<string, any>) {
  if (movement === "إضافة") return `توريد من: ${row.supplier || row.supplierName || row.store || "—"}`;
  if (movement === "صرف") {
    const building = String(row.buildingName || row.building || row.buildingCode || "").trim().replace(/^مبنى\s*/, "");
    const destination = String(row.destination || row.customer || row.store || "").trim();
    const customer = String(row.customer || "").trim();
    const client = customer || (destination && destination !== building ? destination : "—");
    // عزل الأكواد اللاتينية يمنع خوارزمية RTL من نقل B2-L2-L4 إلى بداية البيان.
    const buildingText = building ? ` — المبنى: \u200E${building}\u200E` : "";
    return `صرف إلى: ${client}${buildingText}`;
  }
  if (movement === "مرتجع") {
    const from = row.fromStore || row.sourceStore || row.supplier || row.fromCustomer || row.customer;
    const to = row.toStore || row.destination || row.toCustomer || row.store;
    const description = from && to ? `مرتجع من: ${from} إلى: ${to}` : from ? `مرتجع من: ${from}` : to ? `مرتجع إلى: ${to}` : "مرتجع";
    return description;
  }
  const from = row.fromStore || row.sourceStore || row.fromCustomer || row.supplier || "—";
  const to = row.toStore || row.destination || row.toCustomer || row.customer || "—";
  return `تحويل من: ${from} إلى: ${to}`;
}

export function buildItemCardMovementRows(card: ItemCardPdfData): ItemCardMovementPdfRow[] {
  const initialStock = Number(card.item.initialStock ?? 0);
  const movements = [
    ...card.additions.map(row => ({ movement: "إضافة" as const, date: row.date, eznNum: row.eznNum, quantity: Number(row.quantity ?? 0), unitPrice: Number(row.unitPrice ?? card.item.unitPrice ?? 0), detail: formatItemCardMovementDetail("إضافة", row), purpose: row.purpose || "" })),
    ...card.returns.map(row => { const customerToCustomer = String(row.transferType ?? "").toLowerCase() === "customer_transfer" || String(row.transferType ?? "").includes("عميل إلى عميل"); const movement: ItemCardMovementKind = customerToCustomer || String(row.transferType ?? "").includes("تحويل") ? "تحويل" : "مرتجع"; return { movement, stockNeutral: customerToCustomer, date: row.date, eznNum: row.eznNum, quantity: Number(row.quantity ?? 0), unitPrice: Number(row.unitPrice ?? card.item.unitPrice ?? 0), detail: formatItemCardMovementDetail(movement, row), purpose: row.notes || row.disburseType || "" }; }),
    ...card.disbursements.map(row => ({ movement: "صرف" as const, date: row.date, eznNum: row.eznNum, quantity: Number(row.quantity ?? 0), unitPrice: Number(row.unitPrice ?? card.item.unitPrice ?? 0), detail: formatItemCardMovementDetail("صرف", row), purpose: row.disburseType || "" })),
  ].sort((a, b) => inventoryDateKey(a.date ?? "").localeCompare(inventoryDateKey(b.date ?? "")));
  let runningStock = initialStock;
  const openingRow: ItemCardMovementPdfRow = { date: "", rawDate: "", detail: "الرصيد الأولي", purpose: "رصيد بداية الفترة", movement: "رصيد أولي", openingStock: initialStock, addition: 0, returned: 0, disbursement: 0, runningStock: initialStock, unitPrice: 0, totalValue: 0, permitNumber: "—" };
  return [openingRow, ...movements.map(row => {
    const addition = row.movement === "إضافة" ? row.quantity : 0;
    const returned = (row as any).stockNeutral ? 0 : row.movement === "مرتجع" || row.movement === "تحويل" ? row.quantity : 0;
    // يحافظ كارت الصنف على الإشارة المدخلة: الصرف الموجب يخصم، والصرف السالب يعكس الخصم.
    const disbursement = row.movement === "صرف" ? row.quantity : 0;
    runningStock = Number((runningStock + addition + returned - disbursement).toFixed(3));
    return { date: formatItemCardPdfDate(row.date ?? ""), rawDate: row.date, detail: String(row.detail ?? "—"), purpose: String(row.purpose ?? ""), movement: row.movement, openingStock: null, addition, returned, disbursement, runningStock, unitPrice: row.unitPrice, totalValue: Number((Math.abs(row.quantity) * row.unitPrice).toFixed(2)), permitNumber: String(row.eznNum ?? "—") };
  })];
}

async function renderItemCardOnDoc(doc: jsPDF, autoTable: Awaited<ReturnType<typeof loadPdfTools>>["autoTable"], card: ItemCardPdfData, resolvedLogo: string | null, options: Parameters<typeof buildItemCardPdf>[1] = {}) {
  const itemImageAsset = await fetchImageAsset(card.item.imageUrl);
  const watermarkLogo = options.watermarkEnabled === false ? null : resolvedLogo;
  drawPdfWatermark(doc, watermarkLogo, options.watermarkOpacity, options.watermarkScale, options.watermarkPosition, options.watermarkRepeat);
  logoAndDate(doc, `كارت صنف تفصيلي - ${card.item.name}`, resolvedLogo, options.date);

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const sideMargin = 24;
  const contentWidth = pageWidth - sideMargin * 2;
  if (itemImageAsset) {
    try {
      doc.addImage(itemImageAsset.dataUrl, itemImageAsset.extension === "png" ? "PNG" : "JPEG", pageWidth - sideMargin - 74, 78, 62, 62);
    } catch { /* صورة الصنف اختيارية ولا تمنع طباعة الكارت */ }
  }

  // بيانات الصنف مختصرة وبدون سعر الوحدة حسب طلب المستخدم.
  const allMovementRows = buildItemCardMovementRows(card);
  const hasTransactions = allMovementRows.length > 1;
  const computedCurrentStock = allMovementRows.at(-1)?.runningStock;
  const rawCurrentStock = card.item.currentStock;
  const resolvedCurrentStock =
    rawCurrentStock != null && Number.isFinite(Number(rawCurrentStock)) && (Number(rawCurrentStock) !== 0 || !hasTransactions || !computedCurrentStock)
      ? Number(rawCurrentStock)
      : Number(computedCurrentStock ?? card.item.initialStock ?? 0);
  const itemInfoRows = [
    [shapeArabic(doc, "اسم الصنف"), shapeArabic(doc, String(card.item.name ?? "—"))],
    [shapeArabic(doc, "الكود"), isolatePdfLatinRuns(String(card.item.code ?? "—"))],
    [shapeArabic(doc, "التصنيف"), shapeArabic(doc, String(card.item.category ?? "—"))],
    [shapeArabic(doc, "الوحدة"), shapeArabic(doc, String(card.item.unit ?? "—"))],
    [shapeArabic(doc, "الرصيد الأولي"), formatQuantity(card.item.initialStock ?? 0)],
    [shapeArabic(doc, "الرصيد الحالي"), formatQuantity(resolvedCurrentStock)],
  ];
  autoTable(doc, {
    startY: 78,
    margin: { left: sideMargin, right: itemImageAsset ? 112 : sideMargin },
    tableWidth: itemImageAsset ? contentWidth - 88 : contentWidth,
    head: [[shapeArabic(doc, "البيان"), shapeArabic(doc, "القيمة")]],
    body: itemInfoRows,
    columnStyles: { 0: { cellWidth: 92, halign: "right" }, 1: { cellWidth: itemImageAsset ? 270 : 390, halign: "right", overflow: "linebreak" } },
    styles: { font: getArabicPdfFont(doc), fontSize: 8, halign: "right", cellPadding: 2.5, minCellHeight: 16, overflow: "linebreak", textColor: [16, 42, 67], lineColor: [137, 162, 172], lineWidth: 0.45 },
    headStyles: { fillColor: [248, 250, 252], textColor: [16, 42, 67], lineColor: [148, 163, 184], lineWidth: 0.5, font: getArabicPdfFont(doc), fontStyle: "bold", fontSize: 7.5, halign: "center", cellPadding: 2.5 },
    willDrawPage: data => { if (data.pageNumber > 1) drawPdfWatermark(doc, watermarkLogo, options.watermarkOpacity, options.watermarkScale, options.watermarkPosition, options.watermarkRepeat); },
  });

  const packagingSummary = calculateItemCardPackaging({ ...card.item, currentStock: resolvedCurrentStock });
  const packagingTableBottomY = Number((doc as any).lastAutoTable?.finalY ?? 150);
  const packagingCardsY = packagingTableBottomY + 8;
  const packagingCardHeight = 46;
  const packagingCardGap = 6;
  const stockUnit = packagingSummary.itemUnit;
  const noPackagingData = "بيانات التعبئة غير مسجلة";
  const balancePackagingValue = !packagingSummary.hasPackageData
    ? noPackagingData
    : packagingSummary.stock < 0
      ? `رصيد سالب ${formatQuantity(packagingSummary.stock)} ${stockUnit}`
      : packagingSummary.fullPallets !== null
        ? `${formatQuantity(packagingSummary.fullPallets)} بالتة + ${formatQuantity(packagingSummary.loosePackages ?? 0)} ${packagingSummary.packageName}`
        : `${formatQuantity(packagingSummary.fullPackages ?? 0)} ${packagingSummary.packageName}`;
  const balancePackagingNote = packagingSummary.hasPackageData && packagingSummary.remainder !== null && packagingSummary.stock >= 0
    ? packagingSummary.remainder > 0.000001
      ? `المتبقي بعد العبوات: ${formatQuantity(packagingSummary.remainder)} ${stockUnit}`
      : `الباقي: 0 ${stockUnit}`
    : "يعرض العبوات الكاملة فقط دون تقريب لأعلى";
  const packageContentValue = packagingSummary.hasPackageData
    ? `${formatQuantity(packagingSummary.displayPackageQuantity ?? 0)} ${packagingSummary.packageUnit} / ${packagingSummary.packageName}`
    : noPackagingData;
  const packageContentNote = packagingSummary.tilesPerPackage
    ? `${formatQuantity(packagingSummary.tilesPerPackage)} بلاطة / كرتونة`
    : packagingSummary.packagesPerPallet
      ? `${formatQuantity(packagingSummary.packagesPerPallet)} ${packagingSummary.packageName} / بالتة`
      : "سجّل المحتوى الفعلي للعبوة في بيانات الصنف";
  const packageUnitNote = packagingSummary.hasPackageData
    ? `${packagingSummary.packageName}: ${formatQuantity(packagingSummary.displayPackageQuantity ?? 0)} ${packagingSummary.packageUnit}`
    : "لا يتم افتراض وزن أو محتوى قياسي";
  const packagingCards = [
    { title: "الرصيد المتبقي بالتعبئة", value: balancePackagingValue, note: balancePackagingNote, visible: getItemCardPackagingCardVisibility(packagingSummary).balance },
    { title: "محتوى العبوة", value: packageContentValue, note: packageContentNote, visible: getItemCardPackagingCardVisibility(packagingSummary).contents },
    { title: "وحدة الصنف", value: stockUnit, note: packageUnitNote, visible: getItemCardPackagingCardVisibility(packagingSummary).unit },
  ].filter(summary => summary.visible);
  const packagingCardWidth = packagingCards.length
    ? (contentWidth - packagingCardGap * (packagingCards.length - 1)) / packagingCards.length
    : 0;
  const packagingCardsGroupX = sideMargin + (contentWidth - (packagingCardWidth * packagingCards.length + packagingCardGap * Math.max(0, packagingCards.length - 1))) / 2;
  packagingCards.forEach((summary, index) => {
    const x = packagingCardsGroupX + (packagingCards.length - 1 - index) * (packagingCardWidth + packagingCardGap);
    doc.setFillColor(247, 251, 252);
    doc.setDrawColor(185, 212, 217);
    doc.roundedRect(x, packagingCardsY, packagingCardWidth, packagingCardHeight, 6, 6, "FD");
    doc.setFont(getArabicPdfFont(doc), "bold");
    doc.setTextColor(13, 79, 98);
    doc.setFontSize(7);
    doc.text(shapeArabic(doc, summary.title), x + packagingCardWidth / 2, packagingCardsY + 11, { align: "center" });
    doc.setTextColor(16, 42, 67);
    doc.setFontSize(7.7);
    const valueLines = doc.splitTextToSize(shapeArabic(doc, summary.value), packagingCardWidth - 12).slice(0, 2);
    doc.text(valueLines, x + packagingCardWidth / 2, packagingCardsY + 24, { align: "center" });
    doc.setTextColor(91, 111, 121);
    doc.setFontSize(6);
    const noteLines = doc.splitTextToSize(shapeArabic(doc, summary.note), packagingCardWidth - 12).slice(0, 2);
    doc.text(noteLines, x + packagingCardWidth / 2, packagingCardsY + 38, { align: "center" });
  });
  const movementStartY = packagingCards.length ? packagingCardsY + packagingCardHeight + 8 : packagingTableBottomY + 8;

  const allRows = buildItemCardMovementRows(card);
  const rows = options.movementFilter && options.movementFilter !== "all" ? allRows.filter(row => row.movement === options.movementFilter) : allRows;
  // التقرير المطبوع يحتفظ فقط بأعمدة الحركة المطلوبة، بدون سعر الوحدة أو إجمالي السعر.
  const columns = ["date", "detail", "purpose", ...(options.includePermitColumn ? ["permitNumber"] : []), "movement", "openingStock", "addition", "returned", "disbursement", "runningStock"] as const;
  const totals = { addition: rows.reduce((sum, row) => sum + row.addition, 0), returned: rows.reduce((sum, row) => sum + row.returned, 0), disbursement: rows.reduce((sum, row) => sum + row.disbursement, 0) };
  const finalStock = Number(resolvedCurrentStock ?? rows.at(-1)?.runningStock ?? card.item.initialStock ?? 0);
  const totalRow = { date: "", rawDate: "", detail: "الإجمالي", movement: "", openingStock: null, addition: Number(totals.addition.toFixed(3)), returned: Number(totals.returned.toFixed(3)), disbursement: Number(totals.disbursement.toFixed(3)), runningStock: Number(finalStock.toFixed(3)), unitPrice: 0, totalValue: 0, permitNumber: "" } as unknown as ItemCardMovementPdfRow;
  const columnLabels: Record<typeof columns[number], string> = { date: "التاريخ", detail: "البيان", purpose: "اللُّزوم", permitNumber: "رقم الإذن", movement: "الحركة", openingStock: "الرصيد الأول", addition: "الإضافة", returned: "المرتجع", disbursement: "الصرف", runningStock: "الرصيد الإجمالي" };
  const visualColumns = [...columns].reverse();
  const values: Record<typeof columns[number], (row: ItemCardMovementPdfRow) => string> = { date: row => row.date, detail: row => row.detail, purpose: row => row.purpose || "—", permitNumber: row => row.permitNumber, movement: row => row.movement, openingStock: row => row.openingStock === null ? "—" : formatQuantity(row.openingStock), addition: row => row.addition ? formatQuantity(row.addition) : "—", returned: row => row.returned ? formatQuantity(row.returned) : "—", disbursement: row => row.disbursement ? formatQuantity(row.disbursement) : "—", runningStock: row => row.runningStock === null ? "—" : formatQuantity(row.runningStock) };
  const startY = movementStartY;
  const movementColors: Record<ItemCardMovementKind, [number, number, number]> = { "رصيد أولي": [232, 242, 250], "إضافة": [255, 255, 255], "صرف": [255, 255, 255], "مرتجع": [255, 255, 255], "تحويل": [255, 255, 255] };
  const dateColumnIndex = visualColumns.indexOf("date");
  const quantityColumnIndices = visualColumns.map((key, index) => [key, index] as const).filter(([key]) => ["openingStock", "addition", "returned", "disbursement", "runningStock"].includes(key)).map(([, index]) => index);
  const rawColumnWidths: Record<typeof columns[number], number> = { date: 62, detail: 150, purpose: 92, permitNumber: 50, movement: 48, openingStock: 46, addition: 46, returned: 46, disbursement: 46, runningStock: 65 };
  const rawTableWidth = visualColumns.reduce((sum, key) => sum + rawColumnWidths[key], 0);
  const widthScale = (pageWidth - sideMargin * 2) / rawTableWidth;
  const columnWidths: Record<typeof columns[number], number> = Object.fromEntries(visualColumns.map(key => [key, rawColumnWidths[key] * widthScale])) as Record<typeof columns[number], number>;
  const tableRows = options.includeTotalsRow === false ? rows : [...rows, totalRow];
  autoTable(doc, {
    startY,
    margin: { left: sideMargin, right: sideMargin, bottom: 36 },
    tableWidth: pageWidth - sideMargin * 2,
    head: [visualColumns.map(key => shapeArabic(doc, columnLabels[key]))],
    body: tableRows.map(row => visualColumns.map(key => key === "date" || key === "permitNumber" ? values[key](row) : shapeArabic(doc, values[key](row)))),
    styles: { font: getArabicPdfFont(doc), fontSize: 6.7, cellPadding: 2.2, halign: "right", minCellHeight: 17, overflow: "linebreak", textColor: [16, 42, 67], lineColor: [137, 162, 172], lineWidth: 0.45 },
    columnStyles: Object.fromEntries(visualColumns.map((key, index) => [index, { cellWidth: columnWidths[key], minCellWidth: columnWidths[key], halign: key === "date" || key === "permitNumber" ? "center" : key === "detail" || key === "purpose" ? "right" : "center", overflow: key === "detail" || key === "purpose" ? "linebreak" : "visible" }])),
    headStyles: { fillColor: [248, 250, 252], textColor: [16, 42, 67], lineColor: [148, 163, 184], lineWidth: 0.5, font: getArabicPdfFont(doc), fontStyle: "bold", fontSize: 6.8, halign: "center", cellPadding: 2.2 },
    didDrawCell: data => { if (data.section === "body" && data.column.index === dateColumnIndex && data.row.index < rows.length) { const movementRow = tableRows[data.row.index]; if (!movementRow) return; doc.setFont("helvetica", "bold"); doc.setFontSize(6.8); const fullDate = formatItemCardPdfDate(movementRow.rawDate ?? movementRow.date).replaceAll(" / ", "-").replaceAll("/", "-"); doc.text(fullDate || "—", data.cell.x + data.cell.width / 2, data.cell.y + data.cell.height / 2 + 2, { align: "center", baseline: "middle" }); } },
    didParseCell: data => { if (data.section === "body") { data.cell.styles.fillColor = data.row.index === tableRows.length - 1 ? [240, 240, 240] : movementColors[tableRows[data.row.index]?.movement] ?? [255, 255, 255]; if (data.row.index === tableRows.length - 1) data.cell.styles.fontStyle = "bold"; if (quantityColumnIndices.includes(data.column.index)) { data.cell.styles.fontStyle = "bold"; data.cell.styles.fontSize = 7.2; data.cell.styles.textColor = [0, 0, 0]; } if (data.column.index === dateColumnIndex && data.row.index < rows.length) data.cell.text = []; } },
    willDrawPage: data => { if (data.pageNumber > 1) drawPdfWatermark(doc, watermarkLogo, options.watermarkOpacity, options.watermarkScale, options.watermarkPosition, options.watermarkRepeat); },
  });
  if (options.showBlankWritingRows) {
    const blankRowHeight = 17;
    const bottomBeforeFooter = 38;
    const blankRowCount = Math.max(0, Math.min(40, Math.floor((pageHeight - bottomBeforeFooter - ((doc as any).lastAutoTable?.finalY ?? startY)) / blankRowHeight)));
    if (blankRowCount > 0) {
      autoTable(doc, {
        startY: ((doc as any).lastAutoTable?.finalY ?? startY) + 0.5,
        margin: { left: sideMargin, right: sideMargin, bottom: bottomBeforeFooter },
        tableWidth: pageWidth - sideMargin * 2,
        body: Array.from({ length: blankRowCount }, () => visualColumns.map(() => "")),
        styles: { font: getArabicPdfFont(doc), fontSize: 6.7, cellPadding: 2.2, halign: "right", minCellHeight: blankRowHeight, textColor: [16, 42, 67], lineColor: [137, 162, 172], lineWidth: 0.45 },
        columnStyles: Object.fromEntries(visualColumns.map((key, index) => [index, { cellWidth: columnWidths[key], minCellWidth: columnWidths[key], halign: key === "detail" || key === "purpose" ? "right" : "center" }])),
        didParseCell: data => { if (data.section === "body") data.cell.styles.fillColor = [255, 255, 255]; },
        willDrawPage: data => { if (data.pageNumber > 1) drawPdfWatermark(doc, watermarkLogo, options.watermarkOpacity, options.watermarkScale, options.watermarkPosition, options.watermarkRepeat); },
      });
    }
  }
}

export async function buildItemCardPdf(card: ItemCardPdfData, options: { logo?: string | null; date?: Date; watermarkOpacity?: number; watermarkScale?: number; watermarkPosition?: "center" | "top" | "bottom"; watermarkRepeat?: boolean; watermarkEnabled?: boolean; movementFilter?: "all" | "إضافة" | "صرف" | "مرتجع" | "تحويل"; includePermitColumn?: boolean; includeUnitPrice?: boolean; includeTotalValue?: boolean; includeTotalsRow?: boolean; showBlankWritingRows?: boolean } = {}) {
  const { jsPDF, autoTable } = await loadPdfTools();
  // كارت الصنف مخصص للطباعة بالطول؛ هذا يوفر عرضًا أفضل للبيان واللزوم.
  const doc = await configureArabicPdf(new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" }));
  const resolvedLogo = await resolveLogo(options.logo);
  await renderItemCardOnDoc(doc, autoTable, card, resolvedLogo, options);
  return finalizeReportPdf(doc, `كارت صنف تفصيلي - ${card.item.name}`, options.date);
}

export async function downloadItemCardPdf(card: ItemCardPdfData, options: { logo?: string | null; date?: Date; fileName?: string } = {}) { const doc = await buildItemCardPdf(card, options); savePdfFile(doc, options.fileName ?? `smart-inventory-item-card-${card.item.code}.pdf`); }

export function sanitizeExportFileName(name: string, fallback = "file") {
  const cleaned = String(name ?? "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "");
  const safe = cleaned || fallback;
  return safe.length > 120 ? safe.slice(0, 120).trim() : safe;
}

export function buildItemCardExportFileName(card: Pick<ItemCardPdfData, "item">, usedNames?: Set<string>) {
  const code = sanitizeExportFileName(String(card.item.code ?? "بدون-كود"), "بدون-كود");
  const name = sanitizeExportFileName(String(card.item.name ?? "صنف"), "صنف");
  const base = `${code}-${name}.pdf`;
  if (!usedNames) return base;
  let candidate = base;
  let i = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${code}-${name}-${i}.pdf`;
    i += 1;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

export function buildWarehouseCardsPdfFileName(warehouseName: string) {
  return `${sanitizeExportFileName(`كروت أصناف ${warehouseName || "مخزن"}`, "كروت-أصناف-مخزن")}.pdf`;
}

export async function buildCombinedItemCardsPdfBlob(cards: ItemCardPdfData[], options: Parameters<typeof buildItemCardPdf>[1] & { title?: string } = {}, callbacks: { onProgress?: (progress: { done: number; total: number; current: string; errors: string[] }) => void; shouldCancel?: () => boolean } = {}) {
  const { jsPDF, autoTable } = await loadPdfTools();
  const doc = await configureArabicPdf(new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" }));
  const resolvedLogo = await resolveLogo(options.logo);
  const safeCards = Array.isArray(cards) ? cards : [];
  const errors: string[] = [];
  let exportedCount = 0;
  for (let index = 0; index < safeCards.length; index += 1) {
    if (callbacks.shouldCancel?.()) {
      return { blob: null, exportedCount, errors, cancelled: true };
    }
    const card = safeCards[index];
    const current = String(card?.item?.name ?? card?.item?.code ?? "");
    try {
      if (exportedCount > 0) doc.addPage();
      await renderItemCardOnDoc(doc, autoTable, card, resolvedLogo, options);
      exportedCount += 1;
    } catch (error) {
      errors.push(`${current || "صنف"}: ${error instanceof Error ? error.message : String(error)}`);
    }
    callbacks.onProgress?.({ done: index + 1, total: safeCards.length, current, errors: [...errors] });
    await new Promise(resolve => window.setTimeout(resolve, 0));
  }
  if (exportedCount === 0) {
    return { blob: null, exportedCount: 0, errors, cancelled: false };
  }
  finalizeReportPdf(doc, options.title || "كروت أصناف المخزن", options.date);
  return { blob: doc.output("blob") as Blob, exportedCount, errors, cancelled: false };
}

export function buildWarehouseCardsZipFileName(warehouseName: string) {
  return `${sanitizeExportFileName(`كروت صنف ${warehouseName || "مخزن"}`, "كروت-صنف-مخزن")}.zip`;
}

export async function buildItemCardPdfBlob(card: ItemCardPdfData, options: Parameters<typeof buildItemCardPdf>[1] = {}) {
  const doc = await buildItemCardPdf(card, options);
  return doc.output("blob") as Blob;
}

export async function buildMainWarehousePdf(cards: ItemCardPdfData[], options: { logo?: string | null; date?: Date; warehouseName?: string; watermarkOpacity?: number; watermarkScale?: number; watermarkPosition?: "center" | "top" | "bottom"; watermarkRepeat?: boolean; watermarkEnabled?: boolean } = {}) {
  const { jsPDF, autoTable } = await loadPdfTools();
  const doc = await configureArabicPdf(new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" }));
  const logo = await resolveLogo(options.logo);
  const watermarkLogo = options.watermarkEnabled === false ? null : logo;
  const safeCards = (Array.isArray(cards) ? cards : []).filter(card => card?.item && String(card.item.name ?? card.item.code ?? "").trim());
  const enriched = await Promise.all(safeCards.map(async card => {
    const additions = card.additions.reduce((sum, row) => sum + Number(row.quantity ?? 0), 0);
    const returns = card.returns.reduce((sum, row) => sum + Number(row.quantity ?? 0), 0);
    const disbursements = card.disbursements.reduce((sum, row) => sum + Math.abs(Number(row.quantity ?? 0)), 0);
    const current = Number(card.item.currentStock ?? 0);
    const asset = await fetchImageAsset(card.item.imageUrl);
    return { card, additions, returns, disbursements, current, unit: card.item.unit, image: asset?.dataUrl ? await cropPdfImageToSquare(asset.dataUrl) : null };
  }));
  const summary = [
    `${options.warehouseName ?? "المخزن الرئيسي"}: ${enriched.length.toLocaleString("en-US")} صنف`,
    ...buildInventoryUnitBalanceSummary(enriched.map(row => ({ unit: row.unit, totalCurrentStock: row.current }))),
  ];
  drawPdfWatermark(doc, watermarkLogo, options.watermarkOpacity, options.watermarkScale, options.watermarkPosition, options.watermarkRepeat);
  logoAndDate(doc, `جرد ${options.warehouseName ?? "المخزن الرئيسي"} — الأصناف والصور`, logo, options.date, summary);
  const headers = ["الصورة", "الكود", "اسم الصنف", "التصنيف", "الوحدة", "الرصيد الحالي", "الإضافات", "المرتجعات", "المنصرف"];
  const body = enriched.map(row => [row.image ? "" : "صورة", String(row.card.item.code ?? "—"), shapeArabic(doc, formatPdfItemName(row.card.item.name)), shapeArabic(doc, String(row.card.item.category ?? "بدون تصنيف")), shapeArabic(doc, String(row.card.item.unit ?? "—")), formatQuantity(row.current), formatQuantity(row.additions), formatQuantity(row.returns), formatQuantity(row.disbursements)]);
  const pageWidth = doc.internal.pageSize.getWidth();
  autoTable(doc, {
    startY: getReportHeaderHeight(summary),
    margin: { left: 24, right: 24, bottom: 44 },
    tableWidth: pageWidth - 48,
    head: [headers.map(header => shapeArabic(doc, header))],
    body,
    columnStyles: { 0: { cellWidth: 42, halign: "center" }, 1: { cellWidth: 66, halign: "center" }, 2: { cellWidth: 178, halign: "right", overflow: "linebreak" }, 3: { cellWidth: 92, halign: "right", overflow: "linebreak" }, 4: { cellWidth: 48, halign: "center" }, 5: { cellWidth: 76, halign: "center" }, 6: { cellWidth: 70, halign: "center" }, 7: { cellWidth: 70, halign: "center" }, 8: { cellWidth: 76, halign: "center" } },
    styles: { font: getArabicPdfFont(doc), fontStyle: "bold", fontSize: 7.8, cellPadding: 3.5, minCellHeight: 32, halign: "right", valign: "middle", overflow: "linebreak", textColor: [16, 42, 67], lineColor: [137, 162, 172], lineWidth: 0.45 },
    headStyles: { fillColor: [248, 250, 252], textColor: [16, 42, 67], lineColor: [148, 163, 184], lineWidth: 0.6, font: getArabicPdfFont(doc), fontStyle: "bold", fontSize: 8, halign: "center", cellPadding: 4 },
    alternateRowStyles: { fillColor: [246, 250, 251] },
    didParseCell: data => { if (data.section === "body" && data.column.index === 0) { data.cell.styles.minCellHeight = 32; data.cell.styles.cellPadding = 2; } },
    willDrawPage: data => { if (data.pageNumber > 1) drawPdfWatermark(doc, watermarkLogo, options.watermarkOpacity, options.watermarkScale, options.watermarkPosition, options.watermarkRepeat); },
    didDrawCell: data => {
      if (data.section !== "body" || data.column.index !== 0) return;
      const image = enriched[data.row.index]?.image;
      const size = Math.min(25, Math.max(18, data.cell.height - 6), Math.max(18, data.cell.width - 6));
      const x = data.cell.x + (data.cell.width - size) / 2; const y = data.cell.y + (data.cell.height - size) / 2;
      if (image) { try { doc.addImage(image, "JPEG", x, y, size, size); return; } catch { /* draw placeholder below */ } }
      doc.setFillColor(232, 241, 242); doc.roundedRect(x, y, size, size, 3, 3, "F"); doc.setTextColor(13, 79, 98); doc.setFont(getArabicPdfFont(doc), "bold"); doc.setFontSize(6.5); doc.text(shapeArabic(doc, "صورة"), x + size / 2, y + size / 2 + 2, { align: "center" });
    },
  });
  return finalizeReportPdf(doc, `جرد ${options.warehouseName ?? "المخزن الرئيسي"} — الأصناف والصور`, options.date);
}
export type CompanyInventoryAuditPdfData = { warehouses: Array<{ id: number; slot: number; name: string }>; rows: Array<{ id: number; code: string; name: string; unit: string | null; totalCurrentStock: number; warehouseBalances: Array<{ warehouseId: number; slot: number; name: string; currentStock: number }> }>; summary: { totalItems: number; totalCompanyBalance: number } };
export async function buildCompanyInventoryAuditPdf(report: CompanyInventoryAuditPdfData, options: { logo?: string | null; date?: Date; columns?: string[]; watermarkOpacity?: number; watermarkScale?: number; watermarkPosition?: "center" | "top" | "bottom"; watermarkRepeat?: boolean; watermarkEnabled?: boolean } = {}) {
  const { jsPDF, autoTable } = await loadPdfTools();
  const doc = await configureArabicPdf(new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" }));
  const logo = await resolveLogo(options.logo);
  const watermarkLogo = options.watermarkEnabled === false ? null : logo;
  const visualWarehouses = [...report.warehouses].sort((left, right) => right.slot - left.slot);
  const visibleRows = report.rows.filter(row => Math.abs(Number(row.totalCurrentStock ?? 0)) > 0.000001);
  const totalLabel = visualWarehouses.length === 1 ? "إجمالي المخزن" : "إجمالي الشركة";
  const selectedColumns = new Set(options.columns?.length ? options.columns : ["code", "name", "unit", "warehouses", "total"]);
  const columns = [
    ...(selectedColumns.has("total") ? [{ key: "total", header: totalLabel, value: (row: CompanyInventoryAuditPdfData["rows"][number]) => row.totalCurrentStock }] : []),
    ...(selectedColumns.has("warehouses") ? visualWarehouses.map(warehouse => ({ key: `warehouse-${warehouse.id}`, header: warehouse.name, value: (row: CompanyInventoryAuditPdfData["rows"][number]) => row.warehouseBalances.find(balance => balance.warehouseId === warehouse.id)?.currentStock ?? 0 })) : []),
    ...(selectedColumns.has("unit") ? [{ key: "unit", header: "الوحدة", value: (row: CompanyInventoryAuditPdfData["rows"][number]) => shapeArabic(doc, row.unit || "—") }] : []),
    ...(selectedColumns.has("name") ? [{ key: "name", header: "اسم الصنف", value: (row: CompanyInventoryAuditPdfData["rows"][number]) => shapeArabic(doc, formatPdfItemName(row.name)) }] : []),
    ...(selectedColumns.has("code") ? [{ key: "code", header: "الكود", value: (row: CompanyInventoryAuditPdfData["rows"][number]) => `\u200E${String(row.code ?? "").trim()}\u200E` }] : []),
  ];
  const visualHeaders = columns.map(column => column.header);
  const scopeLabel = visualWarehouses.length === 1 ? `مخزن ${visualWarehouses[0].name}` : "الشركة";
  const summary = [`${scopeLabel}: ${visibleRows.length.toLocaleString("en-US")} ${visibleRows.length === 1 ? "صنف" : "أصناف"}`, ...buildInventoryUnitBalanceSummary(visibleRows.map(row => ({ unit: row.unit, totalCurrentStock: row.totalCurrentStock })))];
  drawPdfWatermark(doc, watermarkLogo, options.watermarkOpacity, options.watermarkScale, options.watermarkPosition, options.watermarkRepeat);
  logoAndDate(doc, visualWarehouses.length === 1 ? `تقرير جرد ${visualWarehouses[0].name}` : "تقرير الجرد الشامل حسب المخازن", logo, options.date, summary);
  const contentWidth = doc.internal.pageSize.getWidth() - 48;
  const rawColumnWidths = columns.map(column => column.key === "name" ? 238 : column.key === "code" ? 92 : column.key === "unit" ? 46 : 72);
  const widthScale = Math.min(1, contentWidth / rawColumnWidths.reduce((total, width) => total + width, 0));
  const columnWidths = rawColumnWidths.map(width => width * widthScale);
  autoTable(doc, {
    startY: getReportHeaderHeight(summary),
    margin: { left: 24, right: 24, bottom: 44 },
    tableWidth: contentWidth,
    head: [visualHeaders.map(header => shapeArabic(doc, header))],
    body: visibleRows.map(row => columns.map(column => { const value = column.value(row); return typeof value === "number" && column.key !== "itemsCount" ? formatQuantity(value) : value; })),
    styles: { font: getArabicPdfFont(doc), fontSize: 8.5, cellPadding: 5, halign: "right", minCellHeight: 24, overflow: "linebreak", textColor: [16, 42, 67], lineColor: [137, 162, 172], lineWidth: 0.55},
    headStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], lineColor: [0, 0, 0], lineWidth: 0.6, font: getArabicPdfFont(doc), fontStyle: "bold", fontSize: 8.5, halign: "center" },
    columnStyles: Object.fromEntries(visualHeaders.map((header, index) => [index, { cellWidth: columnWidths[index], minCellWidth: columnWidths[index], halign: header === "اسم الصنف" ? "right" : header === "الكود" ? "center" : "center", overflow: header === "اسم الصنف" ? "linebreak" : header === "الكود" ? "linebreak" : "visible", cellPadding: header === "الكود" ? { top: 5, right: 8, bottom: 5, left: 8 } : 5 }])),
    didParseCell: data => { if (data.section === "body" && columns[data.column.index]?.key !== "name") { data.cell.styles.fontStyle = "bold"; data.cell.styles.textColor = [0, 0, 0]; } },
    willDrawPage: data => { if (data.pageNumber > 1) drawPdfWatermark(doc, watermarkLogo, options.watermarkOpacity, options.watermarkScale, options.watermarkPosition, options.watermarkRepeat); },
  });
  return finalizeReportPdf(doc, visualWarehouses.length === 1 ? `تقرير جرد ${visualWarehouses[0].name}` : "تقرير الجرد الشامل حسب المخازن", options.date);
}

export async function downloadMainWarehousePdf(cards: ItemCardPdfData[], options: { logo?: string | null; date?: Date; fileName?: string } = {}) { const doc = await buildMainWarehousePdf(cards, options); savePdfFile(doc, options.fileName ?? "smart-inventory-main-warehouse.pdf"); }
