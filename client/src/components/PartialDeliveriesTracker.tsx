import React, { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  FileDown,
  FileUp,
  Loader2,
  PackageCheck,
  Plus,
  Printer,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { GlobalWorkerOptions, getDocument } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  configureArabicPdf,
  getArabicPdfFont,
  loadPdfTools,
  shapeArabic,
} from "@/lib/inventoryExportFiles";
import { savePdfFile } from "@/lib/inventoryExportRuntime";

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PartialDeliveriesTrackerProps {
  projectId: number | null;
  projectName?: string;
  items?: { id: number; code?: string | null; name: string; unit?: string | null }[];
}

export interface DeliveryRecord { isAuto?: boolean;
  id: string;
  date: string;
  quantity: number;
  permitNumber: string;
  note: string;
}

export interface PurchaseOrderLine {
  id: string;
  itemName: string;
  itemCode: string;
  unit: string;
  orderedQty: number;
  deliveries: DeliveryRecord[];
}

export interface PurchaseOrderTrack {
  id: string;
  orderNumber: string;
  supplierName: string;
  orderDate: string;
  expectedDate?: string;
  notes: string;
  lines: PurchaseOrderLine[];
}

type OrderStatus = "completed" | "partial" | "pending";
type FilterKey = "all" | "open" | "overdue" | "completed";

interface LineDraft {
  id: string;
  itemName: string;
  itemCode: string;
  unit: string;
  orderedQty: string;
}

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function roundQty(value: number): number {
  return Number(value.toFixed(3));
}

function calcLineStats(line: PurchaseOrderLine) {
  const deliveredQty = roundQty(
    line.deliveries.reduce((sum, d) => sum + (Number.isFinite(d.quantity) ? d.quantity : 0), 0)
  );
  const orderedQty = Math.max(0, Number(line.orderedQty) || 0);
  const remainingQty = Math.max(0, Number((orderedQty - deliveredQty).toFixed(3)));
  const progress =
    orderedQty > 0 ? Math.min(100, Math.round((deliveredQty / orderedQty) * 100)) : 0;
  return { deliveredQty, remainingQty, progress };
}

function calcOrderStats(order: PurchaseOrderTrack, todayIso: string) {
  const lineStats = order.lines.map((line) => ({
    line,
    ...calcLineStats(line),
  }));

  const totalOrdered = roundQty(
    lineStats.reduce((sum, s) => sum + (Number(s.line.orderedQty) || 0), 0)
  );
  const totalDelivered = roundQty(lineStats.reduce((sum, s) => sum + s.deliveredQty, 0));
  const totalRemaining = Math.max(0, Number((totalOrdered - totalDelivered).toFixed(3)));

  const hasAnyLines = lineStats.length > 0;
  const allCompleted = hasAnyLines && lineStats.every((s) => s.remainingQty <= 0);
  const anyDelivered = lineStats.some((s) => s.deliveredQty > 0);

  let status: OrderStatus = "pending";
  if (allCompleted) {
    status = "completed";
  } else if (anyDelivered) {
    status = "partial";
  }

  const progress =
    totalOrdered > 0 ? Math.min(100, Math.round((totalDelivered / totalOrdered) * 100)) : 0;

  const isOverdue =
    status !== "completed" &&
    Boolean(order.expectedDate && order.expectedDate.trim() && order.expectedDate < todayIso);

  return {
    lineStats,
    totalOrdered,
    totalDelivered,
    totalRemaining,
    progress,
    status,
    isOverdue,
  };
}

function escapeHtml(raw: string): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function createEmptyLineDraft(): LineDraft {
  return {
    id: makeId("draft"),
    itemName: "",
    itemCode: "",
    unit: "قطعة",
    orderedQty: "",
  };
}
function parseLinesJson(raw: unknown): PurchaseOrderLine[] { try { const parsed = typeof raw === "string" ? JSON.parse(raw) : raw; if (!Array.isArray(parsed)) return []; return parsed.map((l: Record<string, unknown>) => ({ id: typeof l?.id === "string" && l.id ? l.id : makeId("line"), itemName: String(l?.itemName ?? "").trim(), itemCode: String(l?.itemCode ?? "").trim(), unit: String(l?.unit ?? "قطعة").trim() || "قطعة", orderedQty: Math.max(0, Number(l?.orderedQty) || 0), deliveries: Array.isArray(l?.deliveries) ? l.deliveries.map((d: Record<string, unknown>) => ({ id: typeof d?.id === "string" && d.id ? d.id : makeId("del"), date: String(d?.date ?? getTodayIso()), quantity: Math.max(0, Number(d?.quantity) || 0), permitNumber: String(d?.permitNumber ?? ""), note: String(d?.note ?? "") })) : [] })); } catch { return []; } }
function toOrderPayload(order: PurchaseOrderTrack, projectId: number | null) { return { id: order.id, projectId: projectId ?? null, orderNumber: order.orderNumber, supplierName: order.supplierName, orderDate: order.orderDate, expectedDate: order.expectedDate ?? null, notes: order.notes ?? "", linesJson: JSON.stringify(order.lines ?? []) }; }

export default function PartialDeliveriesTracker({
  projectId,
  projectName,
  items = [],
}: PartialDeliveriesTrackerProps) {
  const storageKey = `viva-partial-deliveries-v1:${projectId ?? "global"}`;
  const todayIso = useMemo(() => getTodayIso(), []);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [orders, setOrders] = useState<PurchaseOrderTrack[]>([]);
  const [legacyOrders, setLegacyOrders] = useState<PurchaseOrderTrack[]>([]); const utils = trpc.useUtils(); const ordersQuery = trpc.partialDeliveries.list.useQuery({ projectId: projectId ?? null }); const autoMatchesQuery = trpc.partialDeliveries.autoMatches.useQuery({ projectId: projectId ?? null }); const upsertMutation = trpc.partialDeliveries.upsert.useMutation({ onSuccess: () => { void utils.partialDeliveries.list.invalidate({ projectId: projectId ?? null }); void autoMatchesQuery.refetch(); }, onError: (err) => { toast.error(err?.message || "تعذر حفظ التغييرات في قاعدة البيانات"); } }); const deleteMutation = trpc.partialDeliveries.delete.useMutation({ onSuccess: () => { void utils.partialDeliveries.list.invalidate({ projectId: projectId ?? null }); void autoMatchesQuery.refetch(); }, onError: (err) => { toast.error(err?.message || "تعذر حذف الطلبية من قاعدة البيانات"); } }); const bulkImportMutation = trpc.partialDeliveries.bulkImport.useMutation({ onSuccess: () => { void utils.partialDeliveries.list.invalidate({ projectId: projectId ?? null }); void autoMatchesQuery.refetch(); }, onError: (err) => { toast.error(err?.message || "تعذر استيراد الطلبيات إلى قاعدة البيانات"); } });
  

  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<FilterKey>("all");
  const [showAddForm, setShowAddForm] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [importingPdf, setImportingPdf] = useState(false);

  // Add order form state
  const [orderNumber, setOrderNumber] = useState("");
  const [supplierName, setSupplierName] = useState("");
  const [orderDate, setOrderDate] = useState(todayIso);
  const [expectedDate, setExpectedDate] = useState("");
  const [notes, setNotes] = useState("");
  const [lineDrafts, setLineDrafts] = useState<LineDraft[]>([createEmptyLineDraft()]);

  // Quick delivery form state
  const [activeDeliveryTarget, setActiveDeliveryTarget] = useState<{
    orderId: string;
    lineId: string;
  } | null>(null);
  const [deliveryQty, setDeliveryQty] = useState("");
  const [deliveryDate, setDeliveryDate] = useState(todayIso);
  const [deliveryPermit, setDeliveryPermit] = useState("");
  const [deliveryNote, setDeliveryNote] = useState("");

  // Load from localStorage safely

  // Persist to localStorage whenever orders change after initial load
useEffect(() => { if (!ordersQuery.data) return; setOrders(ordersQuery.data.map((row) => ({ id: row.id, orderNumber: row.orderNumber, supplierName: row.supplierName, orderDate: row.orderDate, expectedDate: row.expectedDate ?? undefined, notes: row.notes ?? "", lines: parseLinesJson(row.linesJson) }))); }, [ordersQuery.data]); useEffect(() => { try { const raw = window.localStorage.getItem(storageKey); if (!raw) { setLegacyOrders([]); return; } const parsed = JSON.parse(raw); setLegacyOrders(Array.isArray(parsed) && parsed.length > 0 ? (parsed as PurchaseOrderTrack[]) : []); } catch { setLegacyOrders([]); } }, [storageKey]); const handleMigrateLegacyData = () => { if (legacyOrders.length === 0) return; bulkImportMutation.mutate({ orders: legacyOrders.map((o) => toOrderPayload(o, projectId)) }, { onSuccess: (res) => { try { window.localStorage.removeItem(storageKey); } catch {} setLegacyOrders([]); toast.success(`تم نقل ${res.count} طلبية إلى قاعدة البيانات بنجاح`); } }); };
  
  const displayOrders = useMemo(() => { const autoMap = autoMatchesQuery.data; if (!autoMap) return orders; return orders.map((order) => ({ ...order, lines: order.lines.map((line) => { const autoDeliveries = autoMap[`${order.id}::${line.id}`] ?? []; if (autoDeliveries.length === 0) return line; return { ...line, deliveries: [...line.deliveries, ...autoDeliveries.map((d) => ({ ...d, isAuto: true }))] }; }) })); }, [orders, autoMatchesQuery.data]); const summary = useMemo(() => {
    let openOrPartial = 0;
    let overdue = 0;
    let completed = 0;
    for (const order of displayOrders) {
      const st = calcOrderStats(order, todayIso);
      if (st.status === "completed") {
        completed += 1;
      } else {
        openOrPartial += 1;
      }
      if (st.isOverdue) {
        overdue += 1;
      }
    }
    return {
      total: displayOrders.length,
      openOrPartial,
      overdue,
      completed,
    };
  }, [displayOrders, todayIso]);

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return displayOrders.filter((order) => {
      const st = calcOrderStats(order, todayIso);
      if (activeFilter === "open" && st.status === "completed") return false;
      if (activeFilter === "overdue" && !st.isOverdue) return false;
      if (activeFilter === "completed" && st.status !== "completed") return false;

      if (!q) return true;
      const hay = [
        order.orderNumber,
        order.supplierName,
        order.notes,
        ...order.lines.flatMap((l) => [l.itemName, l.itemCode]),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [displayOrders, searchQuery, activeFilter, todayIso]);

  const handleLineDraftChange = (
    draftId: string,
    field: keyof Omit<LineDraft, "id">,
    value: string
  ) => {
    setLineDrafts((prev) =>
      prev.map((draft) => {
        if (draft.id !== draftId) return draft;
        const updated: LineDraft = { ...draft, [field]: value };
        if (field === "itemName") {
          const matched = items.find(
            (item) => item.name.trim() === value.trim() || `${item.code ?? ""} - ${item.name}`.trim() === value.trim()
          );
          if (matched) {
            updated.itemName = matched.name;
            updated.itemCode = matched.code ?? "";
            updated.unit = matched.unit || updated.unit || "قطعة";
          }
        }
        return updated;
      })
    );
  };

  const handleAddLineDraft = () => {
    setLineDrafts((prev) => [...prev, createEmptyLineDraft()]);
  };

  const handleRemoveLineDraft = (draftId: string) => {
    setLineDrafts((prev) => (prev.length > 1 ? prev.filter((d) => d.id !== draftId) : prev));
  };

  const resetAddForm = () => {
    setOrderNumber("");
    setSupplierName("");
    setOrderDate(todayIso);
    setExpectedDate("");
    setNotes("");
    setLineDrafts([createEmptyLineDraft()]);
    setShowAddForm(false);
  };

  const handleCreateOrder = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanOrderNumber = orderNumber.trim();
    const cleanSupplier = supplierName.trim();

    if (!cleanOrderNumber) {
      toast.error("يرجى إدخال رقم الطلب");
      return;
    }
    if (!cleanSupplier) {
      toast.error("يرجى إدخال اسم المورد");
      return;
    }

    const validLines: PurchaseOrderLine[] = [];
    for (const d of lineDrafts) {
      const name = d.itemName.trim();
      const qty = Number(d.orderedQty);
      if (!name && !d.orderedQty) continue;
      if (!name) {
        toast.error("يرجى إدخال اسم الصنف لكل بند");
        return;
      }
      if (!Number.isFinite(qty) || qty <= 0) {
        toast.error(`يرجى إدخال كمية مطلوبة صحيحة للصنف: ${name}`);
        return;
      }
      validLines.push({
        id: makeId("line"),
        itemName: name,
        itemCode: d.itemCode.trim(),
        unit: d.unit.trim() || "قطعة",
        orderedQty: roundQty(qty),
        deliveries: [],
      });
    }

    if (validLines.length === 0) {
      toast.error("يرجى إضافة بند واحد على الأقل للطلبية");
      return;
    }

    const newOrder: PurchaseOrderTrack = {
      id: makeId("po"),
      orderNumber: cleanOrderNumber,
      supplierName: cleanSupplier,
      orderDate: orderDate || todayIso,
      expectedDate: expectedDate.trim() || undefined,
      notes: notes.trim(),
      lines: validLines,
    };

    setOrders((prev) => [newOrder, ...prev]); upsertMutation.mutate(toOrderPayload(newOrder, projectId));
    toast.success(`تمت إضافة الطلبية رقم ${cleanOrderNumber}`);
    resetAddForm();
  };

  const openDeliveryForm = (orderId: string, lineId: string) => {
    if (
      activeDeliveryTarget &&
      activeDeliveryTarget.orderId === orderId &&
      activeDeliveryTarget.lineId === lineId
    ) {
      setActiveDeliveryTarget(null);
      return;
    }
    setActiveDeliveryTarget({ orderId, lineId });
    setDeliveryQty("");
    setDeliveryDate(todayIso);
    setDeliveryPermit("");
    setDeliveryNote("");
  };

  const handleSaveDelivery = (orderId: string, lineId: string) => {
    const qty = Number(deliveryQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      toast.error("يرجى إدخال كمية واردة صحيحة أكبر من صفر");
      return;
    }

    const newDelivery: DeliveryRecord = {
      id: makeId("del"),
      date: deliveryDate || todayIso,
      quantity: roundQty(qty),
      permitNumber: deliveryPermit.trim(),
      note: deliveryNote.trim(),
    };
    const targetOrder = orders.find((o) => o.id === orderId); if (targetOrder) { const updatedOrder: PurchaseOrderTrack = { ...targetOrder, lines: targetOrder.lines.map((line) => (line.id === lineId ? { ...line, deliveries: [...line.deliveries, newDelivery] } : line)) }; upsertMutation.mutate(toOrderPayload(updatedOrder, projectId)); }
    setOrders((prev) =>
      prev.map((order) => {
        if (order.id !== orderId) return order;
        return {
          ...order,
          lines: order.lines.map((line) => {
            if (line.id !== lineId) return line;
            return {
              ...line,
              deliveries: [...line.deliveries, newDelivery],
            };
          }),
        };
      })
    );

    toast.success("تم تسجيل دفعة التوريد بنجاح");
    setActiveDeliveryTarget(null);
    setDeliveryQty("");
    setDeliveryPermit("");
    setDeliveryNote("");
  };

  const handleDeleteDelivery = (orderId: string, lineId: string, deliveryId: string) => {
    if (!window.confirm("هل أنت متأكد من حذف دفعة التوريد هذه؟")) return; const targetOrder = orders.find((o) => o.id === orderId); if (targetOrder) { const updatedOrder: PurchaseOrderTrack = { ...targetOrder, lines: targetOrder.lines.map((line) => (line.id === lineId ? { ...line, deliveries: line.deliveries.filter((d) => d.id !== deliveryId) } : line)) }; upsertMutation.mutate(toOrderPayload(updatedOrder, projectId)); }
    setOrders((prev) =>
      prev.map((order) => {
        if (order.id !== orderId) return order;
        return {
          ...order,
          lines: order.lines.map((line) => {
            if (line.id !== lineId) return line;
            return {
              ...line,
              deliveries: line.deliveries.filter((d) => d.id !== deliveryId),
            };
          }),
        };
      })
    );
    toast.success("تم حذف الدفعة");
  };

  const handleDeleteOrder = (order: PurchaseOrderTrack) => {
    if (!window.confirm(`هل أنت متأكد من حذف الطلبية رقم ${order.orderNumber} بالكامل؟`)) return;
    setOrders((prev) => prev.filter((o) => o.id !== order.id)); deleteMutation.mutate({ id: order.id });
    toast.success("تم حذف الطلبية");
  };

  const handleImportPdf = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportingPdf(true);
    try {
      const arrayBuffer = await file.arrayBuffer();
      const pdf = await getDocument({ data: arrayBuffer }).promise;
      const maxPages = Math.min(pdf.numPages, 15);
      const allLines: string[] = [];

      for (let pageNum = 1; pageNum <= maxPages; pageNum += 1) {
        const page = await pdf.getPage(pageNum);
        const textContent = await page.getTextContent();
        const rows: Array<{ y: number; items: Array<{ x: number; text: string }> }> = [];

        for (const rawItem of textContent.items) {
          if (!("str" in rawItem)) continue;
          const text = String(rawItem.str ?? "").trim();
          if (!text) continue;
          const transform = rawItem.transform;
          const x = Number(transform?.[4] ?? 0);
          const y = Number(transform?.[5] ?? 0);
          const existingRow = rows.find((row) => Math.abs(row.y - y) <= 4);
          if (existingRow) {
            existingRow.items.push({ x, text });
          } else {
            rows.push({ y, items: [{ x, text }] });
          }
        }

        rows.sort((a, b) => b.y - a.y);
        for (const row of rows) {
          row.items.sort((a, b) => a.x - b.x);
          const lineText = row.items.map((item) => item.text).join(" ").replace(/\s+/g, " ").trim();
          if (lineText) allLines.push(lineText);
        }
      }

      if (allLines.length === 0) {
        toast.error("ملف PDF لا يحتوي على نص قابل للاستخراج (قد يكون صورة). أضف البنود يدوياً.");
        return;
      }

      const fallbackOrderNum = file.name.replace(/\.pdf$/i, "").trim();
      let detectedOrderNum = fallbackOrderNum;
      for (const line of allLines) {
        const orderMatch = line.match(/(?:رقم\s*(?:الطلبية|الطلب|أمر|امر)|PO|Order\s*(?:No|Number|#)?)[\s:#\-]*([A-Za-z0-9\-\/]{2,})/i);
        if (orderMatch?.[1]) {
          detectedOrderNum = orderMatch[1].trim();
          break;
        }
      }

      const skipRe = /(الإجمالي|الاجمالي|المجموع|توقيع|المدير|المسؤول|اعتماد|صفحة|page\s+\d|التاريخ|المورّد|المورد|المشروع|الوحدة|الكمية|البيان|ملاحظات|رقم\s*الطلب|أمر\s*شراء|كشف\s*توريد|total|subtotal|signature|notes|authorized)/i;
      const unitRe = /(عدد|متر|م2|م3|كرتونة|كرتونه|شيكارة|شيكاره|طن|كجم|علبة|لفة|قطعة|بالتة|جالون|بستلة)/;
      const extractedDrafts: LineDraft[] = [];

      for (const rawLine of allLines) {
        const line = rawLine.trim();
        if (line.length < 4 || skipRe.test(line)) continue;
        const qtyMatch = line.match(/(\d+(?:[.,]\d+)?)/);
        if (!qtyMatch) continue;
        const qty = Number(qtyMatch[1].replace(",", "."));
        if (!Number.isFinite(qty) || qty <= 0) continue;

        const unitMatch = line.match(unitRe);
        const unit = unitMatch?.[1] ?? "قطعة";
        let itemName = line
          .replace(qtyMatch[0], " ")
          .replace(unitRe, " ")
          .replace(/^\s*[\d\-\/.]+\s*/, "")
          .replace(/[|•·:;،,]+/g, " ")
          .replace(/\s+/g, " ")
          .trim();

        const letterCount = (itemName.match(/[\u0600-\u06FFA-Za-z]/g) ?? []).length;
        if (letterCount < 3) continue;
        extractedDrafts.push({
          id: makeId("draft"),
          itemName,
          itemCode: "",
          unit,
          orderedQty: String(roundQty(qty)),
        });
      }

      if (extractedDrafts.length === 0) {
        toast.warning("تم قراءة نص من ملف PDF لكن لم يُستخرج أي بند واضح بالكمية. يمكنك إضافتها يدوياً.");
        return;
      }

      setShowAddForm(true);
      if (detectedOrderNum) {
        setOrderNumber(detectedOrderNum);
      }
      setLineDrafts(extractedDrafts);
      toast.success(`تم استخراج ${extractedDrafts.length} صنف من ملف PDF — راجع الأسماء والكميات ثم اضغط حفظ الطلبية`);
    } catch {
      toast.error("تعذر قراءة ملف PDF. تأكد من أن الملف غير تالف أو محمي بكلمة مرور.");
    } finally {
      setImportingPdf(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const getOrderStatusLabel = (status: OrderStatus, isOverdue: boolean) => {
    if (status === "completed") return "مكتمل";
    if (isOverdue) return "متأخر";
    if (status === "partial") return "توريد جزئي";
    return "قيد الانتظار";
  };

  const handleExportOrderPdf = async (order: PurchaseOrderTrack) => {
    setExportingPdf(true);
    try {
      const { jsPDF, autoTable } = await loadPdfTools();
      const doc = await configureArabicPdf(new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" }));
      const fontName = getArabicPdfFont(doc);
      const pageWidth = doc.internal.pageSize.getWidth();
      const st = calcOrderStats(order, todayIso);
      const statusLabel = getOrderStatusLabel(st.status, st.isOverdue);
      const rightX = pageWidth - 36;

      doc.setFillColor(13, 79, 98);
      doc.rect(0, 0, pageWidth, 6, "F");
      doc.setFont(fontName, "bold");
      doc.setFontSize(16);
      doc.setTextColor(16, 42, 67);
      doc.text(shapeArabic(doc, "كشف متابعة التوريدات الجزئية"), rightX, 34, { align: "right" });

      doc.setFontSize(9.5);
      doc.setTextColor(71, 85, 105);
      const infoLines = [
        `المشروع: ${projectName || "عام"}`,
        `رقم الطلبية: ${order.orderNumber}   |   الحالة: ${statusLabel} (${st.progress}%)`,
        `المورّد: ${order.supplierName || "غير محدد"}   |   تاريخ الطلب: ${order.orderDate}`,
      ];
      infoLines.forEach((line, idx) => {
        doc.text(shapeArabic(doc, line), rightX, 56 + idx * 16, { align: "right" });
      });

      autoTable(doc, {
        startY: 112,
        margin: { left: 32, right: 32 },
        head: [["النسبة", "الوحدة", "المتبقي", "المورّد", "المطلوب", "الصنف"].map((h) => shapeArabic(doc, h))],
        body: st.lineStats.map((ls) => [
          `${ls.progress}%`,
          shapeArabic(doc, ls.line.unit),
          String(ls.remainingQty),
          String(ls.deliveredQty),
          String(ls.line.orderedQty),
          shapeArabic(doc, ls.line.itemName),
        ]),
        styles: { font: fontName, fontSize: 8.5, cellPadding: 5, halign: "center", textColor: [16, 42, 67] },
        headStyles: { fillColor: [13, 79, 98], textColor: [255, 255, 255], font: fontName, fontStyle: "bold" },
        columnStyles: { 5: { halign: "right" } },
      });

      const deliveryRows: string[][] = [];
      for (const line of order.lines) {
        for (const d of line.deliveries) {
          deliveryRows.push([
            shapeArabic(doc, d.note || "—"),
            String(d.quantity),
            d.date,
            shapeArabic(doc, d.permitNumber || "—"),
            shapeArabic(doc, line.itemName),
          ]);
        }
      }

      const afterItemsY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 180;
      doc.setFont(fontName, "bold");
      doc.setFontSize(11);
      doc.setTextColor(16, 42, 67);
      doc.text(shapeArabic(doc, "سجل الدفعات المورّدة"), rightX, afterItemsY + 24, { align: "right" });

      if (deliveryRows.length > 0) {
        autoTable(doc, {
          startY: afterItemsY + 34,
          margin: { left: 32, right: 32 },
          head: [["ملاحظات", "الكمية", "التاريخ", "رقم الإذن", "الصنف"].map((h) => shapeArabic(doc, h))],
          body: deliveryRows,
          styles: { font: fontName, fontSize: 8.2, cellPadding: 4.5, halign: "center", textColor: [16, 42, 67] },
          headStyles: { fillColor: [13, 113, 128], textColor: [255, 255, 255], font: fontName, fontStyle: "bold" },
          columnStyles: { 0: { halign: "right" }, 4: { halign: "right" } },
        });
      } else {
        doc.setFontSize(9);
        doc.setTextColor(100, 116, 139);
        doc.text(shapeArabic(doc, "لا توجد دفعات توريد مسجلة بعد."), rightX, afterItemsY + 42, { align: "right" });
      }

      const safeOrderNum = (order.orderNumber || order.id).replace(/[^A-Za-z0-9\u0600-\u06FF_-]+/g, "-").replace(/^-+|-+$/g, "") || "order";
      savePdfFile(doc, `partial-delivery-${safeOrderNum}.pdf`);
      toast.success("تم تنزيل ملف PDF للطلبية بنجاح");
    } catch {
      toast.error("تعذر إنشاء ملف PDF للطلبية");
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportAllPdf = async () => {
    if (displayOrders.length === 0) {
      toast.warning("لا توجد طلبيات لتصديرها");
      return;
    }
    setExportingPdf(true);
    try {
      const { jsPDF, autoTable } = await loadPdfTools();
      const doc = await configureArabicPdf(new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" }));
      const fontName = getArabicPdfFont(doc);
      const pageWidth = doc.internal.pageSize.getWidth();
      const rightX = pageWidth - 36;

      doc.setFillColor(13, 79, 98);
      doc.rect(0, 0, pageWidth, 6, "F");
      doc.setFont(fontName, "bold");
      doc.setFontSize(16);
      doc.setTextColor(16, 42, 67);
      doc.text(shapeArabic(doc, "تقرير التوريدات الجزئية الشامل"), rightX, 34, { align: "right" });

      doc.setFontSize(9.5);
      doc.setTextColor(71, 85, 105);
      doc.text(shapeArabic(doc, `المشروع: ${projectName || "عام"}   |   تاريخ التقرير: ${todayIso}`), rightX, 54, { align: "right" });

      const kpiCards = [
        { label: "مكتملة", value: String(summary.completed) },
        { label: "متأخرة", value: String(summary.overdue) },
        { label: "مفتوحة / جزئية", value: String(summary.openOrPartial) },
        { label: "إجمالي الطلبيات", value: String(summary.total) },
      ];
      const cardGap = 10;
      const cardWidth = (pageWidth - 72 - cardGap * 3) / 4;
      kpiCards.forEach((card, idx) => {
        const x = 36 + idx * (cardWidth + cardGap);
        doc.setFillColor(246, 250, 251);
        doc.setDrawColor(197, 216, 222);
        doc.roundedRect(x, 68, cardWidth, 42, 4, 4, "FD");
        doc.setFont(fontName, "bold");
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text(shapeArabic(doc, card.label), x + cardWidth / 2, 84, { align: "center" });
        doc.setFontSize(13);
        doc.setTextColor(16, 42, 67);
        doc.text(card.value, x + cardWidth / 2, 102, { align: "center" });
      });

      autoTable(doc, {
        startY: 124,
        margin: { left: 32, right: 32 },
        head: [["الحالة", "النسبة", "تاريخ الطلب", "المورّد", "رقم الطلبية"].map((h) => shapeArabic(doc, h))],
        body: displayOrders.map((order) => {
          const st = calcOrderStats(order, todayIso);
          return [
            shapeArabic(doc, getOrderStatusLabel(st.status, st.isOverdue)),
            `${st.progress}%`,
            order.orderDate,
            shapeArabic(doc, order.supplierName || "غير محدد"),
            shapeArabic(doc, order.orderNumber),
          ];
        }),
        styles: { font: fontName, fontSize: 8.5, cellPadding: 5, halign: "center", textColor: [16, 42, 67] },
        headStyles: { fillColor: [13, 79, 98], textColor: [255, 255, 255], font: fontName, fontStyle: "bold" },
        columnStyles: { 3: { halign: "right" }, 4: { halign: "right" } },
      });

      for (const order of displayOrders) {
        const st = calcOrderStats(order, todayIso);
        let curY = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 180) + 24;
        if (curY > doc.internal.pageSize.getHeight() - 120) {
          doc.addPage();
          curY = 44;
        }
        doc.setFont(fontName, "bold");
        doc.setFontSize(10.5);
        doc.setTextColor(13, 79, 98);
        doc.text(shapeArabic(doc, `طلبية: ${order.orderNumber} — ${order.supplierName || "غير محدد"} (${st.progress}%)`), rightX, curY, { align: "right" });

        autoTable(doc, {
          startY: curY + 8,
          margin: { left: 32, right: 32 },
          head: [["النسبة", "الوحدة", "المتبقي", "المورّد", "المطلوب", "الصنف"].map((h) => shapeArabic(doc, h))],
          body: st.lineStats.map((ls) => [
            `${ls.progress}%`,
            shapeArabic(doc, ls.line.unit),
            String(ls.remainingQty),
            String(ls.deliveredQty),
            String(ls.line.orderedQty),
            shapeArabic(doc, ls.line.itemName),
          ]),
          styles: { font: fontName, fontSize: 8, cellPadding: 4, halign: "center", textColor: [16, 42, 67] },
          headStyles: { fillColor: [13, 113, 128], textColor: [255, 255, 255], font: fontName, fontStyle: "bold" },
          columnStyles: { 5: { halign: "right" } },
        });

        const deliveryRows: string[][] = [];
        for (const line of order.lines) {
          for (const d of line.deliveries) {
            deliveryRows.push([
              shapeArabic(doc, d.note || "—"),
              String(d.quantity),
              d.date,
              shapeArabic(doc, d.permitNumber || "—"),
              shapeArabic(doc, line.itemName),
            ]);
          }
        }
        if (deliveryRows.length > 0) {
          const delY = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? curY + 60) + 10;
          autoTable(doc, {
            startY: delY,
            margin: { left: 32, right: 32 },
            head: [["ملاحظات", "الكمية", "التاريخ", "رقم الإذن", "الصنف"].map((h) => shapeArabic(doc, h))],
            body: deliveryRows,
            styles: { font: fontName, fontSize: 7.5, cellPadding: 3.5, halign: "center", textColor: [71, 85, 105] },
            headStyles: { fillColor: [71, 85, 105], textColor: [255, 255, 255], font: fontName, fontStyle: "bold" },
            columnStyles: { 0: { halign: "right" }, 4: { halign: "right" } },
          });
        }
      }

      savePdfFile(doc, `partial-deliveries-${projectId ?? "global"}-${todayIso}.pdf`);
      toast.success("تم تصدير تقرير PDF الشامل بنجاح");
    } catch {
      toast.error("تعذر تصدير تقرير PDF الشامل");
    } finally {
      setExportingPdf(false);
    }
  };

  const handlePrintOrder = (order: PurchaseOrderTrack) => {
    const win = window.open("", "_blank", "width=960,height=760");
    if (!win) {
      toast.error("يرجى السماح بالنوافذ المنبثقة لطباعة كشف التوريد");
      return;
    }

    const stats = calcOrderStats(order, todayIso);
    const statusLabel =
      stats.status === "completed"
        ? "مكتمل"
        : stats.status === "partial"
          ? "توريد جزئي"
          : "لم يُورّد بعد";

    const linesRowsHtml = stats.lineStats
      .map(
        ({ line, deliveredQty, remainingQty, progress }, idx) => `
        <tr>
          <td>${idx + 1}</td>
          <td>${escapeHtml(line.itemName)}${line.itemCode ? `<div class="muted">كود: ${escapeHtml(line.itemCode)}</div>` : ""}</td>
          <td>${escapeHtml(line.unit)}</td>
          <td>${line.orderedQty}</td>
          <td>${deliveredQty}</td>
          <td><strong>${remainingQty}</strong></td>
          <td>${progress}%</td>
        </tr>
      `
      )
      .join("");

    const deliveryRowsHtml = stats.lineStats
      .flatMap(({ line }) =>
        line.deliveries.map(
          (d) => `
          <tr>
            <td>${escapeHtml(line.itemName)}</td>
            <td>${escapeHtml(d.date)}</td>
            <td>${d.quantity} ${escapeHtml(line.unit)}</td>
            <td>${escapeHtml(d.permitNumber || "—")}</td>
            <td>${escapeHtml(d.note || "—")}</td>
          </tr>
        `
        )
      )
      .join("");

    const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>كشف التوريد - طلبية ${escapeHtml(order.orderNumber)}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    *, *::before, *::after { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; width: 100%; box-sizing: border-box; direction: rtl; -webkit-print-color-adjust: exact; print-color-adjust: exact; font-family: Tahoma, Arial, sans-serif; color: #111827; background: #fff; font-size: 12px; line-height: 1.4; } .print-container { width: 100%; max-width: 100%; box-sizing: border-box; padding: 0; margin: 0 auto; }
    .header { border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; break-inside: avoid; page-break-inside: avoid; }
    .title { font-size: 18px; font-weight: bold; margin: 0 0 4px 0; }
    .subtitle { font-size: 12px; color: #475569; margin: 0; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: bold; background: #f1f5f9; border: 1px solid #cbd5e1; }
    .badge-overdue { background: #fee2e2; color: #991b1b; border-color: #fca5a5; margin-right: 6px; }
    .meta { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 12px; margin-bottom: 12px; padding: 8px 10px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; break-inside: avoid; page-break-inside: avoid; }
    .meta div { font-size: 12px; }
    h3 { font-size: 13px; margin: 14px 0 6px 0; border-right: 3px solid #0f172a; padding-right: 8px; break-after: avoid; page-break-after: avoid; }
    table { width: 100%; table-layout: fixed; border-collapse: collapse; margin-bottom: 10px; word-wrap: break-word; overflow-wrap: break-word; } tr { break-inside: avoid; page-break-inside: avoid; }
    th, td { border: 1px solid #cbd5e1; padding: 5px 6px; text-align: center; font-size: 11px; word-wrap: break-word; overflow-wrap: break-word; }
    th { background: #f1f5f9; font-weight: bold; }
    td:nth-child(2) { text-align: right; }
    .muted { color: #64748b; font-size: 11px; margin-top: 2px; }
    .summary { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin: 10px 0; width: 100%; break-inside: avoid; page-break-inside: avoid; }
    .summary-box { min-width: 0; border: 1px solid #cbd5e1; border-radius: 6px; padding: 6px 8px; text-align: center; break-inside: avoid; page-break-inside: avoid; }
    .summary-box .label { font-size: 11px; color: #475569; }
    .summary-box .value { font-size: 15px; font-weight: bold; margin-top: 4px; }
    .signatures { margin-top: 28px; display: flex; justify-content: space-between; gap: 32px; break-inside: avoid; page-break-inside: avoid; }
    .sig-box { flex: 1; text-align: center; }
    .sig-line { margin-top: 46px; border-top: 1px dashed #334155; padding-top: 6px; font-weight: bold; font-size: 13px; }
    .no-print { text-align: center; margin-top: 20px; }
    @media print { html, body { width: 100%; margin: 0; padding: 0; } .no-print { display: none; } }
  </style>
</head>
<body><div class="print-container">
  <div class="header">
    <div>
      <h1 class="title">كشف متابعة التوريدات الجزئية</h1>
      <p class="subtitle">${projectName ? `المشروع: ${escapeHtml(projectName)} | ` : ""}تاريخ الطباعة: ${escapeHtml(todayIso)}</p>
    </div>
    <div>
      <span class="badge">${escapeHtml(statusLabel)} (${stats.progress}%)</span>
      ${stats.isOverdue ? `<span class="badge badge-overdue">متأخر</span>` : ""}
    </div>
  </div>

  <div class="meta">
    <div><strong>رقم الطلبية:</strong> ${escapeHtml(order.orderNumber)}</div>
    <div><strong>اسم المورد:</strong> ${escapeHtml(order.supplierName)}</div>
    <div><strong>تاريخ الطلب:</strong> ${escapeHtml(order.orderDate)}</div>
    <div><strong>موعد التوريد المتوقع:</strong> ${escapeHtml(order.expectedDate || "غير محدد")}</div>
    ${order.notes ? `<div style="grid-column: 1 / -1;"><strong>ملاحظات:</strong> ${escapeHtml(order.notes)}</div>` : ""}
  </div>

  <div class="summary">
    <div class="summary-box"><div class="label">إجمالي المطلوب</div><div class="value">${stats.totalOrdered}</div></div>
    <div class="summary-box"><div class="label">إجمالي المورّد</div><div class="value">${stats.totalDelivered}</div></div>
    <div class="summary-box"><div class="label">إجمالي المتبقي</div><div class="value">${stats.totalRemaining}</div></div>
    <div class="summary-box"><div class="label">نسبة الإنجاز</div><div class="value">${stats.progress}%</div></div>
  </div>

  <h3>جدول البنود والمتبقي</h3>
  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>الصنف</th>
        <th>الوحدة</th>
        <th>المطلوب</th>
        <th>المورّد</th>
        <th>المتبقي</th>
        <th>النسبة</th>
      </tr>
    </thead>
    <tbody>
      ${linesRowsHtml || `<tr><td colspan="7">لا توجد بنود</td></tr>`}
    </tbody>
  </table>

  <h3>سجل الدفعات المورّدة</h3>
  <table>
    <thead>
      <tr>
        <th>الصنف</th>
        <th>التاريخ</th>
        <th>الكمية</th>
        <th>رقم الإذن</th>
        <th>ملاحظة</th>
      </tr>
    </thead>
    <tbody>
      ${deliveryRowsHtml || `<tr><td colspan="5">لا توجد دفعات توريد مسجلة بعد</td></tr>`}
    </tbody>
  </table>

  <div class="signatures">
    <div class="sig-box">
      <div class="sig-line">أمين المخزن</div>
    </div>
    <div class="sig-box">
      <div class="sig-line">المورد / مندوب التوريد</div>
    </div>
  </div>

  <div class="no-print">
    <button onclick="window.print()" style="padding:8px 18px;font-size:14px;cursor:pointer;">طباعة</button>
  </div>
</div></body>
</html>`;

    win.document.open();
    win.document.write(html);
    win.document.close();
  };

  return (
    <div dir="rtl" className="space-y-4">
      <datalist id="partial-delivery-items-list">
        {items.map((item) => (
          <option key={item.id} value={item.name}>
            {item.code ? `${item.code} - ${item.name}` : item.name}
          </option>
        ))}
      </datalist>

      {/* Header & actions */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            متابعة التوريدات الجزئية (الطلبيات المفتوحة)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {projectName ? `المشروع: ${projectName} • ` : ""}
            يتم الحفظ والمزامنة تلقائياً مع قاعدة البيانات</p><p className="mt-1 inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">مربوط تلقائياً بأذون الإضافة في المخزن منذ تاريخ الطلبية
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={() => setShowAddForm((prev) => !prev)}
            className="gap-1.5"
          >
            {showAddForm ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            {showAddForm ? "إغلاق النموذج" : "إضافة طلبية جديدة"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleExportAllPdf}
            disabled={exportingPdf || displayOrders.length === 0}
            className="gap-1.5 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            {exportingPdf ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />}
            تصدير PDF
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
            disabled={importingPdf}
            className="gap-1.5 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            {importingPdf ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}
            استيراد PDF
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            onChange={handleImportPdf}
            className="hidden"
          />
        </div>
      </div>
{ordersQuery.isLoading && (<div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-300">جاري تحميل الطلبيات من قاعدة البيانات...</div>)} {legacyOrders.length > 0 && (<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"><span>تم العثور على {legacyOrders.length} طلبية محفوظة محلياً على هذا الجهاز.</span><Button type="button" size="sm" variant="default" disabled={bulkImportMutation.isPending} onClick={handleMigrateLegacyData}>{bulkImportMutation.isPending ? "جاري النقل..." : "نقل البيانات المحفوظة على هذا الجهاز إلى قاعدة البيانات"}</Button></div>)}
      
      {/* 4 Summary Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="border-slate-200 dark:border-slate-700 dark:bg-slate-900/60">
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">إجمالي الطلبيات</p>
              <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100">
                {summary.total}
              </p>
            </div>
            <PackageCheck className="h-7 w-7 text-slate-500 dark:text-slate-400" />
          </CardContent>
        </Card>

        <Card className="border-amber-200 bg-amber-50/40 dark:border-amber-900/60 dark:bg-amber-950/20">
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs text-amber-700 dark:text-amber-300">مفتوحة / جزئية</p>
              <p className="mt-1 text-2xl font-bold text-amber-800 dark:text-amber-200">
                {summary.openOrPartial}
              </p>
            </div>
            <Clock className="h-7 w-7 text-amber-600 dark:text-amber-400" />
          </CardContent>
        </Card>

        <Card className="border-red-200 bg-red-50/40 dark:border-red-900/60 dark:bg-red-950/20">
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs text-red-700 dark:text-red-300">متأخرة</p>
              <p className="mt-1 text-2xl font-bold text-red-800 dark:text-red-200">
                {summary.overdue}
              </p>
            </div>
            <AlertTriangle className="h-7 w-7 text-red-600 dark:text-red-400" />
          </CardContent>
        </Card>

        <Card className="border-emerald-200 bg-emerald-50/40 dark:border-emerald-900/60 dark:bg-emerald-950/20">
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs text-emerald-700 dark:text-emerald-300">مكتملة 100%</p>
              <p className="mt-1 text-2xl font-bold text-emerald-800 dark:text-emerald-200">
                {summary.completed}
              </p>
            </div>
            <CheckCircle2 className="h-7 w-7 text-emerald-600 dark:text-emerald-400" />
          </CardContent>
        </Card>
      </div>

      {/* Add new purchase order form */}
      {showAddForm && (
        <Card className="border-primary/30 dark:border-primary/40 dark:bg-slate-900/70">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">إضافة طلبية جديدة</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreateOrder} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    رقم الطلب *
                  </label>
                  <Input
                    value={orderNumber}
                    onChange={(e) => setOrderNumber(e.target.value)}
                    placeholder="مثال: PO-2026-001"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    اسم المورد *
                  </label>
                  <Input
                    value={supplierName}
                    onChange={(e) => setSupplierName(e.target.value)}
                    placeholder="اسم الشركة أو المورد"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    تاريخ الطلب
                  </label>
                  <Input
                    type="date"
                    value={orderDate}
                    onChange={(e) => setOrderDate(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    موعد التوريد المتوقع (اختياري)
                  </label>
                  <Input
                    type="date"
                    value={expectedDate}
                    onChange={(e) => setExpectedDate(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  ملاحظات
                </label>
                <Input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="أي ملاحظات أو شروط توريد..."
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                    بنود الطلبية
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleAddLineDraft}
                    className="gap-1"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    إضافة بند
                  </Button>
                </div>

                <div className="space-y-2">
                  {lineDrafts.map((draft, idx) => (
                    <div
                      key={draft.id}
                      className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 sm:grid-cols-12 dark:border-slate-700 dark:bg-slate-800/50"
                    >
                      <div className="sm:col-span-4">
                        <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                          الصنف #{idx + 1}
                        </label>
                        <Input
                          list="partial-delivery-items-list"
                          value={draft.itemName}
                          onChange={(e) =>
                            handleLineDraftChange(draft.id, "itemName", e.target.value)
                          }
                          placeholder="ابحث أو اكتب اسم الصنف"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                          الكود
                        </label>
                        <Input
                          value={draft.itemCode}
                          onChange={(e) =>
                            handleLineDraftChange(draft.id, "itemCode", e.target.value)
                          }
                          placeholder="اختياري"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                          الوحدة
                        </label>
                        <Input
                          value={draft.unit}
                          onChange={(e) =>
                            handleLineDraftChange(draft.id, "unit", e.target.value)
                          }
                          placeholder="قطعة"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                          الكمية المطلوبة
                        </label>
                        <Input
                          type="number"
                          min="0.001"
                          step="any"
                          value={draft.orderedQty}
                          onChange={(e) =>
                            handleLineDraftChange(draft.id, "orderedQty", e.target.value)
                          }
                          placeholder="0"
                        />
                      </div>
                      <div className="flex items-end justify-end sm:col-span-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => handleRemoveLineDraft(draft.id)}
                          disabled={lineDrafts.length <= 1}
                          title="حذف البند"
                          className="text-red-600 hover:bg-red-50 hover:text-red-700 dark:text-red-400 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="outline" onClick={resetAddForm}>
                  إلغاء
                </Button>
                <Button type="submit">حفظ الطلبية</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Search & Filters */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="relative w-full md:max-w-sm">
          <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="بحث برقم الطلب أو المورد أو الصنف..."
            className="pr-9"
          />
        </div>

        <div className="flex flex-wrap gap-2">
          {(
            [
              { key: "all", label: "الكل" },
              { key: "open", label: "مفتوحة وجزئية" },
              { key: "overdue", label: "متأخرة" },
              { key: "completed", label: "مكتملة" },
            ] as const
          ).map((tab) => (
            <Button
              key={tab.key}
              type="button"
              size="sm"
              variant={activeFilter === tab.key ? "default" : "outline"}
              onClick={() => setActiveFilter(tab.key)}
            >
              {tab.label}
            </Button>
          ))}
        </div>
      </div>

      {/* Orders List */}
      {filteredOrders.length === 0 ? (
        <Card className="dark:border-slate-700 dark:bg-slate-900/50">
          <CardContent className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            {orders.length === 0
              ? "لا توجد طلبيات مسجلة بعد. اضغط على «إضافة طلبية جديدة» للبدء."
              : "لا توجد طلبيات مطابقة لمعايير البحث أو التصفية الحالية."}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {filteredOrders.map((order) => {
            const stats = calcOrderStats(order, todayIso);
            const statusBadge =
              stats.status === "completed" ? (
                <span className="inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200">
                  مكتمل
                </span>
              ) : stats.status === "partial" ? (
                <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-900/50 dark:text-amber-200">
                  توريد جزئي
                </span>
              ) : (
                <span className="inline-flex items-center rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-semibold text-slate-800 dark:bg-slate-700 dark:text-slate-200">
                  لم يُورّد بعد
                </span>
              );

            const progressBarColor =
              stats.status === "completed"
                ? "bg-emerald-600 dark:bg-emerald-500"
                : stats.isOverdue
                  ? "bg-red-600 dark:bg-red-500"
                  : stats.status === "partial"
                    ? "bg-amber-500 dark:bg-amber-400"
                    : "bg-slate-400 dark:bg-slate-500";

            return (
              <Card
                key={order.id}
                className="overflow-hidden border-slate-200 dark:border-slate-700 dark:bg-slate-900/60"
              >
                <CardHeader className="border-b border-slate-100 bg-slate-50/70 pb-3 dark:border-slate-800 dark:bg-slate-800/40">
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <CardTitle className="text-base font-bold text-slate-900 dark:text-slate-100">
                          طلبية #{order.orderNumber}
                        </CardTitle>
                        {statusBadge}
                        {stats.isOverdue && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-800 dark:bg-red-900/60 dark:text-red-200">
                            <AlertTriangle className="h-3 w-3" />
                            متأخر
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                        <span>
                          <strong>المورد:</strong> {order.supplierName}
                        </span>
                        <span>
                          <strong>تاريخ الطلب:</strong> {order.orderDate}
                        </span>
                        {order.expectedDate && (
                          <span>
                            <strong>الموعد المتوقع:</strong> {order.expectedDate}
                          </span>
                        )}
                      </div>
                      {order.notes && (
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          ملاحظات: {order.notes}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => handlePrintOrder(order)}
                        className="gap-1.5"
                      >
                        <Printer className="h-4 w-4" />
                        طباعة كشف التوريد
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={exportingPdf}
                        onClick={() => handleExportOrderPdf(order)}
                        className="gap-1.5 dark:border-slate-700 dark:hover:bg-slate-800"
                      >
                        {exportingPdf ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <FileDown className="h-4 w-4" />
                        )}
                        تنزيل PDF
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => handleDeleteOrder(order)}
                        className="gap-1.5 border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700 dark:border-red-900/60 dark:text-red-400 dark:hover:bg-red-950/40"
                      >
                        <Trash2 className="h-4 w-4" />
                        حذف الطلبية
                      </Button>
                    </div>
                  </div>

                  {/* Overall Order Progress Bar */}
                  <div className="mt-3 space-y-1">
                    <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                      <span>
                        نسبة إنجاز الطلبية ({stats.totalDelivered} من {stats.totalOrdered})
                      </span>
                      <span className="font-bold">{stats.progress}%</span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                      <div
                        className={`h-full transition-all duration-300 ${progressBarColor}`}
                        style={{ width: `${stats.progress}%` }}
                      />
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="p-0">
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[680px] border-collapse text-right text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50/40 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800/30 dark:text-slate-300">
                          <th className="p-3 font-semibold">الصنف</th>
                          <th className="p-3 font-semibold">الوحدة</th>
                          <th className="p-3 font-semibold">المطلوب</th>
                          <th className="p-3 font-semibold">المورّد</th>
                          <th className="p-3 font-semibold">المتبقي</th>
                          <th className="p-3 font-semibold">النسبة</th>
                          <th className="p-3 font-semibold">إجراء</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stats.lineStats.map(({ line, deliveredQty, remainingQty, progress }) => {
                          const isFormOpen =
                            activeDeliveryTarget?.orderId === order.id &&
                            activeDeliveryTarget?.lineId === line.id;
                          return (
                            <React.Fragment key={line.id}>
                              <tr className="border-b border-slate-100 align-top dark:border-slate-800">
                                <td className="p-3">
                                  <div className="font-medium text-slate-900 dark:text-slate-100">
                                    {line.itemName}
                                  </div>
                                  {line.itemCode && (
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                      كود: {line.itemCode}
                                    </div>
                                  )}
                                </td>
                                <td className="p-3 text-slate-600 dark:text-slate-300">
                                  {line.unit}
                                </td>
                                <td className="p-3 font-medium text-slate-900 dark:text-slate-100">
                                  {line.orderedQty}
                                </td>
                                <td className="p-3 font-medium text-emerald-700 dark:text-emerald-400">
                                  {deliveredQty}
                                </td>
                                <td className="p-3 font-semibold text-amber-700 dark:text-amber-400">
                                  {remainingQty}
                                </td>
                                <td className="p-3">
                                  <div className="w-28 space-y-1">
                                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                                      {progress}%
                                    </div>
                                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                                      <div
                                        className={`h-full transition-all duration-300 ${
                                          remainingQty <= 0
                                            ? "bg-emerald-600 dark:bg-emerald-500"
                                            : progress > 0
                                              ? "bg-amber-500 dark:bg-amber-400"
                                              : "bg-slate-400 dark:bg-slate-500"
                                        }`}
                                        style={{ width: `${progress}%` }}
                                      />
                                    </div>
                                  </div>
                                </td>
                                <td className="p-3">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant={isFormOpen ? "secondary" : "outline"}
                                    onClick={() => openDeliveryForm(order.id, line.id)}
                                    className="whitespace-nowrap gap-1"
                                  >
                                    <Plus className="h-3.5 w-3.5" />
                                    تسجيل دفعة توريد
                                  </Button>
                                </td>
                              </tr>

                              {isFormOpen && (
                                <tr className="border-b border-slate-200 bg-blue-50/40 dark:border-slate-700 dark:bg-blue-950/20">
                                  <td colSpan={7} className="p-3">
                                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
                                      <div>
                                        <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                                          الكمية الواردة
                                        </label>
                                        <div className="flex gap-1">
                                          <Input
                                            type="number"
                                            min="0.001"
                                            step="any"
                                            value={deliveryQty}
                                            onChange={(e) => setDeliveryQty(e.target.value)}
                                            placeholder="0"
                                          />
                                          {remainingQty > 0 && (
                                            <Button
                                              type="button"
                                              size="sm"
                                              variant="outline"
                                              onClick={() => setDeliveryQty(String(remainingQty))}
                                              title="تعبئة المتبقي بالكامل"
                                              className="shrink-0 text-[11px]"
                                            >
                                              المتبقي ({remainingQty})
                                            </Button>
                                          )}
                                        </div>
                                      </div>
                                      <div>
                                        <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                                          التاريخ
                                        </label>
                                        <Input
                                          type="date"
                                          value={deliveryDate}
                                          onChange={(e) => setDeliveryDate(e.target.value)}
                                        />
                                      </div>
                                      <div>
                                        <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                                          رقم الإذن
                                        </label>
                                        <Input
                                          value={deliveryPermit}
                                          onChange={(e) => setDeliveryPermit(e.target.value)}
                                          placeholder="مثال: 1045"
                                        />
                                      </div>
                                      <div>
                                        <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                                          ملاحظة
                                        </label>
                                        <Input
                                          value={deliveryNote}
                                          onChange={(e) => setDeliveryNote(e.target.value)}
                                          placeholder="اختياري"
                                        />
                                      </div>
                                      <div className="flex items-end gap-1.5">
                                        <Button
                                          type="button"
                                          size="sm"
                                          onClick={() => handleSaveDelivery(order.id, line.id)}
                                          className="flex-1"
                                        >
                                          حفظ الدفعة
                                        </Button>
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="ghost"
                                          onClick={() => setActiveDeliveryTarget(null)}
                                        >
                                          إلغاء
                                        </Button>
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                              )}

                              {line.deliveries.length > 0 && (
                                <tr className="border-b border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-900/40">
                                  <td colSpan={7} className="px-3 py-2">
                                    <div className="mb-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                                      سجل الدفعات المورّدة ({line.deliveries.length}):
                                    </div>
                                    <div className="flex flex-wrap gap-2">
                                      {line.deliveries.map((del) => (
                                        <div
                                          key={del.id}
                                          className="flex items-center gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs dark:border-slate-700 dark:bg-slate-800"
                                        >
                                          <span className="font-bold text-emerald-700 dark:text-emerald-400">
                                            {del.quantity} {line.unit}
                                          </span>
                                          <span className="text-slate-500 dark:text-slate-400">
                                            {del.date}
                                          </span>
                                          {del.permitNumber && (
                                            <span className="text-slate-600 dark:text-slate-300">
                                              إذن: {del.permitNumber}
                                            </span>
                                          )}
                                          {del.note && (
                                            <span className="text-slate-500 dark:text-slate-400">
                                              ({del.note})
                                            </span>
                                          )}
                                          {del.isAuto ? (<span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">تلقائي من المخزن</span>) : (<button
                                            type="button"
                                            onClick={() =>
                                              handleDeleteDelivery(order.id, line.id, del.id)
                                            }
                                            title="حذف الدفعة"
                                            className="text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"
                                          >
                                            <Trash2 className="h-3.5 w-3.5" />
                                          </button>)}
                                        </div>
                                      ))}
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
