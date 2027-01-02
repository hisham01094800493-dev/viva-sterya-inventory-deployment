import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Download,
  PackageCheck,
  Plus,
  Printer,
  Search,
  Trash2,
  Upload,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";

export interface EquipmentCustodyTrackerProps {
  projectId: number | null;
  projectName?: string;
  items?: { id: number; code?: string | null; name: string; unit?: string | null }[];
  onOpenMemoTemplate?: () => void;
  
}

export type CustodyStatus = "active" | "returned" | "transferred";
export type CustodyFilter = "all" | "active" | "overdue" | "returned" | "transferred";

export interface EquipmentCustodyRecord {
  id: string;
  equipmentName: string;
  serialCode: string;
  holderName: string;
  holderContact: string;
  handoverDate: string;
  expectedReturnDate: string;
  returnedDate: string;
  status: CustodyStatus;
  transferredTo: string;
  notes: string;
}

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getStorageKey(projectId: number | null): string {
  return `viva-equipment-custody-v1:${projectId ?? "global"}`;
}

function makeId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `custody-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isRecordOverdue(record: EquipmentCustodyRecord, todayIso: string): boolean {
  return (
    record.status === "active" &&
    Boolean(record.expectedReturnDate) &&
    record.expectedReturnDate < todayIso
  );
}

function isValidRecord(item: unknown): item is EquipmentCustodyRecord {
  if (!item || typeof item !== "object") return false;
  const r = item as Partial<EquipmentCustodyRecord>;
  return (
    typeof r.id === "string" &&
    typeof r.equipmentName === "string" &&
    typeof r.holderName === "string" &&
    (r.status === "active" || r.status === "returned" || r.status === "transferred")
  );
}

function normalizeRecord(item: EquipmentCustodyRecord, todayIso: string): EquipmentCustodyRecord {
  return {
    id: item.id || makeId(),
    equipmentName: String(item.equipmentName ?? "").trim(),
    serialCode: String(item.serialCode ?? "").trim(),
    holderName: String(item.holderName ?? "").trim(),
    holderContact: String(item.holderContact ?? "").trim(),
    handoverDate: String(item.handoverDate || todayIso),
    expectedReturnDate: String(item.expectedReturnDate ?? ""),
    returnedDate: String(item.returnedDate ?? ""),
    status: item.status,
    transferredTo: String(item.transferredTo ?? "").trim(),
    notes: String(item.notes ?? "").trim(),
  };
}

export function EquipmentCustodyTracker({
  projectId,
  projectName,
  items = [],
  onOpenMemoTemplate,
}: EquipmentCustodyTrackerProps) {
  const todayIso = useMemo(() => getTodayIso(), []);
  const storageKey = useMemo(() => getStorageKey(projectId), [projectId]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const custodyListQuery = trpc.custody.list.useQuery({ projectId: projectId ?? null });
const custodySaveMutation = trpc.custody.save.useMutation({ onSuccess: () => void custodyListQuery.refetch(), onError: err => toast.error(err.message || "تعذر الحفظ في قاعدة البيانات") });
  const lastSavedRef = useRef<string | null>(null);
  const [legacyLocalRecords, setLegacyLocalRecords] = useState<EquipmentCustodyRecord[]>([]);
  const [records, setRecords] = useState<EquipmentCustodyRecord[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);

  const [equipmentName, setEquipmentName] = useState("");
  const [serialCode, setSerialCode] = useState("");
  const [holderName, setHolderName] = useState("");
  const [holderContact, setHolderContact] = useState("");
  const [handoverDate, setHandoverDate] = useState(todayIso);
  const [expectedReturnDate, setExpectedReturnDate] = useState("");
  const [notes, setNotes] = useState("");

  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<CustodyFilter>("all");

  const [transferringId, setTransferringId] = useState<string | null>(null);
  const [transferToName, setTransferToName] = useState("");
  const [transferExpectedReturn, setTransferExpectedReturn] = useState("");

  useEffect(() => {
    setHasLoaded(false);
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setRecords(parsed.filter(isValidRecord).map((r) => normalizeRecord(r, todayIso)));
        } else {
          setRecords([]);
        }
      } else {
        setRecords([]);
      }
    } catch {
      setRecords([]);
      toast.error("تعذر قراءة بيانات العُهد من التخزين المحلي.");
    } finally {
      setHasLoaded(true);
    }
  }, [storageKey, todayIso]);
  useEffect(() => {
    if (!Array.isArray(custodyListQuery.data)) return;
    if (custodyListQuery.data.length > 0) {
      const normalized = custodyListQuery.data
        .filter(isValidRecord)
        .map((r) => normalizeRecord(r, todayIso));
      lastSavedRef.current = JSON.stringify(normalized);
      setRecords(normalized);
      setLegacyLocalRecords([]);
      return;
    }
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const valid = parsed.filter(isValidRecord).map((r) => normalizeRecord(r, todayIso));
          if (valid.length > 0) {
            setLegacyLocalRecords(valid);
            return;
          }
        }
      }
    } catch {
      // ignore localStorage read errors
    }
    setLegacyLocalRecords([]);
  }, [custodyListQuery.data, storageKey, todayIso]);

  function persistRecords(next: EquipmentCustodyRecord[]) {
    const serialized = JSON.stringify(next);
    if (lastSavedRef.current === serialized) return;
    lastSavedRef.current = serialized;
    setRecords(next);
    try {
      window.localStorage.setItem(storageKey, serialized);
    } catch {
      toast.error("تعذر حفظ بيانات العُهد محلياً.");
    }
    custodySaveMutation.mutate({ projectId: projectId ?? null, records: next });
  }

  function handleMigrateLegacy() {
    if (legacyLocalRecords.length === 0) return;
    const toMigrate = legacyLocalRecords;
    setLegacyLocalRecords([]);
    persistRecords(toMigrate);
    toast.success(`تم ترحيل ${toMigrate.length} عهدة إلى قاعدة البيانات.`);
  }
  
  useEffect(() => {
    if (!hasLoaded) return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(records));
    } catch {
      toast.error("تعذر حفظ بيانات العُهد محلياً.");
    }
  }, [records, storageKey, hasLoaded]);

  const counts = useMemo(() => {
    let active = 0;
    let overdue = 0;
    let returned = 0;
    for (const r of records) {
      if (r.status === "returned") {
        returned += 1;
      } else if (r.status === "active") {
        active += 1;
        if (isRecordOverdue(r, todayIso)) {
          overdue += 1;
        }
      }
    }
    return { total: records.length, active, overdue, returned };
  }, [records, todayIso]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter((r) => {
      const overdue = isRecordOverdue(r, todayIso);
      if (activeFilter === "active" && r.status !== "active") return false;
      if (activeFilter === "overdue" && !overdue) return false;
      if (activeFilter === "returned" && r.status !== "returned") return false;
      if (activeFilter === "transferred" && r.status !== "transferred") return false;

      if (!q) return true;
      return (
        r.equipmentName.toLowerCase().includes(q) ||
        r.serialCode.toLowerCase().includes(q) ||
        r.holderName.toLowerCase().includes(q) ||
        r.holderContact.toLowerCase().includes(q) ||
        r.transferredTo.toLowerCase().includes(q) ||
        r.notes.toLowerCase().includes(q)
      );
    });
  }, [records, searchQuery, activeFilter, todayIso]);

  function handleAddRecord(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const cleanEquipment = equipmentName.trim();
    const cleanHolder = holderName.trim();

    if (!cleanEquipment) {
      toast.error("يرجى إدخال اسم الجهاز أو العدة.");
      return;
    }
    if (!cleanHolder) {
      toast.error("يرجى إدخال اسم المستلم.");
      return;
    }

    const newRecord: EquipmentCustodyRecord = {
      id: makeId(),
      equipmentName: cleanEquipment,
      serialCode: serialCode.trim(),
      holderName: cleanHolder,
      holderContact: holderContact.trim(),
      handoverDate: handoverDate || todayIso,
      expectedReturnDate,
      returnedDate: "",
      status: "active",
      transferredTo: "",
      notes: notes.trim(),
    };

    persistRecords([newRecord, ...records]);
    setEquipmentName("");
    setSerialCode("");
    setHolderName("");
    setHolderContact("");
    setHandoverDate(todayIso);
    setExpectedReturnDate("");
    setNotes("");
    toast.success("تم تسجيل العهدة الجديدة بنجاح.");
  }

  function handleMarkReturned(id: string) {
    persistRecords(
      records.map((r) =>
        r.id === id ? { ...r, status: "returned", returnedDate: todayIso } : r
      )
    );
    toast.success("تم تسجيل استرجاع العهدة.");
  }

  function handleOpenTransfer(id: string) {
    setTransferringId((current) => (current === id ? null : id));
    setTransferToName("");
    setTransferExpectedReturn("");
  }

  function handleConfirmTransfer(record: EquipmentCustodyRecord) {
    const targetName = transferToName.trim();
    if (!targetName) {
      toast.error("يرجى إدخال اسم المستلم الجديد.");
      return;
    }

    const newRecord: EquipmentCustodyRecord = {
      id: makeId(),
      equipmentName: record.equipmentName,
      serialCode: record.serialCode,
      holderName: targetName,
      holderContact: "",
      handoverDate: todayIso,
      expectedReturnDate: transferExpectedReturn,
      returnedDate: "",
      status: "active",
      transferredTo: "",
      notes: record.notes
        ? `نُقلت من ${record.holderName} — ${record.notes}`
        : `نُقلت من ${record.holderName}`,
    };

    persistRecords( [
      newRecord,
      ...records.map((r) =>
        r.id === record.id
          ? { ...r, status: "transferred" as const, transferredTo: targetName }
          : r
      ),
    ]);
    setTransferringId(null);
    setTransferToName("");
    setTransferExpectedReturn("");
    toast.success(`تم نقل العهدة إلى ${targetName}.`);
  }

  function handleDelete(record: EquipmentCustodyRecord) {
    const confirmed = window.confirm(
      `هل أنت متأكد من حذف عهدة "${record.equipmentName}" للمستلم "${record.holderName}"؟`
    );
    if (!confirmed) return;
    persistRecords( records.filter((r) => r.id !== record.id));
    if (transferringId === record.id) {
      setTransferringId(null);
    }
    toast.success("تم حذف السجل.");
  }

  function handleExportJson() {
    try {
      const payload = JSON.stringify(records, null, 2);
      const blob = new Blob([payload], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `equipment-custody-${projectId ?? "global"}-${todayIso}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      toast.success("تم تصدير ملف النسخة الاحتياطية JSON.");
    } catch {
      toast.error("حدث خطأ أثناء تصدير البيانات.");
    }
  }

  function handleImportClick() {
    fileInputRef.current?.click();
  }

  function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = typeof reader.result === "string" ? reader.result : "";
        const parsed: unknown = JSON.parse(text);
        if (!Array.isArray(parsed)) {
          toast.error("تنسيق ملف JSON غير صالح (يجب أن يكون مصفوفة سجلات).");
          return;
        }
        const valid = parsed.filter(isValidRecord).map((r) => normalizeRecord(r, todayIso));
        persistRecords(valid);
        toast.success(`تم استيراد ${valid.length} سجل عهدة بنجاح.`);
      } catch {
        toast.error("تعذر قراءة ملف JSON.");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  }

  function handlePrintVoucher(record: EquipmentCustodyRecord) {
    const printWindow = window.open("", "_blank", "width=960,height=760");
    if (!printWindow) {
      toast.error("تعذر فتح نافذة الطباعة. يرجى السماح بالنوافذ المنبثقة.");
      return;
    }

    const overdue = isRecordOverdue(record, todayIso);
    const title = record.status === "returned" ? "إخلاء طرف عهدة" : "سند استلام عهدة";
    const statusLabel =
      record.status === "returned"
        ? "تم الاسترجاع"
        : record.status === "transferred"
          ? `نُقلت إلى ${record.transferredTo || "مستلم آخر"}`
          : overdue
            ? "متأخرة"
            : "في العهدة";

    const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)} - ${escapeHtml(record.equipmentName)}</title>
  <style>
    @page { size: A4; margin: 18mm; }
    * { box-sizing: border-box; }
    body {
      font-family: "Cairo", "Segoe UI", Tahoma, Arial, sans-serif;
      color: #111827;
      margin: 0;
      padding: 24px;
      background: #ffffff;
    }
    .sheet {
      border: 2px solid #1f2937;
      border-radius: 10px;
      padding: 28px;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #e5e7eb;
      padding-bottom: 16px;
      margin-bottom: 22px;
    }
    h1 { margin: 0 0 6px; font-size: 24px; }
    .meta { font-size: 13px; color: #4b5563; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 24px; }
    th, td {
      border: 1px solid #d1d5db;
      padding: 10px 14px;
      text-align: right;
      font-size: 14px;
    }
    th { background: #f3f4f6; width: 32%; font-weight: 700; }
    .declaration {
      background: #f9fafb;
      border: 1px solid #e5e7eb;
      border-radius: 8px;
      padding: 14px;
      font-size: 13px;
      line-height: 1.8;
      margin-bottom: 36px;
    }
    .signatures {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 32px;
      margin-top: 28px;
    }
    .sig-box {
      border-top: 1px dashed #6b7280;
      padding-top: 10px;
      text-align: center;
      font-size: 14px;
      font-weight: 600;
    }
    .sig-name { margin-top: 6px; font-weight: 400; color: #4b5563; font-size: 13px; }
    @media print {
      body { padding: 0; }
      .no-print { display: none; }
    }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div>
        <h1>${escapeHtml(title)}</h1>
        <div class="meta">المشروع: ${escapeHtml(projectName || (projectId ? `مشروع #${projectId}` : "عام"))}</div>
      </div>
      <div class="meta" style="text-align:left">
        <div>تاريخ الطباعة: ${escapeHtml(todayIso)}</div>
        <div>رقم السند: ${escapeHtml(record.id.slice(0, 8).toUpperCase())}</div>
      </div>
    </div>

    <table>
      <tr><th>اسم الجهاز / العدة</th><td>${escapeHtml(record.equipmentName)}</td></tr>
      <tr><th>الكود / الرقم التسلسلي</th><td>${escapeHtml(record.serialCode || "—")}</td></tr>
      <tr><th>اسم المستلم</th><td>${escapeHtml(record.holderName)}</td></tr>
      <tr><th>القسم / رقم الهاتف</th><td>${escapeHtml(record.holderContact || "—")}</td></tr>
      <tr><th>تاريخ التسليم</th><td>${escapeHtml(record.handoverDate)}</td></tr>
      <tr><th>موعد الاسترجاع المتوقع</th><td>${escapeHtml(record.expectedReturnDate || "—")}</td></tr>
      <tr><th>تاريخ الاسترجاع الفعلي</th><td>${escapeHtml(record.returnedDate || "—")}</td></tr>
      <tr><th>الحالة</th><td>${escapeHtml(statusLabel)}</td></tr>
      <tr><th>حالة الجهاز / ملاحظات</th><td>${escapeHtml(record.notes || "—")}</td></tr>
    </table>

    <div class="declaration">
      ${
        record.status === "returned"
          ? "أقرّ بأن العدة / الجهاز المذكور أعلاه قد تم استرجاعه إلى المخزن وإخلاء طرف المستلم وفق الحالة الموضحة أعلاه."
          : "أقرّ أنا المستلم المذكور أعلاه باستلام العدة / الجهاز الموضح بحالته السليمة وأتعهد بالمحافظة عليه وإعادته في الموعد المحدد."
      }
    </div>

    <div class="signatures">
      <div class="sig-box">
        المستلم
        <div class="sig-name">${escapeHtml(record.holderName)}</div>
      </div>
      <div class="sig-box">
        المسلّم / أمين المخزن
        <div class="sig-name">التوقيع: ........................</div>
      </div>
    </div>
  </div>
  <div class="no-print" style="margin-top:16px;text-align:center;">
    <button onclick="window.print()" style="padding:10px 24px;font-size:15px;cursor:pointer;">طباعة</button>
  </div>
</body>
</html>`;

    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
    printWindow.focus();
  }

  const filterButtons: Array<{ key: CustodyFilter; label: string }> = [
    { key: "all", label: "الكل" },
    { key: "active", label: "في العهدة" },
    { key: "overdue", label: "متأخرة" },
    { key: "returned", label: "تم الاسترجاع" },
    { key: "transferred", label: "نُقلت" },
  ];

  return (
    <div dir="rtl" className="space-y-6 text-slate-900 dark:text-slate-100">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-slate-900 dark:text-slate-50">
            <Wrench className="h-5 w-5 text-blue-600 dark:text-blue-400" />
            متابعة عُهد العدد والأجهزة
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {projectName ? `المشروع: ${projectName}` : projectId ? `مشروع #${projectId}` : "سجل عام لجميع العدد والأجهزة"}
            {" • "}تخزين محلي آمن بدون تعديل قاعدة البيانات
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onOpenMemoTemplate ? (
            <Button
              type="button"
              variant="default"
              size="sm"
              className="bg-blue-600 text-white hover:bg-blue-700"
              onClick={onOpenMemoTemplate}
            >
              <Printer className="ml-1.5 h-4 w-4" />
              فتح مذكرة العهدة الرسمية
            </Button>
          ) : null}
          <Button type="button" variant="outline" size="sm" onClick={handleExportJson}>
            <Download className="ml-1.5 h-4 w-4" />
            تصدير JSON
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={handleImportClick}>
            <Upload className="ml-1.5 h-4 w-4" />
            استيراد JSON
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportFile}
            className="hidden"
          />
        </div>
      </div>
      {Array.isArray(custodyListQuery.data) &&
      custodyListQuery.data.length === 0 &&
      legacyLocalRecords.length > 0 ? (
        <div className="flex flex-col gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-100">
          <span>
            توجد {legacyLocalRecords.length} عهدة محفوظة على هذا الجهاز — نقلها لقاعدة البيانات
          </span>
          <Button
            type="button"
            size="sm"
            disabled={custodySaveMutation.isPending}
            className="bg-amber-600 text-white hover:bg-amber-700 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400"
            onClick={handleMigrateLegacy}
          >
            ترحيل الآن
          </Button>
        </div>
      ) : null}
      
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="border-slate-200 dark:border-slate-800 dark:bg-slate-900">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">إجمالي العُهد</p>
            <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-50">{counts.total}</p>
          </CardContent>
        </Card>
        <Card className="border-blue-200 bg-blue-50/60 dark:border-blue-900/60 dark:bg-blue-950/30">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-blue-700 dark:text-blue-300">في العهدة</p>
            <p className="mt-1 text-2xl font-bold text-blue-800 dark:text-blue-200">{counts.active}</p>
          </CardContent>
        </Card>
        <Card className="border-red-200 bg-red-50/70 dark:border-red-900/60 dark:bg-red-950/30">
          <CardContent className="p-4">
            <p className="flex items-center gap-1 text-xs font-medium text-red-700 dark:text-red-300">
              <AlertTriangle className="h-3.5 w-3.5" />
              متأخرة
            </p>
            <p className="mt-1 text-2xl font-bold text-red-700 dark:text-red-300">{counts.overdue}</p>
          </CardContent>
        </Card>
        <Card className="border-emerald-200 bg-emerald-50/60 dark:border-emerald-900/60 dark:bg-emerald-950/30">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">تم الاسترجاع</p>
            <p className="mt-1 text-2xl font-bold text-emerald-800 dark:text-emerald-200">{counts.returned}</p>
          </CardContent>
        </Card>
      </div>

      <Card className="border-slate-200 dark:border-slate-800 dark:bg-slate-900">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <Plus className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            إضافة عهدة جديدة
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleAddRecord} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                اسم الجهاز / العدة *
              </label>
              <Input
                value={equipmentName}
                list="custody-equipment-items-list"
                  onChange={(e) => {
                    const value = e.target.value;
                    setEquipmentName(value);
                    const matched = items.find(
                      (item) => item.name === value || (item.code && item.code === value)
                    );
                    if (matched) {
                      setEquipmentName(matched.name);
                      if (!serialCode.trim() && matched.code) {
                        setSerialCode(matched.code);
                      }
                    }
                  }}
                placeholder="مثال: مثقاب كهربائي بوش"
                required
              />
                <datalist id="custody-equipment-items-list">
                  {items.map((item) => (
                    <option
                      key={item.id}
                      value={item.name}
                      label={item.code ? `${item.name} (${item.code})` : item.name}
                    />
                  ))}
                </datalist>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                الكود / الرقم التسلسلي
              </label>
              <Input
                value={serialCode}
                onChange={(e) => setSerialCode(e.target.value)}
                placeholder="اختياري"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                اسم المستلم *
              </label>
              <Input
                value={holderName}
                onChange={(e) => setHolderName(e.target.value)}
                placeholder="الاسم الكامل"
                required
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                القسم / رقم الهاتف
              </label>
              <Input
                value={holderContact}
                onChange={(e) => setHolderContact(e.target.value)}
                placeholder="اختياري"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                تاريخ التسليم
              </label>
              <Input
                type="date"
                value={handoverDate}
                onChange={(e) => setHandoverDate(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                موعد الاسترجاع المتوقع
              </label>
              <Input
                type="date"
                value={expectedReturnDate}
                onChange={(e) => setExpectedReturnDate(e.target.value)}
              />
            </div>
            <div className="space-y-1 sm:col-span-2 lg:col-span-2">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                حالة الجهاز / ملاحظات
              </label>
              <Input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="مثال: يعمل بحالة ممتازة مع الشاحن والحقيبة"
              />
            </div>
            <div className="flex items-end">
              <Button type="submit" className="w-full">
                <Plus className="ml-1.5 h-4 w-4" />
                تسجيل العهدة
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="relative w-full md:max-w-sm">
          <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ابحث باسم الجهاز، الكود، أو المستلم..."
            className="pr-9"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {filterButtons.map((btn) => (
            <Button
              key={btn.key}
              type="button"
              size="sm"
              variant={activeFilter === btn.key ? "default" : "outline"}
              onClick={() => setActiveFilter(btn.key)}
            >
              {btn.label}
            </Button>
          ))}
        </div>
      </div>

      {filteredRecords.length === 0 ? (
        <Card className="border-dashed border-slate-300 dark:border-slate-700 dark:bg-slate-900/50">
          <CardContent className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            لا توجد سجلات عُهد مطابقة للبحث أو التصفية الحالية.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {filteredRecords.map((record) => {
            const overdue = isRecordOverdue(record, todayIso);
            const badgeClass =
              record.status === "returned"
                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200"
                : record.status === "transferred"
                  ? "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  : overdue
                    ? "bg-red-100 text-red-800 dark:bg-red-900/60 dark:text-red-200"
                    : "bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200";
            const badgeLabel =
              record.status === "returned"
                ? "تم الاسترجاع"
                : record.status === "transferred"
                  ? "نُقلت"
                  : overdue
                    ? "متأخرة"
                    : "في العهدة";

            return (
              <Card
                key={record.id}
                className={
                  overdue
                    ? "border-red-300 bg-red-50/40 dark:border-red-800/70 dark:bg-red-950/20"
                    : "border-slate-200 dark:border-slate-800 dark:bg-slate-900"
                }
              >
                <CardContent className="space-y-3 p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold text-slate-900 dark:text-slate-50">
                          {record.equipmentName}
                        </h3>
                        {record.serialCode ? (
                          <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-mono text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {record.serialCode}
                          </span>
                        ) : null}
                        <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${badgeClass}`}>
                          {overdue ? <AlertTriangle className="h-3 w-3" /> : null}
                          {record.status === "returned" ? <CheckCircle2 className="h-3 w-3" /> : null}
                          {badgeLabel}
                        </span>
                      </div>
                      <p className="text-sm text-slate-700 dark:text-slate-300">
                        المستلم: <span className="font-medium">{record.holderName}</span>
                        {record.holderContact ? ` (${record.holderContact})` : ""}
                      </p>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                        <span>التسليم: {record.handoverDate}</span>
                        {record.expectedReturnDate ? (
                          <span className={overdue ? "font-semibold text-red-600 dark:text-red-400" : ""}>
                            الاسترجاع المتوقع: {record.expectedReturnDate}
                          </span>
                        ) : null}
                        {record.returnedDate ? <span>تاريخ الاسترجاع: {record.returnedDate}</span> : null}
                        {record.transferredTo ? <span>نُقلت إلى: {record.transferredTo}</span> : null}
                      </div>
                      {record.notes ? (
                        <p className="text-xs text-slate-600 dark:text-slate-400">ملاحظات: {record.notes}</p>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {record.status === "active" ? (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="border-emerald-300 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
                            onClick={() => handleMarkReturned(record.id)}
                          >
                            <PackageCheck className="ml-1 h-4 w-4" />
                            تسجيل استرجاع
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => handleOpenTransfer(record.id)}
                          >
                            <ArrowRightLeft className="ml-1 h-4 w-4" />
                            نقل العهدة
                          </Button>
                        </>
                      ) : null}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => handlePrintVoucher(record)}
                      >
                        <Printer className="ml-1 h-4 w-4" />
                        طباعة سند
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="border-red-200 text-red-600 hover:bg-red-50 dark:border-red-900/60 dark:text-red-400 dark:hover:bg-red-950/40"
                        onClick={() => handleDelete(record)}
                      >
                        <Trash2 className="ml-1 h-4 w-4" />
                        حذف
                      </Button>
                    </div>
                  </div>

                  {transferringId === record.id ? (
                    <div className="grid grid-cols-1 gap-2 rounded-lg border border-blue-200 bg-blue-50/50 p-3 sm:grid-cols-3 dark:border-blue-900/60 dark:bg-blue-950/20">
                      <Input
                        value={transferToName}
                        onChange={(e) => setTransferToName(e.target.value)}
                        placeholder="اسم المستلم الجديد *"
                      />
                      <Input
                        type="date"
                        value={transferExpectedReturn}
                        onChange={(e) => setTransferExpectedReturn(e.target.value)}
                        placeholder="موعد الاسترجاع (اختياري)"
                      />
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          className="flex-1"
                          onClick={() => handleConfirmTransfer(record)}
                        >
                          تأكيد النقل
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setTransferringId(null)}
                        >
                          إلغاء
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default EquipmentCustodyTracker;
