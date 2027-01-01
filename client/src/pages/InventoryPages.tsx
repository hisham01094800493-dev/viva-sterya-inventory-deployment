import { QrStickersDialog } from "@/components/QrStickersDialog";
import DashboardLayout from "@/components/DashboardLayout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerContent, DrawerTitle } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { trpc } from "@/lib/trpc";
import { formatItemDisplayName, formatItemSpecLabel, ITEM_TYPE_LABELS, type ItemType } from "@shared/itemSpec";
import { DisbursementBalancePreview, DisbursementBatchDialog } from "@/components/DisbursementControls";
import { useActiveProjectState } from "@/components/ProjectSwitcher";
import { isMovementProjectReady, projectLabel } from "@/lib/projectSelection";
import { withReportProject, withReportProjectFile } from "@/pages/ReportsPage";
import { RAILWAY_APP_ICON_OPTIONS, resolveCompanyLogoUrl } from "@/lib/brandAssets";
import { useAuth } from "@/_core/hooks/useAuth";
import { formatInventoryDate, inventoryDateKey } from "@/lib/inventoryDate";
import { resolveMovementDetail } from "@/lib/movementDetails";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from "recharts";
import {
    QrCode,
  AlertTriangle,
  Activity,
  CheckCircle2,
  FileSpreadsheet,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Edit3,
  Eye,
  Filter,
  Loader2,
  Image as ImageIcon,
  Package,
  Plus,
  PackagePlus,
  Search,
  GripVertical,
  X,
  Settings2,
  Upload,
  Trash2,
  Phone,
  Camera,
  ScanLine,
  FileText,
  Printer,
  Download,
  Mail,
  Monitor,
  Share2,
  ArrowRight,
  ChevronDown,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Volume2,
  Clock3,
  PlayCircle,
} from "lucide-react";
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from "react";
import { useLocation } from "wouter";
import { createRoot } from "react-dom/client";
import { toast } from "sonner";
import { enableNotificationAudioPreference, getNotificationSoundPreference, getNotificationVolume, notificationSoundPresets, playNotificationTone, setNotificationSoundPreference, setNotificationVolume, unlockNotificationAudio, type NotificationSoundId } from "@/lib/notificationAudio";
import { isSupportedItemsFile, parseItemsWorkbook } from "@/lib/importItems";
import { createReportMailtoUrl, shareImageFile, sharePdfFile } from "@/lib/reportSharing";
import { filterInventoryItems } from "@/lib/itemFilters";
import { createOfflineRequestId, enqueueOfflineMovement } from "@/lib/offlineQueue";
import { createItemSearchInput, ITEM_SEARCH_DEBOUNCE_MS, normalizeItemSearch } from "@/lib/itemSearch";
import { validateItemImage } from "@/lib/itemImage";
import { filterMovementRowsByItemAndPermit } from "@/lib/movementFilters";
import { formatDisbursementPurpose } from "@/lib/movementPurpose";
import { compressImageFile, snapshotImageFile } from "@/lib/imageCompression";
import { createDescriptiveImageFileName } from "@/lib/uploadFileName";
import { buildItemCardPdf, buildItemCardPdfBlob, buildItemCardExportFileName, buildWarehouseCardsZipFileName, downloadItemCardExcel, buildInventoryPdf, buildMovementPdf, buildExcelFileBlob, formatItemCardMovementDetail, inventoryExportColumns, movementPdfExportColumns, movementPdfExportColumnsWithoutDetail, type ExportColumnKey, buildCombinedItemCardsPdfBlob, buildWarehouseCardsPdfFileName, type ItemCardPdfData } from "@/lib/inventoryExportFiles";
import JSZip from "jszip";
import { downloadBlobFile } from "@/lib/inventoryExportRuntime";
import { VoiceInputButton, normalizeVoiceSearchText } from "@/components/VoiceInputButton";
import { inventoryQueryOptions, dashboardQueryOptions, detailQueryOptions } from "@/lib/queryOptions";
import { HelpRequestCard, HelpRequestsAdminCard } from "@/components/HelpRequestCards";
import { ITEM_CARD_MOVEMENT_FILTER_KEY, ITEM_CARD_PERMIT_COLUMN_KEY, ITEM_CARD_TOTAL_VALUE_KEY, ITEM_CARD_TOTAL_ROW_KEY, ITEM_CARD_UNIT_PRICE_KEY, readItemCardColumnPreference, readItemCardMovementFilter, writeItemCardColumnPreference, writeItemCardMovementFilter } from "@/lib/itemCardPreferences";
import { canCreateInventoryItems } from "@/lib/itemCreatePermission";
import { collectMeasurementUnits, findMeasurementUnit, normalizeMeasurementUnit } from "@/lib/measurementUnits";
import { ImageHoverPreview } from "@/components/ImageHoverPreview";
import BarcodeScanner, { normalizeScannedBarcode } from "@/components/BarcodeScanner";
import { ProjectsManagerCard } from "@/components/ProjectsManagerCard";
import { formatQuantity } from "@/lib/numberFormat";
import { buildInventoryExportRow, inventoryPdfColumnLabels, isTonneMeasurementUnit, packagingQuantityBaseToInput, packagingQuantityInputToBase } from "@/lib/inventoryExport";


const movementPdfColumnLabels: Record<string, string> = { type: "نوع الحركة", date: "التاريخ", eznNum: "رقم الإذن", itemCode: "كود الصنف", name: "اسم الصنف", quantity: "الكمية", additionPurpose: "لِزوم الإضافة", disbursementPurpose: "لِزوم الصرف", returnPurpose: "لِزوم الارتجاع", detail: "التفاصيل", unitPrice: "سعر الوحدة", totalValue: "الإجمالي", documentImage: "صورة الإذن" };
const PdfPageCanvas = lazy(() => import("@/components/PdfPageCanvas").then(module => ({ default: module.PdfPageCanvas })));
const triggerHaptic = (duration = 10, enabled = true) => { if (enabled && typeof navigator !== "undefined" && "vibrate" in navigator) navigator.vibrate(duration); };
const today = () => new Date().toISOString().slice(0, 10);

// التواريخ القديمة ممكن تكون مخزنة بصيغ مختلفة (dd/mm/yyyy أو نص حر).
// حقل <input type="date"> بيقبل yyyy-mm-dd بس، فلو مررنا القيمة القديمة
// زي ما هي بيظهر الحقل فاضي وبيترفض الحفظ. نحوّل أي صيغة مفهومة
// لصيغة الحقل، ولو التاريخ مش مفهوم نسيبه كما هو بدل ما نخفيه.
export function toDateInputValue(value: unknown): string {
  const text = String(value ?? "").trim();
  if (!text) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const dmy = text.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
  if (dmy) {
    const [, d, m, y] = dmy;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }
  const parsed = new Date(text);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return text;
}

function TableTextTooltip({ value, className = "" }: { value: unknown; className?: string }) {
  const text = String(value ?? "—");
  return <Tooltip><TooltipTrigger asChild><span tabIndex={0} title={text} className={`block cursor-help ${className}`}>{text}</span></TooltipTrigger><TooltipContent side="top" sideOffset={6} className="max-w-sm whitespace-pre-wrap break-words text-right leading-5" dir="auto">{text}</TooltipContent></Tooltip>;
}

function PdfLoadingPanel({ progress, etaSeconds, detail = "يتم تجهيز الخط العربي والجداول والصور..." }: { progress: number; etaSeconds: number | null; detail?: string }) {
  return <div className="flex h-full min-h-[240px] items-center justify-center p-6" role="status" aria-live="polite"><div className="w-full max-w-md rounded-3xl border border-[#dce7ee] bg-white/95 p-6 text-center shadow-xl shadow-[#0d4f62]/10"><div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#e8f1f2] text-[#0d4f62]"><Loader2 className="h-7 w-7 animate-spin" /></div><p className="mt-4 text-base font-black text-[#102a43]">جاري إنشاء ملف PDF</p><p className="mt-2 text-xs leading-6 text-slate-500">{detail}</p><div className="mt-5 flex items-center justify-between text-xs font-black text-[#0d4f62]"><span>{Math.round(progress)}%</span><span>{etaSeconds === null ? "جارٍ الحساب..." : etaSeconds > 0 ? `متبقٍ تقريباً ${etaSeconds} ث` : "اقترب الاكتمال"}</span></div><Progress value={progress} className="mt-2 h-2.5" /><p className="mt-3 text-[11px] text-slate-400">يمكنك الانتظار حتى اكتمال المعاينة؛ لن يتم إنشاء ملف مكرر أثناء المعالجة.</p></div></div>;
}

export function hasDocumentPreview(value?: string | null) { return Boolean(value?.trim()); }
export const cameraImageInputProps = { accept: "image/jpeg,image/png,image/webp", capture: "environment" as const };

async function readFileAsDataUrl(file: File) { return (await compressImageFile(file)).dataBase64; }


function sharePdfByEmail(title: string, fileName: string) {
  window.location.href = createReportMailtoUrl(title, fileName);
}

function PageHeader({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: React.ReactNode }) {
  return <div className="page-header-shell flex min-w-0 flex-col justify-between gap-4 xl:flex-row xl:flex-wrap xl:items-end"><div className="page-header-copy min-w-0 flex-1"><p className="page-header-eyebrow mb-2 text-[10px] font-black uppercase tracking-[0.27em] text-[#d08a3b]">{eyebrow}</p><h2 className="page-header-title text-3xl font-black tracking-tight text-[#102a43]">{title}</h2><p className="page-header-description mt-2 max-w-2xl text-sm leading-7 text-slate-500">{description}</p></div>{action ? <div className="page-header-actions min-w-0 w-full max-w-full xl:w-auto">{action}</div> : null}</div>;
}

function LoadingRows({ columns = 5 }: { columns?: number }) {
  return <div role="status" aria-live="polite" aria-label="جارٍ تحميل البيانات" className="space-y-4 p-6"><div className="flex items-center justify-between gap-3"><span className="flex items-center gap-2 text-xs font-black text-[#0d4f62]"><Loader2 className="h-4 w-4 animate-spin" />جارٍ تحميل البيانات</span><span className="h-3 w-20 animate-pulse rounded-full bg-[#d7ecef]" /></div><div className="overflow-hidden rounded-xl border border-[#edf2f5] bg-[#fbfdff] p-3"><div className="space-y-3">{Array.from({ length: 5 }).map((_, row) => <div key={row} className="flex min-w-[620px] gap-3" aria-hidden="true">{Array.from({ length: columns }).map((__, column) => <div key={column} className={`h-10 animate-pulse rounded-lg bg-slate-100 ${column === 0 ? "flex-[1.7]" : "flex-1"}`} />)}</div>)}</div></div><span className="sr-only">يرجى الانتظار حتى تكتمل بيانات الصفحة.</span></div>;
}

function EmptyTable({ title, description, icon: Icon = Package }: { title: string; description: string; icon?: typeof Package }) {
  return <div className="flex flex-col items-center justify-center px-6 py-16 text-center"><div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#e8f1f2] text-[#0d4f62]"><Icon className="h-6 w-6" /></div><p className="font-black text-[#102a43]">{title}</p><p className="mt-2 max-w-sm text-sm leading-6 text-slate-400">{description}</p></div>;
}

function ActiveProjectBadge() {
  const state = useActiveProjectState();
  const project = state.resolved.project;
  if (!project) return null;
  return <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-[#e8f7f6] px-2.5 py-0.5 text-[11px] font-black text-[#0d4f62]">المشروع: {projectLabel(project)}</span>;
}

const ITEM_STATUS_PRESETS = ["جديد", "مستعمل", "يحتاج صيانة", "هالك"] as const;

function ItemsDialog({ open, onOpenChange, editing, onSaved }: { open: boolean; onOpenChange: (open: boolean) => void; editing?: any; onSaved: () => void }) {
  const activeState = useActiveProjectState();
  const switchingProject = activeState.isSwitching;
  const activeProjectId = activeState.resolved.project?.id ?? null;
  const [form, setForm] = useState({ code: "", name: "", initialStock: "0", reorderLevel: "0", category: "", unit: "", unitPrice: "0", warehouseId: "", itemStatus: "جديد", customItemStatus: "", itemType: "general" as ItemType, sizeLengthCm: "", sizeWidthCm: "", tone: "", thicknessCm: "", tilesPerCarton: "", areaPerCarton: "", cartonsPerPallet: "", palletAreaM2: "", quantityPerCarton: "" });
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState("");
  const [imagePreparing, setImagePreparing] = useState(false);
  const imageSelectionIdRef = useRef(0);
  const [barcodeOpen, setBarcodeOpen] = useState(false);
  const utils = trpc.useUtils();
  const create = trpc.items.create.useMutation();
  const update = trpc.items.update.useMutation();
  const uploadImage = trpc.items.uploadImage.useMutation();
  const warehouses = trpc.warehouses.list.useQuery(undefined, { ...inventoryQueryOptions, enabled: open && activeProjectId != null });
  const categoryItemsQuery = trpc.items.list.useQuery(
    { warehouseId: form.warehouseId ? Number(form.warehouseId) : undefined },
    { ...inventoryQueryOptions, enabled: open && Boolean(form.warehouseId) }
  );
  const permissions = trpc.permissions.mine.useQuery(undefined, { ...inventoryQueryOptions, refetchOnMount: "always" });
  const allowedWarehouseIds = permissions.data?.allowedWarehouseIds ?? [];
  const visibleWarehouses = permissions.data ? (warehouses.data ?? []).filter(item => item.projectId === activeProjectId && (!allowedWarehouseIds.length || allowedWarehouseIds.includes(item.id))) : [];
  const nextCodeInput = useMemo(() => ({ warehouseId: form.warehouseId ? Number(form.warehouseId) : null }), [form.warehouseId]);
  const nextCode = trpc.items.nextCode.useQuery(nextCodeInput, { ...detailQueryOptions, enabled: open && !editing && !form.code.trim() && Boolean(form.warehouseId) });
  const busy = create.isPending || update.isPending || uploadImage.isPending || imagePreparing;
  const categorySuggestions = useMemo(() => Array.from(new Set((categoryItemsQuery.data ?? []).map(item => item.category?.trim()).filter((category): category is string => Boolean(category)))).sort((left, right) => left.localeCompare(right, "ar")), [categoryItemsQuery.data]);
  const unitSuggestions = useMemo(() => collectMeasurementUnits(categoryItemsQuery.data ?? []), [categoryItemsQuery.data]);
  const calculatedPalletAreaM2 = useMemo(() => {
    const areaPerCarton = Number(form.areaPerCarton);
    const cartonsPerPallet = Number(form.cartonsPerPallet);
    if (Number.isFinite(areaPerCarton) && areaPerCarton > 0 && Number.isFinite(cartonsPerPallet) && cartonsPerPallet > 0) return (areaPerCarton * cartonsPerPallet).toFixed(3);
    return form.palletAreaM2;
  }, [form.areaPerCarton, form.cartonsPerPallet, form.palletAreaM2]);

  useEffect(() => {
    imageSelectionIdRef.current += 1;
    setImageFile(null);
    setImagePreparing(false);
    const savedStatus = String(editing?.itemStatus ?? "جديد").trim() || "جديد";
    const isPresetStatus = (ITEM_STATUS_PRESETS as readonly string[]).includes(savedStatus);
    setForm(editing ? { code: editing.code, name: editing.name, initialStock: String(editing.initialStock ?? "0"), reorderLevel: String(editing.reorderLevel ?? "0"), category: editing.category ?? "", unit: editing.unit ?? "", unitPrice: String(editing.unitPrice ?? "0"), warehouseId: String(editing.warehouseId ?? ""), itemStatus: isPresetStatus ? savedStatus : "__custom__", customItemStatus: isPresetStatus ? "" : savedStatus, itemType: (editing.itemType ?? "general") as ItemType, sizeLengthCm: editing.sizeLengthCm != null ? String(editing.sizeLengthCm) : "", sizeWidthCm: editing.sizeWidthCm != null ? String(editing.sizeWidthCm) : "", tone: editing.tone ?? "", thicknessCm: editing.thicknessCm != null ? String(editing.thicknessCm) : "", tilesPerCarton: editing.tilesPerCarton != null ? String(editing.tilesPerCarton) : "", areaPerCarton: editing.areaPerCarton != null ? String(editing.areaPerCarton) : "", cartonsPerPallet: editing.cartonsPerPallet != null ? String(editing.cartonsPerPallet) : "", palletAreaM2: editing.palletAreaM2 != null ? String(editing.palletAreaM2) : "", quantityPerCarton: packagingQuantityBaseToInput(editing.quantityPerCarton, editing.unit) } : { code: "", name: "", initialStock: "0", reorderLevel: "0", category: "", unit: "", unitPrice: "0", warehouseId: "", itemStatus: "جديد", customItemStatus: "", itemType: "general", sizeLengthCm: "", sizeWidthCm: "", tone: "", thicknessCm: "", tilesPerCarton: "", areaPerCarton: "", cartonsPerPallet: "", palletAreaM2: "", quantityPerCarton: "" });
    setImagePreview(editing?.imageUrl ?? "");
  }, [editing, open]);
  useEffect(() => () => { if (imagePreview.startsWith("blob:")) URL.revokeObjectURL(imagePreview); }, [imagePreview]);
  useEffect(() => {
    if (!open || editing || form.warehouseId || !visibleWarehouses.length) return;
    setForm(current => ({ ...current, warehouseId: String(visibleWarehouses[0].id) }));
  }, [editing, form.warehouseId, open, visibleWarehouses]);
  useEffect(() => {
    if (!open || !activeProjectId) return;
    setForm(current => ({ ...current, warehouseId: editing ? current.warehouseId : "" }));
    void warehouses.refetch();
  }, [activeProjectId, editing, open]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    try {
      if (switchingProject) throw new Error("جارٍ تحديث المشروع، انتظر لحظة ثم حاول مرة أخرى");
      if (!activeProjectId) throw new Error("لا يوجد مشروع نشط حاليًا");
      const selectedWarehouseId = form.warehouseId ? Number(form.warehouseId) : null;
      const selectedWarehouse = visibleWarehouses.find(item => item.id === selectedWarehouseId);
      if (!selectedWarehouse || selectedWarehouse.projectId !== activeProjectId) throw new Error("المخزن المحدد لا يتبع المشروع الحالي. اختر مخزنًا من المشروع الحالي ثم أعد الحفظ");
      const payload = { code: form.code.trim() || undefined, name: form.name, initialStock: Number(form.initialStock), reorderLevel: Number(form.reorderLevel), category: form.category || null, unit: normalizeMeasurementUnit(form.unit) || null, unitPrice: Number(form.unitPrice), warehouseId: selectedWarehouseId, itemStatus: form.itemStatus === "__custom__" ? form.customItemStatus.trim() : form.itemStatus, itemType: form.itemType, sizeLengthCm: form.itemType !== "general" && form.sizeLengthCm.trim() ? Number(form.sizeLengthCm) : null, sizeWidthCm: form.itemType !== "general" && form.sizeWidthCm.trim() ? Number(form.sizeWidthCm) : null, tone: form.itemType === "ceramic" && form.tone.trim() ? form.tone.trim() : null, thicknessCm: form.itemType === "marble" && form.thicknessCm.trim() ? Number(form.thicknessCm) : null, tilesPerCarton: form.tilesPerCarton.trim() ? Number(form.tilesPerCarton) : null, areaPerCarton: form.areaPerCarton.trim() ? Number(form.areaPerCarton) : null, cartonsPerPallet: form.cartonsPerPallet.trim() ? Number(form.cartonsPerPallet) : null, palletAreaM2: calculatedPalletAreaM2.trim() ? Number(calculatedPalletAreaM2) : null, quantityPerCarton: form.quantityPerCarton.trim() ? packagingQuantityInputToBase(form.quantityPerCarton, form.unit) : null };
      const saved = editing ? await update.mutateAsync({ id: editing.id, ...payload }) : await create.mutateAsync(payload);
      if (imageFile && saved?.id) {
        const compressed = await compressImageFile(imageFile);
        await uploadImage.mutateAsync({ itemId: saved.id, fileName: createDescriptiveImageFileName(form.name, compressed.fileName, `item-${saved.id}`), contentType: compressed.contentType, dataBase64: compressed.dataBase64 });
      }
      await Promise.all([
        utils.items.list.invalidate(),
        utils.items.categories.invalidate(),
        utils.items.card.invalidate({ id: saved.id }),
        utils.items.warehouseCards.invalidate(),
        utils.items.mainWarehouseCards.invalidate(),
        utils.dashboard.summary.invalidate(),
      ]);
      toast.success(editing ? `تم تحديث بيانات الصنف ${saved.code}` : `تمت إضافة الصنف ${saved.code} بنجاح`);
      onSaved();
      onOpenChange(false);
    } catch (error: any) { toast.error(error?.message || "تعذر حفظ الصنف"); }
  }

  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) => setForm(current => ({ ...current, [key]: event.target.value }));
  const chooseImage = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    const imageError = validateItemImage(file);
    if (imageError) { input.value = ""; toast.error(imageError); return; }
    const selectionId = ++imageSelectionIdRef.current;
    setImagePreparing(true);
    try {
      // Some Android file providers revoke access when the input is cleared;
      // copy the selected bytes first, then use only the in-memory File.
      const stableFile = await snapshotImageFile(file);
      input.value = "";
      if (selectionId !== imageSelectionIdRef.current) return;
      setImageFile(stableFile);
      setImagePreview(URL.createObjectURL(stableFile));
    } catch {
      input.value = "";
      if (selectionId !== imageSelectionIdRef.current) return;
      toast.error("تعذرت قراءة الصورة من الهاتف. أعد اختيارها أو التقط صورة جديدة بالكاميرا.");
    } finally {
      if (selectionId === imageSelectionIdRef.current) setImagePreparing(false);
    }
  };
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-w-2xl rounded-2xl" dir="rtl"><DialogHeader><DialogTitle className="text-xl font-black text-[#102a43]">{editing ? "تعديل بيانات الصنف" : "إضافة صنف جديد"}</DialogTitle><DialogDescription>أدخل البيانات الأساسية وحدد المستوى الذي تبدأ عنده التنبيهات.</DialogDescription><ActiveProjectBadge /></DialogHeader><form onSubmit={submit} className="space-y-5"><div className="grid gap-4 sm:grid-cols-2"><Field label="كود الصنف"><div className="flex gap-2"><Input value={form.code} onChange={set("code")} placeholder="اتركه فارغاً للتوليد التلقائي حسب المخزن" /><Button type="button" variant="outline" onClick={() => setBarcodeOpen(true)} className="shrink-0 rounded-xl" aria-label="قراءة الباركود"><ScanLine className="h-4 w-4" /></Button></div>{!editing && !form.code.trim() && <p className="mt-1 text-xs font-bold text-[#0d806c]">{nextCode.isLoading ? "جاري تجهيز الكود..." : `سيتم توليد الكود تلقائياً عند الحفظ: ${nextCode.data || "SI-000001"}`}</p>}</Field><Field label="اسم الصنف" required><div className="flex items-center gap-2"><Input value={form.name} onChange={set("name")} placeholder="اكتب أو تحدث باسم الصنف" required /><VoiceInputButton onText={text => setForm(current => ({ ...current, name: normalizeVoiceSearchText(text) }))} label="إدخال اسم الصنف بالصوت" /></div></Field><Field label="نوع الصنف"><select value={form.itemType} onChange={event => { const itemType = event.target.value as ItemType; setForm(current => ({ ...current, itemType, ...(itemType === "general" ? { sizeLengthCm: "", sizeWidthCm: "", tone: "", thicknessCm: "" } : {}), ...(itemType === "ceramic" ? { thicknessCm: "" } : {}), ...(itemType === "marble" ? { tone: "" } : {}) })); }} aria-label="نوع الصنف" className="flex h-10 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"><option value="general">{ITEM_TYPE_LABELS.general} — بلا مواصفات</option><option value="ceramic">{ITEM_TYPE_LABELS.ceramic} — مقاس وتون</option><option value="marble">{ITEM_TYPE_LABELS.marble} — مقاس وسمك</option></select></Field>{form.itemType !== "general" && <><Field label="الطول (سم)" required><Input type="number" min="0.01" step="0.01" value={form.sizeLengthCm} onChange={set("sizeLengthCm")} placeholder="مثال: 30" required /></Field><Field label="العرض (سم)" required><Input type="number" min="0.01" step="0.01" value={form.sizeWidthCm} onChange={set("sizeWidthCm")} placeholder="مثال: 60" required /></Field>{form.itemType === "ceramic" ? <Field label="التون / درجة اللون"><Input value={form.tone} onChange={set("tone")} placeholder="مثال: 101" /></Field> : <Field label="السمك (سم)"><Input type="number" min="0.01" step="0.01" value={form.thicknessCm} onChange={set("thicknessCm")} placeholder="مثال: 2" /></Field>}</>}<Field label="الرصيد الأولي"><Input type="number" min="0" step="0.001" value={form.initialStock} onChange={set("initialStock")} /></Field><Field label="حد الطلب"><Input type="number" min="0" step="0.001" value={form.reorderLevel} onChange={set("reorderLevel")} /></Field><Field label="التصنيف"><div className="space-y-2"><Input list="item-category-suggestions" value={form.category} onChange={set("category")} placeholder="اختر تصنيفاً أو اكتب تصنيفاً جديداً" autoComplete="off" aria-describedby="item-category-help" /><datalist id="item-category-suggestions">{categorySuggestions.map(category => <option key={category} value={category} />)}</datalist><p id="item-category-help" className="text-[11px] leading-5 text-slate-400">اقتراحات من تصنيفات {warehouses.data?.find(item => String(item.id) === form.warehouseId)?.name ?? "المخزن المحدد"}. يمكنك أيضاً كتابة اسم جديد وسيظهر تلقائياً في الاقتراحات بعد الحفظ.</p>{categorySuggestions.length ? <div className="flex flex-wrap gap-1.5">{categorySuggestions.slice(0, 8).map(category => <button key={category} type="button" onClick={() => setForm(current => ({ ...current, category }))} className={`rounded-full border px-2.5 py-1 text-[10px] font-bold transition ${form.category === category ? "border-[#0d7180] bg-[#e8f7f6] text-[#0d4f62]" : "border-[#dce7ee] bg-[#f7fbfc] text-slate-500 hover:border-[#0d7180] hover:text-[#0d4f62]"}`}>{category}</button>)}</div> : null}</div></Field><Field label="وحدة القياس"><div className="space-y-2"><Input list="item-unit-suggestions" value={form.unit} onChange={set("unit")} placeholder="اختر وحدة أو اكتب وحدة جديدة" autoComplete="off" /><datalist id="item-unit-suggestions">{unitSuggestions.map(unit => <option key={unit} value={unit} />)}</datalist><p className="text-[11px] leading-5 text-slate-400">الوحدات المستخدمة سابقاً تظهر للاختيار، والوحدة الجديدة تُحفظ تلقائياً بعد إضافة الصنف.</p>{unitSuggestions.length ? <div className="flex flex-wrap gap-1.5">{unitSuggestions.slice(0, 8).map(unit => <button key={unit} type="button" onClick={() => setForm(current => ({ ...current, unit }))} className={`rounded-full border px-2.5 py-1 text-[10px] font-bold ${normalizeMeasurementUnit(form.unit) === unit ? "border-[#0d7180] bg-[#e8f7f6] text-[#0d4f62]" : "border-[#dce7ee] bg-[#f7fbfc] text-slate-500"}`}>{unit}</button>)}</div> : null}</div></Field><div className="sm:col-span-2 rounded-2xl border border-[#b9d4d9] bg-[#f7fbfc] p-4"><div className="mb-3"><p className="font-black text-[#0d4f62]">بيانات التعبئة</p><p className="mt-1 text-xs leading-5 text-slate-500">أدخل البيانات المطبوعة على العبوة. يكفي إدخال مساحة الكرتونة للأصناف التي رصيدها بالمتر المربع، أو عدد الوحدات في الكرتونة للأصناف التي رصيدها بالقطعة/العدد.</p></div><div className="grid gap-4 sm:grid-cols-4"><Field label={isTonneMeasurementUnit(form.unit) ? "وزن الشيكارة (كجم)" : `كمية العبوة (${normalizeMeasurementUnit(form.unit) || "وحدة"})`}><Input type="number" min="0.001" step="0.001" value={form.quantityPerCarton} onChange={set("quantityPerCarton")} placeholder={isTonneMeasurementUnit(form.unit) ? "مثال صريح: 50 كجم" : "مثال: 12 وحدة"} /><p className="text-[11px] leading-5 text-slate-400">لا يُفترض وزن للشيكارة؛ أدخل القيمة المطبوعة على العبوة.</p></Field><Field label="الوحدات في الكرتونة"><Input type="number" min="0.001" step="0.001" value={form.tilesPerCarton} onChange={set("tilesPerCarton")} placeholder="مثال: 8 بلاطات" /></Field><Field label="مساحة الكرتونة (م²)"><Input type="number" min="0.001" step="0.001" value={form.areaPerCarton} onChange={set("areaPerCarton")} placeholder="مثال: 1.44" /></Field><Field label="الكراتين في البالتة"><Input type="number" min="1" step="1" value={form.cartonsPerPallet} onChange={set("cartonsPerPallet")} placeholder="مثال: 48" /></Field><Field label="مساحة البالتة (م²)"><Input type="number" value={calculatedPalletAreaM2} readOnly tabIndex={-1} placeholder="تُحسب تلقائياً" className="bg-slate-100 font-black text-[#0d4f62]" /><p className="text-[11px] leading-5 text-slate-400">مساحة الكرتونة × الكراتين في البالتة</p></Field></div></div><Field label="حالة الصنف" required><select value={form.itemStatus} onChange={event => setForm(current => ({ ...current, itemStatus: event.target.value, ...(event.target.value !== "__custom__" ? { customItemStatus: "" } : {}) }))} aria-label="حالة الصنف" className="flex h-10 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"><option value="جديد">جديد</option><option value="مستعمل">مستعمل</option><option value="يحتاج صيانة">يحتاج صيانة</option><option value="هالك">هالك</option><option value="__custom__">حالة أخرى — اكتبها</option></select>{form.itemStatus === "__custom__" ? <Input value={form.customItemStatus} onChange={set("customItemStatus")} maxLength={64} placeholder="اكتب حالة الصنف" required className="mt-2" /> : null}</Field><Field label="سعر الوحدة"><Input type="number" min="0" step="0.01" value={form.unitPrice} onChange={set("unitPrice")} placeholder="0.00" /></Field><Field label="المخزن" required><select value={form.warehouseId} onChange={event => setForm(current => ({ ...current, warehouseId: event.target.value }))} required disabled={!warehouses.data?.length} aria-label="اختر مخزن الصنف" className="flex h-10 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-60">{warehouses.data?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>{!warehouses.data?.length ? <p className="mt-1 text-xs font-semibold text-[#bd5147]">لا يوجد مخزن متاح لإسناد الصنف.</p> : null}</Field></div><div className="grid gap-3 sm:grid-cols-2"><label className="flex cursor-pointer items-center gap-3 rounded-2xl border-2 border-dashed border-[#b9d4d9] bg-[#f7fbfc] p-4 transition-colors hover:border-[#0d4f62] hover:bg-[#eef7f7]"><input type="file" {...cameraImageInputProps} className="hidden" onChange={chooseImage} /><Camera className="h-5 w-5 text-[#0d4f62]" /><span className="font-black text-[#102a43]">{imagePreparing ? "جارٍ تجهيز الصورة..." : "التقاط صورة بالكاميرا"}</span></label><label className="flex cursor-pointer items-center gap-4 rounded-2xl border-2 border-dashed border-[#b9d4d9] bg-[#f7fbfc] p-4 transition-colors hover:border-[#0d4f62] hover:bg-[#eef7f7]"><input type="file" accept="image/*" className="hidden" onChange={chooseImage} /><div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-[#e8f1f2] text-[#0d4f62]">{imagePreview ? <img src={imagePreview} alt="معاينة صورة الصنف" className="h-full w-full object-cover" /> : <ImageIcon className="h-7 w-7" />}</div><div><span className="block font-black text-[#102a43]">{imagePreparing ? "جارٍ تجهيز الصورة..." : imageFile?.name || (imagePreview ? "تغيير صورة الصنف" : "رفع صورة المنتج أو الصنف")}</span><span className="mt-1 block text-xs leading-5 text-slate-400">JPG أو PNG أو WEBP، بحد أقصى 5 ميجابايت. سيتم ربط الصورة بهذا الكود.</span></div><Upload className="mr-auto h-5 w-5 text-[#0d4f62]" /></label></div><DialogFooter><Button type="button" variant="outline" onClick={() => onOpenChange(false)} className="rounded-xl">إلغاء</Button><Button type="submit" disabled={busy || switchingProject} className="rounded-xl bg-[#0d4f62] text-white hover:bg-[#0a4150]">{busy && <Loader2 className="ml-2 h-4 w-4 animate-spin" />}{switchingProject ? "جارٍ تبديل المشروع..." : editing ? "حفظ التعديل" : "إضافة الصنف"}</Button></DialogFooter></form><BarcodeScanner open={barcodeOpen} onOpenChange={setBarcodeOpen} onDetected={value => { const code = normalizeScannedBarcode(value); if (code) setForm(current => ({ ...current, code })); }} /></DialogContent></Dialog>;
}

function ItemImagePreviewDialog({ item, open, onOpenChange, onEdit, onClear }: { item?: any; open: boolean; onOpenChange: (open: boolean) => void; onEdit: (item: any) => void; onClear: (item: any) => Promise<void> }) {
  const [sharing, setSharing] = useState(false);
  const [fileShareAvailable, setFileShareAvailable] = useState(() => typeof navigator !== "undefined" && typeof navigator.share === "function");
  if (!item?.imageUrl) return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-w-md rounded-2xl" dir="rtl"><DialogHeader><DialogTitle>صورة الصنف غير متاحة</DialogTitle><DialogDescription>يمكنك إضافة صورة من شاشة تعديل بيانات الصنف.</DialogDescription></DialogHeader><DialogFooter><Button type="button" onClick={() => { onOpenChange(false); onEdit(item); }} className="rounded-xl bg-[#0d4f62] text-white">تعديل الصنف</Button><Button type="button" variant="outline" onClick={() => onOpenChange(false)} className="rounded-xl">رجوع</Button></DialogFooter></DialogContent></Dialog>;
  const fileName = `${String(item.name || "item").replace(/[^\w\u0600-\u06ff-]+/g, "-")}-${item.code || item.id}.jpg`;
  const download = () => { const link = document.createElement("a"); link.href = item.imageUrl; link.download = fileName; link.target = "_blank"; link.rel = "noopener"; link.click(); };
  const share = async () => {
    setSharing(true);
    try {
      const result = await shareImageFile(item.imageUrl, `صورة ${item.name}`, fileName);
      if (result === "shared") toast.success("تم فتح خيارات مشاركة ملف الصورة");
      else if (result === "cancelled") return;
      else setFileShareAvailable(false);
    } catch {
      setFileShareAvailable(false);
      toast.error("تعذرت مشاركة ملف الصورة على هذا الجهاز");
    } finally { setSharing(false); }
  };
  return <>
    <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="item-image-preview-dialog max-h-[96vh] w-[min(94vw,900px)] max-w-[900px] overflow-y-auto rounded-3xl bg-background p-0 text-foreground dark:bg-[#182934]" dir="rtl"><DialogHeader className="border-b border-[#e5eef1] bg-gradient-to-l from-[#eefafa] to-[#fffaf0] px-6 py-5 item-image-preview-header dark:border-[#5b7e84] dark:bg-[#203d47]"><DialogTitle className="flex items-center gap-2 text-xl font-black text-[#102a43] dark:text-[#f1fbfc]"><ImageIcon className="h-5 w-5 text-[#0d7180] dark:text-[#8ed3d1]" />صورة الصنف</DialogTitle><DialogDescription className="dark:text-[#c7dadd]">{item.name} · الكود {item.code}</DialogDescription></DialogHeader><div className="flex min-h-[45vh] items-center justify-center bg-slate-950/95 p-5 sm:min-h-[58vh]"><img src={item.imageUrl} alt={`صورة ${item.name}`} className="max-h-[58vh] max-w-full rounded-2xl object-contain shadow-2xl" /></div><DialogFooter className="flex flex-wrap items-center justify-between gap-2 px-6 py-4"><div className="flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={download} className="rounded-xl border-[#0d4f62] text-[#0d4f62]"><Download className="ml-2 h-4 w-4" />تحميل</Button>{fileShareAvailable ? <Button type="button" variant="outline" onClick={() => void share()} disabled={sharing} className="rounded-xl border-[#0d806c] text-[#0d806c]" title="مشاركة ملف الصورة نفسه عبر تطبيقات الجهاز"><Share2 className="ml-2 h-4 w-4" />{sharing ? "جارٍ تجهيز ملف الصورة" : "مشاركة الصورة"}</Button> : null}<Button type="button" variant="outline" onClick={() => { onOpenChange(false); onEdit(item); }} className="rounded-xl"><Edit3 className="ml-2 h-4 w-4" />تعديل</Button><Button type="button" variant="outline" onClick={() => { if (window.confirm(`حذف صورة الصنف «${item.name}» فقط؟`)) void onClear(item); }} className="rounded-xl border-red-200 text-red-700 hover:bg-red-50"><Trash2 className="ml-2 h-4 w-4" />حذف الصورة</Button></div><Button type="button" onClick={() => onOpenChange(false)} className="rounded-xl bg-[#0d4f62] text-white hover:bg-[#0a4150]"><ArrowRight className="ml-2 h-4 w-4" />رجوع</Button></DialogFooter></DialogContent></Dialog>
  </>;
}


export function ItemCardPreviewDialog({ itemId, open, onOpenChange }: { itemId?: number; open: boolean; onOpenChange: (open: boolean) => void }) {
  const cardProject = useActiveProjectState().resolved.project;
  const cardProjectName = cardProject ? projectLabel(cardProject) : "";
  const cardQuery = trpc.items.card.useQuery({ id: itemId as number }, { enabled: open && Boolean(itemId) });
  const settings = trpc.settings.list.useQuery(undefined, { enabled: open });
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);
  const [pdfProgress, setPdfProgress] = useState(0);
  const [pdfEtaSeconds, setPdfEtaSeconds] = useState<number | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [movementFilter, setMovementFilter] = useState<"all" | "إضافة" | "صرف" | "مرتجع" | "تحويل">(() => typeof window === "undefined" ? "all" : readItemCardMovementFilter(window.localStorage.getItem(ITEM_CARD_MOVEMENT_FILTER_KEY)));
  const [includePermitColumn, setIncludePermitColumn] = useState(() => { if (typeof window === "undefined") return false; return readItemCardColumnPreference(window.localStorage.getItem(ITEM_CARD_PERMIT_COLUMN_KEY), false); });
  const [includeUnitPrice, setIncludeUnitPrice] = useState(() => { if (typeof window === "undefined") return true; return readItemCardColumnPreference(window.localStorage.getItem(ITEM_CARD_UNIT_PRICE_KEY)); });
  const [includeTotalValue, setIncludeTotalValue] = useState(() => { if (typeof window === "undefined") return true; return readItemCardColumnPreference(window.localStorage.getItem(ITEM_CARD_TOTAL_VALUE_KEY)); });
  const [includeTotalsRow, setIncludeTotalsRow] = useState(() => { if (typeof window === "undefined") return true; return readItemCardColumnPreference(window.localStorage.getItem(ITEM_CARD_TOTAL_ROW_KEY)); });
  const [showBlankWritingRows, setShowBlankWritingRows] = useState(false);
  const [excelBuilding, setExcelBuilding] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const companyLogoUrl = resolveCompanyLogoUrl(settings.data?.find(item => item.key === "company_logo_url")?.value);
  useEffect(() => { try { writeItemCardColumnPreference(window.localStorage, ITEM_CARD_UNIT_PRICE_KEY, includeUnitPrice); writeItemCardColumnPreference(window.localStorage, ITEM_CARD_TOTAL_VALUE_KEY, includeTotalValue); writeItemCardColumnPreference(window.localStorage, ITEM_CARD_TOTAL_ROW_KEY, includeTotalsRow); writeItemCardColumnPreference(window.localStorage, ITEM_CARD_PERMIT_COLUMN_KEY, includePermitColumn); writeItemCardMovementFilter(window.localStorage, movementFilter); } catch { /* التخزين المحلي قد يكون غير متاح في وضع الخصوصية */ } }, [movementFilter, includePermitColumn, includeUnitPrice, includeTotalValue, includeTotalsRow]);
  const filteredCard = useMemo(() => {
    const card = cardQuery.data as any;
    if (!card || movementFilter === "all") return card;
    const matches = (row: any, kind: "إضافة" | "صرف" | "مرتجع" | "تحويل") => kind === movementFilter && (kind !== "تحويل" || String(row.transferType ?? "").includes("تحويل"));
    return { ...card, additions: movementFilter === "إضافة" ? card.additions : [], disbursements: movementFilter === "صرف" ? card.disbursements : [], returns: card.returns.filter((row: any) => matches(row, String(row.transferType ?? "").includes("تحويل") ? "تحويل" : "مرتجع")) };
  }, [cardQuery.data, movementFilter]);
  useEffect(() => { let active = true; let timer: number | null = null; if (!open || !cardQuery.data) { setPdfUrl(null); setBuilding(false); setPdfProgress(0); setPdfEtaSeconds(null); setPreviewError(null); return; } const startedAt = performance.now(); setBuilding(true); setPdfProgress(8); setPdfEtaSeconds(null); timer = window.setInterval(() => { setPdfProgress(current => Math.min(88, current + 4)); const elapsed = Math.max(0.05, (performance.now() - startedAt) / 1000); setPdfEtaSeconds(Math.max(1, Math.ceil((elapsed / Math.max(1, pdfProgress || 8)) * (100 - Math.max(1, pdfProgress || 8)) / 1.5))); }, 240); void buildItemCardPdf(filteredCard as any, { logo: companyLogoUrl, movementFilter: "all", includePermitColumn, includeUnitPrice, includeTotalValue, includeTotalsRow, showBlankWritingRows }).then(doc => { if (!active) return; if (timer !== null) window.clearInterval(timer); setPdfProgress(100); setPdfEtaSeconds(0); const url = URL.createObjectURL(doc.output("blob")); setPdfUrl(url); setPreviewError(null); setBuilding(false); }).catch(error => { if (timer !== null) window.clearInterval(timer); if (active) { setBuilding(false); setPdfProgress(0); setPdfEtaSeconds(null); setPreviewError(error?.message || "تعذر إنشاء معاينة كارت الصنف"); toast.error(error?.message || "تعذر إنشاء معاينة كارت الصنف"); } }); return () => { active = false; if (timer !== null) window.clearInterval(timer); setPdfUrl(current => { if (current) URL.revokeObjectURL(current); return null; }); }; }, [open, filteredCard, companyLogoUrl, includePermitColumn, includeUnitPrice, includeTotalValue, includeTotalsRow, showBlankWritingRows]);
  const queryErrorMessage = cardQuery.error instanceof Error ? cardQuery.error.message : "تعذر تحميل بيانات كارت الصنف من الخادم.";
  function download() { if (!pdfUrl || !cardQuery.data?.item?.code) return; const link = document.createElement("a"); link.href = pdfUrl; link.download = withReportProjectFile(`smart-inventory-item-card-${cardQuery.data.item.code}.pdf`, cardProjectName); link.click(); }
  async function downloadExcel() { if (!filteredCard || excelBuilding) return; setExcelBuilding(true); try { await downloadItemCardExcel(filteredCard as any, { movementFilter: "all", includePermitColumn, includeUnitPrice, includeTotalValue, includeTotalsRow, fileName: withReportProjectFile(`smart-inventory-item-card-${cardQuery.data?.item?.code || "report"}.xlsx`, cardProjectName) }); toast.success("تم تنزيل كارت الصنف بصيغة Excel"); } catch (error: any) { toast.error(error?.message || "تعذر إنشاء ملف Excel"); } finally { setExcelBuilding(false); } }
  function print() { iframeRef.current?.contentWindow?.focus(); iframeRef.current?.contentWindow?.print(); }
  function openExternally() { if (!pdfUrl) return; const popup = window.open(pdfUrl, "_blank", "noopener,noreferrer"); if (!popup) toast.error("تعذر فتح PDF خارجياً؛ اسمح بالنوافذ المنبثقة ثم حاول مرة أخرى"); }
  async function shareOnPhone() { if (!pdfUrl) return; try { const result = await sharePdfFile(pdfUrl, "كارت الصنف التفصيلي", withReportProjectFile(`smart-inventory-item-card-${cardQuery.data?.item?.code || "report"}.pdf`, cardProjectName)); if (result === "shared") toast.success("تم فتح خيارات المشاركة على الهاتف"); else if (result === "unsupported") toast.info("المشاركة المباشرة غير مدعومة هنا. استخدم مشاركة البريد أو تنزيل الملف."); } catch (error: any) { toast.error(error?.message || "تعذرت مشاركة التقرير"); } }
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-h-[96vh] w-[min(94vw,1200px)] max-w-[1200px] overflow-y-auto rounded-2xl p-4 sm:p-5" dir="rtl"><DialogHeader className="px-3 pt-3"><DialogTitle className="flex items-center gap-2 text-xl font-black text-[#102a43]"><FileText className="h-5 w-5 text-[#0d4f62]" />معاينة كارت الصنف التفصيلي</DialogTitle><DialogDescription>يتضمن الرصيد الأولي وجميع الإضافات والصرف والمرتجعات وصورة الصنف قبل الطباعة أو التنزيل.</DialogDescription></DialogHeader><div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-[#dce7ee] bg-white px-3 py-2 text-xs" aria-label="خيارات كارت الصنف"><label className="flex items-center gap-2 font-bold text-[#102a43]">فلتر الحركة<select value={movementFilter} onChange={event => setMovementFilter(readItemCardMovementFilter(event.target.value))} className="h-8 rounded-lg border border-[#b9d4d9] bg-white px-2 font-normal"><option value="all">كل الحركات</option><option value="إضافة">الوارد فقط</option><option value="صرف">الصادر فقط</option><option value="مرتجع">المرتجع فقط</option><option value="تحويل">التحويل فقط</option></select></label><label className="flex cursor-pointer items-center gap-2 font-bold text-[#102a43]"><input type="checkbox" checked={includePermitColumn} onChange={event => setIncludePermitColumn(event.target.checked)} className="h-4 w-4 accent-[#0d4f62]" />إظهار رقم الإذن في عمود مستقل</label><label className="flex cursor-pointer items-center gap-2 font-bold text-[#102a43]"><input type="checkbox" checked={includeUnitPrice} onChange={event => setIncludeUnitPrice(event.target.checked)} className="h-4 w-4 accent-[#0d4f62]" />إظهار السعر</label><label className="flex cursor-pointer items-center gap-2 font-bold text-[#102a43]"><input type="checkbox" checked={includeTotalValue} onChange={event => setIncludeTotalValue(event.target.checked)} className="h-4 w-4 accent-[#0d4f62]" />إظهار إجمالي السعر</label><label className="flex cursor-pointer items-center gap-2 font-bold text-[#102a43]"><input type="checkbox" checked={includeTotalsRow} onChange={event => setIncludeTotalsRow(event.target.checked)} className="h-4 w-4 accent-[#0d4f62]" />إظهار صف الإجمالي</label><label className="flex cursor-pointer items-center gap-2 font-bold text-[#0d4f62]"><input type="checkbox" checked={showBlankWritingRows} onChange={event => setShowBlankWritingRows(event.target.checked)} className="h-4 w-4 accent-[#0d4f62]" />إظهار خانات فارغة للكتابة اليدوية</label><span className="mr-auto flex flex-wrap items-center gap-2 text-[11px] text-slate-500"><span className="font-black text-[#102a43]">دليل الألوان:</span><span className="rounded-md bg-[#e8f7ef] px-2 py-1">وارد</span><span className="rounded-md bg-[#ffe8ed] px-2 py-1">صادر</span><span className="rounded-md bg-[#fff7e0] px-2 py-1">مرتجع</span><span className="rounded-md bg-[#e8f2fa] px-2 py-1">تحويل</span></span></div><div className="min-h-[48vh] overflow-hidden rounded-xl border border-[#dce7ee] bg-slate-100 shadow-inner md:min-h-[70vh]">{building || cardQuery.isLoading ? <PdfLoadingPanel progress={cardQuery.isLoading ? 8 : pdfProgress} etaSeconds={pdfEtaSeconds} detail="يتم تجهيز كارت الصنف التفصيلي بالبيانات العربية والصور والحركات..." /> : cardQuery.error ? <div className="flex h-[58vh] flex-col items-center justify-center gap-3 text-center text-sm text-red-600"><p>{queryErrorMessage}</p><Button type="button" variant="outline" onClick={() => void cardQuery.refetch()} className="rounded-xl border-red-200 text-red-700">إعادة تحميل بيانات الكارت</Button></div> : pdfUrl ? <iframe ref={iframeRef} src={pdfUrl} title="معاينة كارت الصنف PDF" className="h-[48vh] w-full bg-white md:h-[70vh]" /> : <div className="flex h-[58vh] flex-col items-center justify-center gap-3 text-center text-sm text-red-600"><p>{previewError || "تعذر إنشاء معاينة كارت الصنف."}</p><Button type="button" variant="outline" onClick={() => void cardQuery.refetch()} className="rounded-xl border-[#b9d4d9] text-[#0d4f62]">إعادة المحاولة</Button></div>}</div><DialogFooter className="pdf-action-toolbar flex flex-col items-stretch gap-2 px-3 pb-2 pt-3 [&>button]:w-full"><Button type="button" variant="outline" onClick={() => onOpenChange(false)} title="إغلاق معاينة PDF" className="rounded-xl">إغلاق</Button><Button type="button" variant="outline" onClick={openExternally} disabled={!pdfUrl} title="فتح ملف PDF في نافذة خارجية" className="rounded-xl border-[#0d4f62] text-[#0d4f62]"><Eye className="ml-2 h-4 w-4" />معاينة خارجية</Button><Button type="button" variant="outline" onClick={print} disabled={!pdfUrl} title="طباعة ملف PDF مباشرة" className="rounded-xl"><Printer className="ml-2 h-4 w-4" />طباعة مباشرة</Button><Button type="button" variant="outline" onClick={() => void shareOnPhone()} disabled={!pdfUrl} title="مشاركة ملف PDF من الهاتف" className="rounded-xl border-[#0d806c] text-[#0d806c]"><Share2 className="ml-2 h-4 w-4" />مشاركة الهاتف</Button><Button type="button" variant="outline" onClick={() => sharePdfByEmail("كارت الصنف التفصيلي", withReportProjectFile(`smart-inventory-item-card-${cardQuery.data?.item?.code || "report"}.pdf`, cardProjectName))} disabled={!pdfUrl} title="إرسال ملف PDF عبر البريد الإلكتروني" className="rounded-xl border-[#b9d4d9] text-[#0d4f62]"><Mail className="ml-2 h-4 w-4" />مشاركة بالبريد</Button><Button type="button" variant="outline" onClick={() => void downloadExcel()} disabled={!pdfUrl || excelBuilding} title="تنزيل بيانات التقرير بصيغة Excel" className="rounded-xl border-[#1b7f5c] text-[#1b7f5c]">{excelBuilding ? <Loader2 className="ml-2 h-4 w-4 animate-spin" /> : <FileSpreadsheet className="ml-2 h-4 w-4" />}{excelBuilding ? "جاري تجهيز Excel" : "تنزيل Excel"}</Button><Button type="button" onClick={download} disabled={!pdfUrl} title="تنزيل ملف PDF على الجهاز" className="rounded-xl bg-[#0d4f62] text-white hover:bg-[#0a4150]"><Download className="ml-2 h-4 w-4" />تنزيل PDF</Button></DialogFooter></DialogContent></Dialog>;
}


function formatDisbursementParty(row: any) {
  const customer = String(row.customer || row.customerName || row.destination || row.store || "غير محدد").trim() || "غير محدد";
  const building = String(row.buildingName || row.building || row.buildingCode || "").trim().replace(/^مبنى\s*/, "");
  return building ? `${customer} — المبنى: ‎${building}‎` : customer;
}

function ItemMovementHistoryDialog({ itemId, open, onOpenChange }: { itemId?: number; open: boolean; onOpenChange: (open: boolean) => void }) {
  const cardQuery = trpc.items.card.useQuery({ id: itemId as number }, { enabled: open && Boolean(itemId) });
  const [historyZoom, setHistoryZoom] = useState(0.85);
  const [selectedParty, setSelectedParty] = useState<string | null>(null);
  const [partySearch, setPartySearch] = useState("");
  const [historyDialogSize, setHistoryDialogSize] = useState({ width: 1100, height: 820 });
  const isHistoryMobile = typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches;
  const historyResizeRef = useRef<{ startX: number; startY: number; width: number; height: number } | null>(null);
  useEffect(() => { const move = (event: PointerEvent) => { const start = historyResizeRef.current; if (!start) return; setHistoryDialogSize({ width: Math.min(1500, Math.max(760, start.width + (event.clientX - start.startX))), height: Math.min(1100, Math.max(520, start.height + (event.clientY - start.startY))) }); }; const up = () => { historyResizeRef.current = null; }; window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); }; }, []);
  const historyPinchRef = useRef<{ distance: number; zoom: number } | null>(null);
  const touchDistance = (touches: React.TouchList) => touches.length >= 2 ? Math.hypot(touches[1].clientX - touches[0].clientX, touches[1].clientY - touches[0].clientY) : 0;
  const historyRows = useMemo(() => {
    const data = cardQuery.data;
    if (!data) return [];
    const raw = [
      ...(data.additions ?? []).map((row: any) => ({ ...row, movement: "إضافة", party: row.supplier || row.store || "—", detail: formatItemCardMovementDetail("إضافة", row), signedQuantity: Number(row.quantity ?? 0) })),
      ...(data.disbursements ?? []).map((row: any) => ({ ...row, movement: "صرف", party: formatDisbursementParty(row), detail: formatItemCardMovementDetail("صرف", row), signedQuantity: -Number(row.quantity ?? 0) })),
      ...(data.returns ?? []).map((row: any) => { const customerToCustomer = String(row.transferType ?? "").toLowerCase() === "customer_transfer" || String(row.transferType ?? "").includes("عميل إلى عميل"); const movement = customerToCustomer ? "تحويل" : "مرتجع"; return { ...row, movement, party: customerToCustomer ? "تحويل من عميل إلى عميل" : row.fromStore || row.toStore || "—", detail: customerToCustomer ? formatItemCardMovementDetail("تحويل", row) : formatItemCardMovementDetail("مرتجع", row), signedQuantity: customerToCustomer ? 0 : Number(row.quantity ?? 0) }; }),
      ...(data.transfers ?? []).filter((row: any) => !(data.returns ?? []).some((returned: any) => returned.id === row.id)).map((row: any) => ({ ...row, movement: "تحويل", party: [row.fromStore, row.toStore].filter(Boolean).join(" ← ") || "—", detail: formatItemCardMovementDetail("تحويل", row), signedQuantity: 0 })),
    ].sort((left, right) => String(left.date).localeCompare(String(right.date)) || Number(left.id ?? 0) - Number(right.id ?? 0));
    let running = Number(data.item.initialStock ?? 0);
    return raw.map(row => { running += row.signedQuantity; return { ...row, balanceAfter: running }; }).reverse();
  }, [cardQuery.data]);
  const partyChartRows = useMemo(() => { const grouped = new Map<string, { party: string; additions: number; disbursements: number }>(); historyRows.forEach((row: any) => { if (row.movement !== "إضافة" && row.movement !== "صرف") return; const party = String(row.party || "غير محدد").trim() || "غير محدد"; const bucket = grouped.get(party) ?? { party, additions: 0, disbursements: 0 }; const quantity = Number(row.quantity ?? 0); if (row.movement === "إضافة") bucket.additions += quantity; else bucket.disbursements += quantity; grouped.set(party, bucket); }); const rows = Array.from(grouped.values()); return { suppliers: rows.filter(row => row.additions > 0).sort((a, b) => b.additions - a.additions).slice(0, 5).map(row => ({ party: row.party, quantity: row.additions })), recipients: rows.filter(row => row.disbursements > 0).sort((a, b) => b.disbursements - a.disbursements).slice(0, 5).map(row => ({ party: row.party, quantity: row.disbursements })) }; }, [historyRows]);
  const topSupplier = partyChartRows.suppliers[0];
  const topRecipient = partyChartRows.recipients[0];
  const partyQuery = String(selectedParty || partySearch || "").trim();
  const displayedHistoryRows = useMemo(() => partyQuery ? historyRows.filter((row: any) => String(row.party || "غير محدد").toLocaleLowerCase("ar-EG").includes(partyQuery.toLocaleLowerCase("ar-EG"))) : historyRows, [historyRows, partyQuery]);
  const partyMovementTotals = useMemo(() => displayedHistoryRows.reduce((result: { disbursements: number; returns: number; negative: number; net: number }, row: any) => {
    const quantity = Number(row.quantity ?? 0);
    if (row.movement === "صرف") {
      if (quantity >= 0) result.disbursements += quantity;
      else result.negative += Math.abs(quantity);
    } else if (row.movement === "مرتجع") {
      result.returns += Math.abs(quantity);
    }
    result.net = result.disbursements - result.returns - result.negative;
    return result;
  }, { disbursements: 0, returns: 0, negative: 0, net: 0 }), [displayedHistoryRows]);
  const totals = useMemo(() => historyRows.reduce((result: { additions: number; disbursements: number; returns: number }, row: any) => { const quantity = Number(row.quantity ?? 0); if (row.movement === "إضافة") result.additions += quantity; else if (row.movement === "صرف") result.disbursements += quantity; else if (row.movement === "مرتجع") result.returns += Math.abs(quantity); return result; }, { additions: 0, disbursements: 0, returns: 0 }), [historyRows]);
  const trackedQuantityTotal = totals.additions + totals.disbursements;
  const suppliedShare = trackedQuantityTotal ? Math.round((totals.additions / trackedQuantityTotal) * 100) : 0;
  const dispensedShare = trackedQuantityTotal ? 100 - suppliedShare : 0;
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="!fixed !inset-0 !h-[100dvh] !w-[100dvw] !max-h-none !max-w-none !translate-x-0 !translate-y-0 rounded-none border-0 p-2 sm:p-5" dir="rtl"><DialogHeader className="sr-only"><DialogTitle>الحركات التاريخية للصنف</DialogTitle><DialogDescription>سجل تفصيلي مستقل لحركات الصنف</DialogDescription></DialogHeader>{cardQuery.isLoading ? <div className="p-10 text-center text-sm text-slate-500">جاري تحميل الحركات...</div> : cardQuery.error ? <div className="p-10 text-center text-sm text-red-600">تعذر تحميل سجل الحركات.</div> : <div className="space-y-4"><div className="flex flex-wrap items-end gap-2 rounded-xl border border-[#dce7ee] bg-white p-3">
    <label className="min-w-[220px] flex-1 text-xs font-bold text-slate-500">بحث المقاول أو جهة الصرف
      <div className="mt-1 flex items-center gap-2"><Input value={partySearch} onChange={event => { setPartySearch(event.target.value); setSelectedParty(null); }} onKeyDown={event => { if (event.key === "Enter") setPartySearch(normalizeVoiceSearchText(partySearch)); }} placeholder="اكتب اسم الجهة أو المقاول" className="h-9 rounded-lg" /><VoiceInputButton onText={text => { setPartySearch(normalizeVoiceSearchText(text)); setSelectedParty(null); }} label="البحث الصوتي باسم المقاول أو جهة الصرف" /></div>
    </label>
    {(partySearch || selectedParty) ? <Button type="button" variant="outline" onClick={() => { setPartySearch(""); setSelectedParty(null); }} className="h-9 rounded-lg text-xs">عرض كل الحركات</Button> : null}
  </div>{partyQuery ? <div className="grid gap-2 sm:grid-cols-5" aria-label={`ملخص حركات ${partyQuery}`}>
    <div className="rounded-xl border border-red-100 bg-red-50 p-3"><p className="text-[11px] font-bold text-red-700">إجمالي الصرف</p><p className="mt-1 text-xl font-black text-red-800">{formatQuantity(partyMovementTotals.disbursements)}</p></div>
    <div className="rounded-xl border border-amber-100 bg-amber-50 p-3"><p className="text-[11px] font-bold text-amber-700">إجمالي المرتجعات</p><p className="mt-1 text-xl font-black text-amber-800">{formatQuantity(partyMovementTotals.returns)}</p></div>
    <div className="rounded-xl border border-orange-100 bg-orange-50 p-3"><p className="text-[11px] font-bold text-orange-700">كميات سالبة</p><p className="mt-1 text-xl font-black text-orange-800">{formatQuantity(partyMovementTotals.negative)}</p></div><div className="rounded-xl border border-sky-100 bg-sky-50 p-3"><p className="text-[11px] font-bold text-sky-700">الصافي بعد الخصم</p><p className="mt-1 text-xl font-black text-sky-800">{formatQuantity(partyMovementTotals.net)}</p></div>
    <div className="rounded-xl border border-[#dce7ee] bg-[#f7fbfc] p-3"><p className="text-[11px] font-bold text-slate-500">عدد الحركات</p><p className="mt-1 text-xl font-black text-[#102a43]">{displayedHistoryRows.length}</p></div>
  </div> : null}<div className="grid grid-cols-2 gap-1.5 sm:gap-2 sm:grid-cols-4"><div className="rounded-lg border border-emerald-100 bg-emerald-50 p-2 sm:rounded-xl sm:p-3"><p className="text-[10px] font-bold text-emerald-700 sm:text-[11px]">إجمالي التوريد</p><p className="mt-1 text-lg sm:text-xl font-black text-emerald-800">{formatQuantity(totals.additions)}</p></div><div className="rounded-lg border border-red-100 bg-red-50 p-2 sm:rounded-xl sm:p-3"><p className="text-[10px] font-bold text-red-700 sm:text-[11px]">إجمالي الصرف</p><p className="mt-1 text-lg sm:text-xl font-black text-red-800">{formatQuantity(totals.disbursements)}</p></div><div className="rounded-lg border border-amber-100 bg-amber-50 p-2 sm:rounded-xl sm:p-3"><p className="text-[10px] font-bold text-amber-700 sm:text-[11px]">إجمالي المرتجعات</p><p className="mt-1 text-lg sm:text-xl font-black text-amber-800">{formatQuantity(totals.returns)}</p></div><div className="rounded-lg border border-sky-100 bg-sky-50 p-2 sm:rounded-xl sm:p-3"><p className="text-[10px] font-bold text-sky-700 sm:text-[11px]">الرصيد الحالي</p><p className="mt-1 text-lg sm:text-xl font-black text-sky-800">{formatQuantity(cardQuery.data?.item?.currentStock ?? 0)}</p></div></div><div className="rounded-xl border border-[#dce7ee] bg-white p-3 shadow-sm"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-black text-[#102a43]">ملخص الكميات ({cardQuery.data?.item?.name ?? "الصنف"})</p><p className="text-[11px] font-bold text-slate-500">إجمالي التوريد والصرف: {formatQuantity(trackedQuantityTotal)}</p></div><div className="mt-3 h-3 overflow-hidden rounded-full bg-[#fbeceb]" aria-label={`التوريد ${suppliedShare}% والصرف ${dispensedShare}%`}><div className="h-full rounded-full bg-[#0d806c] transition-all" style={{ width: `${suppliedShare}%` }} /></div><div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold"><span className="text-[#0d806c]">توريد: {formatQuantity(totals.additions)} ({suppliedShare}%)</span><span className="text-[#bd5147]">صرف: {formatQuantity(totals.disbursements)} ({dispensedShare}%)</span></div></div><div className="space-y-2"><div className="grid gap-2 sm:grid-cols-2"><div className="rounded-xl border border-emerald-100 bg-emerald-50 p-3"><p className="text-[11px] font-bold text-emerald-700">أعلى مورد</p><p className="mt-1 truncate text-base font-black text-emerald-900">{topSupplier?.party || "لا يوجد"}</p><p className="mt-1 text-sm font-black text-emerald-700">{topSupplier ? formatQuantity(topSupplier.quantity) : "0"} وحدة</p></div><div className="rounded-xl border border-red-100 bg-red-50 p-3"><p className="text-[11px] font-bold text-red-700">أعلى جهة صرف / مقاول</p><p className="mt-1 truncate text-base font-black text-red-900">{topRecipient?.party || "لا يوجد"}</p><p className="mt-1 text-sm font-black text-red-700">{topRecipient ? formatQuantity(topRecipient.quantity) : "0"} وحدة</p></div></div><div className="grid gap-2 lg:grid-cols-2"><div className="rounded-xl border border-emerald-100 bg-[#f7fbfc] p-3"><div className="mb-2 flex items-center justify-between gap-2"><p className="text-sm font-black text-emerald-800">أعلى الموردين</p><span className="text-[10px] font-bold text-slate-500">اضغط على الجهة لتصفية الحركات</span></div><div className="h-44 w-full sm:h-52"><ResponsiveContainer width="100%" height="100%"><BarChart layout="vertical" data={partyChartRows.suppliers} onClick={(chartData: any) => { const party = chartData?.activePayload?.[0]?.payload?.party; if (party) setSelectedParty(String(party)); }} margin={{ top: 4, right: 12, left: 8, bottom: 4 }}><CartesianGrid strokeDasharray="3 3" stroke="#dce7ee" /><XAxis type="number" allowDecimals={false} tick={{ fontSize: 10 }} /><YAxis type="category" dataKey="party" width={78} tick={{ fontSize: 10 }} /><ChartTooltip formatter={(value: number) => formatQuantity(value)} /><Bar dataKey="quantity" name="التوريد" fill="#0d806c" radius={[0, 4, 4, 0]} /></BarChart></ResponsiveContainer></div></div><div className="rounded-xl border border-red-100 bg-[#fffafa] p-3"><div className="mb-2 flex items-center justify-between gap-2"><p className="text-sm font-black text-red-800">أعلى جهات الصرف / المقاولين</p><span className="text-[10px] font-bold text-slate-500">اضغط على الجهة لتصفية الحركات</span></div><div className="h-44 w-full sm:h-52"><ResponsiveContainer width="100%" height="100%"><BarChart layout="vertical" data={partyChartRows.recipients} onClick={(chartData: any) => { const party = chartData?.activePayload?.[0]?.payload?.party; if (party) setSelectedParty(String(party)); }} margin={{ top: 4, right: 12, left: 8, bottom: 4 }}><CartesianGrid strokeDasharray="3 3" stroke="#dce7ee" /><XAxis type="number" allowDecimals={false} tick={{ fontSize: 10 }} /><YAxis type="category" dataKey="party" width={78} tick={{ fontSize: 10 }} /><ChartTooltip formatter={(value: number) => formatQuantity(value)} /><Bar dataKey="quantity" name="الصرف" fill="#bd5147" radius={[0, 4, 4, 0]} /></BarChart></ResponsiveContainer></div></div></div></div><div className="overflow-hidden rounded-xl border border-[#dce7ee] bg-white">{selectedParty ? <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#dce7ee] bg-[#eef7f7] px-3 py-2"><p className="text-xs font-black text-[#0d4f62]">حركات الجهة: {selectedParty}</p><Button type="button" variant="outline" onClick={() => setSelectedParty(null)} className="h-8 rounded-lg px-2 text-xs">عرض كل الحركات</Button></div> : null}<div className="max-h-[42vh] overflow-auto rounded-b-xl sm:max-h-[52vh] lg:max-h-[58vh]" style={{ touchAction: "pan-x pan-y" }} onTouchStart={event => { const distance = touchDistance(event.touches); if (distance) historyPinchRef.current = { distance, zoom: historyZoom }; }} onTouchMove={event => { const pinch = historyPinchRef.current; const distance = touchDistance(event.touches); if (!pinch || !distance) return; event.preventDefault(); setHistoryZoom(Math.min(1.35, Math.max(0.65, Number((pinch.zoom * distance / pinch.distance).toFixed(2))))); }} onTouchEnd={event => { if (event.touches.length < 2) historyPinchRef.current = null; }} onTouchCancel={() => { historyPinchRef.current = null; }}><table style={{ zoom: historyZoom }} className="min-w-0 w-full table-fixed text-right text-[11px] sm:min-w-[760px] sm:table-auto sm:text-xs"><thead className="sticky top-0 bg-[#0d4f62] text-white"><tr><th className="px-3 py-3">التاريخ</th><th className="px-3 py-3">نوع الحركة</th><th className="px-3 py-3">الكمية</th><th className="px-3 py-3">الجهة / المخزن</th><th className="hidden px-3 py-3 sm:table-cell">البيان</th><th className="hidden px-3 py-3 sm:table-cell">رقم الإذن</th></tr></thead><tbody className="divide-y divide-[#eef3f5]">{displayedHistoryRows.map((row: any, index: number) => <tr key={`history-${row.movement}-${row.id ?? index}`} className="odd:bg-[#fbfdff]"><td className="whitespace-nowrap px-3 py-3 text-slate-500">{formatInventoryDate(row.date)}</td><td className="px-3 py-3"><Badge className={`rounded-full ${row.movement === "صرف" ? "bg-[#fbeceb] text-[#bd5147]" : row.movement === "مرتجع" ? "bg-[#fff4df] text-[#a96816]" : row.movement === "تحويل" ? "bg-[#e8f2fa] text-[#0d4f62]" : "bg-[#e8f7ef] text-[#0d806c]"}`}>{row.movement}</Badge></td><td className="quantity-emphasis px-3 py-3 font-black">{formatQuantity(Number(row.quantity ?? 0))}</td><td className="px-3 py-3 font-bold text-[#102a43]">{row.party}</td><td className="hidden px-3 py-3 text-slate-500 sm:table-cell">{row.detail}</td><td className="hidden px-3 py-3 font-mono text-slate-500 sm:table-cell">{row.eznNum || "—"}</td></tr>)}</tbody></table>{!displayedHistoryRows.length ? <p className="p-8 text-center text-sm text-slate-500">لا توجد حركات تاريخية لهذا الصنف أو الجهة المحددة.</p> : null}</div></div></div>}<div className="pointer-events-auto absolute bottom-2 right-2 hidden h-8 w-8 cursor-nwse-resize items-center justify-center rounded-md border border-[#b9d4d9] bg-white/90 text-[10px] font-black text-[#0d4f62] shadow-sm lg:flex" title="اسحب من هنا لتغيير حجم النافذة" aria-label="اسحب لتغيير حجم نافذة الحركات" onPointerDown={event => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); historyResizeRef.current = { startX: event.clientX, startY: event.clientY, width: historyDialogSize.width, height: historyDialogSize.height }; }}>↘</div><DialogFooter><Button type="button" variant="outline" onClick={() => setHistoryZoom(value => Math.max(0.65, Number((value - 0.1).toFixed(2))))} className="rounded-xl">تصغير الجدول</Button><Button type="button" variant="outline" onClick={() => setHistoryZoom(value => Math.min(1.35, Number((value + 0.1).toFixed(2))))} className="rounded-xl">تكبير الجدول</Button><Button type="button" variant="outline" onClick={() => onOpenChange(false)} className="rounded-xl">إغلاق</Button></DialogFooter></DialogContent></Dialog>;
}

type ImportRow = { code: string; name: string; initialStock: number; reorderLevel: number; category: string | null; unit: string | null; unitPrice: number };

function ImportItemsDialog({ open, onOpenChange, onImported }: { open: boolean; onOpenChange: (open: boolean) => void; onImported: () => void }) {
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [rejected, setRejected] = useState(0);
  const [previewIssues, setPreviewIssues] = useState<string[]>([]);
  const [fileName, setFileName] = useState("");
  const importProject = useActiveProjectState().resolved.project;
  const importProjectName = importProject ? projectLabel(importProject) : "";
  const importMutation = trpc.items.importBulk.useMutation();

  async function readFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      if (!isSupportedItemsFile(file.name)) {
        throw new Error("صيغة الملف غير مدعومة. استخدم XLSX أو XLS أو XLSB أو CSV.");
      }
      const parsed = await parseItemsWorkbook(await file.arrayBuffer());
      setRows(parsed.rows);
      setRejected(parsed.rejected);
      setPreviewIssues(parsed.issues);
      setFileName(file.name);
    } catch (error: any) {
      toast.error(error?.message || "تعذر قراءة الملف. استخدم ملف Excel أو XLSB أو CSV صالحاً.");
    } finally {
      event.target.value = "";
    }
  }

  async function submit() {
    if (!rows.length) return;
    try {
      const result = await importMutation.mutateAsync({ rows });
      toast.success(`اكتمل الاستيراد: ${result.created} جديد، ${result.updated} محدث`);
      onImported();
      onOpenChange(false);
      setRows([]); setRejected(0); setPreviewIssues([]); setFileName("");
    } catch (error: any) { toast.error(error?.message || "تعذر استيراد البيانات"); }
  }

  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-w-4xl rounded-2xl" dir="rtl"><DialogHeader><DialogTitle className="text-xl font-black text-[#102a43]">استيراد دليل الأصناف</DialogTitle><DialogDescription>ارفع ملف Excel أو XLSB أو CSV. يجب أن يحتوي على كود الصنف واسم الصنف، ويمكنه احتواء الرصيد الأولي وحد الطلب والتصنيف والوحدة.</DialogDescription></DialogHeader><div className="space-y-5">{importProjectName ? <div className="rounded-xl border border-[#b9d4d9] bg-[#eef7f7] px-4 py-3 text-xs font-bold text-[#0d4f62]">سيتم استيراد الأصناف إلى مشروع «{importProjectName}» فقط، ولن تُمس بيانات المشاريع الأخرى.</div> : <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-800">اختر مشروعاً نشطاً قبل الاستيراد حتى لا تختلط بيانات المشاريع.</div>}<label className="flex cursor-pointer items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-[#b9d4d9] bg-[#f7fbfc] px-6 py-8 text-center transition-colors hover:border-[#0d4f62] hover:bg-[#eef7f7]"><input type="file" accept=".xlsx,.xls,.xlsb,.csv" className="hidden" onChange={readFile} /><FileSpreadsheet className="h-7 w-7 text-[#0d806c]" /><span><span className="block font-black text-[#102a43]">{fileName || "اختر ملف Excel أو XLSB أو CSV"}</span><span className="mt-1 block text-xs text-slate-400">سيتم فحص الصفوف قبل إدخالها إلى قاعدة البيانات</span></span><Upload className="h-5 w-5 text-[#0d4f62]" /></label>{rows.length > 0 || rejected > 0 || previewIssues.length > 0 ? <div className="overflow-hidden rounded-xl border border-[#e5eef1]"><div className="flex flex-wrap items-center gap-3 border-b border-[#e5eef1] bg-[#fbfdff] px-4 py-3 text-xs font-bold"><span className="flex items-center gap-1 text-[#0d806c]"><CheckCircle2 className="h-4 w-4" />{rows.length} صف جاهز</span>{rejected > 0 ? <span className="text-[#bd5147]">{rejected} صف مرفوض لغياب الكود أو الاسم</span> : null}</div>{previewIssues.length ? <div className="max-h-28 overflow-auto border-b border-amber-100 bg-amber-50 px-4 py-3 text-xs leading-6 text-amber-800">{previewIssues.map((issue, index) => <div key={`${issue}-${index}`}>{issue}</div>)}</div> : null}<div className="max-h-64 overflow-auto"><table className="w-full min-w-[700px] text-right text-xs"><thead className="sticky top-0 bg-white text-slate-400"><tr><th className="px-4 py-3">الكود</th><th className="px-4 py-3">اسم الصنف</th><th className="px-4 py-3">الرصيد الأولي</th><th className="px-4 py-3">حد الطلب</th><th className="px-4 py-3">التصنيف</th><th className="px-4 py-3">الوحدة</th><th className="px-4 py-3">سعر الوحدة</th></tr></thead><tbody className="divide-y divide-[#f0f4f6]">{rows.slice(0, 20).map((row, index) => <tr key={`${row.code}-${index}`}><td className="px-4 py-3 font-mono">{row.code}</td><td className="px-4 py-3 font-bold text-[#102a43]">{row.name}</td><td className="px-4 py-3">{formatQuantity(row.initialStock)}</td><td className="px-4 py-3">{formatQuantity(row.reorderLevel)}</td><td className="px-4 py-3">{row.category || "—"}</td><td className="px-4 py-3">{row.unit || "—"}</td><td className="px-4 py-3 font-bold text-[#0d4f62]">{formatQuantity(row.unitPrice)} ج.م</td></tr>)}</tbody></table></div>{rows.length > 20 ? <p className="border-t border-[#e5eef1] px-4 py-3 text-xs text-slate-400">تظهر أول 20 صفاً فقط في المعاينة، وسيتم استيراد جميع الصفوف الجاهزة.</p> : null}</div> : <div className="rounded-xl border border-[#edf2f5] bg-[#fbfdff] px-5 py-6 text-center text-sm text-slate-400">لم يتم اختيار ملف بعد.</div>}</div><DialogFooter><Button type="button" variant="outline" onClick={() => onOpenChange(false)} className="rounded-xl">إلغاء</Button><Button type="button" onClick={submit} disabled={!rows.length || !importProjectName || importMutation.isPending} className="rounded-xl bg-[#0d4f62] text-white hover:bg-[#0a4150]">{importMutation.isPending && <Loader2 className="ml-2 h-4 w-4 animate-spin" />}استيراد {rows.length ? `${rows.length} صف` : "البيانات"}</Button></DialogFooter></DialogContent></Dialog>;
}

function Field({ label, children, required }: { label: string; children: React.ReactNode; required?: boolean }) { return <div className="movement-field min-w-0 space-y-1.5"><Label className="movement-field-label block text-[13px] font-black leading-6 text-[#294b5a]">{label}{required ? <span className="mr-1 text-red-500" aria-hidden="true">*</span> : null}</Label>{children}</div>; }

function MobileItemCards({ items, showFinancialDetails, onEdit, onDelete, onCard, onHistory, onImage, deleting }: { items: any[]; showFinancialDetails: boolean; onEdit: (item: any) => void; onDelete: (item: any) => void; onCard: (item: any) => void; onHistory: (item: any) => void; onImage: (item: any) => void; deleting: boolean }) {
  return <div className="inventory-item-cards grid min-w-0 gap-3 overflow-hidden p-3 md:hidden">{items.map(item => { const low = Number(item.reorderLevel) > 0 ? Number(item.currentStock) <= Number(item.reorderLevel) : Number(item.currentStock) <= 0; return <article key={item.id} className="min-w-0 overflow-hidden rounded-2xl border border-[#e5eef1] bg-white/90 p-4 shadow-sm"><div className="flex min-w-0 items-start gap-3"><button type="button" onClick={() => onImage(item)} className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-visible rounded-xl bg-[#e8f1f2] text-[#0d4f62] ring-offset-2 transition hover:ring-2 hover:ring-[#0d7180] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0d7180]" aria-label={`عرض صورة ${item.name}`}>{item.imageUrl ? <ImageHoverPreview src={item.imageUrl} alt={`صورة ${item.name}`} /> : <Package className="h-5 w-5" />}</button><div className="min-w-0 flex-1 overflow-hidden"><div className="flex min-w-0 items-start justify-between gap-2"><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-1.5"><h3 className="break-words font-black text-[#102a43]">{item.name}</h3>{(item as any).condition === "used_return" ? <Badge className="rounded-full bg-[#fff4df] px-2 py-0.5 text-[10px] font-black text-[#a96816]">مستعمل / مرتجع قديم</Badge> : null}</div><p className="mt-1 text-[11px] text-slate-400">{item.category || "بدون تصنيف"}</p>{formatItemSpecLabel(item as any) ? <p className="mt-1 text-[11px] font-bold text-[#0d7180]">{formatItemSpecLabel(item as any)}</p> : null}</div><span className="max-w-[42%] shrink-0 break-all rounded-lg bg-[#f4f8f9] px-2 py-1 font-mono text-[11px] text-slate-500">{item.code}</span></div><div className={`mt-4 grid gap-2 text-xs ${showFinancialDetails ? "grid-cols-2" : "grid-cols-1"}`}><div className="rounded-xl bg-[#f7fbfc] p-2"><span className="block text-slate-400">الرصيد الحالي</span><strong className={`mt-1 block text-sm ${low ? "text-[#bd5147]" : "text-[#0d806c]"}`}>{formatQuantity(item.currentStock)} {item.unit || "وحدة"}</strong></div>{showFinancialDetails ? <div className="rounded-xl bg-[#f7fbfc] p-2"><span className="block text-slate-400">سعر الوحدة</span><strong className="mt-1 block text-sm text-[#0d4f62]">{formatQuantity((item as any).unitPrice)} ج.م</strong></div> : null}</div></div></div><div className="mt-3 flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-[#edf2f5] pt-3"><span className="min-w-0 flex-1 break-words text-[11px] leading-5 text-slate-400">الوارد {formatQuantity(item.incomingStock)} · المنصرف {formatQuantity(item.outgoingStock)}</span><div className="flex shrink-0 flex-wrap gap-1"><Button variant="ghost" size="icon" onClick={() => onCard(item)} className="h-9 w-9 shrink-0 rounded-lg text-slate-400 hover:bg-[#e8f1f2] hover:text-[#0d4f62]" aria-label={`فتح كارت ${item.name}`}><FileText className="h-4 w-4" /></Button><Button variant="ghost" size="icon" onClick={() => onHistory(item)} className="h-9 w-9 shrink-0 rounded-lg text-slate-400 hover:bg-[#e8f1f2] hover:text-[#0d4f62]" aria-label={`فتح حركات ${item.name}`}><Activity className="h-4 w-4" /></Button><Button variant="ghost" size="icon" onClick={() => onEdit(item)} className="h-9 w-9 shrink-0 rounded-lg text-slate-400 hover:bg-[#e8f1f2] hover:text-[#0d4f62]" aria-label={`تعديل ${item.name}`}><Edit3 className="h-4 w-4" /></Button><Button variant="ghost" size="icon" onClick={() => onDelete(item)} disabled={deleting} className="h-9 w-9 shrink-0 rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label={`حذف ${item.name}`}><Trash2 className="h-4 w-4" /></Button></div></div></article>; })}</div>;
}

export function ItemsPage() {
  const [location] = useLocation();
  const activeProjectState = useActiveProjectState();
  const activeProject = activeProjectState.resolved.project;
  const activeProjectId = activeProject?.id ?? null;
  const activeProjectName = activeProject ? projectLabel(activeProject) : "";
  const previousProjectIdRef = useRef<number | null | undefined>(undefined);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [inventorySearchScannerOpen, setInventorySearchScannerOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [conditionFilter, setConditionFilter] = useState<"all" | "used_return" | "new">("all");
  const [stockFilter, setStockFilter] = useState("all");
  const [sortBy, setSortBy] = useState("name");
  const [warehouseId, setWarehouseId] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const pageSize = 24;
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<any>();
  const [importOpen, setImportOpen] = useState(false);
  const [cardItemId, setCardItemId] = useState<number>();
  const [cardOpen, setCardOpen] = useState(false);
  const [imageItem, setImageItem] = useState<any>();
  const [imageOpen, setImageOpen] = useState(false);
  const [historyItemId, setHistoryItemId] = useState<number>();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [bulkZipOpen, setBulkZipOpen] = useState(false); const [bulkExportMode, setBulkExportMode] = useState<"zip" | "pdf">("zip");
  const [bulkZipProgress, setBulkZipProgress] = useState<{ phase: "idle" | "loading" | "building" | "zipping" | "done" | "error" | "cancelled"; done: number; total: number; current: string; errors: string[] }>({ phase: "idle", done: 0, total: 0, current: "", errors: [] });
  const bulkZipCancelRef = useRef(false);
  const [inventoryPdfPreviewUrl, setInventoryPdfPreviewUrl] = useState<string | null>(null);
  const [inventoryPdfBuilding, setInventoryPdfBuilding] = useState(false);
  const [inventoryPdfColumnsOpen, setInventoryPdfColumnsOpen] = useState(false);
  const [inventoryExportTarget, setInventoryExportTarget] = useState<"pdf" | "excel">("pdf");
  const [selectedInventoryPdfColumns, setSelectedInventoryPdfColumns] = useState<ExportColumnKey[]>([...inventoryExportColumns]);
  const [inventoryPdfPage, setInventoryPdfPage] = useState(1);
  const [inventoryPdfPageCount, setInventoryPdfPageCount] = useState(1);
  const [inventoryPdfZoom, setInventoryPdfZoom] = useState(1); const [qrStickersOpen, setQrStickersOpen] = useState(false);
  useEffect(() => {
    const itemId = Number(new URLSearchParams(location.split("?")[1] ?? "").get("card"));
    if (Number.isInteger(itemId) && itemId > 0) { setCardItemId(itemId); setCardOpen(true); }
    const globalSearch = new URLSearchParams(location.split("?")[1] ?? "").get("search")?.trim();
    if (globalSearch) { setSearchInput(globalSearch); setSearch(normalizeItemSearch(globalSearch)); }
  }, [location]);
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(normalizeItemSearch(searchInput)), ITEM_SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);
  useEffect(() => { setPage(1); }, [search, categoryFilter, conditionFilter, stockFilter, sortBy, warehouseId]);
  // When the active project changes, drop every filter and any open item view so
  // the user never sees stale rows or a stale item card from the previous project.
  useEffect(() => {
    const previous = previousProjectIdRef.current;
    previousProjectIdRef.current = activeProjectId;
    if (previous === undefined || previous === activeProjectId) return;
    setSearchInput("");
    setSearch("");
    setCategoryFilter("all");
    setWarehouseId(null);
    setConditionFilter("all");
    setStockFilter("all");
    setSortBy("name");
    setPage(1);
    setCardOpen(false);
    setCardItemId(undefined);
    setHistoryOpen(false);
    setHistoryItemId(undefined);
    setImageOpen(false);
    setImageItem(undefined);
    setEditing(undefined);
    setDialogOpen(false);
  }, [activeProjectId]);
  const filtersActive = Boolean(search.trim()) || categoryFilter !== "all" || conditionFilter !== "all" || stockFilter !== "all";
  const input = useMemo(() => ({ ...createItemSearchInput(search), warehouseId: warehouseId ?? undefined, category: categoryFilter === "all" ? undefined : categoryFilter, conditionFilter, stockFilter: stockFilter as "all" | "low" | "healthy", sortBy: sortBy as "name" | "code" | "stock", page, pageSize }), [search, warehouseId, categoryFilter, conditionFilter, stockFilter, sortBy, page]);
  const query = trpc.items.listPaged.useQuery(input, inventoryQueryOptions);
  const legacyQuery = trpc.items.list.useQuery(undefined, { ...inventoryQueryOptions, enabled: typeof navigator !== "undefined" && !navigator.onLine });
  const categoriesQuery = trpc.items.categories.useQuery(undefined, inventoryQueryOptions);
  const warehousesQuery = trpc.warehouses.list.useQuery(undefined, inventoryQueryOptions);
  const settings = trpc.settings.list.useQuery();
  const utils = trpc.useUtils();
  const legacyItems = legacyQuery.data ?? [];
  const categories = categoriesQuery.data ?? Array.from(new Set(legacyItems.map(item => item.category || "بدون تصنيف"))).sort((a, b) => a.localeCompare(b, "ar"));
  const visibleItems = query.data?.items ?? filterInventoryItems(legacyItems, search, categoryFilter, stockFilter as "all" | "low" | "healthy", sortBy as "name" | "code" | "stock");
  const visibleTotal = query.data?.total ?? visibleItems.length; const selectedWarehouseName = warehouseId ? warehousesQuery.data?.find(row => row.id === warehouseId)?.name : undefined;
  const visiblePageCount = query.data?.pageCount ?? 1;
  const usingOfflineFallback = !query.data && legacyItems.length > 0;
  useEffect(() => { const pageCount = query.data?.pageCount ?? 1; if (page > pageCount) setPage(pageCount); }, [page, query.data?.pageCount]);
  const remove = trpc.items.delete.useMutation();
  const clearImage = trpc.items.clearImage.useMutation();
  const permissions = trpc.permissions.mine.useQuery();
  const preferences = trpc.preferences.get.useQuery();
  const canCreateItems = canCreateInventoryItems(permissions.data);
  const updatePreferences = trpc.preferences.update.useMutation();
  const [inventoryFinancialPreferenceVisible, setInventoryFinancialPreferenceVisible] = useState(false);
  const canViewInventoryFinancialDetails = permissions.data?.allowedReports.includes("warehouse-financial-details") ?? false;
  const canExportItemCards = permissions.data?.allowedReports.includes("item-card") ?? false;
  const showInventoryFinancialDetails = canViewInventoryFinancialDetails && inventoryFinancialPreferenceVisible;
  useEffect(() => { const saved = preferences.data?.reportColumnOrder?.["inventory-financial-details-v1"] ?? []; setInventoryFinancialPreferenceVisible(canViewInventoryFinancialDetails && saved.includes("visible")); }, [canViewInventoryFinancialDetails, preferences.data?.reportColumnOrder]);
  useEffect(() => {
    if (canCreateItems && new URLSearchParams(location.split("?")[1] ?? "").get("create") === "1") { setEditing(undefined); setDialogOpen(true); }
    if (!canCreateItems && dialogOpen) setDialogOpen(false);
  }, [canCreateItems, dialogOpen, location]);
  useEffect(() => {
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("button"));
    const createButton = buttons.find(button => button.textContent?.trim() === "إضافة صنف");
    if (!createButton) return;
    createButton.hidden = !canCreateItems;
    return () => { createButton.hidden = false; };
  }, [canCreateItems]);
  async function toggleInventoryFinancialDetails() { const next = !inventoryFinancialPreferenceVisible; setInventoryFinancialPreferenceVisible(next); try { await updatePreferences.mutateAsync({ quickActions: preferences.data?.quickActions ?? ["/additions", "/disbursements", "/transfers"], hapticEnabled: preferences.data?.hapticEnabled ?? true, reportColumnOrder: { ...(preferences.data?.reportColumnOrder ?? {}), ["inventory-financial-details-v1"]: next ? ["visible"] : [] } }); } catch (error: any) { setInventoryFinancialPreferenceVisible(!next); toast.error(error?.message || "تعذر حفظ اختيار التفاصيل المالية"); } }

  async function deleteItem(item: any) {
    if (!window.confirm(`هل تريد حذف الصنف «${item.name}»؟ لا يمكن حذف صنف لديه حركات.`)) return;
    try { await remove.mutateAsync({ id: item.id }); await utils.items.listPaged.invalidate(); await utils.items.categories.invalidate(); toast.success("تم حذف الصنف"); } catch (error: any) { toast.error(error?.message || "تعذر حذف الصنف"); }
  }
  async function clearItemImage(item: any) {
    try { await clearImage.mutateAsync({ itemId: item.id }); await Promise.all([utils.items.listPaged.invalidate(), utils.items.list.invalidate(), utils.items.card.invalidate({ id: item.id }), utils.dashboard.summary.invalidate()]); setImageOpen(false); toast.success("تم حذف صورة الصنف فقط"); } catch (error: any) { toast.error(error?.message || "تعذر حذف صورة الصنف"); }
  }
  const bulkZipRunning = bulkZipProgress.phase === "loading" || bulkZipProgress.phase === "building" || bulkZipProgress.phase === "zipping";
  const bulkZipPercent = bulkZipProgress.phase === "zipping" ? 95 : bulkZipProgress.phase === "done" ? 100 : bulkZipProgress.total > 0 ? Math.round((bulkZipProgress.done / bulkZipProgress.total) * 90) : bulkZipProgress.phase === "loading" ? 5 : 0;
  async function exportWarehouseCardsZip(mode: "zip" | "pdf" = "zip") {
    if (!canExportItemCards) { toast.error("لا تملك صلاحية تصدير كارت الصنف"); return; }
    if (bulkZipRunning) return;
    const selectedWarehouse = warehouseId ? warehousesQuery.data?.find(row => row.id === warehouseId) : undefined;
    if (warehouseId && !selectedWarehouse) { toast.error("تعذر تحديد بيانات المخزن المختار"); return; }
    const warehousesToExport = selectedWarehouse ? [selectedWarehouse] : warehousesQuery.data ?? [];
    if (!warehousesToExport.length) { toast.info("لا توجد مخازن متاحة للتصدير"); return; }
    bulkZipCancelRef.current = false;
    setBulkExportMode(mode); setBulkZipOpen(true);
    setBulkZipProgress({ phase: "loading", done: 0, total: 0, current: "جاري تحميل قائمة الأصناف...", errors: [] });
    try {
      const filteredItems = await loadAllFilteredItems();
      const matchedIds: number[] = filteredItems.map(row => Number(row.id));
      if (bulkZipCancelRef.current) { setBulkZipProgress({ phase: "cancelled", done: 0, total: matchedIds.length, current: "", errors: [] }); return; }
      if (!matchedIds.length) {
        setBulkZipProgress({ phase: "done", done: 0, total: 0, current: "", errors: [] });
        toast.info("لا توجد أصناف مطابقة للفلاتر الحالية في هذا المخزن");
        return;
      }
      setBulkZipProgress({ phase: "loading", done: 0, total: matchedIds.length, current: "جاري تحميل بيانات الكروت...", errors: [] });
      const filteredWarehouseIds = new Set(filteredItems.map((row: any) => Number(row.warehouseId)).filter(id => Number.isFinite(id) && id > 0)); const targetWarehouses = !selectedWarehouse && filteredWarehouseIds.size ? warehousesToExport.filter(warehouse => filteredWarehouseIds.has(Number(warehouse.id))) : warehousesToExport; const warehouseFetchResults = await Promise.allSettled(targetWarehouses.map(warehouse => utils.items.warehouseCards.fetch({ warehouseId: warehouse.id }))); const warehouseFetchErrors: string[] = []; const allCards: ItemCardPdfData[] = []; warehouseFetchResults.forEach((result, index) => { if (result.status === "fulfilled") { allCards.push(...(result.value as unknown as ItemCardPdfData[])); } else { const wh = targetWarehouses[index]; warehouseFetchErrors.push(`${wh?.name ?? wh?.id}: ${result.reason?.message || "تعذر تحميل كروت المخزن"}`); } });
      if (bulkZipCancelRef.current) { setBulkZipProgress({ phase: "cancelled", done: 0, total: matchedIds.length, current: "", errors: [] }); return; }
      const cardByItemId = new Map<number, ItemCardPdfData>();
      for (const card of allCards) {
        if (card?.item) cardByItemId.set(Number(card.item.id), card);
      }
      const cardsToExport = matchedIds.map(id => cardByItemId.get(id)).filter((card): card is ItemCardPdfData => Boolean(card));
      if (!cardsToExport.length) {
        setBulkZipProgress({ phase: "error", done: 0, total: matchedIds.length, current: "", errors: ["تعذر تحميل بيانات الكروت للأصناف المطابقة"] });
        toast.error("تعذر تحميل بيانات الكروت للأصناف المطابقة");
        return;
      }
      const readColumn = (key: string, fallback: boolean) => typeof window === "undefined" ? fallback : readItemCardColumnPreference(window.localStorage.getItem(key), fallback);
      const movementFilter = typeof window === "undefined" ? "all" : readItemCardMovementFilter(window.localStorage.getItem(ITEM_CARD_MOVEMENT_FILTER_KEY));
      const includePermitColumn = readColumn(ITEM_CARD_PERMIT_COLUMN_KEY, false);
      const includeUnitPrice = canViewInventoryFinancialDetails && readColumn(ITEM_CARD_UNIT_PRICE_KEY, true);
      const includeTotalValue = canViewInventoryFinancialDetails && readColumn(ITEM_CARD_TOTAL_VALUE_KEY, true);
      const includeTotalsRow = readColumn(ITEM_CARD_TOTAL_ROW_KEY, true);
      const showBlankWritingRows = false;
      const logo = resolveCompanyLogoUrl(settings.data?.find(item => item.key === "company_logo_url")?.value);
      const filterCardMovements = (card: ItemCardPdfData): ItemCardPdfData => {
        if (movementFilter === "all") return card;
        const matches = (row: any, kind: "إضافة" | "صرف" | "مرتجع" | "تحويل") => kind === movementFilter && (kind !== "تحويل" || String(row.transferType ?? "").includes("تحويل"));
        return {
          ...card,
          additions: movementFilter === "إضافة" ? card.additions : [],
          disbursements: movementFilter === "صرف" ? card.disbursements : [],
          returns: card.returns.filter((row: any) => matches(row, String(row.transferType ?? "").includes("تحويل") ? "تحويل" : "مرتجع")),
        };
      };
      const maskFinancials = (card: ItemCardPdfData): ItemCardPdfData => ({
        ...card,
        item: { ...card.item, unitPrice: 0 },
        additions: card.additions.map(row => ({ ...row, unitPrice: 0 })),
        disbursements: card.disbursements.map(row => ({ ...row, unitPrice: 0 })),
        returns: card.returns.map(row => ({ ...row, unitPrice: 0 })),
      });
      if (mode === "pdf") { const preparedCards = cardsToExport.map(card => { let exportCard = filterCardMovements(card); if (!canViewInventoryFinancialDetails) exportCard = maskFinancials(exportCard); return exportCard; }); setBulkZipProgress({ phase: "building", done: 0, total: preparedCards.length, current: "", errors: [...warehouseFetchErrors] }); const result = await buildCombinedItemCardsPdfBlob(preparedCards, { title: `كروت أصناف ${selectedWarehouse?.name ?? "كل المخازن"}`, logo, movementFilter: "all", includePermitColumn, includeUnitPrice, includeTotalValue, includeTotalsRow, showBlankWritingRows }, { onProgress: p => setBulkZipProgress({ phase: "building", done: p.done, total: p.total, current: p.current, errors: [...warehouseFetchErrors, ...p.errors] }), shouldCancel: () => bulkZipCancelRef.current }); if (result.cancelled) { setBulkZipProgress({ phase: "cancelled", done: result.exportedCount, total: preparedCards.length, current: "", errors: [...warehouseFetchErrors, ...result.errors] }); return; } if (!result.blob || !result.exportedCount) { const allErrors = [...warehouseFetchErrors, ...result.errors]; setBulkZipProgress({ phase: "error", done: 0, total: preparedCards.length, current: "", errors: allErrors.length ? allErrors : ["تعذر إنشاء أي كارت صنف"] }); toast.error("تعذر تصدير أي كارت صنف"); return; } setBulkZipProgress({ phase: "zipping", done: preparedCards.length, total: preparedCards.length, current: "جاري تجهيز ملف PDF للتنزيل...", errors: [...warehouseFetchErrors, ...result.errors] }); downloadBlobFile(result.blob, buildWarehouseCardsPdfFileName(selectedWarehouse?.name ?? "كل المخازن")); setBulkZipProgress({ phase: "done", done: result.exportedCount, total: preparedCards.length, current: "", errors: [...warehouseFetchErrors, ...result.errors] }); toast.success(`تم تصدير ${result.exportedCount} كارت صنف في ملف PDF واحد`); return; } const zip = new JSZip();
      const usedNames = new Set<string>();
      const errors: string[] = [...warehouseFetchErrors]; let exportedCount = 0;
      let done = 0;
      setBulkZipProgress({ phase: "building", done: 0, total: cardsToExport.length, current: "", errors: [] });
      for (const card of cardsToExport) {
        if (bulkZipCancelRef.current) { setBulkZipProgress({ phase: "cancelled", done, total: cardsToExport.length, current: "", errors: [...errors] }); return; }
        const label = `${card.item.code ?? ""} - ${card.item.name ?? ""}`.trim();
        setBulkZipProgress({ phase: "building", done, total: cardsToExport.length, current: label, errors: [...errors] });
        try {
          let exportCard = filterCardMovements(card);
          if (!canViewInventoryFinancialDetails) exportCard = maskFinancials(exportCard);
          const blob = await buildItemCardPdfBlob(exportCard, { logo, movementFilter: "all", includePermitColumn, includeUnitPrice, includeTotalValue, includeTotalsRow, showBlankWritingRows });
          zip.file(buildItemCardExportFileName(card, usedNames), await blob.arrayBuffer()); exportedCount += 1;
        } catch (error: any) {
          errors.push(`${label}: ${error?.message || "تعذر تجهيز الكارت"}`);
        }
        done += 1;
        if (done % 2 === 0 || done === cardsToExport.length) setBulkZipProgress({ phase: "building", done, total: cardsToExport.length, current: label, errors: [...errors] });
        await new Promise(resolve => window.setTimeout(resolve, 0));
      }
      if (!exportedCount) {
        setBulkZipProgress({ phase: "error", done, total: cardsToExport.length, current: "", errors: errors.length ? errors : ["تعذر تجهيز أي كارت صنف"] });
        toast.error("تعذر تجهيز أي كارت صنف");
        return;
      }
      if (bulkZipCancelRef.current) { setBulkZipProgress({ phase: "cancelled", done, total: cardsToExport.length, current: "", errors: [...errors] }); return; }
      setBulkZipProgress({ phase: "zipping", done, total: cardsToExport.length, current: "جاري تجهيز الملف المضغوط...", errors: [...errors] });
      const zipBlob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
      if (bulkZipCancelRef.current) { setBulkZipProgress({ phase: "cancelled", done, total: cardsToExport.length, current: "", errors: [...errors] }); return; }
      downloadBlobFile(zipBlob, buildWarehouseCardsZipFileName(selectedWarehouse?.name ?? "كل المخازن"));
      setBulkZipProgress({ phase: "done", done, total: cardsToExport.length, current: "", errors: [...errors] });
      toast.success(errors.length ? `تم تنزيل ${exportedCount} كارت، وتعذر تجهيز ${errors.length}` : `تم تنزيل ${exportedCount} كارت في ملف مضغوط`);
    } catch (error: any) {
      setBulkZipProgress({ phase: "error", done: 0, total: 0, current: "", errors: [error?.message || "تعذر تجهيز ملف الكروت"] });
      toast.error(error?.message || "تعذر تجهيز ملف كروت الأصناف");
    }
  }
  async function loadAllFilteredItems() {
    if (usingOfflineFallback) return visibleItems;
    const result: any[] = [];
    let nextPage = 1;
    let totalPages = Number.POSITIVE_INFINITY;
    while (nextPage <= totalPages) {
      const pageResult = await utils.items.listPaged.fetch({ ...input, page: nextPage, pageSize: 100 });
      const pageItems = pageResult.items ?? [];
      result.push(...pageItems);
      totalPages = pageResult.pageCount ?? (pageItems.length < 100 ? nextPage : nextPage + 1);
      if (!pageItems.length || nextPage >= totalPages) break;
      nextPage += 1;
    }
    return result;
  }
  function inventoryExportRows(items: any[]) {
    return items.map(buildInventoryExportRow);
  }
  async function exportInventoryExcel() {
    try {
      const items = await loadAllFilteredItems();
      if (!items.length) { toast.info("لا توجد أصناف مطابقة للفلاتر"); return; }
      const blob = await buildExcelFileBlob(inventoryExportRows(items), "inventory", { columns: selectedInventoryPdfColumns });
      const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = "smart-inventory-stock-filtered.xlsx"; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0); toast.success("تم تصدير تقرير الأصناف إلى Excel");
    } catch (error: any) { toast.error(error?.message || "تعذر تصدير تقرير الأصناف إلى Excel"); }
  }
  async function openInventoryPdfPreview() {
    if (inventoryPdfBuilding) return;
    setInventoryPdfBuilding(true);
    try {
      const items = await loadAllFilteredItems();
      if (!items.length) { toast.info("لا توجد أصناف مطابقة للفلاتر"); return; }
      const logo = resolveCompanyLogoUrl(settings.data?.find(item => item.key === "company_logo_url")?.value);
      const doc = await buildInventoryPdf(inventoryExportRows(items), { columns: selectedInventoryPdfColumns, logo, title: withReportProject("تقرير الأصناف والمخزون - Smart Inventory", activeProjectName), summary: [`عدد الأصناف المطابقة: ${items.length}`, searchInput.trim() ? `البحث: ${searchInput.trim()}` : "كل الأصناف"] });
      const nextUrl = URL.createObjectURL(doc.output("blob"));
      setInventoryPdfPreviewUrl(current => { if (current) URL.revokeObjectURL(current); return nextUrl; });
      setInventoryPdfPage(1); setInventoryPdfPageCount(1);
    } catch (error: any) { toast.error(error?.message || "تعذر تجهيز معاينة PDF للأصناف"); }
    finally { setInventoryPdfBuilding(false); }
  }
  function closeInventoryPdfPreview() { setInventoryPdfPage(1); setInventoryPdfPageCount(1); setInventoryPdfZoom(1); setInventoryPdfPreviewUrl(current => { if (current) URL.revokeObjectURL(current); return null; }); }
  function downloadInventoryPdfPreview() { if (!inventoryPdfPreviewUrl) return; const link = document.createElement("a"); link.href = inventoryPdfPreviewUrl; link.download = withReportProjectFile("smart-inventory-stock-filtered.pdf", activeProjectName); link.click(); }
  function printInventoryPdfPreview() { if (!inventoryPdfPreviewUrl) return; const popup = window.open(`${inventoryPdfPreviewUrl}#page=${inventoryPdfPage}`, "_blank", "noopener,noreferrer"); if (!popup) { toast.error("تعذر فتح نافذة الطباعة؛ اسمح بالنوافذ المنبثقة ثم حاول مرة أخرى"); return; } popup.focus(); window.setTimeout(() => popup.print(), 700); }
  function openInventoryPdfExternally() { if (!inventoryPdfPreviewUrl) return; const popup = window.open(inventoryPdfPreviewUrl, "_blank", "noopener,noreferrer"); if (!popup) toast.error("تعذر فتح المعاينة الخارجية؛ اسمح بالنوافذ المنبثقة ثم حاول مرة أخرى"); }
  function toggleInventoryPdfColumn(column: ExportColumnKey) { setSelectedInventoryPdfColumns(current => current.includes(column) ? current.filter(item => item !== column) : [...current, column]); }
  useEffect(() => () => { if (inventoryPdfPreviewUrl) URL.revokeObjectURL(inventoryPdfPreviewUrl); }, [inventoryPdfPreviewUrl]);

  return <DashboardLayout><BarcodeScanner open={inventorySearchScannerOpen} onOpenChange={setInventorySearchScannerOpen} title="مسح باركود للبحث عن صنف" description="وجّه الكاميرا إلى باركود مسجل ككود الصنف." onDetected={value => { const code = normalizeScannedBarcode(value); if (!code) return; setSearchInput(code); setSearch(code); setPage(1); toast.success("تمت قراءة الباركود؛ جارٍ البحث عن الصنف"); }} /><QrStickersDialog open={qrStickersOpen} onOpenChange={setQrStickersOpen} items={visibleItems.map(item => ({ id: Number(item.id), code: String(item.code ?? ""), name: String(item.name ?? ""), unit: item.unit ?? null, category: item.category ?? null, warehouseName: selectedWarehouseName ?? null }))} warehouseName={selectedWarehouseName} /><div className="mx-auto w-full min-w-0 max-w-[1500px] space-y-7"><PageHeader eyebrow="CATALOG / STOCK" title="الأصناف والمخزون" description="دليل مركزي لكل الأصناف في جميع المخازن مع الرصيد الحالي والوارد والمنصرف وحد الطلب." action={<div className="grid w-full min-w-0 max-w-full grid-cols-1 gap-2 sm:grid-cols-2 lg:flex lg:w-auto lg:flex-wrap lg:items-center">{canExportItemCards ? <Button type="button" variant="outline" onClick={() => void exportWarehouseCardsZip()} disabled={bulkZipRunning} title="تنزيل كروت الأصناف المطابقة للفلاتر في ملف ZIP" className="modern-button h-10 w-full justify-center rounded-xl border-[#b9d4d9] bg-white/90 px-3 text-sm font-bold whitespace-nowrap text-[#0d4f62] hover:bg-[#eef7f7] dark:border-slate-600/80 dark:bg-slate-800/90 dark:text-slate-100 dark:hover:bg-slate-700/90 lg:w-auto"><FileText className="ml-2 h-4 w-4" />تنزيل كروت الأصناف (ZIP)</Button> : null}{canExportItemCards ? <Button type="button" variant="outline" onClick={() => void exportWarehouseCardsZip("pdf")} disabled={bulkZipRunning} title="تصدير كل كروت الأصناف المطابقة للفلاتر في ملف PDF واحد (صفحة لكل صنف)" className="modern-button h-10 w-full justify-center rounded-xl border-[#b9d4d9] bg-white/90 px-3 text-sm font-bold whitespace-nowrap text-[#0d4f62] hover:bg-[#eef7f7] dark:border-slate-600/80 dark:bg-slate-800/90 dark:text-slate-100 dark:hover:bg-slate-700/90 lg:w-auto"><FileText className="ml-2 h-4 w-4" />تصدير الكروت (PDF واحد)</Button> : null}{canViewInventoryFinancialDetails ? <Button type="button" variant="outline" onClick={() => void toggleInventoryFinancialDetails()} disabled={updatePreferences.isPending || permissions.isLoading || preferences.isLoading} aria-pressed={showInventoryFinancialDetails} className="movement-financial-toggle h-10 w-full justify-center rounded-xl px-3 text-sm font-bold whitespace-nowrap lg:w-auto"><Eye className="ml-2 h-4 w-4" />{showInventoryFinancialDetails ? "إخفاء التفاصيل المالية" : "إظهار التفاصيل المالية"}</Button> : null}<Button type="button" variant="outline" onClick={() => { setInventoryExportTarget("pdf"); setInventoryPdfColumnsOpen(true); }} disabled={!visibleItems.length || inventoryPdfBuilding} className="modern-button h-10 w-full justify-center rounded-xl border-[#b9d4d9] bg-white/90 px-3 text-sm font-bold whitespace-nowrap text-[#0d4f62] hover:bg-[#eef7f7] dark:border-slate-600/80 dark:bg-slate-800/90 dark:text-slate-100 dark:hover:bg-slate-700/90 lg:w-auto"><Printer className="ml-2 h-4 w-4" />تقرير PDF</Button><Button type="button" variant="outline" onClick={() => { setInventoryExportTarget("excel"); setInventoryPdfColumnsOpen(true); }} disabled={!visibleItems.length || inventoryPdfBuilding} className="modern-button h-10 w-full justify-center rounded-xl border-[#b9d4d9] bg-white/90 px-3 text-sm font-bold whitespace-nowrap text-[#0d806c] hover:bg-[#eef8f7] dark:border-emerald-700/60 dark:bg-slate-800/90 dark:text-emerald-300 dark:hover:bg-emerald-950/60 lg:w-auto"><FileSpreadsheet className="ml-2 h-4 w-4" />تقرير Excel</Button><Button type="button" variant="outline" onClick={() => setQrStickersOpen(true)} disabled={!visibleItems.length} title="طباعة ملصقات QR / باركود على ورق A4 عادي" className="modern-button h-10 w-full justify-center rounded-xl border-[#b9d4d9] bg-white/90 px-3 text-sm font-bold whitespace-nowrap text-[#0d4f62] hover:bg-[#eef7f7] dark:border-slate-600/80 dark:bg-slate-800/90 dark:text-slate-100 dark:hover:bg-slate-700/90 lg:w-auto"><QrCode className="ml-2 h-4 w-4" />ملصقات QR</Button><Button variant="outline" onClick={() => setImportOpen(true)} className="modern-button h-10 w-full justify-center rounded-xl border-[#b9d4d9] bg-white/90 px-3 text-sm font-bold whitespace-nowrap text-[#0d4f62] hover:bg-[#eef7f7] dark:border-slate-600/80 dark:bg-slate-800/90 dark:text-slate-100 dark:hover:bg-slate-700/90 lg:w-auto"><Upload className="ml-2 h-4 w-4" />استيراد Excel / XLSB / CSV</Button><Button onClick={() => { setEditing(undefined); setDialogOpen(true); }} className="modern-button inventory-create-item-button h-10 w-full justify-center gap-2 rounded-xl bg-[#0d4f62] px-4 text-sm font-bold whitespace-nowrap text-white shadow-lg shadow-[#0d4f62]/15 hover:bg-[#0a4150] dark:bg-cyan-600 dark:text-white dark:shadow-cyan-900/30 dark:hover:bg-cyan-500 lg:w-auto"><span className="inventory-action-icon inventory-new-item-icon flex h-6 w-6 shrink-0 items-center justify-center rounded-lg shadow-inner"><PackagePlus className="h-4 w-4" strokeWidth={2.4} /></span>إضافة صنف</Button></div>} /><Card className="modern-card min-w-0 overflow-hidden border-0 bg-white/85 shadow-[0_10px_30px_rgba(18,44,84,0.055)] backdrop-blur-sm"><CardContent className="min-w-0 p-0" aria-busy={query.isFetching}><div className="flex min-w-0 flex-col gap-3 border-b border-[#edf2f5] p-4 sm:p-5 md:flex-row md:items-center md:justify-between"><div className="relative flex w-full min-w-0 max-w-md items-center gap-2"><div className="relative min-w-0 flex-1"><Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><Input value={searchInput} onChange={event => setSearchInput(event.target.value)} placeholder="بحث بالباركود أو الكود أو اسم الصنف..." aria-label="بحث سريع بالباركود أو الكود أو اسم الصنف" className="h-11 rounded-xl border-[#dce7ee] pr-10 pl-10" />{searchInput ? <button type="button" onClick={() => setSearchInput("")} aria-label="مسح البحث" className="absolute left-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 transition-colors hover:bg-[#e8f1f2] hover:text-[#0d4f62]"><X className="h-4 w-4" /></button> : null}</div><Button type="button" variant="outline" size="icon" onClick={() => setInventorySearchScannerOpen(true)} className="h-11 w-11 shrink-0 rounded-xl border-[#dce7ee] text-[#0d4f62]" aria-label="مسح باركود للبحث عن صنف" title="مسح باركود"><ScanLine className="h-4 w-4" /></Button><VoiceInputButton onText={text => setSearchInput(normalizeVoiceSearchText(text))} label="البحث الصوتي بالكود أو اسم الصنف" /></div><div className="grid min-w-0 grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-center"><select aria-label="تصفية حسب المخزن" value={warehouseId ?? ""} onChange={event => setWarehouseId(event.target.value ? Number(event.target.value) : null)} className="h-10 w-full rounded-xl border border-[#dce7ee] bg-white px-3 text-xs font-bold text-slate-600 outline-none sm:w-auto"><option value="">كل المخازن</option>{(warehousesQuery.data ?? []).map(warehouse => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}</select><select aria-label="تصفية حسب التصنيف" value={categoryFilter} onChange={event => setCategoryFilter(event.target.value)} className="h-10 w-full rounded-xl border border-[#dce7ee] bg-white px-3 text-xs font-bold text-slate-600 outline-none sm:w-auto"><option value="all">كل التصنيفات</option>{categories.map(category => <option key={category} value={category}>{category}</option>)}</select><select aria-label="تصفية حسب حالة الصنف" value={conditionFilter} onChange={event => setConditionFilter(event.target.value as "all" | "used_return" | "new")} className="h-10 w-full rounded-xl border border-[#dce7ee] bg-white px-3 text-xs font-bold text-slate-600 outline-none sm:w-auto"><option value="all">كل أنواع الأصناف</option><option value="used_return">مرتجعات لوتس القديمة / مستعمل</option><option value="new">الأصناف الجديدة فقط</option></select><select value={stockFilter} onChange={event => setStockFilter(event.target.value)} className="h-10 w-full rounded-xl border border-[#dce7ee] bg-white px-3 text-xs font-bold text-slate-600 outline-none sm:w-auto"><option value="all">كل الحالات</option><option value="low">منخفض المخزون</option><option value="healthy">مخزون مستقر</option></select><select value={sortBy} onChange={event => setSortBy(event.target.value)} className="h-10 w-full rounded-xl border border-[#dce7ee] bg-white px-3 text-xs font-bold text-slate-600 outline-none sm:w-auto"><option value="name">ترتيب حسب الاسم</option><option value="code">ترتيب حسب الكود</option><option value="stock">ترتيب حسب الرصيد</option></select><span className="flex items-center gap-2 text-xs font-bold text-slate-400"><Filter className="h-4 w-4" />{visibleTotal} صنف</span></div></div><div className="relative min-h-[160px]"><div aria-live="polite" aria-label="جاري تحديث نتائج الأصناف" className={`pointer-events-none absolute left-3 top-3 z-10 flex items-center gap-2 rounded-full border border-[#dce7ee] bg-white/90 px-3 py-1.5 text-[11px] font-bold text-[#0d4f62] shadow-sm transition-opacity duration-200 ${query.isFetching && query.data ? "opacity-100" : "opacity-0"}`}><Loader2 className="h-3.5 w-3.5 animate-spin" />جارٍ تحديث النتائج</div>{query.isLoading && !query.data && !legacyItems.length ? <LoadingRows columns={7} /> : query.error && !query.data && !legacyItems.length ? <EmptyTable title="تعذر تحميل الأصناف" description="راجع اتصال قاعدة البيانات أو حاول تحديث الصفحة." /> : !visibleItems.length ? <EmptyTable title={query.error && !usingOfflineFallback ? "لا توجد نسخة محلية محفوظة" : activeProject && !filtersActive ? "لا توجد أصناف في هذا المشروع" : "لا توجد أصناف بعد"} description={query.error && !usingOfflineFallback ? "اتصل بالإنترنت مرة واحدة لتحميل البيانات وحفظها محلياً." : activeProject && !filtersActive ? `لم يُضَف أي صنف إلى مشروع «${projectLabel(activeProject)}» بعد. أضف أول صنف أو بدّل المشروع من الأعلى.` : filtersActive ? "لا توجد نتائج مطابقة للفلاتر الحالية. جرّب مسح البحث أو تغيير التصنيف." : "ابدأ بإضافة أول صنف إلى دليل المخزون."} /> : <><MobileItemCards items={visibleItems} showFinancialDetails={showInventoryFinancialDetails} onEdit={item => { setEditing(item); setDialogOpen(true); }} onCard={item => { setCardItemId(item.id); setCardOpen(true); }} onHistory={item => { setHistoryItemId(item.id); setHistoryOpen(true); }} onImage={item => { setImageItem(item); setImageOpen(true); }} onDelete={deleteItem} deleting={remove.isPending} /><div className="hidden overflow-x-auto md:block"><table className="inventory-items-table w-full min-w-[850px] text-right"><thead><tr className="bg-[#fbfdff] text-[11px] font-black text-slate-400"><th className="px-6 py-4">الصنف</th><th className="px-4 py-4">الكود</th>{showInventoryFinancialDetails ? <th className="px-4 py-4">السعر</th> : null}<th className="px-4 py-4">الرصيد الحالي</th><th className="px-4 py-4">الوارد</th><th className="px-4 py-4">المنصرف</th><th className="px-4 py-4">حد الطلب</th><th className="px-6 py-4">إجراء</th></tr></thead><tbody className="divide-y divide-[#f0f4f6]">{visibleItems.map(item => { const low = Number(item.reorderLevel) > 0 ? Number(item.currentStock) <= Number(item.reorderLevel) : Number(item.currentStock) <= 0; return <tr key={item.id} onClick={() => { setCardItemId(item.id); setCardOpen(true); }} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setCardItemId(item.id); setCardOpen(true); } }} tabIndex={0} role="button" aria-label={`عرض تفاصيل ${item.name}`} className="cursor-pointer transition-colors hover:bg-[#eef8f7] focus:bg-[#eef8f7] focus:outline-none"><td className="px-6 py-4"><div className="flex items-center gap-3"><div className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-visible rounded-xl bg-[#e8f1f2] text-[#0d4f62]">{item.imageUrl ? <button type="button" onClick={event => { event.stopPropagation(); setImageItem(item); setImageOpen(true); }} className="flex h-full w-full items-center justify-center rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0d7180]" aria-label={`عرض صورة ${item.name}`}><ImageHoverPreview src={item.imageUrl} alt={`صورة ${item.name}`} /></button> : <Package className="h-4 w-4" />}</div><div><div className="flex flex-wrap items-center gap-1.5"><p className="font-bold text-[#102a43]">{item.name}</p>{(item as any).condition === "used_return" ? <Badge className="rounded-full bg-[#fff4df] px-2 py-0.5 text-[10px] font-black text-[#a96816]">مستعمل / مرتجع قديم</Badge> : null}</div><p className="mt-1 text-[11px] text-slate-400">{item.category || "بدون تصنيف"}</p>{formatItemSpecLabel(item as any) ? <p className="mt-1 text-[11px] font-bold text-[#0d7180]">{formatItemSpecLabel(item as any)}</p> : null}</div></div></td><td className="px-4 py-4 font-mono text-xs text-slate-500">{item.code}</td>{showInventoryFinancialDetails ? <td className="px-4 py-4 text-sm font-bold text-[#0d4f62]">{formatQuantity((item as any).unitPrice)} <span className="text-[10px] font-normal text-slate-400">ج.م</span></td> : null}<td className={`px-4 py-4 text-sm font-black ${low ? "text-[#bd5147]" : "text-[#0d806c]"}`}>{formatQuantity(item.currentStock)} <span className="text-[10px] font-normal text-slate-400">{item.unit || "وحدة"}</span></td><td className="px-4 py-4 text-sm font-semibold text-slate-600">{formatQuantity(item.incomingStock)}</td><td className="px-4 py-4 text-sm font-semibold text-slate-600">{formatQuantity(item.outgoingStock)}</td><td className="px-4 py-4 text-sm text-slate-500">{formatQuantity(item.reorderLevel)}</td><td className="px-6 py-4"><div className="flex gap-1"><Button variant="ghost" size="icon" onClick={event => { event.stopPropagation(); setCardItemId(item.id); setCardOpen(true); }} className="h-9 w-9 rounded-lg text-slate-400 hover:bg-[#e8f1f2] hover:text-[#0d4f62]" aria-label={`فتح كارت ${item.name}`}><FileText className="h-4 w-4" /></Button><Button variant="ghost" size="icon" onClick={event => { event.stopPropagation(); setHistoryItemId(item.id); setHistoryOpen(true); }} className="h-9 w-9 rounded-lg text-slate-400 hover:bg-[#e8f1f2] hover:text-[#0d4f62]" aria-label={`فتح حركات ${item.name}`}><ArrowLeftRight className="h-4 w-4" /></Button><Button variant="ghost" size="icon" onClick={event => { event.stopPropagation(); setEditing(item); setDialogOpen(true); }} className="h-9 w-9 rounded-lg text-slate-400 hover:bg-[#e8f1f2] hover:text-[#0d4f62]"><Edit3 className="h-4 w-4" /></Button><Button variant="ghost" size="icon" onClick={event => { event.stopPropagation(); void deleteItem(item); }} disabled={remove.isPending} className="h-9 w-9 rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></Button></div></td></tr>; })}</tbody></table></div><div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#edf2f5] px-5 py-4"><Button type="button" variant="outline" onClick={() => setPage(current => Math.max(1, current - 1))} disabled={page <= 1 || query.isFetching || usingOfflineFallback} className="rounded-xl">السابق</Button><span className="text-xs font-bold text-slate-500">صفحة {page} من {visiblePageCount} · {visibleTotal} صنف{usingOfflineFallback ? " · محفوظ محلياً" : ""}</span><Button type="button" variant="outline" onClick={() => setPage(current => Math.min(visiblePageCount, current + 1))} disabled={page >= visiblePageCount || query.isFetching || usingOfflineFallback} className="rounded-xl">التالي</Button></div></>}</div></CardContent></Card><Dialog open={inventoryPdfColumnsOpen} onOpenChange={setInventoryPdfColumnsOpen}><DialogContent className="max-w-2xl rounded-2xl bg-white" dir="rtl"><DialogHeader><DialogTitle className="text-xl font-black text-[#102a43]">اختيار وترتيب أعمدة تقرير الأصناف {inventoryExportTarget === "excel" ? "Excel" : "PDF"}</DialogTitle><DialogDescription>اختر الأعمدة المطلوبة، واسحب البطاقات لترتيب ظهورها في التقرير.</DialogDescription></DialogHeader><div className="rounded-xl border border-dashed border-[#b9d4d9] bg-[#f8fcfc] p-3"><div className="flex flex-wrap gap-2">{selectedInventoryPdfColumns.map(column => <button key={`inventory-drag-${column}`} type="button" draggable onDragStart={event => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", column); }} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); const dragged = event.dataTransfer.getData("text/plain") as ExportColumnKey; if (!dragged || dragged === column) return; setSelectedInventoryPdfColumns(current => { const next = [...current]; const from = next.indexOf(dragged); const to = next.indexOf(column); if (from < 0 || to < 0) return current; next.splice(from, 1); next.splice(to, 0, dragged); return next; }); }} className="inline-flex cursor-grab items-center gap-1 rounded-lg border border-[#9fcbd0] bg-white px-2.5 py-1.5 text-xs font-bold text-[#0d4f62]"><GripVertical className="h-3.5 w-3.5" />{inventoryPdfColumnLabels[column]}</button>)}</div></div><div className="mt-3 grid gap-3 sm:grid-cols-2">{inventoryExportColumns.map(column => <label key={column} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 ${selectedInventoryPdfColumns.includes(column) ? "border-[#0d7180] bg-[#eef7f7]" : "border-[#dce7ee] bg-white"}`}><input type="checkbox" checked={selectedInventoryPdfColumns.includes(column)} onChange={() => toggleInventoryPdfColumn(column)} className="h-4 w-4 accent-[#0d7180]" /><span className="text-sm font-bold text-[#102a43]">{inventoryPdfColumnLabels[column]}</span></label>)}</div><DialogFooter><Button type="button" variant="outline" onClick={() => setSelectedInventoryPdfColumns([...inventoryExportColumns])} className="rounded-xl">إظهار الكل</Button><Button type="button" variant="outline" onClick={() => setInventoryPdfColumnsOpen(false)} className="rounded-xl">إلغاء</Button><Button type="button" onClick={() => { setInventoryPdfColumnsOpen(false); if (inventoryExportTarget === "excel") void exportInventoryExcel(); else void openInventoryPdfPreview(); }} disabled={!selectedInventoryPdfColumns.length} className="rounded-xl bg-[#0d4f62] text-white hover:bg-[#0a4150]">{inventoryExportTarget === "excel" ? "تصدير Excel" : "فتح المعاينة"}</Button></DialogFooter></DialogContent></Dialog><Dialog open={Boolean(inventoryPdfPreviewUrl) || inventoryPdfBuilding} onOpenChange={nextOpen => { if (!nextOpen && !inventoryPdfBuilding) closeInventoryPdfPreview(); }}><DialogContent showCloseButton={false} className="max-h-[94vh] w-[min(94vw,1200px)] max-w-[1200px] overflow-y-auto rounded-2xl bg-white p-4" dir="rtl" onPointerDownOutside={event => event.preventDefault()}><div className="flex items-center justify-between gap-3 border-b border-[#edf2f5] pb-3"><Button type="button" variant="outline" onClick={closeInventoryPdfPreview} disabled={inventoryPdfBuilding} className="rounded-xl border-[#b9d4d9] text-[#0d4f62]"><ArrowRight className="ml-2 h-4 w-4" />رجوع إلى الأصناف</Button><div className="text-right"><DialogTitle className="text-lg font-black text-[#102a43]">معاينة تقرير الأصناف PDF</DialogTitle><DialogDescription>تم إنشاء التقرير من كل النتائج المطابقة للفلاتر الحالية.</DialogDescription></div></div><div className="mt-3 min-h-[58vh] overflow-hidden rounded-xl border border-[#dce7ee] bg-slate-100 shadow-inner">{inventoryPdfBuilding ? <PdfLoadingPanel progress={65} etaSeconds={null} detail="يتم تجهيز الأصناف المفلترة وترتيب الأعمدة قبل العرض..." /> : inventoryPdfPreviewUrl ? <iframe src={inventoryPdfPreviewUrl} title="معاينة تقرير الأصناف PDF" className="h-[48vh] w-full bg-white md:h-[70vh]" /> : null}</div><DialogFooter className="pdf-action-toolbar flex flex-col items-stretch gap-2 pt-3 [&>button]:w-full"><Button type="button" variant="outline" onClick={closeInventoryPdfPreview} className="rounded-xl">إغلاق والعودة</Button><Button type="button" variant="outline" onClick={openInventoryPdfExternally} disabled={!inventoryPdfPreviewUrl} className="rounded-xl"><Eye className="ml-2 h-4 w-4" />معاينة خارجية</Button><Button type="button" variant="outline" onClick={() => { if (inventoryPdfPreviewUrl) void sharePdfFile(inventoryPdfPreviewUrl, "تقرير الأصناف والمخزون", withReportProjectFile("smart-inventory-stock-filtered.pdf", activeProjectName)); }} disabled={!inventoryPdfPreviewUrl} className="rounded-xl"><Share2 className="ml-2 h-4 w-4" />مشاركة PDF</Button><Button type="button" variant="outline" onClick={printInventoryPdfPreview} disabled={!inventoryPdfPreviewUrl} className="rounded-xl"><Printer className="ml-2 h-4 w-4" />طباعة</Button><Button type="button" onClick={downloadInventoryPdfPreview} disabled={!inventoryPdfPreviewUrl} className="rounded-xl bg-[#0d4f62] text-white hover:bg-[#0a4150]"><Download className="ml-2 h-4 w-4" />تنزيل PDF</Button></DialogFooter></DialogContent></Dialog><ItemsDialog open={dialogOpen} onOpenChange={setDialogOpen} editing={editing} onSaved={() => query.refetch()} /><ImportItemsDialog open={importOpen} onOpenChange={setImportOpen} onImported={() => { void query.refetch(); void utils.items.categories.invalidate(); void utils.dashboard.summary.invalidate(); }} /><ItemCardPreviewDialog itemId={cardItemId} open={cardOpen} onOpenChange={setCardOpen} /><ItemMovementHistoryDialog itemId={historyItemId} open={historyOpen} onOpenChange={setHistoryOpen} /><ItemImagePreviewDialog item={imageItem} open={imageOpen} onOpenChange={setImageOpen} onEdit={item => { setImageItem(item); setEditing(item); setDialogOpen(true); }} onClear={clearItemImage} /><Dialog open={bulkZipOpen} onOpenChange={nextOpen => { if (!nextOpen && bulkZipRunning) bulkZipCancelRef.current = true; setBulkZipOpen(nextOpen); }}><DialogContent className="max-w-md rounded-2xl bg-white" dir="rtl"><DialogHeader><DialogTitle className="text-lg font-black text-[#102a43]">{bulkExportMode === "pdf" ? "تصدير كروت أصناف المخزن (PDF واحد)" : "تنزيل كروت أصناف المخزن"}</DialogTitle><DialogDescription>{bulkExportMode === "pdf" ? "يتم تجميع كل كروت الأصناف المطابقة للفلاتر في ملف PDF واحد (صفحة لكل صنف)." : "يتم تجهيز كارت PDF مستقل لكل صنف ثم تجميعها في ملف مضغوط واحد."}</DialogDescription></DialogHeader><div className="space-y-3"><div className="flex items-center justify-between text-xs font-bold text-[#0d4f62]"><span>{bulkZipProgress.phase === "loading" ? "جاري تحميل بيانات الكروت..." : bulkZipProgress.phase === "zipping" ? (bulkExportMode === "pdf" ? "جاري تجهيز ملف PDF..." : "جاري تجهيز الملف المضغوط...") : bulkZipProgress.phase === "done" ? "اكتمل التنزيل" : bulkZipProgress.phase === "cancelled" ? "تم الإلغاء" : bulkZipProgress.phase === "error" ? "تعذر التجهيز" : `تم تجهيز ${bulkZipProgress.done} من ${bulkZipProgress.total}`}</span><span>{bulkZipPercent}%</span></div><Progress value={bulkZipPercent} className="h-2.5" />{bulkZipProgress.phase === "building" && bulkZipProgress.current ? <p className="truncate text-xs text-slate-500">الصنف الحالي: {bulkZipProgress.current}</p> : null}{bulkZipProgress.errors.length ? <div className="max-h-32 overflow-auto rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-6 text-amber-800"><p className="font-black">تعذر تجهيز {bulkZipProgress.errors.length} كارت:</p>{bulkZipProgress.errors.map((error, index) => <div key={`${error}-${index}`}>{error}</div>)}</div> : null}</div><DialogFooter>{bulkZipRunning ? <Button type="button" variant="outline" onClick={() => { bulkZipCancelRef.current = true; }} className="rounded-xl border-red-200 text-red-700">إلغاء</Button> : <Button type="button" onClick={() => setBulkZipOpen(false)} className="rounded-xl bg-[#0d4f62] text-white hover:bg-[#0a4150]">إغلاق</Button>}</DialogFooter></DialogContent></Dialog></div></DashboardLayout>;
}

type MovementKind = "additions" | "disbursements" | "transfers";
export type MovementRow = { id: number; date: string; eznNum: string; itemCode: string; itemName: string; quantity: string; [key: string]: any };
type MovementForm = { date: string; eznNum: string; itemCode: string; quantity: string; unitPrice: string; store: string; warehouseId: string; purpose: string; supplier: string; supplierId: string; category: string; intakeType: string; sourceLocation: string; itemCondition: string; destination: string; customerId: string; buildingId: string; fromCustomerId: string; toCustomerId: string; notes: string; disburseType: string; fromStore: string; toStore: string; transferType: string };
type MovementLine = { id: number; itemCode: string; quantity: string; unitPrice: string; warehouseId?: string; itemName?: string; buildingId?: string; purpose?: string; balance?: number; loading?: boolean };
const blankMovement = (): MovementForm => ({ date: today(), eznNum: "", itemCode: "", quantity: "", unitPrice: "", store: "", warehouseId: "", purpose: "", supplier: "", supplierId: "", category: "", intakeType: "purchase", sourceLocation: "", itemCondition: "", destination: "", customerId: "", buildingId: "", fromCustomerId: "", toCustomerId: "", notes: "", disburseType: "", fromStore: "", toStore: "", transferType: "transfer" });

function isMovementCancellationReversal(row: MovementRow) {
  return String(row.eznNum ?? "").includes("-REV-") || String(row.disburseType ?? "") === "إلغاء موثق" || String(row.notes ?? row.purpose ?? "").startsWith("إلغاء موثق للحركة ");
}

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isNetworkFailure(error: unknown) {
  if (!navigator.onLine) return true;
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return message.includes("network") || message.includes("fetch") || message.includes("failed to load") || message.includes("timeout");
}

function movementMeta(kind: MovementKind) {
  if (kind === "additions") return { eyebrow: "MOVEMENTS / INBOUND", title: "إضافات المخزون", description: "سجّل التوريدات والإضافات مع ربطها مباشرة بالرصيد الحالي لكل صنف.", button: "إضافة حركة", icon: ArrowDownToLine, accent: "#0d806c" };
  if (kind === "disbursements") return { eyebrow: "MOVEMENTS / OUTBOUND", title: "أذونات الصرف", description: "أنشئ أذونات صرف مع تحقق فوري يمنع تجاوز الرصيد المتاح.", button: "إذن صرف جديد", icon: ArrowUpFromLine, accent: "#bd5147" };
  return { eyebrow: "MOVEMENTS / TRANSFERS", title: "التحويلات والمرتجعات", description: "تتبّع حركة الأصناف بين المخازن وسجّل المرتجعات ضمن دورة المخزون.", button: "تحويل جديد", icon: ArrowLeftRight, accent: "#a35e1b" };
}

type ItemCodeSuggestion = { id: number; code: string; name: string; unit?: string | null; category?: string | null };

function ItemCodePicker({ value, onChange, onSelect, onBlur, placeholder = "اكتب اسم الصنف أو كوده", required = false }: { value: string; onChange: (value: string) => void; onSelect?: (item: ItemCodeSuggestion) => void; onBlur?: () => void; placeholder?: string; required?: boolean }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const listId = useId();
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(normalizeItemSearch(value)), ITEM_SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [value]);
  const searchInput = useMemo(() => createItemSearchInput(search), [search]);
  const suggestionsQuery = trpc.items.list.useQuery(searchInput, { enabled: open && Boolean(searchInput?.search), staleTime: 30_000, refetchOnWindowFocus: false });
  const suggestions = (suggestionsQuery.data ?? []) as ItemCodeSuggestion[];
  const visibleSuggestions = suggestions.slice(0, 12);
  useEffect(() => { setHighlightedIndex(0); }, [search, visibleSuggestions.length]);

  function choose(item: ItemCodeSuggestion) {
    onChange(item.code);
    onSelect?.(item);
    setOpen(false);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") { setOpen(false); return; }
    if (!open || !value.trim()) return;
    if (event.key === "ArrowDown" && visibleSuggestions.length) {
      event.preventDefault();
      setHighlightedIndex(index => (index + 1) % visibleSuggestions.length);
    } else if (event.key === "ArrowUp" && visibleSuggestions.length) {
      event.preventDefault();
      setHighlightedIndex(index => (index - 1 + visibleSuggestions.length) % visibleSuggestions.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const item = visibleSuggestions[highlightedIndex];
      if (item) choose(item);
    }
  }

  return <Popover open={open && Boolean(value.trim())} onOpenChange={setOpen}>
    <PopoverAnchor asChild>
      <Input value={value} onFocus={() => { if (value.trim()) setOpen(true); }} onChange={event => { onChange(event.target.value); setOpen(true); }} onKeyDown={handleKeyDown} onBlur={onBlur} placeholder={placeholder} required={required} autoComplete="off" role="combobox" aria-autocomplete="list" aria-expanded={open && Boolean(value.trim())} aria-controls={listId} />
    </PopoverAnchor>
    <PopoverContent align="start" side="bottom" sideOffset={4} onOpenAutoFocus={event => event.preventDefault()} className="z-[80] w-[min(500px,calc(100vw-2rem))] sm:min-w-[360px] max-w-[calc(100vw-2rem)] p-1 dark:border-slate-700 dark:bg-slate-950">
      {suggestionsQuery.isLoading ? <p role="status" className="px-3 py-4 text-center text-xs font-bold text-slate-500 dark:text-slate-300">جارٍ البحث عن الصنف...</p> : suggestionsQuery.error ? <p className="px-3 py-4 text-center text-xs font-bold text-amber-700 dark:text-amber-200">تعذر تحميل الاقتراحات؛ يمكنك إدخال الكود مباشرة.</p> : !visibleSuggestions.length ? <p className="px-3 py-4 text-center text-xs font-bold text-slate-500 dark:text-slate-300">لا توجد أصناف مطابقة للاسم أو الكود.</p> : <div id={listId} role="listbox" aria-label="الأصناف المطابقة" className="max-h-64 overflow-y-auto">
        {visibleSuggestions.map((item, index) => <button key={item.id} type="button" role="option" aria-selected={index === highlightedIndex} onMouseEnter={() => setHighlightedIndex(index)} onMouseDown={event => event.preventDefault()} onClick={() => choose(item)} className={`grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-3 py-2.5 text-right text-sm transition ${index === highlightedIndex ? "bg-[#e8f7f6] text-[#0d4f62] dark:bg-cyan-950/70 dark:text-cyan-100" : "text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800"}`}>
          <span title={item.name} className="min-w-0 whitespace-normal break-words text-right font-bold leading-5">{item.name}</span><span className="shrink-0 rounded-md bg-white/80 px-2 py-1 font-mono text-[11px] font-black text-slate-500 dark:bg-slate-800 dark:text-slate-200">{item.code}</span>
        </button>)}
        {suggestions.length > visibleSuggestions.length ? <p className="border-t border-slate-100 px-3 py-2 text-center text-[10px] text-slate-400 dark:border-slate-800">اكتب مزيدًا من الحروف لتضييق النتائج</p> : null}
      </div>}
    </PopoverContent>
  </Popover>;
}

function VisualItemSearchDialog({ open, onOpenChange, onSelect }: { open: boolean; onOpenChange: (open: boolean) => void; onSelect: (item: ItemCodeSuggestion) => void }) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [searchText, setSearchText] = useState("");
  const [extractedText, setExtractedText] = useState("");
  const [status, setStatus] = useState<"idle" | "reading" | "ready" | "error">("idle");
  const [statusMessage, setStatusMessage] = useState("");
  const searchInput = useMemo(() => createItemSearchInput(searchText), [searchText]);
  const matchesQuery = trpc.items.list.useQuery(searchInput, { enabled: open && searchText.trim().length > 1, staleTime: 30_000, refetchOnWindowFocus: false });
  const matches = (matchesQuery.data ?? []) as ItemCodeSuggestion[];
  useEffect(() => () => { if (imageUrl) URL.revokeObjectURL(imageUrl); }, [imageUrl]);
  useEffect(() => { if (!open) { setStatus("idle"); setStatusMessage(""); setExtractedText(""); setSearchText(""); setImageUrl(current => { if (current) URL.revokeObjectURL(current); return null; }); } }, [open]);
  async function readImage(file: File) {
    if (!file.type.startsWith("image/")) { toast.error("اختر صورة للصنف بصيغة JPG أو PNG أو WEBP"); return; }
    if (file.size > 8 * 1024 * 1024) { toast.error("حجم الصورة كبير. اختر صورة أقل من 8 ميجابايت"); return; }
    setImageUrl(current => { if (current) URL.revokeObjectURL(current); return URL.createObjectURL(file); });
    setStatus("reading"); setStatusMessage("جاري قراءة النص من الصورة داخل الهاتف..."); setExtractedText("");
    try {
      const { createWorker } = await import("tesseract.js");
      const worker = await createWorker("ara+eng");
      try {
        const result = await worker.recognize(file);
        const text = String(result.data.text ?? "").replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
        setExtractedText(text); setSearchText(text); setStatus(text ? "ready" : "error");
        setStatusMessage(text ? "تم استخراج النص. راجع النتائج ثم اختر الصنف الصحيح." : "لم يظهر اسم أو كود واضح في الصورة. حاول تصوير الملصق من قرب.");
      } finally { await worker.terminate(); }
    } catch (error: any) { setStatus("error"); setStatusMessage(error?.message || "تعذر قراءة الصورة. حاول بصورة أوضح."); }
  }
  const resultPanel = status === "reading" ? <div className="flex items-center gap-2 rounded-xl border border-[#b9d4d9] bg-[#f7fbfc] px-3 py-3 text-xs font-bold text-[#0d4f62]" role="status"><Loader2 className="h-4 w-4 animate-spin" />{statusMessage}</div> : status === "error" ? <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-xs font-bold leading-6 text-amber-800">{statusMessage}</p> : null;
  const matchesPanel = searchText.trim() && status !== "reading" ? <div className="space-y-2"><p className="text-sm font-black text-[#102a43]">نتائج الأصناف المطابقة</p>{matchesQuery.isFetching ? <p className="rounded-xl bg-[#f7fbfc] px-3 py-4 text-center text-xs font-bold text-slate-500">جاري البحث في دليل الأصناف...</p> : matches.length ? <div className="max-h-60 space-y-2 overflow-y-auto">{matches.slice(0, 12).map(item => <button key={item.id} type="button" onClick={() => { onSelect(item); onOpenChange(false); }} className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#dce7ee] bg-white px-3 py-3 text-right transition hover:border-[#0d7180] hover:bg-[#eef7f7]"><span className="min-w-0 truncate font-bold text-[#102a43]">{item.name}</span><span className="shrink-0 rounded-lg bg-[#e8f1f2] px-2 py-1 font-mono text-xs font-black text-[#0d4f62]">{item.code}</span></button>)}</div> : <p className="rounded-xl bg-amber-50 px-3 py-4 text-center text-xs font-bold text-amber-800">لا توجد مطابقة. صحّح النص أو اكتب جزءًا أوضح من اسم الصنف.</p>}</div> : null;
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-w-2xl rounded-2xl" dir="rtl"><DialogHeader><DialogTitle className="flex items-center gap-2 text-xl font-black text-[#102a43]"><Camera className="h-5 w-5 text-[#0d7180]" />البحث عن صنف بالصورة</DialogTitle><DialogDescription>صوّر الملصق أو الكود المكتوب على الصنف. تتم القراءة داخل المتصفح دون رفع الصورة لخدمة خارجية.</DialogDescription></DialogHeader><div className="space-y-4"><label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[#b9d4d9] bg-[#f7fbfc] p-5 text-center transition-colors hover:border-[#0d4f62] hover:bg-[#eef7f7]"><input type="file" accept="image/*" capture="environment" className="hidden" onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void readImage(file); }} /><Camera className="h-8 w-8 text-[#0d4f62]" /><span className="font-black text-[#102a43]">فتح الكاميرا أو اختيار صورة</span><span className="text-xs text-slate-500">وجّه الكاميرا إلى اسم الصنف أو الباركود المطبوع</span></label>{imageUrl ? <img src={imageUrl} alt="الصورة المستخدمة في البحث" className="max-h-44 w-full rounded-xl border border-[#dce7ee] object-contain bg-slate-50" /> : null}{resultPanel}{extractedText ? <label className="block text-xs font-bold text-slate-500">النص المستخرج — يمكنك تصحيحه قبل البحث<Input value={searchText} onChange={event => setSearchText(event.target.value)} className="mt-1 rounded-xl" /></label> : null}{matchesPanel}</div><DialogFooter><Button type="button" variant="outline" onClick={() => onOpenChange(false)} className="rounded-xl">إلغاء</Button></DialogFooter></DialogContent></Dialog>;
}

export function MovementDialog({ kind, open, onOpenChange, editing, onSaved, defaultDate, defaultTransferType }: { kind: MovementKind; open: boolean; onOpenChange: (open: boolean) => void; editing?: MovementRow; onSaved: () => void; defaultDate?: string; defaultTransferType?: string }) {
  const movementDialogProject = useActiveProjectState().resolved.project;
  const movementDialogProjectName = movementDialogProject ? projectLabel(movementDialogProject) : "";
  const [form, setForm] = useState<MovementForm>(blankMovement());
  const [newItemName, setNewItemName] = useState("");
  const [newItemUnit, setNewItemUnit] = useState("");
  const [newBuildingName, setNewBuildingName] = useState("");
  const [newBuildingCode, setNewBuildingCode] = useState("");
  const [newCustomerName, setNewCustomerName] = useState("");
  const [newSupplierName, setNewSupplierName] = useState("");
  const [newWarehouseName, setNewWarehouseName] = useState("");
  const [addingParty, setAddingParty] = useState<"building" | "customer" | null>(null);
  const [addingAdditionReference, setAddingAdditionReference] = useState<"supplier" | "warehouse" | null>(null);
  const [additionalLines, setAdditionalLines] = useState<MovementLine[]>([]);
  const [showValueFields, setShowValueFields] = useState(false);
  const nextLineIdRef = useRef(1);
  // يمنع النقرات المتتالية قبل أن يعيد React التصيير، ويحفظ الحركة المنشأة
  // مؤقتاً حتى لا تؤدي إعادة رفع الصورة إلى إنشاء حركة ثانية.
  const submitLockRef = useRef(false);
  const pendingMovementRef = useRef<{ kind: MovementKind; movement: MovementRow } | null>(null);
  const documentSelectionIdRef = useRef(0);
  const [documentFile, setDocumentFile] = useState<File | null>(null);
  const [preparedDocument, setPreparedDocument] = useState<Awaited<ReturnType<typeof compressImageFile>> | null>(null);
  const [documentPreview, setDocumentPreview] = useState<string | null>(null);
  const [clearDocumentRequested, setClearDocumentRequested] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewZoom, setPreviewZoom] = useState(1);
  const [previewOffset, setPreviewOffset] = useState({ x: 0, y: 0 });
  const [previewRotation, setPreviewRotation] = useState(0);
  const [previewFullscreen, setPreviewFullscreen] = useState(false);
  const [itemScannerOpen, setItemScannerOpen] = useState(false);
  const [visualItemSearchOpen, setVisualItemSearchOpen] = useState(false);
  const previewGestureRef = useRef({ startDistance: 0, startZoom: 1, startX: 0, startY: 0, startOffsetX: 0, startOffsetY: 0, active: false });
  const [uploadStage, setUploadStage] = useState<"idle" | "compressing" | "uploading" | "complete" | "error">("idle");
  const [documentSize, setDocumentSize] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const suppliers = trpc.suppliers.list.useQuery(undefined, { enabled: kind === "additions" });
  const additionCategories = trpc.items.categories.useQuery(undefined, { enabled: kind === "additions" && open, staleTime: 30_000 });
  const customers = trpc.customers.list.useQuery(undefined, { enabled: kind === "disbursements" || kind === "transfers" });
  const buildings = trpc.buildings.list.useQuery(undefined, { enabled: kind === "disbursements" });
  const warehouses = trpc.warehouses.listByUsage.useQuery(undefined, { enabled: (kind === "disbursements" || kind === "additions") && open });
  const utils = trpc.useUtils();
  const pendingAdditionBatchRef = useRef<{ fingerprint: string; clientRequestId: string } | null>(null);
  const createAddition = trpc.additions.create.useMutation(); const createAdditionBatch = trpc.additions.createBatch.useMutation(); const updateAddition = trpc.additions.update.useMutation(); const updateAdditionPermit = trpc.additions.updatePermit.useMutation();
  const createDisbursement = trpc.disbursements.create.useMutation(); const updateDisbursement = trpc.disbursements.update.useMutation();
  const createBuilding = trpc.buildings.create.useMutation();
  const createCustomer = trpc.customers.create.useMutation();
  const createSupplier = trpc.suppliers.create.useMutation();
  const createWarehouse = trpc.warehouses.create.useMutation();
  const createTransfer = trpc.transfers.create.useMutation(); const updateTransfer = trpc.transfers.update.useMutation();
  const uploadAdditionDocument = trpc.additions.uploadDocumentImage.useMutation();
  const uploadDisbursementDocument = trpc.disbursements.uploadDocumentImage.useMutation();
  const uploadTransferDocument = trpc.transfers.uploadDocumentImage.useMutation();
  const clearAdditionDocument = trpc.additions.clearDocumentImage.useMutation();
  const clearDisbursementDocument = trpc.disbursements.clearDocumentImage.useMutation();
  const clearTransferDocument = trpc.transfers.clearDocumentImage.useMutation();
  const itemCodeInput = useMemo(() => ({ code: form.itemCode.trim() }), [form.itemCode]);
  const itemQuery = trpc.items.getByCode.useQuery(itemCodeInput, { enabled: itemCodeInput.code.length > 0 });
  const additionWarehouseStockQuery = trpc.items.warehouseStocks.useQuery(
    { warehouseId: Number(form.warehouseId) },
    { enabled: open && (kind === "additions" || kind === "disbursements") && Boolean(form.warehouseId) && Boolean(itemQuery.data?.code), staleTime: 10_000 }
  );
  const movementItemsQuery = trpc.items.list.useQuery(undefined, { enabled: open, staleTime: 30_000, refetchOnWindowFocus: false });
  const additionPermitQuery = trpc.additions.byPermit.useQuery({ permitNumber: editing?.eznNum ?? "" }, { enabled: open && kind === "additions" && Boolean(editing?.eznNum), staleTime: 10_000 });
  const movementUnitSuggestions = useMemo(() => collectMeasurementUnits([...(movementItemsQuery.data ?? []), ...(itemQuery.data ? [itemQuery.data] : [])]), [itemQuery.data, movementItemsQuery.data]);
  const warehouseItemBalance = additionWarehouseStockQuery.data?.find(row => row.code === itemQuery.data?.code)?.currentStock;
  const primaryBalance = (kind === "additions" || kind === "disbursements") && form.warehouseId
    ? Number(warehouseItemBalance ?? 0)
    : Number(itemQuery.data?.currentStock ?? 0);
  const calculateLineAfter = (before: number, quantity: number) => kind === "additions" ? before + quantity : kind === "disbursements" ? before + (quantity < 0 ? Math.abs(quantity) : -Math.abs(quantity)) : before;
  const effectiveUnitPrice = form.unitPrice === "" ? Number(itemQuery.data?.unitPrice ?? 0) : Number(form.unitPrice);
  const calculatedTotal = Math.abs(Number(form.quantity || 0)) * effectiveUnitPrice;
  const busy = createAddition.isPending || createAdditionBatch.isPending || updateAddition.isPending || updateAdditionPermit.isPending || createDisbursement.isPending || updateDisbursement.isPending || createTransfer.isPending || updateTransfer.isPending || createBuilding.isPending || createCustomer.isPending || createSupplier.isPending || createWarehouse.isPending || uploadAdditionDocument.isPending || uploadDisbursementDocument.isPending || uploadTransferDocument.isPending || clearAdditionDocument.isPending || clearDisbursementDocument.isPending || clearTransferDocument.isPending || uploadStage === "compressing" || uploadStage === "uploading";

  useEffect(() => { setShowValueFields(false); submitLockRef.current = false; pendingMovementRef.current = null; pendingAdditionBatchRef.current = null; documentSelectionIdRef.current += 1; setPreparedDocument(null); setAddingParty(null); setAddingAdditionReference(null); setNewBuildingName(""); setNewBuildingCode(""); setNewCustomerName(""); setNewSupplierName(""); setNewWarehouseName(""); if (!editing) { const nextForm = blankMovement(); nextForm.date = defaultDate || nextForm.date; setForm(nextForm); setDocumentFile(null); setDocumentPreview(null); setClearDocumentRequested(false); setDocumentSize(0); setRemainingSeconds(0); setUploadStage("idle"); setPreviewOpen(false); setPreviewRotation(0); setPreviewFullscreen(false); return; } setForm({ ...blankMovement(), ...editing, date: toDateInputValue(editing.date), quantity: String(kind === "disbursements" ? Number(editing.quantity ?? 0) : Math.abs(Number(editing.quantity ?? 0))), unitPrice: String(editing.unitPrice ?? ""), store: editing.store ?? "", warehouseId: String(editing.warehouseId ?? ""), purpose: editing.purpose ?? "", supplier: editing.supplier ?? "", supplierId: String(editing.supplierId ?? ""), customerId: String(editing.customerId ?? ""), buildingId: String(editing.buildingId ?? ""), fromCustomerId: String(editing.fromCustomerId ?? ""), toCustomerId: String(editing.toCustomerId ?? ""), category: editing.category ?? "", intakeType: editing.intakeType ?? "purchase", sourceLocation: editing.sourceLocation ?? "", itemCondition: editing.itemCondition ?? "", destination: editing.destination ?? "", notes: editing.notes ?? "", disburseType: editing.disburseType ?? "", fromStore: editing.fromStore ?? "", toStore: editing.toStore ?? "", transferType: editing.transferType ?? "transfer" }); setDocumentFile(null); setDocumentPreview(editing.documentImageUrl ?? null); setClearDocumentRequested(false); setDocumentSize(0); setRemainingSeconds(0); setUploadStage("idle"); setPreviewOpen(false); setPreviewRotation(0); setPreviewFullscreen(false); }, [defaultDate, editing, kind, open]);
  useEffect(() => { if (!open || editing || kind !== "transfers" || !defaultTransferType) return; setForm(current => ({ ...current, transferType: defaultTransferType })); }, [defaultTransferType, editing, kind, open]);
  useEffect(() => { const item = itemQuery.data; if (!item) return; setForm(current => current.itemCode.trim() === item.code ? { ...current, unitPrice: current.unitPrice || String(item.unitPrice ?? ""), category: current.category || item.category || "" } : current); }, [itemQuery.data]);  useEffect(() => {
    if (!open || kind !== "additions" || !editing) return;
    const rows = (additionPermitQuery.data ?? []) as MovementRow[];
    setAdditionalLines(rows.filter(row => row.id !== editing.id).map(row => ({ id: nextLineIdRef.current++, itemCode: row.itemCode, quantity: String(Math.abs(Number(row.quantity ?? 0))), unitPrice: String(row.unitPrice ?? ""), warehouseId: String(row.warehouseId ?? ""), itemName: row.itemName, balance: undefined })));
  }, [additionPermitQuery.data, editing, kind, open]);

  useEffect(() => { if (uploadStage !== "compressing" && uploadStage !== "uploading") return; const timer = window.setInterval(() => setRemainingSeconds(current => Math.max(1, current - 1)), 1000); return () => window.clearInterval(timer); }, [uploadStage]);
  useEffect(() => {
    if (!previewOpen) return;
    const timer = window.setTimeout(() => {
      const image = document.querySelector<HTMLImageElement>('img[alt="صورة الإذن الورقي بالحجم الكامل"]');
      if (image) image.style.transform = `translate(${previewOffset.x}px, ${previewOffset.y}px) rotate(${previewRotation}deg) scale(${previewZoom})`;
      const stage = image?.parentElement as HTMLDivElement | null;
      if (stage) stage.dataset.documentPreviewStage = "true";
      const resetButton = document.querySelector<HTMLButtonElement>('button[aria-label="إعادة ضبط الصورة"]');
      if (resetButton) resetButton.disabled = previewZoom === 1 && previewOffset.x === 0 && previewOffset.y === 0 && previewRotation === 0;
      const toolbar = resetButton?.parentElement;
      if (!toolbar) return;
      toolbar.querySelector('[data-permit-image-rotation]')?.remove();
      const rotateButton = document.createElement("button");
      rotateButton.type = "button";
      rotateButton.dataset.permitImageRotation = "true";
      rotateButton.setAttribute("aria-label", "تدوير الصورة 90 درجة");
      rotateButton.title = "تدوير الصورة 90 درجة";
      rotateButton.className = "inline-flex h-9 w-9 items-center justify-center rounded-lg border border-input bg-background text-sm font-black text-[#0d4f62] hover:bg-accent";
      rotateButton.textContent = "↻";
      rotateButton.addEventListener("click", rotatePreviewImage);
      toolbar.insertBefore(rotateButton, resetButton);
      toolbar.querySelector('[data-permit-image-fullscreen]')?.remove();
      const fullscreenButton = document.createElement("button");
      fullscreenButton.type = "button";
      fullscreenButton.dataset.permitImageFullscreen = "true";
      fullscreenButton.setAttribute("aria-label", previewFullscreen ? "الخروج من ملء الشاشة" : "عرض الصورة في ملء الشاشة");
      fullscreenButton.title = previewFullscreen ? "الخروج من ملء الشاشة" : "عرض الصورة في ملء الشاشة";
      fullscreenButton.className = "inline-flex h-9 w-9 items-center justify-center rounded-lg border border-input bg-background text-sm font-black text-[#0d4f62] hover:bg-accent";
      fullscreenButton.textContent = previewFullscreen ? "⤢" : "⛶";
      fullscreenButton.addEventListener("click", togglePreviewFullscreen);
      toolbar.insertBefore(fullscreenButton, resetButton);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [previewFullscreen, previewOffset, previewOpen, previewRotation, previewZoom]);
  useEffect(() => {
    const syncFullscreen = () => setPreviewFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => document.removeEventListener("fullscreenchange", syncFullscreen);
  }, []);
  useEffect(() => {
    const image = document.querySelector<HTMLImageElement>('img[alt="صورة الإذن الورقي بالحجم الكامل"]');
    const stage = image?.parentElement as HTMLDivElement | null;
    if (!image || !stage) return;
    if (previewFullscreen) { stage.style.maxHeight = "100vh"; stage.style.height = "100vh"; stage.style.width = "100vw"; stage.style.backgroundColor = "#020617"; image.style.maxHeight = "94vh"; }
    else { stage.style.removeProperty("max-height"); stage.style.removeProperty("height"); stage.style.removeProperty("width"); stage.style.removeProperty("background-color"); image.style.removeProperty("max-height"); }
  }, [previewFullscreen, previewOpen]);
  const meta = movementMeta(kind);
  const set = (key: keyof MovementForm) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm(current => ({ ...current, [key]: event.target.value }));
  async function addParty(type: "building" | "customer") {
    try {
      if (type === "building") {
        const name = newBuildingName.trim();
        if (!name) throw new Error("اكتب اسم المبنى أو الجهة أولاً");
        const created = await createBuilding.mutateAsync({ name, code: newBuildingCode.trim() || name.slice(0, 32), type: "owned_building", budget: 0 });
        await utils.buildings.list.invalidate();
        setForm(current => ({ ...current, buildingId: String(created.id), destination: name }));
        setNewBuildingName(""); setNewBuildingCode(""); setAddingParty(null); toast.success("تمت إضافة المبنى أو الجهة واختيارهما");
      } else {
        const name = newCustomerName.trim();
        if (!name) throw new Error("اكتب اسم العميل أو الجهة أولاً");
        const created = await createCustomer.mutateAsync({ name });
        await utils.customers.list.invalidate();
        setForm(current => ({ ...current, customerId: String(created.id), destination: name }));
        setNewCustomerName(""); setAddingParty(null); toast.success("تمت إضافة العميل أو الجهة واختيارهما");
      }
    } catch (error: any) { toast.error(error?.message || "تعذرت الإضافة"); }
  }
  async function addAdditionReference(type: "supplier" | "warehouse") {
    try {
      if (type === "supplier") {
        const name = newSupplierName.trim();
        if (!name) throw new Error("اكتب اسم المورد أولاً");
        const created = await createSupplier.mutateAsync({ name });
        await utils.suppliers.list.invalidate();
        setForm(current => ({ ...current, supplierId: String(created.id), supplier: name }));
        setNewSupplierName(""); setAddingAdditionReference(null); toast.success("تمت إضافة المورد واختياره");
      } else {
        const name = newWarehouseName.trim();
        if (!name) throw new Error("اكتب اسم المخزن أولاً");
        const created = await createWarehouse.mutateAsync({ name });
        await utils.warehouses.listByUsage.invalidate();
        setForm(current => ({ ...current, warehouseId: String(created.id), store: name }));
        setNewWarehouseName(""); setAddingAdditionReference(null); toast.success("تمت إضافة المخزن واختياره");
      }
    } catch (error: any) { toast.error(error?.message || "تعذرت الإضافة"); }
  }
  async function chooseDocument(event: React.ChangeEvent<HTMLInputElement>) { const input = event.currentTarget; const file = input.files?.[0]; input.value = ""; if (!file) return; if ((!file.type.startsWith("image/") && !/\.(jpe?g|png|webp)$/i.test(file.name)) || file.size > 5 * 1024 * 1024) { toast.error("اختر صورة JPG أو PNG أو WEBP بحد أقصى 5 ميجابايت"); return; } const selectionId = ++documentSelectionIdRef.current; setDocumentFile(file); setPreparedDocument(null); setClearDocumentRequested(false); setDocumentSize(file.size); setRemainingSeconds(Math.max(2, Math.ceil(file.size / 250000))); const previewUrl = URL.createObjectURL(file); setDocumentPreview(previewUrl); setPreviewRotation(0); setUploadStage("compressing"); try { const compressed = await compressImageFile(file); if (selectionId !== documentSelectionIdRef.current) { URL.revokeObjectURL(previewUrl); return; } setPreparedDocument(compressed); setDocumentPreview(`data:${compressed.contentType};base64,${compressed.dataBase64}`); URL.revokeObjectURL(previewUrl); setUploadStage("idle"); } catch (error: any) { URL.revokeObjectURL(previewUrl); if (selectionId !== documentSelectionIdRef.current) return; setDocumentFile(null); setPreparedDocument(null); setDocumentPreview(null); setUploadStage("error"); toast.error(error?.message || "تعذرت قراءة الصورة من الهاتف. أعد اختيارها أو التقطها بالكاميرا."); } }
  function clearDocumentSelection() { documentSelectionIdRef.current += 1; setDocumentFile(null); setPreparedDocument(null); setDocumentPreview(null); setClearDocumentRequested(true); setDocumentSize(0); setRemainingSeconds(0); setUploadStage("idle"); setPreviewOpen(false); resetPreviewTransform(); }

  async function createOrQueue(kindToQueue: MovementKind, payload: Record<string, unknown>, mutate: (input: Record<string, unknown>) => Promise<unknown>) {
    const clientRequestId = createOfflineRequestId();
    const queuedPayload = { ...payload, clientRequestId };
    if (!navigator.onLine) {
      await enqueueOfflineMovement({ kind: kindToQueue, payload: queuedPayload, id: clientRequestId });
      return undefined;
    }
    try {
      return await mutate(queuedPayload);
    } catch (error) {
      if (!isNetworkFailure(error)) throw error;
      await enqueueOfflineMovement({ kind: kindToQueue, payload: queuedPayload, id: clientRequestId });
      return undefined;
    }
  }

  async function refreshAdditionalBalance(lineId: number, code: string) {
    const normalized = code.trim();
    if (!normalized) { setAdditionalLines(lines => lines.map(line => line.id === lineId ? { ...line, itemName: undefined, balance: undefined, loading: false } : line)); return; }
    setAdditionalLines(lines => lines.map(line => line.id === lineId ? { ...line, loading: true } : line));
    try {
      const item = await utils.items.getByCode.fetch({ code: normalized });
      const currentLine = additionalLines.find(line => line.id === lineId);
      const warehouseRows = currentLine?.warehouseId ? await utils.items.warehouseStocks.fetch({ warehouseId: Number(currentLine.warehouseId) }) : null;
      const warehouseItem = warehouseRows?.find(row => row.code === item?.code);
      setAdditionalLines(lines => lines.map(line => line.id === lineId ? { ...line, itemName: item?.name ? formatItemDisplayName(String(item.name), item) : undefined, balance: Number(warehouseItem?.currentStock ?? (line.warehouseId ? 0 : item?.currentStock ?? 0)), loading: false, unitPrice: line.unitPrice || String(item?.unitPrice ?? "") } : line));
    } catch {
      setAdditionalLines(lines => lines.map(line => line.id === lineId ? { ...line, balance: undefined, loading: false } : line));
    }
  }
  function addAdditionalLine() {
    setAdditionalLines(lines => [...lines, { id: nextLineIdRef.current++, itemCode: "", quantity: "", unitPrice: "", warehouseId: (kind === "additions" || kind === "disbursements") ? form.warehouseId : "", buildingId: "", purpose: "" }]);
  }
  function updateAdditionalLine(lineId: number, patch: Partial<MovementLine>) {
    setAdditionalLines(lines => lines.map(line => line.id === lineId ? { ...line, ...patch } : line));
  }
  function removeAdditionalLine(lineId: number) {
    setAdditionalLines(lines => lines.filter(line => line.id !== lineId));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    // لا تسمح بنقر مزدوج حتى لو لم تتحدث isPending بعد في الواجهة.
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    try {
      if (kind !== "additions" && !itemCodeInput.code) throw new Error("أدخل كود الصنف أولاً");
      if (!itemQuery.data && kind === "additions" && !newItemName.trim()) throw new Error("اكتب اسم الصنف الجديد ليتم توليد الكود تلقائياً");
      if (kind === "additions" && !form.itemCode.trim() && additionalLines.length) throw new Error("احفظ الصنف الجديد أولاً، ثم أضف البنود الإضافية في نفس الإذن");
      if (!itemQuery.data && kind !== "additions") throw new Error(navigator.onLine ? "كود الصنف غير مسجل في دليل الأصناف" : "لا يمكن التحقق من كود الصنف دون اتصال. افتح الدليل مرة واحدة بعد عودة الشبكة");
      if (kind === "disbursements" && !form.warehouseId) throw new Error("اختر المخزن المصدر أولاً");
      if (kind === "additions" && !form.warehouseId) throw new Error("اختر مخزن الاستلام أولاً");
      let savedMovement: MovementRow | undefined;
      let queued = false;
      if (editing && !navigator.onLine) throw new Error("تعديل حركة موجودة يحتاج إلى اتصال بالإنترنت");

      // إذا تم حفظ الحركة وفشل رفع الصورة، أعد رفع الصورة على نفس id بدلاً من إنشاء حركة جديدة.
      const pendingMovement = !editing && pendingMovementRef.current?.kind === kind ? pendingMovementRef.current.movement : undefined;
      const additionBatchLines = kind === "additions" && !editing && form.itemCode.trim() && additionalLines.length ? [
        { itemCode: form.itemCode.trim(), quantity: Number(form.quantity), unitPrice: form.unitPrice === "" ? undefined : Number(form.unitPrice), warehouseId: Number(form.warehouseId) },
        ...additionalLines.map(line => ({ itemCode: line.itemCode.trim(), quantity: Number(line.quantity), unitPrice: undefined, warehouseId: Number(line.warehouseId) })),
      ] : null;
      const additionBatchFingerprint = additionBatchLines ? JSON.stringify({
        date: form.date, eznNum: form.eznNum.trim(), warehouseId: form.warehouseId ? Number(form.warehouseId) : null, store: form.store || null, purpose: form.purpose || null,
        supplier: form.supplier || null, supplierId: form.supplierId ? Number(form.supplierId) : null, category: form.category || null,
        intakeType: form.intakeType, sourceLocation: form.sourceLocation || null, itemCondition: form.itemCondition || null, notes: form.notes || null,
        lines: additionBatchLines,
      }) : null;
      const pendingSameAdditionBatch = Boolean(additionBatchFingerprint && pendingAdditionBatchRef.current?.fingerprint === additionBatchFingerprint);
      if (pendingMovement) savedMovement = pendingMovement;
      else if (kind === "additions") {
        const payload = { date: form.date, eznNum: form.eznNum.trim(), warehouseId: form.warehouseId ? Number(form.warehouseId) : null, itemCode: itemQuery.data ? form.itemCode.trim() : "", itemName: itemQuery.data ? undefined : newItemName.trim(), unit: itemQuery.data ? undefined : normalizeMeasurementUnit(newItemUnit) || null, quantity: Number(form.quantity), unitPrice: form.unitPrice === "" ? undefined : Number(form.unitPrice), store: form.store || null, purpose: form.purpose || null, supplier: form.supplier || null, supplierId: form.supplierId ? Number(form.supplierId) : null, category: form.category || null, intakeType: form.intakeType as "purchase" | "used_asset", sourceLocation: form.sourceLocation || null, itemCondition: form.itemCondition || null, notes: form.notes || null };
        if (editing) {
          if (kind === "additions") {
            const permitLines = [{ itemCode: payload.itemCode, quantity: payload.quantity, unitPrice: payload.unitPrice }, ...additionalLines.map(line => ({ itemCode: line.itemCode.trim(), quantity: Number(line.quantity), unitPrice: line.unitPrice === "" ? undefined : Number(line.unitPrice) }))];
            if (permitLines.some(line => !line.itemCode || !Number.isFinite(line.quantity) || line.quantity <= 0 || (line.unitPrice !== undefined && (!Number.isFinite(line.unitPrice) || line.unitPrice < 0)))) throw new Error("راجع أكواد الأصناف والكميات والأسعار في جميع بنود الإذن");
            const updatedRows = await updateAdditionPermit.mutateAsync({ id: editing.id, date: payload.date, eznNum: payload.eznNum, store: payload.store, warehouseId: payload.warehouseId, purpose: payload.purpose, supplier: payload.supplier, supplierId: payload.supplierId, category: payload.category, intakeType: payload.intakeType, sourceLocation: payload.sourceLocation, itemCondition: payload.itemCondition, notes: payload.notes, lines: permitLines });
            savedMovement = (updatedRows as MovementRow[])[0] ?? editing;
          } else savedMovement = await updateAddition.mutateAsync({ id: editing.id, ...payload }) as MovementRow;
        }
        else if (additionBatchLines) {
          if (!navigator.onLine) throw new Error("إضافة عدة أصناف تحت رقم إذن واحد تحتاج اتصالًا بالإنترنت ليتم التحقق والحفظ كمعاملة واحدة.");
          if (additionBatchLines.some(line => !line.itemCode || !Number.isFinite(line.quantity) || line.quantity <= 0 || !Number.isInteger(line.warehouseId) || line.warehouseId <= 0 || (line.unitPrice !== undefined && (!Number.isFinite(line.unitPrice) || line.unitPrice < 0))))
            throw new Error("راجع أكواد الأصناف والكميات واختر مخزنًا لكل بند");
          for (const line of additionBatchLines.slice(1)) {
            const item = await utils.items.getByCode.fetch({ code: line.itemCode });
            if (!item) throw new Error(`كود الصنف ${line.itemCode} غير مسجل في دليل الأصناف`);
          }
          const fingerprint = additionBatchFingerprint!;
          const clientRequestId = pendingAdditionBatchRef.current?.fingerprint === fingerprint ? pendingAdditionBatchRef.current.clientRequestId : createOfflineRequestId();
          pendingAdditionBatchRef.current = { fingerprint, clientRequestId };
          const batchResult = await createAdditionBatch.mutateAsync({
            date: form.date, eznNum: form.eznNum.trim(), warehouseId: form.warehouseId ? Number(form.warehouseId) : null, store: form.store || null, purpose: form.purpose || null,
            supplier: form.supplier || null, supplierId: form.supplierId ? Number(form.supplierId) : null, category: form.category || null,
            intakeType: form.intakeType as "purchase" | "used_asset", sourceLocation: form.sourceLocation || null, itemCondition: form.itemCondition || null, notes: form.notes || null,
            clientRequestId, lines: additionBatchLines,
          });
          savedMovement = batchResult.items[0] as MovementRow | undefined;
          pendingAdditionBatchRef.current = null;
        } else {
          savedMovement = await createOrQueue("additions", payload, input => createAddition.mutateAsync(input as never)) as MovementRow | undefined;
          queued = !savedMovement;
        }
      }
      if (!pendingMovement && kind === "disbursements") {
        const payload = { date: form.date, eznNum: form.eznNum, itemCode: form.itemCode, quantity: Number(form.quantity), unitPrice: form.unitPrice === "" ? undefined : Number(form.unitPrice), destination: form.destination || null, customerId: form.customerId ? Number(form.customerId) : null, buildingId: form.buildingId ? Number(form.buildingId) : null, notes: form.notes || null, store: form.store || null, warehouseId: form.warehouseId ? Number(form.warehouseId) : null, disburseType: form.disburseType || null };
        if (editing) savedMovement = await updateDisbursement.mutateAsync({ id: editing.id, ...payload }) as MovementRow;
        else { savedMovement = await createOrQueue("disbursements", payload, input => createDisbursement.mutateAsync(input as never)) as MovementRow | undefined; queued = !savedMovement; }
      }
      if (!pendingMovement && kind === "transfers") {
        const payload = { date: form.date, eznNum: form.eznNum, itemCode: form.itemCode, quantity: Number(form.quantity), unitPrice: form.unitPrice === "" ? undefined : Number(form.unitPrice), fromStore: form.fromStore || null, toStore: form.toStore || null, fromCustomerId: form.fromCustomerId ? Number(form.fromCustomerId) : null, toCustomerId: form.toCustomerId ? Number(form.toCustomerId) : null, notes: form.notes || null, transferType: form.transferType || null };
        if (editing) savedMovement = await updateTransfer.mutateAsync({ id: editing.id, ...payload }) as MovementRow;
        else { savedMovement = await createOrQueue("transfers", payload, input => createTransfer.mutateAsync(input as never)) as MovementRow | undefined; queued = !savedMovement; }
      }
      if (!editing && kind !== "additions" && additionalLines.length) {
        for (const line of additionalLines) {
          const code = line.itemCode.trim();
          const quantity = Number(line.quantity);
          const warehouseId = Number(line.warehouseId);
          const requiresWarehouse = kind === "disbursements" || kind === "transfers";
          if (!code || !Number.isFinite(quantity) || quantity === 0 || (requiresWarehouse && (!Number.isInteger(warehouseId) || warehouseId <= 0))) throw new Error("راجع كود وكمية واختر مخزن كل صف إضافي أو مرتجع");
          const item = await utils.items.getByCode.fetch({ code });
          if (!item) throw new Error(`كود الصنف ${code} غير مسجل في دليل الأصناف`);
          if (kind === "disbursements") {
            const payload = { date: form.date, eznNum: form.eznNum, itemCode: code, quantity, unitPrice: line.unitPrice === "" ? undefined : Number(line.unitPrice), destination: line.purpose || form.destination || null, customerId: form.customerId ? Number(form.customerId) : null, buildingId: (line.buildingId || form.buildingId) ? Number(line.buildingId || form.buildingId) : null, notes: form.notes || null, store: form.store || null, warehouseId: line.warehouseId ? Number(line.warehouseId) : (form.warehouseId ? Number(form.warehouseId) : null), disburseType: line.purpose || form.disburseType || null };
            const queuedLine = await createOrQueue("disbursements", payload, input => createDisbursement.mutateAsync(input as never));
            queued = queued || !queuedLine;
          } else {
            const payload = { date: form.date, eznNum: form.eznNum, itemCode: code, quantity, unitPrice: line.unitPrice === "" ? undefined : Number(line.unitPrice), fromStore: form.fromStore || null, toStore: form.toStore || null, fromWarehouseId: line.warehouseId ? Number(line.warehouseId) : null, toWarehouseId: null, fromCustomerId: form.fromCustomerId ? Number(form.fromCustomerId) : null, toCustomerId: form.toCustomerId ? Number(form.toCustomerId) : null, notes: form.notes || null, transferType: line.purpose || form.transferType || null };
            const queuedLine = await createOrQueue("transfers", payload, input => createTransfer.mutateAsync(input as never));
            queued = queued || !queuedLine;
          }
        }
      }
      if (savedMovement && kind === "disbursements" && (savedMovement as any).warningFlag) {
        const average = Number((savedMovement as any).historicalDailyAverage ?? 0);
        toast.warning(`تنبيه: كمية الصرف أعلى من ضعف المتوسط التاريخي للمبنى (${average.toFixed(3)} وحدة/يوم)`);
      }
      if (savedMovement && !editing && !queued) pendingMovementRef.current = { kind, movement: savedMovement };
      if (clearDocumentRequested && editing && savedMovement) { if (kind === "additions") await clearAdditionDocument.mutateAsync({ movementId: savedMovement.id }); else if (kind === "disbursements") await clearDisbursementDocument.mutateAsync({ movementId: savedMovement.id }); else await clearTransferDocument.mutateAsync({ movementId: savedMovement.id }); }
      if (documentFile && savedMovement && (kind === "additions" || kind === "disbursements" || kind === "transfers")) { const compressed = preparedDocument; if (!compressed) throw new Error("تعذر تجهيز الصورة. أعد اختيارها ثم حاول مرة أخرى."); setUploadStage("uploading"); const uploadInput = { movementId: savedMovement.id, fileName: createDescriptiveImageFileName(form.eznNum, compressed.fileName, `permit-${savedMovement.id}`), contentType: compressed.contentType, dataBase64: compressed.dataBase64 }; if (kind === "additions") await uploadAdditionDocument.mutateAsync(uploadInput); else if (kind === "disbursements") await uploadDisbursementDocument.mutateAsync(uploadInput); else await uploadTransferDocument.mutateAsync(uploadInput); setUploadStage("complete"); }
      pendingMovementRef.current = null;
      if (queued) { toast.success("تم حفظ الحركة محلياً وستتم مزامنتها تلقائياً عند عودة الاتصال"); onOpenChange(false); return; }
      await Promise.all([utils.dashboard.summary.invalidate(), utils.items.list.invalidate()]);
      toast.success(editing ? "تم تحديث الحركة" : "تم تسجيل الحركة"); onSaved(); onOpenChange(false);
    } catch (error: any) {
      setUploadStage("error");
      if (pendingMovementRef.current) toast.error("تم تسجيل الحركة، لكن تعذر رفع الصورة. اضغط حفظ مرة أخرى لإعادة رفعها دون تكرار الحركة.");
      else toast.error(error?.message || "تعذر حفظ الحركة");
    } finally {
      submitLockRef.current = false;
    }
  }

  function resetPreviewTransform() { setPreviewZoom(1); setPreviewOffset({ x: 0, y: 0 }); setPreviewRotation(0); }
  function adjustPreviewZoom(delta: number) { setPreviewZoom(current => { const next = Math.min(4, Math.max(1, Number((current + delta).toFixed(2)))); if (next === 1) setPreviewOffset({ x: 0, y: 0 }); return next; }); }
  function touchDistance(touches: React.TouchList) { const first = touches[0]; const second = touches[1]; return first && second ? Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY) : 0; }
  function handlePreviewTouchStart(event: React.TouchEvent<HTMLDivElement>) { const distance = touchDistance(event.touches); if (distance > 0) { previewGestureRef.current = { ...previewGestureRef.current, startDistance: distance, startZoom: previewZoom, active: false }; return; } const touch = event.touches[0]; if (touch) previewGestureRef.current = { ...previewGestureRef.current, startX: touch.clientX, startY: touch.clientY, startOffsetX: previewOffset.x, startOffsetY: previewOffset.y, active: true }; }
  function handlePreviewTouchMove(event: React.TouchEvent<HTMLDivElement>) { const gesture = previewGestureRef.current; const distance = touchDistance(event.touches); if (distance > 0 && gesture.startDistance > 0) { event.preventDefault(); const next = Math.min(4, Math.max(1, gesture.startZoom * (distance / gesture.startDistance))); setPreviewZoom(next); if (next === 1) setPreviewOffset({ x: 0, y: 0 }); return; } const touch = event.touches[0]; if (touch && gesture.active && previewZoom > 1) { event.preventDefault(); setPreviewOffset({ x: gesture.startOffsetX + touch.clientX - gesture.startX, y: gesture.startOffsetY + touch.clientY - gesture.startY }); } }
  function handlePreviewTouchEnd() { previewGestureRef.current = { ...previewGestureRef.current, startDistance: 0, active: false }; }
  function rotatePreviewImage() { setPreviewRotation(current => (current + 90) % 360); setPreviewOffset({ x: 0, y: 0 }); }
  async function togglePreviewFullscreen() { const stage = document.querySelector<HTMLDivElement>('[data-document-preview-stage="true"]'); if (!stage?.requestFullscreen) { toast.error("ملء الشاشة غير مدعوم في هذا المتصفح"); return; } try { if (document.fullscreenElement) await document.exitFullscreen(); else await stage.requestFullscreen(); } catch { toast.error("تعذر فتح الصورة في وضع ملء الشاشة"); } }
  function downloadDocumentImage() { if (!documentPreview) return; const link = document.createElement("a"); link.href = documentPreview; link.download = withReportProjectFile(withReportProjectFile(`smart-inventory-permit-${form.eznNum || "document"}.jpg`, movementDialogProjectName), movementDialogProjectName); link.target = "_blank"; link.rel = "noreferrer"; link.click(); }
  async function shareDocumentImage() { if (!documentPreview) return; try { const title = form.eznNum ? `إذن ${form.eznNum}` : "إذن المخزون"; const result = await shareImageFile(documentPreview, title, withReportProjectFile(`smart-inventory-permit-${form.eznNum || "document"}.jpg`, movementDialogProjectName)); if (result === "shared") toast.success("تم فتح المشاركة لإرسال الصورة"); else if (result === "cancelled") toast.info("تم إلغاء المشاركة"); else { window.location.href = createReportMailtoUrl("صورة إذن المخزون", withReportProjectFile(`smart-inventory-permit-${form.eznNum || "document"}.jpg`, movementDialogProjectName)); toast.info("تم فتح البريد الإلكتروني؛ أرفق الصورة بعد تنزيلها عند الحاجة"); } } catch (error: any) { toast.error(error?.message || "تعذرت مشاركة صورة الإذن"); } }

  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="movement-dialog-content max-w-2xl rounded-2xl" dir="rtl" onEscapeKeyDown={event => { if (previewOpen) { event.preventDefault(); setPreviewOpen(false); } }}><DialogHeader><DialogTitle className="text-xl font-black text-[#102a43]">{editing ? "تعديل الحركة" : meta.button}</DialogTitle><DialogDescription>تأكد من كود الصنف والكمية قبل الحفظ حتى يبقى الرصيد دقيقاً.{kind === "disbursements" ? " يمكن إدخال كمية سالبة كتصحيح يُعيد الكمية إلى الرصيد." : ""}</DialogDescription><ActiveProjectBadge /></DialogHeader><form onSubmit={submit} className="space-y-5"><div className="mobile-form-step sm:col-span-2"><span>1</span><strong>البيانات الأساسية</strong><small>التاريخ، رقم الإذن، الصنف والكمية</small></div><div className="grid gap-4 sm:grid-cols-2"><Field label="التاريخ" required><Input type="date" value={form.date} onChange={set("date")} required /></Field><Field label="رقم الإذن" required><Input value={form.eznNum} onChange={set("eznNum")} placeholder="مثال: إذن-1024" required /></Field>{kind === "additions" && <><Field label="المخزن" required><div className="flex gap-2"><select value={form.warehouseId} onChange={event => { const warehouseId = event.target.value; const warehouse = warehouses.data?.find(item => String(item.id) === warehouseId); setForm(current => ({ ...current, warehouseId, store: warehouse?.name ?? "" })); }} required className="flex h-10 min-w-0 flex-1 rounded-xl border border-input bg-background px-3 py-2 text-sm"><option value="">اختر المخزن قبل إدخال الصنف</option>{warehouses.data?.map(warehouse => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}</select><Button type="button" variant="outline" onClick={() => setAddingAdditionReference(addingAdditionReference === "warehouse" ? null : "warehouse")} className="shrink-0 rounded-xl">+ مخزن</Button></div>{addingAdditionReference === "warehouse" && <div className="mt-2 flex gap-2 rounded-xl border border-[#dcebee] bg-[#f7fbfc] p-2"><Input value={newWarehouseName} onChange={event => setNewWarehouseName(event.target.value)} placeholder="اسم المخزن الجديد" /><Button type="button" onClick={() => void addAdditionReference("warehouse")} disabled={createWarehouse.isPending} className="shrink-0 rounded-xl">إضافة</Button></div>}</Field><Field label="المورد (اختياري)"><div className="flex gap-2"><select value={form.supplierId} onChange={event => { const supplierId = event.target.value; const supplier = suppliers.data?.find(item => String(item.id) === supplierId)?.name ?? ""; setForm(current => ({ ...current, supplierId, supplier })); }} className="flex h-10 min-w-0 flex-1 rounded-xl border border-input bg-background px-3 py-2 text-sm"><option value="">بدون مورد</option>{suppliers.data?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select><Button type="button" variant="outline" onClick={() => setAddingAdditionReference(addingAdditionReference === "supplier" ? null : "supplier")} className="shrink-0 rounded-xl">+ مورد</Button></div>{addingAdditionReference === "supplier" && <div className="mt-2 flex gap-2 rounded-xl border border-[#dcebee] bg-[#f7fbfc] p-2"><Input value={newSupplierName} onChange={event => setNewSupplierName(event.target.value)} placeholder="اسم المورد الجديد" /><Button type="button" onClick={() => void addAdditionReference("supplier")} disabled={createSupplier.isPending} className="shrink-0 rounded-xl">إضافة</Button></div>}</Field></>}<Field label={kind === "additions" ? "كود الصنف (اختياري للصنف الجديد)" : "كود الصنف"} required={kind !== "additions"}><div className="flex items-center gap-2"><ItemCodePicker value={form.itemCode} onChange={value => setForm(current => ({ ...current, itemCode: value }))} placeholder={kind === "additions" ? "اتركه فارغاً لإنشاء كود تلقائي" : "اكتب اسم الصنف أو كوده"} required={kind !== "additions"} /><Button type="button" variant="outline" size="icon" onClick={() => setItemScannerOpen(true)} className="h-10 w-10 shrink-0 rounded-xl" aria-label="فتح كاميرا كود الصنف"><ScanLine className="h-4 w-4" /></Button><Button type="button" variant="outline" size="icon" onClick={() => setVisualItemSearchOpen(true)} className="h-10 w-10 shrink-0 rounded-xl border-[#d08a3b] text-[#a96821]" aria-label="البحث عن الصنف بالصورة" title="البحث عن الصنف بالصورة"><Camera className="h-4 w-4" /></Button><VoiceInputButton onText={text => setForm(current => ({ ...current, itemCode: normalizeVoiceSearchText(text) }))} label="إدخال كود الصنف بالصوت" /></div>{itemCodeInput.code && itemQuery.isFetching ? <p className="mt-1 text-xs text-slate-400">جاري جلب بيانات الصنف...</p> : itemCodeInput.code && itemQuery.data ? <div className="mt-2 rounded-xl border border-emerald-100 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">{formatItemDisplayName(itemQuery.data.name, itemQuery.data)} · {itemQuery.data.unit || "وحدة"} · سعر {itemQuery.data.unitPrice ?? "0"} ج.م</div> : kind === "additions" && (!itemCodeInput.code || (!itemQuery.isFetching && !itemQuery.data)) ? <div className="mt-2 grid gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 sm:grid-cols-2"><p className="sm:col-span-2 text-xs font-bold text-amber-800">صنف جديد: اكتب الاسم وسيتم توليد الكود تلقائياً حسب المخزن.</p><Input value={newItemName} onChange={event => setNewItemName(event.target.value)} placeholder="اسم الصنف الجديد" required /><div className="space-y-2"><Input list="movement-unit-suggestions" value={newItemUnit} onChange={event => setNewItemUnit(event.target.value)} placeholder="اختر وحدة أو اكتب وحدة جديدة" /><datalist id="movement-unit-suggestions">{movementUnitSuggestions.map(unit => <option key={unit} value={unit} />)}</datalist>{movementUnitSuggestions.length ? <div className="flex flex-wrap gap-1.5">{movementUnitSuggestions.slice(0, 8).map(unit => <button key={unit} type="button" onClick={() => setNewItemUnit(unit)} className="rounded-full border border-[#dce7ee] bg-[#f7fbfc] px-2.5 py-1 text-[10px] font-bold text-slate-500">{unit}</button>)}</div> : null}<p className="text-[11px] leading-5 text-slate-400">لو الوحدة غير موجودة اكتبها، وستُضاف مع الصنف الجديد.</p></div></div> : itemCodeInput.code && !itemQuery.isFetching ? <p className="mt-1 text-xs font-bold text-red-600">الكود غير موجود في دليل الأصناف</p> : null}</Field>{itemQuery.data ? <div className="rounded-xl border border-[#b9d4d9] bg-[#f7fbfc] px-3 py-2 text-sm"><span className="block text-[11px] font-bold text-slate-400">وحدة القياس</span><strong className="text-[#0d4f62]">{findMeasurementUnit([itemQuery.data], itemQuery.data.unit) || "غير محددة"}</strong><span className="mr-2 text-[11px] text-slate-400">تُؤخذ تلقائياً من دليل الصنف</span></div> : null}<Field label="الكمية" required><Input type="number" min={kind === "disbursements" ? "-999999999" : "0.001"} step="0.001" value={form.quantity} onChange={set("quantity")} placeholder="0.000" required /></Field>{kind === "disbursements" ? <div className="sm:col-span-2"><DisbursementBalancePreview itemCode={form.itemCode} warehouseId={form.warehouseId} quantity={form.quantity} previous={editing ? { itemCode: editing.itemCode, warehouseId: editing.warehouseId, quantity: editing.quantity } : undefined} unit={itemQuery.data?.unit} /></div> : <div className="sm:col-span-2 grid grid-cols-2 gap-2 rounded-xl border border-[#dcebee] bg-[#f7fbfc] p-3 text-xs"><div><span className="block text-slate-500">الرصيد قبل الحركة</span><strong className="mt-1 block text-lg text-[#0d4f62]">{itemQuery.data ? primaryBalance.toFixed(3) : "—"}</strong></div><div><span className="block text-slate-500">الرصيد بعد الحركة المتوقع</span><strong className={`mt-1 block text-lg ${itemQuery.data && calculateLineAfter(primaryBalance, Number(form.quantity || 0)) < 0 ? "text-red-600" : "text-[#0d806c]"}`}>{itemQuery.data ? calculateLineAfter(primaryBalance, Number(form.quantity || 0)).toFixed(3) : "—"}</strong></div></div>}<div className="mobile-form-step sm:col-span-2"><span>2</span><strong>تفاصيل الحركة</strong><small>القيمة والمخزن أو الجهة والغرض</small></div>{showValueFields ? <div className="grid gap-3 sm:grid-cols-2"><Field label="سعر الوحدة"><Input type="number" min="0" step="0.01" value={form.unitPrice} onChange={set("unitPrice")} placeholder={itemQuery.data?.unitPrice ? `سعر الصنف: ${itemQuery.data.unitPrice}` : "يُستخدم سعر الصنف تلقائياً عند تركه فارغاً"} /></Field><Field label="القيمة الإجمالية"><Input value={calculatedTotal.toFixed(2)} readOnly className="bg-[#f7fbfc] font-black text-[#0d4f62]" /></Field></div> : <button type="button" onClick={() => setShowValueFields(true)} className="sm:col-span-2 flex w-full items-center justify-between rounded-xl border border-dashed border-[#b9d4d9] bg-[#f7fbfc] px-3 py-2 text-xs font-bold text-[#0d4f62] hover:border-[#0d7180] hover:bg-[#eef7f7]"><span>بيانات القيمة مخفية لأن السعر اختياري</span><span className="rounded-lg bg-white px-2 py-1">إظهار السعر والقيمة</span></button>}{kind === "additions" && <><Field label="نوع الاستلام"><select value={form.intakeType} onChange={event => setForm(current => ({ ...current, intakeType: event.target.value }))} className="flex h-10 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"><option value="purchase">شراء / توريد جديد</option><option value="used_asset">استلام موجودات مستعملة</option></select></Field>{form.intakeType === "used_asset" ? <><Field label="الموقع أو الفندق المصدر" required><Input value={form.sourceLocation} onChange={set("sourceLocation")} placeholder="مثال: فندق ..." required /></Field><Field label="حالة الموجودات"><select value={form.itemCondition} onChange={event => setForm(current => ({ ...current, itemCondition: event.target.value }))} className="flex h-10 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"><option value="">اختر الحالة</option><option value="good">جيدة وتعمل</option><option value="needs_repair">تحتاج صيانة</option><option value="damaged">تالفة / للفحص</option></select></Field></> : null}<Field label="لِزوم الإضافة"><Input value={form.purpose} onChange={set("purpose")} placeholder={form.intakeType === "used_asset" ? "إثبات استلام فرش الفندق أو الموجودات" : "سبب الإضافة أو التوريد"} /></Field><Field label="التصنيف"><Input value={form.category} onChange={set("category")} placeholder="اكتب تصنيفاً جديداً أو اختر من الموجود" list="addition-category-options" />{additionCategories.data?.length ? <div className="mt-1.5 flex max-h-20 flex-wrap gap-1.5 overflow-y-auto" aria-label="التصنيفات الموجودة">{additionCategories.data.filter(category => !form.category.trim() || category.toLowerCase().includes(form.category.trim().toLowerCase())).slice(0, 12).map(category => <button key={category} type="button" onClick={() => setForm(current => ({ ...current, category }))} className={`rounded-lg border px-2 py-1 text-[11px] font-bold transition-colors ${form.category === category ? "border-[#0d7180] bg-[#e8f5f4] text-[#0d4f62]" : "border-[#dcebee] bg-[#f8fbfc] text-slate-600 hover:border-[#0d7180] hover:text-[#0d4f62]"}`}>{category}</button>)}</div> : <p className="mt-1 text-[11px] text-slate-400">لا توجد تصنيفات محفوظة بعد؛ اكتب تصنيفاً جديداً.</p>}<datalist id="addition-category-options">{additionCategories.data?.map(category => <option key={category} value={category} />)}</datalist></Field><Field label="ملاحظات الاستلام"><Textarea value={form.notes} onChange={set("notes")} className="min-h-10" placeholder="رقم محضر الجرد، حالة المعاينة، أو أي تفاصيل إضافية" /></Field></>}{kind === "disbursements" && <><Field label="المخزن المصدر" required><select value={form.warehouseId} onChange={event => { const warehouseId = event.target.value; const warehouse = warehouses.data?.find(item => String(item.id) === warehouseId); setForm(current => ({ ...current, warehouseId, store: warehouse?.name ?? "" })); }} required className="flex h-10 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"><option value="">اختر المخزن وابحث بالكود قبل اختيار الصنف</option>{warehouses.data?.map(warehouse => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}</select><p className="mt-1 text-[11px] text-slate-500">اختيار المخزن أولًا يضمن ظهور رصيد وكود الصنف الصحيحين.</p></Field><Field label="المبنى / الجهة المستلمة (اختياري)"><div className="flex gap-2"><select value={form.buildingId} onChange={event => { const buildingId = event.target.value; const building = buildings.data?.find(item => String(item.id) === buildingId); setForm(current => ({ ...current, buildingId, destination: building?.name ?? current.destination })); }} className="flex h-10 min-w-0 flex-1 rounded-xl border border-input bg-background px-3 py-2 text-sm"><option value="">بدون مبنى أو جهة</option>{buildings.data?.map(item => <option key={item.id} value={item.id}>{item.name}{item.type === "subcontractor" ? " — مقاول / جهة خارجية" : ""}</option>)}</select><Button type="button" variant="outline" onClick={() => setAddingParty(addingParty === "building" ? null : "building")} className="shrink-0 rounded-xl">+ مبنى</Button></div>{addingParty === "building" && <div className="mt-2 grid gap-2 rounded-xl border border-[#dcebee] bg-[#f7fbfc] p-2 sm:grid-cols-[1fr_0.7fr_auto]"><Input value={newBuildingName} onChange={event => setNewBuildingName(event.target.value)} placeholder="اسم المبنى أو الجهة" /><Input value={newBuildingCode} onChange={event => setNewBuildingCode(event.target.value)} placeholder="الكود (اختياري)" /><Button type="button" onClick={() => void addParty("building")} disabled={createBuilding.isPending} className="rounded-xl">إضافة</Button></div>}</Field><Field label="العميل / الجهة المستلمة (اختياري)"><div className="flex gap-2"><select value={form.customerId} onChange={event => { const customerId = event.target.value; const customer = customers.data?.find(item => String(item.id) === customerId); setForm(current => ({ ...current, customerId, destination: customer?.name ?? current.destination })); }} className="flex h-10 min-w-0 flex-1 rounded-xl border border-input bg-background px-3 py-2 text-sm"><option value="">بدون عميل أو جهة</option>{customers.data?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select><Button type="button" variant="outline" onClick={() => setAddingParty(addingParty === "customer" ? null : "customer")} className="shrink-0 rounded-xl">+ عميل</Button></div>{addingParty === "customer" && <div className="mt-2 flex gap-2 rounded-xl border border-[#dcebee] bg-[#f7fbfc] p-2"><Input value={newCustomerName} onChange={event => setNewCustomerName(event.target.value)} placeholder="اسم العميل أو الجهة" /><Button type="button" onClick={() => void addParty("customer")} disabled={createCustomer.isPending} className="shrink-0 rounded-xl">إضافة</Button></div>}</Field><Field label="لِزوم الصرف"><Input value={form.disburseType} onChange={set("disburseType")} placeholder="سبب الصرف أو الجهة المستفيدة" /></Field><Field label="ملاحظات"><Textarea value={form.notes} onChange={set("notes")} className="min-h-10" /></Field></>}{kind === "transfers" && <><Field label="من مخزن"><Input value={form.fromStore} onChange={set("fromStore")} /></Field><Field label="إلى مخزن"><Input value={form.toStore} onChange={set("toStore")} /></Field><Field label="نوع الحركة"><select value={form.transferType} onChange={event => setForm(current => ({ ...current, transferType: event.target.value }))} className="flex h-10 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"><option value="transfer">تحويل عادي</option><option value="customer_transfer">تحويل بين جهات الصرف</option><option value="مرتجع">مرتجع</option><option value="مرتجع من عميل">مرتجع من عميل</option></select></Field>{(form.transferType === "customer_transfer" || form.transferType === "مرتجع" || form.transferType === "مرتجع من عميل") && <Field label={form.transferType === "customer_transfer" ? "جهة الصرف الأولى (يُخصم منها)" : "العميل المُرجِع (يُخصم منه)"}><select value={form.fromCustomerId} onChange={event => setForm(current => ({ ...current, fromCustomerId: event.target.value }))} className="flex h-10 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"><option value="">اختر الجهة</option>{customers.data?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>}{form.transferType === "customer_transfer" && <Field label="جهة الصرف الثانية (تُضاف إليها)"><select value={form.toCustomerId} onChange={event => setForm(current => ({ ...current, toCustomerId: event.target.value }))} className="flex h-10 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm"><option value="">اختر الجهة الثانية</option>{customers.data?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>}<Field label={form.transferType === "transfer" ? "ملاحظات" : "لِزوم الصرف / ملاحظات الارتجاع"}><Textarea value={form.notes} onChange={set("notes")} className="min-h-10" /></Field></>}<div className="mobile-form-step sm:col-span-2"><span>3</span><strong>المرفقات والبنود الإضافية</strong><small>أرفق صورة الإذن أو أضف أصنافًا أخرى عند الحاجة</small></div>{(!editing || kind === "additions") && <div className="sm:col-span-2 rounded-2xl border border-[#b9d4d9] bg-[#f7fbfc] p-3"><div className="mb-3 flex items-center justify-between gap-2"><div><p className="text-sm font-black text-[#102a43]">بنود الإذن في نفس الرقم</p><p className="mt-1 text-[11px] text-slate-500">يمكنك إضافة أو حذف أو تعديل البنود، وستُحفظ كلها تحت نفس رقم الإذن.</p></div><Button type="button" variant="outline" onClick={addAdditionalLine} className="shrink-0 rounded-xl border-[#0d7180] text-[#0d4f62]">+ إضافة صف</Button></div>{additionalLines.length > 0 && <div className="space-y-3">{additionalLines.map(line => { const after = line.balance == null ? null : calculateLineAfter(line.balance, Number(line.quantity || 0)); return <div key={line.id} className="rounded-xl border border-[#dcebee] bg-white p-3"><div className="grid gap-2 sm:grid-cols-[1.4fr_0.8fr_1fr_auto]"><div className="min-w-0"><ItemCodePicker value={line.itemCode} onChange={value => updateAdditionalLine(line.id, { itemCode: value, itemName: undefined, balance: undefined })} onSelect={item => void refreshAdditionalBalance(line.id, item.code)} onBlur={() => void refreshAdditionalBalance(line.id, line.itemCode)} placeholder="ابحث باسم الصنف أو كوده" />{line.loading ? <p className="mt-1 px-1 text-[11px] font-bold text-slate-400">جاري البحث عن الصنف...</p> : line.itemName ? <p className="mt-1 rounded-lg bg-emerald-50 px-2 py-1 text-[11px] font-black text-emerald-800">{line.itemName}</p> : line.itemCode.trim() && line.balance === undefined ? <p className="mt-1 rounded-lg bg-red-50 px-2 py-1 text-[11px] font-bold text-red-700">الكود غير موجود في دليل الأصناف</p> : null}</div><Input type="number" min={kind === "disbursements" ? "-999999999" : "0.001"} step="0.001" value={line.quantity} onChange={event => updateAdditionalLine(line.id, { quantity: event.target.value })} placeholder="الكمية" />{(kind === "additions" || kind === "disbursements" || kind === "transfers") ? <select value={line.warehouseId || ""} onChange={event => { const warehouseId = event.target.value; updateAdditionalLine(line.id, { warehouseId, balance: undefined }); if (line.itemCode.trim()) void refreshAdditionalBalance(line.id, line.itemCode); }} className="h-10 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm" required aria-label={kind === "transfers" ? "مخزن مصدر الصنف" : "مخزن الصنف"}><option value="">{kind === "transfers" ? "اختر مخزن المصدر" : "اختر المخزن"}</option>{warehouses.data?.map(warehouse => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}</select> : <Input type="number" min="0" step="0.01" value={line.unitPrice} onChange={event => updateAdditionalLine(line.id, { unitPrice: event.target.value })} placeholder="سعر الوحدة" />}<Button type="button" variant="outline" onClick={() => removeAdditionalLine(line.id)} className="rounded-xl border-red-200 text-red-600">حذف</Button></div>{kind === "disbursements" && <div className="mt-2 grid gap-2 sm:grid-cols-2"><select value={line.buildingId || ""} onChange={event => updateAdditionalLine(line.id, { buildingId: event.target.value })} className="h-10 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm" aria-label="المبنى أو الجهة للصنف"><option value="">اختياري — استخدم مبنى الإذن العام</option>{buildings.data?.map(item => <option key={item.id} value={item.id}>{item.name}{item.type === "subcontractor" ? " — مقاول / جهة خارجية" : ""}</option>)}</select><Input value={line.purpose || ""} onChange={event => updateAdditionalLine(line.id, { purpose: event.target.value })} placeholder="لِزوم / البيان (مثال: غرفة كهرباء)" /></div>}<div className="mt-2 grid grid-cols-2 gap-2 text-[11px]"> <span className="rounded-lg bg-[#f7fbfc] px-2 py-1">قبل: <b>{line.loading ? "جاري البحث" : line.balance == null ? "—" : line.balance.toFixed(3)}</b></span><span className={`rounded-lg px-2 py-1 ${after != null && after < 0 ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700"}`}>بعد: <b>{after == null ? "—" : after.toFixed(3)}</b></span></div></div>})}</div>}</div>}
{(kind === "additions" || kind === "disbursements" || kind === "transfers") && <Field label={kind === "additions" ? "صورة إذن الإضافة الورقي" : kind === "disbursements" ? "صورة إذن الصرف الورقي" : "صورة إذن التحويل أو المرتجع الورقي"}><div className="space-y-3"><div className="flex flex-wrap gap-2"><label className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#b9d4d9] bg-[#f7fbfc] p-3 text-xs font-black text-[#102a43] hover:border-[#0d4f62] hover:bg-[#eef7f7]"><input type="file" accept="image/*" capture="environment" className="hidden" onChange={chooseDocument} /><Camera className="h-4 w-4 text-[#0d4f62]" />التقاط بالكاميرا</label><label className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#b9d4d9] bg-[#f7fbfc] p-3 text-xs font-black text-[#102a43] hover:border-[#0d4f62] hover:bg-[#eef7f7]"><input type="file" accept="image/*" className="hidden" onChange={chooseDocument} /><Upload className="h-4 w-4 text-[#0d4f62]" />رفع من الهاتف</label>{hasDocumentPreview(documentPreview) ? <Button type="button" variant="outline" onClick={clearDocumentSelection} className="flex-1 rounded-xl border-red-200 bg-red-50 p-3 text-xs font-black text-red-700 hover:bg-red-100"><X className="ml-2 h-4 w-4" />مسح الصورة</Button> : null}</div>{uploadStage !== "idle" && <div className={`rounded-xl border px-3 py-2 ${uploadStage === "error" ? "border-red-200 bg-red-50" : uploadStage === "complete" ? "border-emerald-200 bg-emerald-50" : "border-[#b9d4d9] bg-[#f7fbfc]"}`} role="status" aria-live="polite"><div className="mb-1 flex items-center justify-between gap-3 text-xs font-black"><span className={uploadStage === "error" ? "text-red-700" : uploadStage === "complete" ? "text-emerald-700" : "text-[#0d4f62]"}>{uploadStage === "compressing" ? "جاري ضغط صورة الإذن..." : uploadStage === "uploading" ? "جاري رفع صورة الإذن..." : uploadStage === "complete" ? "اكتمل رفع صورة الإذن" : "تعذر رفع صورة الإذن"}</span><span>{uploadStage === "compressing" ? "50%" : uploadStage === "uploading" ? "85%" : uploadStage === "complete" ? "100%" : "!"}</span></div><div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-slate-500"><span>حجم الملف: {documentSize ? formatFileSize(documentSize) : "غير متاح"}</span><span>{uploadStage === "complete" ? "اكتمل" : uploadStage === "error" ? "تعذر التقدير" : `الوقت المتبقي تقريباً: ${remainingSeconds} ث`}</span></div>{uploadStage !== "error" && <div className="h-1.5 overflow-hidden rounded-full bg-white"><div className={`h-full rounded-full transition-all duration-300 ${uploadStage === "complete" ? "w-full bg-emerald-500" : uploadStage === "uploading" ? "w-[85%] bg-[#0d7180]" : "w-1/2 bg-[#d08a3b]"}`} /></div>}</div>}<button type="button" onClick={() => hasDocumentPreview(documentPreview) && setPreviewOpen(true)} className="flex w-full items-center gap-3 rounded-xl border-2 border-dashed border-[#b9d4d9] bg-[#f7fbfc] p-3 text-right hover:border-[#0d4f62]" aria-label={hasDocumentPreview(documentPreview) ? "فتح معاينة صورة الإذن" : "لا توجد صورة إذن"}><span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[#e8f1f2] text-[#0d4f62]">{documentPreview ? <img src={documentPreview} alt="معاينة صورة الإذن الورقي" className="h-full w-full object-cover" /> : <ImageIcon className="h-5 w-5" />}</span><span className="text-xs font-bold text-[#102a43]">{documentFile?.name || (documentPreview ? "تغيير صورة الإذن" : "اختر الكاميرا أو ارفع صورة من الهاتف")}</span></button></div></Field>}</div><DialogFooter><Button type="button" variant="outline" onClick={() => onOpenChange(false)} className="rounded-xl">إلغاء</Button><Button type="submit" disabled={busy} className="rounded-xl bg-[#0d4f62] text-white hover:bg-[#0a4150]">{busy && <Loader2 className="ml-2 h-4 w-4 animate-spin" />}{editing ? "حفظ التعديل" : "تسجيل الحركة"}</Button></DialogFooter></form><BarcodeScanner open={itemScannerOpen} onOpenChange={setItemScannerOpen} title="مسح كود الصنف للحركة" description="وجّه الكاميرا نحو كود الصنف لإضافته مباشرة إلى الإذن" onDetected={value => { setForm(current => ({ ...current, itemCode: value })); setItemScannerOpen(false); }} /><VisualItemSearchDialog open={visualItemSearchOpen} onOpenChange={setVisualItemSearchOpen} onSelect={item => { setForm(current => ({ ...current, itemCode: item.code })); toast.success(`تم اختيار الصنف: ${item.name}`); }} /><Dialog open={previewOpen} onOpenChange={nextOpen => setPreviewOpen(nextOpen)}><DialogContent showCloseButton={false} className="max-h-[94vh] w-[min(92vw,1000px)] max-w-[1000px] overflow-y-auto rounded-2xl bg-white p-4" dir="rtl" onPointerDownOutside={event => event.preventDefault()}><div className="flex items-center justify-between gap-3 border-b border-[#edf2f5] pb-3"><Button type="button" variant="outline" onClick={() => setPreviewOpen(false)} className="rounded-xl border-[#b9d4d9] text-[#0d4f62]"><ArrowRight className="ml-2 h-4 w-4" />رجوع إلى النموذج</Button><div className="text-right"><DialogTitle className="text-lg font-black text-[#102a43]">معاينة صورة الإذن الورقي</DialogTitle><DialogDescription>المس أو اسحب للتكبير والتحريك، ثم ارجع للنموذج دون فقدان البيانات.</DialogDescription></div></div><div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#f7fbfc] px-3 py-2 text-xs font-bold text-slate-600"><span className="min-w-0 truncate" title={documentFile?.name || undefined}>الملف: {documentFile?.name || "صورة الإذن المحفوظة"}</span><span>الحجم: {documentSize ? formatFileSize(documentSize) : "غير متاح"}</span></div><div className="mt-3 flex items-center justify-center gap-2"><Button type="button" variant="outline" size="icon" onClick={() => adjustPreviewZoom(-0.25)} disabled={previewZoom <= 1} aria-label="تصغير الصورة" className="h-9 w-9 rounded-lg"><ZoomOut className="h-4 w-4" /></Button><span className="min-w-14 text-center text-xs font-black text-[#0d4f62]">{Math.round(previewZoom * 100)}%</span><Button type="button" variant="outline" size="icon" onClick={() => adjustPreviewZoom(0.25)} disabled={previewZoom >= 4} aria-label="تكبير الصورة" className="h-9 w-9 rounded-lg"><ZoomIn className="h-4 w-4" /></Button><Button type="button" variant="ghost" size="icon" onClick={resetPreviewTransform} disabled={previewZoom === 1 && previewOffset.x === 0 && previewOffset.y === 0} aria-label="إعادة ضبط الصورة" className="h-9 w-9 rounded-lg"><RotateCcw className="h-4 w-4" /></Button></div><div className="mt-3 flex max-h-[64vh] min-h-[260px] md:max-h-[68vh] touch-none items-center justify-center overflow-hidden rounded-xl bg-slate-950/5" onTouchStart={handlePreviewTouchStart} onTouchMove={handlePreviewTouchMove} onTouchEnd={handlePreviewTouchEnd} onWheel={event => { event.preventDefault(); adjustPreviewZoom(event.deltaY > 0 ? -0.15 : 0.15); }} onDoubleClick={() => adjustPreviewZoom(previewZoom > 1 ? -1 : 1)}>{documentPreview ? <img src={documentPreview} alt="صورة الإذن الورقي بالحجم الكامل" draggable={false} style={{ transform: `translate(${previewOffset.x}px, ${previewOffset.y}px) scale(${previewZoom})`, touchAction: "none" }} className="max-h-[64vh] w-full select-none rounded-xl object-contain transition-transform duration-100 md:max-h-[68vh]" /> : null}</div><DialogFooter className="pdf-action-toolbar flex flex-col items-stretch gap-2 pt-3 [&>button]:w-full"><Button type="button" variant="outline" onClick={() => setPreviewOpen(false)} className="rounded-xl">رجوع إلى نموذج الإذن</Button><Button type="button" onClick={shareDocumentImage} disabled={!documentPreview} className="rounded-xl bg-[#0d7180] text-white hover:bg-[#0a5c68]"><Share2 className="ml-2 h-4 w-4" />مشاركة الصورة</Button><Button type="button" onClick={downloadDocumentImage} disabled={!documentPreview} className="rounded-xl bg-[#0d4f62] text-white hover:bg-[#0a4150]"><Download className="ml-2 h-4 w-4" />تنزيل الصورة</Button></DialogFooter></DialogContent></Dialog></DialogContent></Dialog>;
  }

type MovementImportPreview = { clientRequestId: string; type: "addition" | "disbursement" | "transfer"; date: string; eznNum: string; itemCode: string; quantity: number; unitPrice?: number; store?: string | null; purpose?: string | null; supplier?: string | null; category?: string | null; destination?: string | null; notes?: string | null; disburseType?: string | null; fromStore?: string | null; toStore?: string | null; transferType?: string | null };

function MovementImportDialog({ kind, open, onOpenChange, onImported }: { kind: MovementKind; open: boolean; onOpenChange: (open: boolean) => void; onImported: () => void }) {
  const [rows, setRows] = useState<MovementImportPreview[]>([]);
  const [rejected, setRejected] = useState(0);
  const [duplicates, setDuplicates] = useState(0);
  const [previewIssues, setPreviewIssues] = useState<string[]>([]);
  const [fileName, setFileName] = useState("");
  const [resultErrors, setResultErrors] = useState<Array<{ row: number; message: string }>>([]);
  const movementImportProject = useActiveProjectState().resolved.project;
  const movementImportProjectName = movementImportProject ? projectLabel(movementImportProject) : "";
  const importMutation = trpc.items.importMovements.useMutation();
  const parseNumber = (value: unknown) => { const normalized = String(value ?? "0").replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit))).replace(/[٬,]/g, "").replace("٫", ".").trim(); const numeric = Number(normalized); return Number.isFinite(numeric) && numeric > 0 ? numeric : 0; };
  const getCell = (row: Record<string, unknown>, labels: string[]) => Object.entries(row).find(([key]) => labels.includes(key.trim().toLowerCase()))?.[1] ?? "";
  const movementType = (value: unknown): MovementImportPreview["type"] => { const normalized = String(value ?? "").trim().toLowerCase(); if (["addition", "add", "إضافة", "اضافة", "وارد"].includes(normalized)) return "addition"; if (["disbursement", "send", "صرف", "منصرف"].includes(normalized)) return "disbursement"; if (["return from customer", "مرتجع من عميل", "مرتجع", "استلام مرتجع"].includes(normalized)) return "transfer"; return "transfer"; };
  const defaultType: MovementImportPreview["type"] = kind === "additions" ? "addition" : kind === "disbursements" ? "disbursement" : "transfer";
  async function readFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; if (!file) return;
    try {
      if (!isSupportedItemsFile(file.name)) {
        throw new Error("صيغة الملف غير مدعومة. استخدم XLSX أو XLS أو XLSB أو CSV.");
      }
      const XLSX = await import("xlsx"); const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const accepted: MovementImportPreview[] = []; const issues: string[] = []; let rejectedRows = 0; const seen = new Set<string>(); let duplicateRows = 0;
      const hashId = (value: string) => { let hash = 2166136261; for (let index = 0; index < value.length; index += 1) hash = Math.imul(hash ^ value.charCodeAt(index), 16777619); return `excel-${(hash >>> 0).toString(16).padStart(8, "0")}-${Math.abs(value.length).toString(16).padStart(4, "0")}`; };
      const sheetType = (name: string) => { const normalized = name.trim().toLowerCase(); if (["الوارد", "additions", "addition", "add"].includes(normalized)) return "addition" as const; if (["المنصرف", "disbursements", "disbursement", "send", "صرف"].includes(normalized)) return "disbursement" as const; if (["التحويلات", "transfers", "transfer", "تحويل", "مرتجع"].includes(normalized)) return "transfer" as const; return null; };
      workbook.SheetNames.forEach(sheetName => { const sheet = workbook.Sheets[sheetName]; const preview = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" }) as unknown[][]; const technicalHeader = preview[1]?.some(value => String(value ?? "").trim().toLowerCase() === "clientrequestid"); const source = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "", range: technicalHeader ? 1 : 0 }); const inferredType = sheetType(sheetName) ?? defaultType;
      if (!source.length || ["شرح الاستخدام", "readme", "قوائم مرجعية", "lookups", "sync_control"].includes(sheetName.trim().toLowerCase())) return;
      source.forEach((row, index) => { const explicitType = getCell(row, ["type", "نوع الحركة", "الحركة"]); const type = explicitType ? movementType(explicitType) : inferredType; const date = String(getCell(row, ["date", "التاريخ"])).trim(); const eznNum = String(getCell(row, ["eznnum", "ezn num", "رقم الإذن", "رقم الاذن", "الإذن", "رقم الإذن / المستند"])).trim(); const itemCode = String(getCell(row, ["itemcode", "item code", "كود الصنف", "الكود"])).trim(); const quantity = parseNumber(getCell(row, ["quantity", "الكمية", "كمية"])); const unitPrice = parseNumber(getCell(row, ["unitprice", "unit price", "سعر الوحدة", "السعر", "price", "سعر الوحدة (اختياري)"])); const rowNumber = index + (technicalHeader ? 3 : 2); if (!date && !eznNum && !itemCode && quantity <= 0) return; if (!date || !eznNum || !itemCode || quantity <= 0) { rejectedRows += 1; issues.push(`${sheetName} — الصف ${rowNumber}: ${!date ? "التاريخ مفقود" : !eznNum ? "رقم الإذن مفقود" : !itemCode ? "كود الصنف مفقود" : "الكمية يجب أن تكون أكبر من صفر"}`); return; } const store = String(getCell(row, ["store", "المخزن", "اسم المخزن", "اسم المخزن المستلم", "اسم المخزن الصارف"])).trim() || null; const supplier = String(getCell(row, ["supplier", "المورد", "وارد من", "اسم المورد"])).trim() || null; const destination = String(getCell(row, ["destination", "الجهة", "الجهة المستلمة", "اسم جهة الصرف"])).trim() || null; const fromStore = String(getCell(row, ["fromstore", "من مخزن", "اسم المخزن المصدر"])).trim() || null; const toStore = String(getCell(row, ["tostore", "إلى مخزن", "اسم المخزن المستلم"])).trim() || null; const notes = String(getCell(row, ["notes", "ملاحظات", "لِزوم الصرف", "لزوم الصرف"])).trim() || null; const transferType = String(getCell(row, ["transfertype", "نوع التحويل", "نوع الحركة"])).trim() || null; const key = [type, date, eznNum, itemCode, quantity, store, supplier, destination, notes, fromStore, toStore, transferType].map(value => String(value ?? "").trim()).join("|"); if (seen.has(key)) { duplicateRows += 1; issues.push(`${sheetName} — الصف ${rowNumber}: الحركة مكررة داخل الملف`); return; } seen.add(key); const clientRequestId = String(getCell(row, ["clientrequestid", "معرّف الحركة", "معرف الحركة"])).trim() || hashId(key); accepted.push({ clientRequestId, type, date, eznNum, itemCode, quantity, unitPrice, store, purpose: String(getCell(row, ["purpose", "الغرض", "لوازم", "لِزوم الإضافة", "لزوم الإضافة", "additionpurpose", "الغرض / البيان"])).trim() || null, supplier, category: String(getCell(row, ["category", "التصنيف", "نوع الصنف", "تصنيف الصنف"])).trim() || null, destination, notes, disburseType: String(getCell(row, ["disbursetype", "نوع الصرف", "لِزوم الصرف", "لزوم الصرف"])).trim() || null, fromStore, toStore, transferType }); }); });
      setRows(accepted); setRejected(rejectedRows); setDuplicates(duplicateRows); setPreviewIssues(issues); setFileName(file.name); setResultErrors([]);
    } catch (error: any) { toast.error(error?.message || "تعذر قراءة ملف الحركات"); } finally { event.target.value = ""; }
  }
  async function submit() { if (!rows.length) return; try { const result = await importMutation.mutateAsync({ rows }); setResultErrors(result.errors); toast.success(`تم استيراد ${result.imported} حركة، وتعذر ${result.failed}`); onImported(); if (!result.failed) { onOpenChange(false); setRows([]); setFileName(""); } } catch (error: any) { toast.error(error?.message || "تعذر استيراد الحركات"); } }
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-w-5xl rounded-2xl" dir="rtl"><DialogHeader><DialogTitle className="text-xl font-black text-[#102a43]">استيراد حركات المخزون</DialogTitle><DialogDescription>يُستخدم نوع الحركة الموجود في الملف، أو نوع الشاشة الحالية عند تركه فارغاً. سيتم رفض الحقول الأساسية الناقصة قبل الحفظ.</DialogDescription></DialogHeader><div className="space-y-5">{movementImportProjectName ? <div className="rounded-xl border border-[#b9d4d9] bg-[#eef7f7] px-4 py-3 text-xs font-bold text-[#0d4f62]">سيتم استيراد الحركات إلى مشروع «{movementImportProjectName}» فقط، وسيُرفض أي مخزن أو صنف تابع لمشروع آخر.</div> : <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-800">اختر مشروعاً نشطاً قبل الاستيراد حتى لا تختلط حركات المشاريع.</div>}<label className="flex cursor-pointer items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-[#b9d4d9] bg-[#f7fbfc] px-6 py-8 text-center hover:border-[#0d4f62] hover:bg-[#eef7f7]"><input type="file" accept=".xlsx,.xls,.xlsb,.csv" className="hidden" onChange={readFile} /><FileSpreadsheet className="h-7 w-7 text-[#0d806c]" /><span><span className="block font-black text-[#102a43]">{fileName || "اختر ملف Excel أو XLSB أو CSV"}</span><span className="mt-1 block text-xs text-slate-400">الحقول الأساسية: التاريخ، رقم الإذن، كود الصنف، الكمية</span></span><Upload className="h-5 w-5 text-[#0d4f62]" /></label>{rows.length || rejected || previewIssues.length ? <div className="overflow-hidden rounded-xl border border-[#e5eef1]"><div className="flex flex-wrap gap-3 border-b border-[#e5eef1] bg-[#fbfdff] px-4 py-3 text-xs font-bold"><span className="text-[#0d806c]">{rows.length} صف جاهز</span>{rejected ? <span className="text-[#bd5147]">{rejected} مرفوض</span> : null}{duplicates ? <span className="text-[#a96821]">{duplicates} مكرر سيُرفض</span> : null}</div>{previewIssues.length ? <div className="max-h-28 overflow-auto border-b border-amber-100 bg-amber-50 px-4 py-3 text-xs leading-6 text-amber-800">{previewIssues.map((issue, index) => <div key={`${issue}-${index}`}>{issue}</div>)}</div> : null}<div className="max-h-64 overflow-auto"><table className="w-full min-w-[850px] text-right text-xs"><thead className="sticky top-0 bg-white text-slate-400"><tr><th className="px-4 py-3">النوع</th><th className="px-4 py-3">التاريخ</th><th className="px-4 py-3">رقم الإذن</th><th className="px-4 py-3">الكود</th><th className="px-4 py-3">الكمية</th><th className="px-4 py-3">سعر الوحدة</th><th className="px-4 py-3">المخزن / الجهة</th></tr></thead><tbody className="divide-y divide-[#f0f4f6]">{rows.slice(0, 30).map((row, index) => <tr key={`${row.eznNum}-${index}`}><td className="px-4 py-3 font-bold">{row.type === "addition" ? "إضافة" : row.type === "disbursement" ? "صرف" : row.transferType === "مرتجع من عميل" ? "مرتجع من عميل" : row.transferType === "مرتجع" ? "مرتجع" : "تحويل"}</td><td className="px-4 py-3">{formatInventoryDate(row.date)}</td><td className="px-4 py-3">{row.eznNum}</td><td className="px-4 py-3 font-mono">{row.itemCode}</td><td className="px-4 py-3">{formatQuantity(row.quantity)}</td><td className="px-4 py-3 font-bold text-[#0d4f62]">{formatQuantity(row.unitPrice)} ج.م</td><td className="px-4 py-3">{row.store || row.destination || row.toStore || "—"}</td></tr>)}</tbody></table></div>{rows.length > 30 ? <p className="border-t border-[#e5eef1] px-4 py-3 text-xs text-slate-400">تظهر أول 30 صفاً في المعاينة، وسيتم إرسال جميع الصفوف الجاهزة.</p> : null}</div> : <div className="rounded-xl border border-[#edf2f5] bg-[#fbfdff] px-5 py-6 text-center text-sm text-slate-400">لم يتم اختيار ملف بعد.</div>}{resultErrors.length ? <div className="max-h-32 overflow-auto rounded-xl border border-red-100 bg-red-50 p-4 text-xs leading-6 text-red-700">{resultErrors.map(error => <div key={`${error.row}-${error.message}`}>الصف {error.row}: {error.message}</div>)}</div> : null}</div><DialogFooter><Button type="button" variant="outline" onClick={() => onOpenChange(false)} className="rounded-xl">إلغاء</Button><Button type="button" onClick={submit} disabled={!rows.length || !movementImportProjectName || importMutation.isPending} className="rounded-xl bg-[#0d4f62] text-white hover:bg-[#0a4150]">{importMutation.isPending && <Loader2 className="ml-2 h-4 w-4 animate-spin" />}استيراد {rows.length ? `${rows.length} حركة` : "الحركات"}</Button></DialogFooter></DialogContent></Dialog>;
}

export const movementTableZoomLimits = { min: 0.5, max: 1.6, step: 0.1 } as const;
export function clampMovementTableZoom(value: number) { return Math.min(movementTableZoomLimits.max, Math.max(movementTableZoomLimits.min, Number(value.toFixed(2)))); }
export function getMovementTablePinchZoom(startZoom: number, startDistance: number, nextDistance: number) { return startDistance > 0 && nextDistance > 0 ? clampMovementTableZoom(startZoom * (nextDistance / startDistance)) : clampMovementTableZoom(startZoom); }
export function shouldShowMovementPageSkeleton(isFetching: boolean) { return isFetching; }
export function getMovementTotalsScopeLabel(filters: { supplier: string; customer: string; item: string; permit: string; purpose: string; from: string; to: string }) { return filters.supplier !== "all" || filters.customer !== "all" || Boolean(filters.item.trim() || filters.permit.trim() || filters.purpose.trim() || filters.from.trim() || filters.to.trim()) ? "نتائج البحث" : "كل الحركات"; }
export function getNextPinnedMovementColumn(currentColumn: number | null, selectedColumn: number) { return currentColumn === selectedColumn ? null : selectedColumn; }
export function getNextPinnedMovementColumns(currentColumns: number[], selectedColumn: number) { return currentColumns.includes(selectedColumn) ? currentColumns.filter(column => column !== selectedColumn) : [...currentColumns, selectedColumn].slice(-2); }
export function getPinnedMovementColumnOffsets(columns: number[], widths: Map<number, number>) { const offsets = new Map<number, number>(); let nextOffset = 0; [...columns].sort((left, right) => left - right).forEach(column => { offsets.set(column, nextOffset); nextOffset += Math.max(0, widths.get(column) ?? 0); }); return offsets; }
function MovementPage({ kind, preset }: { kind: MovementKind; preset?: "returnsToday" }) {
  const [location, setLocation] = useLocation();
  const { user } = useAuth();
  const isReturnsToday = preset === "returnsToday";
  const meta = isReturnsToday ? { eyebrow: "PROJECT / RETURNS TODAY", title: "مرتجعات المشروع اليوم", description: "راجع كل المرتجعات المسجلة اليوم للمشروع الحالي بنفس كشف الحركة المعتاد.", button: "مرتجع جديد", icon: RotateCcw, accent: "#a35e1b" } : movementMeta(kind); const Icon = meta.icon;
  const [movementTableZoom, setMovementTableZoom] = useState(1);
  const [movementFinancialPreferenceVisible, setMovementFinancialPreferenceVisible] = useState(false);
  const [advancedFiltersOpen, setAdvancedFiltersOpen] = useState(false);
  const movementTablePinchRef = useRef<{ distance: number; zoom: number } | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false); const [batchDialogOpen, setBatchDialogOpen] = useState(false); const [importOpen, setImportOpen] = useState(false); const [editing, setEditing] = useState<MovementRow>();
  const [permitPreview, setPermitPreview] = useState<{ url: string; name: string } | null>(null);
  const [selectedPermit, setSelectedPermit] = useState<string | null>(null);
  const [movementPdfPreviewUrl, setMovementPdfPreviewUrl] = useState<string | null>(null);
  const [pdfColumnsOpen, setPdfColumnsOpen] = useState(false);
  const movementColumns = (kind === "additions" ? movementPdfExportColumnsWithoutDetail.filter(column => column !== "disbursementPurpose" && column !== "returnPurpose") : kind === "disbursements" ? movementPdfExportColumnsWithoutDetail.filter(column => column !== "additionPurpose" && column !== "returnPurpose") : movementPdfExportColumns.filter(column => column !== "additionPurpose" && column !== "disbursementPurpose")) as readonly ExportColumnKey[];
  const columnPreferenceKey = `movements:${kind}`;
  const [columnExportTarget, setColumnExportTarget] = useState<"pdf" | "excel">("pdf");
  const [selectedPdfColumns, setSelectedPdfColumns] = useState<ExportColumnKey[]>([...movementColumns]);
  const [movementPdfBuilding, setMovementPdfBuilding] = useState(false);
  const [movementPdfProgress, setMovementPdfProgress] = useState(0);
  const [movementPdfEtaSeconds, setMovementPdfEtaSeconds] = useState<number | null>(null);
  const [movementPdfPage, setMovementPdfPage] = useState(1);
  const [movementPdfPageCount, setMovementPdfPageCount] = useState(1);
  const [movementPdfZoom, setMovementPdfZoom] = useState(1);
  const movementPdfIframeRef = useRef<HTMLIFrameElement>(null);
  const [supplierFilter, setSupplierFilter] = useState("all"); const [customerFilter, setCustomerFilter] = useState("all"); const [itemFilter, setItemFilter] = useState(""); const [permitFilter, setPermitFilter] = useState(""); const [purposeFilter, setPurposeFilter] = useState(""); const [fromDate, setFromDate] = useState(""); const [toDate, setToDate] = useState(""); const [barcodeTarget, setBarcodeTarget] = useState<"item" | "permit" | null>(null); const [appliedFilters, setAppliedFilters] = useState({ supplier: "all", customer: "all", item: "", permit: "", purpose: "", from: "", to: "" }); const [page, setPage] = useState(1);
  const movementActiveProjectState = useActiveProjectState();
  const movementActiveProject = movementActiveProjectState.resolved.project;
  const movementActiveProjectId = movementActiveProject?.id ?? null;
  const movementActiveProjectName = movementActiveProject ? projectLabel(movementActiveProject) : "";
  const movementPrevProjectIdRef = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    const previous = movementPrevProjectIdRef.current;
    movementPrevProjectIdRef.current = movementActiveProjectId;
    if (previous === undefined || previous === movementActiveProjectId) return;
    setSupplierFilter("all"); setCustomerFilter("all"); setItemFilter(""); setPermitFilter(""); setPurposeFilter(""); setFromDate(""); setToDate("");
    setAppliedFilters({ supplier: "all", customer: "all", item: "", permit: "", purpose: "", from: "", to: "" });
    setPage(1);
    setSelectedPermit(null);
    setEditing(undefined);
    setDialogOpen(false);
    setBatchDialogOpen(false);
  }, [movementActiveProjectId]);
  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(`smart-inventory-last-filters:${kind}`) || "null");
      if (saved && typeof saved === "object") {
        const next = { supplier: String(saved.supplier ?? "all"), customer: String(saved.customer ?? "all"), item: String(saved.item ?? ""), permit: String(saved.permit ?? ""), purpose: String(saved.purpose ?? ""), from: String(saved.from ?? ""), to: String(saved.to ?? "") };
        setSupplierFilter(next.supplier); setCustomerFilter(next.customer); setItemFilter(next.item); setPermitFilter(next.permit); setPurposeFilter(next.purpose); setFromDate(next.from); setToDate(next.to); setAppliedFilters(next);
      }
    } catch { /* local storage is optional */ }
  }, [kind]);
  useEffect(() => {
    if (!isReturnsToday) return;
    const currentDate = today();
    setFromDate(currentDate); setToDate(currentDate);
    setAppliedFilters(current => ({ ...current, from: currentDate, to: currentDate }));
    setPage(1);
  }, [isReturnsToday]);
  useEffect(() => { const params = new URLSearchParams(location.split("?")[1] ?? ""); const globalSearch = params.get("search")?.trim(); const permitSearch = params.get("permit")?.trim(); if (globalSearch || permitSearch) { setItemFilter(globalSearch ?? ""); setPermitFilter(permitSearch ?? ""); setAppliedFilters(current => ({ ...current, item: globalSearch ?? "", permit: permitSearch ?? "" })); setPage(1); } }, [location]);
  const commonPageInput = useMemo(() => ({ projectId: movementActiveProjectId ?? undefined, page, pageSize: 50, itemSearch: appliedFilters.item || undefined, permitSearch: appliedFilters.permit || undefined, purposeSearch: appliedFilters.purpose || undefined, fromDate: isReturnsToday ? today() : (appliedFilters.from || undefined), toDate: isReturnsToday ? today() : (appliedFilters.to || undefined) }), [movementActiveProjectId, page, appliedFilters, isReturnsToday]);
  const transfersPageInput = useMemo(() => ({ ...commonPageInput, transferTypeSearch: isReturnsToday ? "مرتجع" : undefined }), [commonPageInput, isReturnsToday]);
  const additionsPageInput = useMemo(() => ({ ...commonPageInput, supplierId: appliedFilters.supplier === "all" ? undefined : Number(appliedFilters.supplier) }), [commonPageInput, appliedFilters.supplier]);
  const disbursementsPageInput = useMemo(() => ({ ...commonPageInput, customerId: appliedFilters.customer === "all" ? undefined : Number(appliedFilters.customer) }), [commonPageInput, appliedFilters.customer]);
  // The server resolves the active project from the session, so the project
  // id is intentionally not part of these query inputs. Pause movement reads
  // while switching, then re-enable them only after the new project is ready;
  // this prevents React Query from reusing the previous project's rows.
  const movementProjectReady = isMovementProjectReady({
    projectsAvailable: movementActiveProjectState.projectsAvailable,
    isLoading: movementActiveProjectState.isLoading,
    isSwitching: movementActiveProjectState.isSwitching,
    activeProjectId: movementActiveProjectId,
  });
  const movementQueryOptions = {
    placeholderData: (previousData: any) => previousData,
    retry: 2,
    retryDelay: (attempt: number) => Math.min(1000 * 2 ** attempt, 4000),
  };
  const additions = trpc.additions.listPaged.useQuery(additionsPageInput, { ...movementQueryOptions, enabled: kind === "additions" && movementProjectReady });
  const disbursements = trpc.disbursements.listPaged.useQuery(disbursementsPageInput, { ...movementQueryOptions, enabled: kind === "disbursements" && movementProjectReady });
  const transfers = trpc.transfers.listPaged.useQuery(transfersPageInput, { ...movementQueryOptions, enabled: kind === "transfers" && movementProjectReady });
  const utils = trpc.useUtils(); const cancelAddition = trpc.additions.cancel.useMutation(); const cancelDisbursement = trpc.disbursements.cancel.useMutation(); const cancelTransfer = trpc.transfers.cancel.useMutation(); const permanentlyDeleteAddition = trpc.additions.permanentlyDeleteCanceled.useMutation(); const permanentlyDeleteDisbursement = trpc.disbursements.permanentlyDeleteCanceled.useMutation(); const permanentlyDeleteTransfer = trpc.transfers.permanentlyDeleteCanceled.useMutation();
  const permissions = trpc.permissions.mine.useQuery();
  const preferences = trpc.preferences.get.useQuery();
  const updatePreferences = trpc.preferences.update.useMutation({ onSuccess: () => toast.success("تم حفظ ترتيب الأعمدة لهذا المستخدم"), onError: () => toast.error("تعذر حفظ ترتيب الأعمدة") });
  const activeQuery = kind === "additions" ? additions : kind === "disbursements" ? disbursements : transfers;
  // Keep the current page visible while the next page is loading. This avoids
  // replacing a working table with a generic error state during a transient
  // request failure or a slow mobile connection.
  const query = activeQuery;
  const permitDetails = trpc.reports.permitDetails.useQuery({ permitNumber: selectedPermit || "__none__" }, { enabled: Boolean(selectedPermit) });
  const rows = useMemo(() => ((query.data?.rows ?? []).filter(row => Boolean(row && typeof row === "object"))) as MovementRow[], [query.data]);
  const cancellationAudits = trpc.governance.movementCancellations.useQuery(undefined, { enabled: user?.role === "admin" });
  const cancellationAuditByMovement = useMemo(() => {
    const result = new Map<string, { reason: string; userName: string; balanceBefore?: unknown; balanceAfter?: unknown; warehouseBefore?: unknown; warehouseAfter?: unknown }>();
    for (const audit of cancellationAudits.data ?? []) {
      if (audit.action !== "cancel_movement") continue;
      let details: any = audit.details;
      if (typeof details === "string") { try { details = JSON.parse(details); } catch { details = {}; } }
      result.set(`${audit.entity}:${audit.entityId}`, { reason: String(details?.reason ?? "سبب الإلغاء غير متاح"), userName: String(audit.userName ?? "غير محدد"), balanceBefore: details?.balanceBefore, balanceAfter: details?.balanceAfter, warehouseBefore: details?.warehouseBefore, warehouseAfter: details?.warehouseAfter });
    }
    return result;
  }, [cancellationAudits.data]);
  const movementAuditEntity = kind === "additions" ? "addition" : kind === "disbursements" ? "disbursement" : "transfer";
  const getCancellationAudit = (row: MovementRow) => cancellationAuditByMovement.get(`${movementAuditEntity}:${row.id}`);
  const purposeOptions = useMemo(() => Array.from(rows.reduce((counts, row) => { const value = String(kind === "additions" ? row.purpose ?? "" : kind === "disbursements" ? formatDisbursementPurpose(row.disburseType) : row.notes ?? "").trim(); if (value) counts.set(value, (counts.get(value) ?? 0) + 1); return counts; }, new Map<string, number>()).entries()).map(([value, count]) => ({ value, count })).sort((left, right) => left.value.localeCompare(right.value, "ar-EG")), [rows, kind]);
  const suppliers = trpc.suppliers.list.useQuery(undefined, { enabled: kind === "additions" });
  const customers = trpc.customers.list.useQuery(undefined, { enabled: kind === "disbursements" });
  const settings = trpc.settings.list.useQuery();
  const supplierById = useMemo(() => new Map((suppliers.data ?? []).map(item => [item.id, item.name])), [suppliers.data]);
  const customerById = useMemo(() => new Map((customers.data ?? []).map(item => [item.id, item.name])), [customers.data]);
  const defaultSupplierName = settings.data?.find(item => item.key === "report_default_supplier")?.value?.trim() || "غير محدد";
  const defaultCustomerName = settings.data?.find(item => item.key === "report_default_customer")?.value?.trim() || "غير محدد";
  const visibleRows = rows;
  const totalRows = query.data?.total ?? 0; const totalQuantity = query.data?.totalQuantity ?? 0; const totalValue = query.data?.totalValue ?? 0; const totalScopeLabel = getMovementTotalsScopeLabel(appliedFilters); const pageCount = query.data?.pageCount ?? 1;
  const canViewMovementFinancialDetails = permissions.data?.allowedReports.includes("warehouse-financial-details") ?? false;
  const showMovementFinancialDetails = canViewMovementFinancialDetails && movementFinancialPreferenceVisible;
  const applyFilters = () => { const next = { supplier: supplierFilter, customer: customerFilter, item: itemFilter, permit: permitFilter, purpose: purposeFilter, from: fromDate, to: toDate }; setAppliedFilters(next); setPage(1); try { window.localStorage.setItem(`smart-inventory-last-filters:${kind}`, JSON.stringify(next)); } catch { /* storage is optional */ } toast.success("تم حفظ الفلاتر الأخيرة لهذه الشاشة"); };
  const clearFilters = () => { const next = { supplier: "all", customer: "all", item: "", permit: "", purpose: "", from: "", to: "" }; setSupplierFilter("all"); setCustomerFilter("all"); setItemFilter(""); setPermitFilter(""); setPurposeFilter(""); setFromDate(""); setToDate(""); setAppliedFilters(next); setPage(1); try { window.localStorage.removeItem(`smart-inventory-last-filters:${kind}`); } catch { /* storage is optional */ } };
  const applyInlineMovementFilter = (field: "item" | "permit", value: string) => { const normalized = normalizeVoiceSearchText(String(value ?? "").trim()); if (!normalized) return; const next = { ...appliedFilters, [field]: normalized }; setItemFilter(field === "item" ? normalized : appliedFilters.item); setPermitFilter(field === "permit" ? normalized : appliedFilters.permit); setAppliedFilters(next); setPage(1); };
  const activeFilterLabels = [appliedFilters.item ? `الصنف: ${appliedFilters.item}` : "", appliedFilters.permit ? `الإذن: ${appliedFilters.permit}` : "", appliedFilters.purpose ? `البيان: ${appliedFilters.purpose}` : "", appliedFilters.from ? `من: ${appliedFilters.from}` : "", appliedFilters.to ? `إلى: ${appliedFilters.to}` : "", kind === "additions" && appliedFilters.supplier !== "all" ? `المورد: ${supplierById.get(Number(appliedFilters.supplier)) || appliedFilters.supplier}` : "", kind === "disbursements" && appliedFilters.customer !== "all" ? `الجهة: ${customerById.get(Number(appliedFilters.customer)) || appliedFilters.customer}` : ""].filter(Boolean);
  const movementPdfTitle = withReportProject(kind === "additions" ? "تقرير نتائج بحث الإضافات - Smart Inventory" : kind === "disbursements" ? "تقرير نتائج بحث الصرف - Smart Inventory" : "تقرير نتائج بحث المرتجعات والتحويلات - Smart Inventory", movementActiveProjectName);
  function movementExportRowsForExcel(sourceRows: MovementRow[] = visibleRows) {
    return sourceRows.map(row => {
      const supplierName = String(row.supplier || supplierById.get(Number(row.supplierId)) || defaultSupplierName);
      const customerName = String(row.destination || customerById.get(Number(row.customerId)) || defaultCustomerName);
      const itemName = String(row.itemName || row.name || "الصنف غير محدد");
      const movementType = kind === "additions" ? `توريد من: ${supplierName}` : kind === "disbursements" ? `صرف إلى: ${customerName}` : row.transferType === "مرتجع من عميل" ? "مرتجع من عميل" : row.transferType === "مرتجع" ? "مرتجع" : `تحويل داخلي${row.toStore ? ` إلى: ${row.toStore}` : ""}`;
      return { id: row.id, type: movementType, date: inventoryDateKey(row.date), eznNum: row.eznNum, itemCode: row.itemCode, name: itemName, quantity: Number(row.quantity ?? 0), detail: kind === "transfers" ? (row.disburseType || row.notes || "—") : movementDetail(row), purpose: kind === "additions" ? (row.purpose || "") : kind === "disbursements" ? (row.disburseType || "") : "", additionPurpose: kind === "additions" ? (row.purpose || "") : "", disbursementPurpose: kind === "disbursements" ? (row.disburseType || "") : "", returnPurpose: kind === "transfers" && String(row.transferType || "").includes("مرتجع") ? (row.notes || "") : "", unitPrice: Number(row.unitPrice ?? 0), totalValue: Number(row.totalValue ?? Number(row.quantity ?? 0) * Number(row.unitPrice ?? 0)), documentImageUrl: row.documentImageUrl ?? null, sourceParty: supplierName, destinationParty: customerName, fromStore: row.fromStore || "", toStore: row.toStore || "" };
    });
  }
  async function loadAllFilteredRows() {
    const rowsForExport: MovementRow[] = [];
    const exportPageSize = 50;
    let nextPage = 1;
    let exportPageCount = 1;
    while (nextPage <= exportPageCount) {
      const result = kind === "additions"
        ? await utils.additions.listPaged.fetch({ ...additionsPageInput, page: nextPage, pageSize: exportPageSize })
        : kind === "disbursements"
          ? await utils.disbursements.listPaged.fetch({ ...disbursementsPageInput, page: nextPage, pageSize: exportPageSize })
          : await utils.transfers.listPaged.fetch({ ...transfersPageInput, page: nextPage, pageSize: exportPageSize });
      rowsForExport.push(...(result.rows as MovementRow[]));
      exportPageCount = Math.max(1, Number(result.pageCount ?? 1));
      if (nextPage >= exportPageCount || !result.rows.length) break;
      nextPage += 1;
    }
    return rowsForExport;
  }
  async function exportMovementExcel() {
    try {
      const rowsForExport = await loadAllFilteredRows();
      if (!rowsForExport.length) { toast.info("لا توجد نتائج مطابقة للتصدير"); return; }
      const blob = await buildExcelFileBlob(movementExportRowsForExcel(rowsForExport), "movements", { columns: selectedPdfColumns, includeDetail: kind === "transfers" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a"); link.href = url; link.download = withReportProjectFile(`${kind === "transfers" ? "smart-inventory-transfers-returns-search" : kind === "additions" ? "smart-inventory-additions-search" : "smart-inventory-disbursements-search"}.xlsx`, movementActiveProjectName); link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      toast.success("تم تصدير نتائج البحث إلى Excel");
    } catch (error: any) { toast.error(error?.message || "تعذر تصدير نتائج البحث إلى Excel"); }
  }
  async function openMovementPdfPreview() {
    if (movementPdfBuilding) return;
    setMovementPdfBuilding(true);
    setMovementPdfProgress(8);
    setMovementPdfEtaSeconds(null);
    const startedAt = performance.now();
    const progressTimer = window.setInterval(() => {
      setMovementPdfProgress(current => Math.min(88, current + 4));
      const elapsed = Math.max(0.05, (performance.now() - startedAt) / 1000);
      setMovementPdfEtaSeconds(Math.max(1, Math.ceil(elapsed * 2)));
    }, 240);
    try {
      const rowsForExport = await loadAllFilteredRows();
      if (!rowsForExport.length) { toast.info("لا توجد نتائج مطابقة للتصدير"); return; }
      const logo = resolveCompanyLogoUrl(settings.data?.find(item => item.key === "company_logo_url")?.value);
      const exportRows = rowsForExport.map(row => {
        const supplierName = String(row.supplier || supplierById.get(Number(row.supplierId)) || defaultSupplierName);
        const customerName = String(row.destination || customerById.get(Number(row.customerId)) || defaultCustomerName);
        const itemName = String(row.itemName || row.name || "الصنف غير محدد");
        const movementType = kind === "additions" ? `توريد من: ${supplierName}` : kind === "disbursements" ? `صرف إلى: ${customerName}` : row.transferType === "مرتجع من عميل" ? "مرتجع من عميل" : row.transferType === "مرتجع" ? "مرتجع" : `تحويل داخلي${row.toStore ? ` إلى: ${row.toStore}` : ""}`;
        return { id: row.id, type: movementType, date: inventoryDateKey(row.date), eznNum: row.eznNum, itemCode: row.itemCode, name: itemName, quantity: Number(row.quantity ?? 0), detail: kind === "transfers" ? (row.disburseType || row.notes || "—") : movementDetail(row), purpose: kind === "additions" ? (row.purpose || "") : kind === "disbursements" ? (row.disburseType || "") : "", additionPurpose: kind === "additions" ? (row.purpose || "") : "", disbursementPurpose: kind === "disbursements" ? (row.disburseType || "") : "", returnPurpose: kind === "transfers" && String(row.transferType || "").includes("مرتجع") ? (row.notes || "") : "", unitPrice: Number(row.unitPrice ?? 0), totalValue: Number(row.totalValue ?? Number(row.quantity ?? 0) * Number(row.unitPrice ?? 0)), documentImageUrl: row.documentImageUrl ?? null, sourceParty: supplierName, destinationParty: customerName, fromStore: row.fromStore || "", toStore: row.toStore || "" };
      });
      const totalQuantity = exportRows.reduce((sum, row) => sum + Number(row.quantity ?? 0), 0);
      const partyValues = Array.from(new Set(exportRows.map(row => kind === "additions" ? row.sourceParty : kind === "disbursements" ? row.destinationParty : `${row.fromStore || "غير محدد"} → ${row.toStore || "غير محدد"}`)));
      const partyLabel = partyValues.length === 1 ? (kind === "additions" ? `المورد: ${partyValues[0]}` : kind === "disbursements" ? `جهة الصرف إلى: ${partyValues[0]}` : `تحويل من: ${partyValues[0]?.split(" → ")[0]} إلى: ${partyValues[0]?.split(" → ")[1]}`) : "الجهة: جهات متعددة";
      const pdfColumns = selectedPdfColumns;
      const doc = await buildMovementPdf(exportRows, { columns: pdfColumns, logo, title: movementPdfTitle, date: new Date(), summary: [partyLabel, `إجمالي الكمية المطابقة: ${formatQuantity(totalQuantity)}`] });
      const nextUrl = URL.createObjectURL(doc.output("blob"));
      setMovementPdfPreviewUrl(current => { if (current) URL.revokeObjectURL(current); return nextUrl; });
    } catch (error: any) {
      toast.error(error?.message || "تعذر تجهيز معاينة PDF العربية");
    } finally { window.clearInterval(progressTimer); setMovementPdfProgress(100); setMovementPdfEtaSeconds(0); window.setTimeout(() => { setMovementPdfBuilding(false); setMovementPdfProgress(0); setMovementPdfEtaSeconds(null); }, 450); }
  }
  function closeMovementPdfPreview() { setMovementPdfPage(1); setMovementPdfPageCount(1); setMovementPdfZoom(1); setMovementPdfPreviewUrl(current => { if (current) URL.revokeObjectURL(current); return null; }); }
  function downloadMovementPdfPreview() { if (!movementPdfPreviewUrl) return; const link = document.createElement("a"); link.href = movementPdfPreviewUrl; link.download = withReportProjectFile(`${kind === "additions" ? "smart-inventory-additions-search" : kind === "disbursements" ? "smart-inventory-disbursements-search" : "smart-inventory-transfers-returns-search"}.pdf`, movementActiveProjectName); link.click(); }
  function printMovementPdfPreview() { if (!movementPdfPreviewUrl) return; const popup = window.open(`${movementPdfPreviewUrl}#page=${movementPdfPage}`, "_blank", "noopener,noreferrer"); if (!popup) { toast.error("تعذر فتح نافذة الطباعة؛ اسمح بالنوافذ المنبثقة ثم حاول مرة أخرى"); return; } popup.focus(); window.setTimeout(() => popup.print(), 700); }
  function openMovementPdfExternally() { if (!movementPdfPreviewUrl) return; const popup = window.open(movementPdfPreviewUrl, "_blank", "noopener,noreferrer"); if (!popup) toast.error("تعذر فتح المعاينة الخارجية؛ اسمح بالنوافذ المنبثقة ثم حاول مرة أخرى"); }
  function togglePdfColumn(column: ExportColumnKey) { setSelectedPdfColumns(current => current.includes(column) ? current.filter(item => item !== column) : [...current, column]); }
  function saveColumnOrder(order: ExportColumnKey[]) { const currentOrders = preferences.data?.reportColumnOrder ?? {}; updatePreferences.mutate({ quickActions: preferences.data?.quickActions ?? ["/additions", "/disbursements", "/transfers"], hapticEnabled: preferences.data?.hapticEnabled ?? true, reportColumnOrder: { ...currentOrders, [columnPreferenceKey]: order } }); }
  function movePdfColumn(dragged: ExportColumnKey, target: ExportColumnKey) { if (dragged === target) return; setSelectedPdfColumns(current => { const next = [...current]; const from = next.indexOf(dragged); const to = next.indexOf(target); if (from < 0 || to < 0) return current; next.splice(from, 1); next.splice(to, 0, dragged); saveColumnOrder(next); return next; }); }
  function openColumnChooser(target: "pdf" | "excel") { setColumnExportTarget(target); const saved = preferences.data?.reportColumnOrder?.[columnPreferenceKey] ?? []; const normalized = saved.filter(column => movementColumns.includes(column as never)) as ExportColumnKey[]; setSelectedPdfColumns(normalized.length ? normalized : [...movementColumns]); setPdfColumnsOpen(true); }
  async function confirmColumnChoice() { if (!selectedPdfColumns.length) { toast.error("اختر عموداً واحداً على الأقل"); return; } saveColumnOrder(selectedPdfColumns); setPdfColumnsOpen(false); if (columnExportTarget === "excel") await exportMovementExcel(); else await openMovementPdfPreview(); }
  useEffect(() => { const saved = preferences.data?.reportColumnOrder?.[columnPreferenceKey] ?? []; const normalized = saved.filter(column => movementColumns.includes(column as never)) as ExportColumnKey[]; if (normalized.length) setSelectedPdfColumns(normalized); }, [preferences.data, columnPreferenceKey]);
  useEffect(() => { const saved = preferences.data?.reportColumnOrder?.["movement-financial-columns-v1"] ?? []; setMovementFinancialPreferenceVisible(canViewMovementFinancialDetails && saved.includes("visible")); }, [canViewMovementFinancialDetails, preferences.data?.reportColumnOrder]);
  useEffect(() => { const sync = (event: Event) => setMovementFinancialPreferenceVisible(Boolean((event as CustomEvent<boolean>).detail)); window.addEventListener("smart-inventory-movement-financial-details", sync); return () => window.removeEventListener("smart-inventory-movement-financial-details", sync); }, []);
  useEffect(() => () => { if (movementPdfPreviewUrl) URL.revokeObjectURL(movementPdfPreviewUrl); }, [movementPdfPreviewUrl]);
  useEffect(() => {
    if (!movementPdfPreviewUrl || movementPdfBuilding) return;
    const iframe = document.querySelector<HTMLIFrameElement>('iframe[title="معاينة نتائج البحث PDF"]');
    const parent = iframe?.parentElement;
    if (!parent) return;
    const host = document.createElement("div");
    host.className = "absolute inset-0 z-20 h-full w-full bg-slate-100";
    parent.classList.add("relative");
    parent.appendChild(host);
    const root = createRoot(host);
    root.render(<Suspense fallback={<div className="flex h-full items-center justify-center gap-2 text-sm font-bold text-slate-500"><Loader2 className="h-5 w-5 animate-spin" />جارٍ فتح عارض PDF الداخلي…</div>}><div className="flex h-full min-h-[48vh] flex-col md:min-h-[70vh]"><div className="flex flex-wrap items-center justify-center gap-2 border-b border-[#dce7ee] bg-white px-3 py-2" dir="rtl"><button type="button" onClick={() => setMovementPdfPage(value => Math.max(1, value - 1))} disabled={movementPdfPage <= 1} className="rounded-lg border border-[#b9d4d9] px-3 py-1.5 text-xs font-bold text-[#0d4f62] disabled:opacity-40">السابقة</button><span className="min-w-24 text-center text-xs font-black text-[#0d4f62]">صفحة {movementPdfPage} من {movementPdfPageCount}</span><button type="button" onClick={() => setMovementPdfPage(value => Math.min(movementPdfPageCount, value + 1))} disabled={movementPdfPage >= movementPdfPageCount} className="rounded-lg border border-[#b9d4d9] px-3 py-1.5 text-xs font-bold text-[#0d4f62] disabled:opacity-40">التالية</button><span className="mx-1 h-5 w-px bg-[#dce7ee]" /><button type="button" onClick={() => setMovementPdfZoom(value => Math.max(0.75, Number((value - 0.1).toFixed(2))))} disabled={movementPdfZoom <= 0.75} className="rounded-lg border border-[#b9d4d9] px-3 py-1.5 text-xs font-bold text-[#0d4f62] disabled:opacity-40">−</button><span className="min-w-12 text-center text-xs font-black text-[#0d4f62]">{Math.round(movementPdfZoom * 100)}%</span><button type="button" onClick={() => setMovementPdfZoom(value => Math.min(1.75, Number((value + 0.1).toFixed(2))))} disabled={movementPdfZoom >= 1.75} className="rounded-lg border border-[#b9d4d9] px-3 py-1.5 text-xs font-bold text-[#0d4f62] disabled:opacity-40">+</button></div><div className="min-h-0 flex-1 overflow-auto"><PdfPageCanvas url={movementPdfPreviewUrl} pageNumber={movementPdfPage} zoom={movementPdfZoom} onPageCount={count => { setMovementPdfPageCount(count); setMovementPdfPage(value => Math.min(value, count)); }} /></div></div></Suspense>);
    return () => { root.unmount(); host.remove(); parent.classList.remove("relative"); };
  }, [movementPdfPreviewUrl, movementPdfBuilding, movementPdfPage, movementPdfPageCount, movementPdfZoom]);
  useEffect(() => {
    if (!movementPdfPreviewUrl) return;
    let shareButton: HTMLButtonElement | null = null;
    let columnsButton: HTMLButtonElement | null = null;
    const attachToolbarButtons = () => {
      const iframe = document.querySelector<HTMLIFrameElement>('iframe[title="معاينة نتائج البحث PDF"]');
      const dialog = iframe?.closest<HTMLElement>('[role="dialog"], [data-slot="dialog-content"]');
      const toolbar = dialog?.querySelector<HTMLElement>(".pdf-action-toolbar");
      if (!toolbar) return;
      if (!toolbar.querySelector('[data-movement-pdf-share="true"]')) {
        shareButton = document.createElement("button");
        shareButton.type = "button";
        shareButton.dataset.movementPdfShare = "true";
        shareButton.title = "مشاركة ملف PDF";
        shareButton.className = "inline-flex items-center justify-center gap-2 rounded-xl border border-[#0d806c] px-3 text-sm font-bold text-[#0d806c]";
        shareButton.innerHTML = "↗ مشاركة PDF";
        shareButton.addEventListener("click", () => { void sharePdfFile(movementPdfPreviewUrl, movementPdfTitle, withReportProjectFile(`${kind === "additions" ? "smart-inventory-additions-search" : kind === "disbursements" ? "smart-inventory-disbursements-search" : "smart-inventory-transfers-returns-search"}.pdf`, movementActiveProjectName)); });
        toolbar.insertBefore(shareButton, toolbar.lastElementChild);
      }
      if (!toolbar.querySelector('[data-movement-pdf-columns="true"]')) {
        columnsButton = document.createElement("button");
        columnsButton.type = "button";
        columnsButton.dataset.movementPdfColumns = "true";
        columnsButton.title = "تغيير أعمدة PDF";
        columnsButton.dataset.tooltip = "اختيار وترتيب أعمدة تقرير PDF";
        columnsButton.className = "inline-flex items-center justify-center gap-2 rounded-xl border border-[#b9d4d9] px-3 text-sm font-bold text-[#0d4f62]";
        columnsButton.innerHTML = "☷ تغيير الأعمدة";
        columnsButton.addEventListener("click", () => { setColumnExportTarget("pdf"); setPdfColumnsOpen(true); });
        toolbar.insertBefore(columnsButton, toolbar.lastElementChild);
      }
    };
    const observer = new MutationObserver(attachToolbarButtons);
    observer.observe(document.body, { childList: true, subtree: true });
    attachToolbarButtons();
    return () => { observer.disconnect(); shareButton?.remove(); columnsButton?.remove(); };
  }, [movementPdfPreviewUrl, movementPdfTitle, kind]);
  const movementDetail = (row: MovementRow) => resolveMovementDetail(kind, row, supplierById, customerById);
  const permitDetailRows = useMemo(() => {
    const data = permitDetails.data;
    if (!data) return [] as Array<{ type: string; row: any }>;
    return [
      ...data.additions.map(row => ({ type: "إضافة", row })),
      ...data.disbursements.map(row => ({ type: "صرف", row })),
      ...data.transfers.map(row => ({ type: String(row.transferType || "تحويل"), row })),
    ].sort((left, right) => String(left.row.date).localeCompare(String(right.row.date)) || Number(left.row.id) - Number(right.row.id));
  }, [permitDetails.data]);
  useEffect(() => {
    if (!totalRows) return;
    const movementTable = Array.from(document.querySelectorAll("table")).find(table => {
      const headings = Array.from(table.querySelectorAll("th")).map(cell => cell.textContent?.trim());
      return headings.includes("رقم الإذن") && headings.includes("الكمية") && table.classList.contains("movement-data-table");
    });
    const scroller = movementTable?.closest<HTMLElement>(".overflow-x-auto");
    const hostParent = scroller?.parentElement;
    if (!movementTable || !scroller || !hostParent) return;
    const previousZoom = movementTable.style.zoom;
    const previousTouchAction = scroller.style.touchAction;
    movementTable.style.zoom = movementTableZoom === 1 ? previousZoom : String(movementTableZoom);
    scroller.classList.add("movement-table-scroller");
    scroller.style.touchAction = "pan-x pan-y";
    const distance = (touches: TouchList) => touches.length >= 2 ? Math.hypot(touches[1].clientX - touches[0].clientX, touches[1].clientY - touches[0].clientY) : 0;
    const onTouchStart = (event: TouchEvent) => { const startDistance = distance(event.touches); if (startDistance) movementTablePinchRef.current = { distance: startDistance, zoom: movementTableZoom }; };
    const onTouchMove = (event: TouchEvent) => { const pinch = movementTablePinchRef.current; const nextDistance = distance(event.touches); if (!pinch || !nextDistance) return; event.preventDefault(); setMovementTableZoom(getMovementTablePinchZoom(pinch.zoom, pinch.distance, nextDistance)); };
    const onTouchEnd = (event: TouchEvent) => { if (event.touches.length < 2) movementTablePinchRef.current = null; };
    scroller.addEventListener("touchstart", onTouchStart, { passive: false });
    scroller.addEventListener("touchmove", onTouchMove, { passive: false });
    scroller.addEventListener("touchend", onTouchEnd, { passive: true });
    scroller.addEventListener("touchcancel", onTouchEnd, { passive: true });
    const host = document.createElement("div");
    host.className = "movement-table-zoom-toolbar";
    host.dataset.movementTableZoom = kind;
    // اجعل الأدوات شقيقة للجدول وفوقه حتى لا تختفي خارج مجال العرض
    // عندما يتغير zoom الجدول على شاشة الكمبيوتر.
    hostParent.insertBefore(host, scroller);
    const root = createRoot(host);
    const setZoom = (next: number) => setMovementTableZoom(clampMovementTableZoom(next));
    root.render(<div role="group" aria-label="أدوات تكبير جدول الحركات" className="flex flex-wrap items-center justify-between gap-3 border-t border-[#edf2f5] bg-[#fbfdff] px-5 py-3" dir="rtl"><p className="text-xs font-bold text-slate-500">استخدم إصبعين للتكبير والتصغير داخل الجدول</p><div className="flex items-center gap-2"><button type="button" onClick={() => setZoom(movementTableZoom - movementTableZoomLimits.step)} disabled={movementTableZoom <= movementTableZoomLimits.min} aria-label="تصغير الجدول" className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[#b9d4d9] bg-white text-[#0d4f62] hover:bg-[#eef7f7] disabled:cursor-not-allowed disabled:opacity-40"><ZoomOut className="h-4 w-4" /></button><span aria-live="polite" className="min-w-14 text-center text-xs font-black text-[#0d4f62]">{Math.round(movementTableZoom * 100)}%</span><button type="button" onClick={() => setZoom(movementTableZoom + movementTableZoomLimits.step)} disabled={movementTableZoom >= movementTableZoomLimits.max} aria-label="تكبير الجدول" className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[#0d7180] bg-white text-[#0d7180] hover:bg-[#eef7f7] disabled:cursor-not-allowed disabled:opacity-40"><ZoomIn className="h-4 w-4" /></button><button type="button" onClick={() => setMovementTableZoom(1)} disabled={movementTableZoom === 1} className="inline-flex h-9 items-center gap-1 rounded-xl border border-[#b9d4d9] bg-white px-3 text-xs font-black text-[#0d4f62] hover:bg-[#eef7f7] disabled:cursor-not-allowed disabled:opacity-40"><RotateCcw className="h-3.5 w-3.5" />إعادة</button></div></div>);
    window.requestAnimationFrame(() => window.dispatchEvent(new CustomEvent<HTMLTableElement>("smart-table-refresh", { detail: movementTable })));
    return () => { movementTable.style.zoom = previousZoom; scroller.classList.remove("movement-table-scroller"); scroller.style.touchAction = previousTouchAction; scroller.removeEventListener("touchstart", onTouchStart); scroller.removeEventListener("touchmove", onTouchMove); scroller.removeEventListener("touchend", onTouchEnd); scroller.removeEventListener("touchcancel", onTouchEnd); root.unmount(); host.remove(); };
  }, [kind, totalRows, movementTableZoom]);
  useEffect(() => {
    const quantityLabel = Array.from(document.querySelectorAll("p")).find(element => ["إجمالي الكميات", "إجمالي الكميات — كل الحركات", "إجمالي الكميات — نتائج البحث"].includes(element.textContent?.trim() || ""));
    const valueLabel = Array.from(document.querySelectorAll("p")).find(element => ["حالة التحقق", "إجمالي القيمة — كل الحركات", "إجمالي القيمة — نتائج البحث"].includes(element.textContent?.trim() || ""));
    if (quantityLabel?.nextElementSibling) {
      quantityLabel.textContent = `إجمالي الكميات — ${totalScopeLabel}`;
      quantityLabel.nextElementSibling.textContent = formatQuantity(totalQuantity);
    }
    if (valueLabel?.nextElementSibling) {
      valueLabel.textContent = `إجمالي القيمة — ${totalScopeLabel}`;
      valueLabel.nextElementSibling.textContent = `${formatQuantity(totalValue)} ج.م`;
      valueLabel.nextElementSibling.className = "mt-1 text-2xl font-black text-[#0d806c]";
    }
  }, [totalQuantity, totalValue, totalRows, totalScopeLabel, showMovementFinancialDetails]);
  async function remove(row: MovementRow) {
    if (user?.role !== "admin") { toast.error("إلغاء الحركات متاح للمسؤول فقط"); return; }
    if (isMovementCancellationReversal(row) || getCancellationAudit(row)) { toast.error("هذه الحركة ملغاة أو قيد عكسي ولا يمكن إلغاؤها مرة أخرى"); return; }
    const answer = window.prompt(`أدخل سبب إلغاء الحركة ${row.eznNum} (5 أحرف على الأقل):`);
    if (answer === null) return;
    const reason = answer.trim();
    if (reason.length < 5) { toast.error("سبب الإلغاء مطلوب، ويجب ألا يقل عن 5 أحرف"); return; }
    if (!window.confirm("سيُنشأ قيد عكسي موثق ولن يُحذف السجل الأصلي. هل تريد المتابعة؟")) return;
    try {
      let result: any;
      if (kind === "additions") result = await cancelAddition.mutateAsync({ id: row.id, reason });
      if (kind === "disbursements") result = await cancelDisbursement.mutateAsync({ id: row.id, reason });
      if (kind === "transfers") result = await cancelTransfer.mutateAsync({ id: row.id, reason });
      await Promise.all([query.refetch(), cancellationAudits.refetch(), utils.dashboard.summary.invalidate(), utils.items.list.invalidate(), utils.items.warehouseStocks.invalidate()]);
      const before = result?.warehouseBefore ?? result?.balanceBefore;
      const after = result?.warehouseAfter ?? result?.balanceAfter;
      toast.success(before !== undefined && after !== undefined ? `تم الإلغاء بقيد عكسي موثق. الرصيد قبل: ${formatQuantity(Number(before))} · بعد: ${formatQuantity(Number(after))}` : "تم الإلغاء بقيد عكسي موثق وحُفظ السبب في سجل التدقيق.");
    } catch (error: any) { toast.error(error?.message || "تعذر إلغاء الحركة"); }
  }
  async function permanentlyDelete(row: MovementRow) {
    if (user?.role !== "admin") { toast.error("الحذف النهائي متاح للمسؤول فقط"); return; }
    if (!getCancellationAudit(row)) { toast.error("لا يمكن الحذف النهائي إلا لإذن ملغى موثقًا"); return; }
    if (!window.confirm(`تحذير: سيتم حذف الإذن ${row.eznNum} وقيده العكسي وسجل التدقيق نهائيًا. لا يمكن التراجع. هل تريد المتابعة؟`)) return;
    const confirmation = window.prompt("للتأكيد النهائي اكتب: حذف نهائي");
    if (confirmation?.trim() !== "حذف نهائي") { toast.info("تم إلغاء الحذف النهائي"); return; }
    try {
      if (kind === "additions") await permanentlyDeleteAddition.mutateAsync({ id: row.id });
      if (kind === "disbursements") await permanentlyDeleteDisbursement.mutateAsync({ id: row.id });
      if (kind === "transfers") await permanentlyDeleteTransfer.mutateAsync({ id: row.id });
      await Promise.all([query.refetch(), cancellationAudits.refetch(), utils.dashboard.summary.invalidate(), utils.items.list.invalidate(), utils.items.warehouseStocks.invalidate()]);
      toast.success("تم حذف الإذن وقيده العكسي وسجل التدقيق نهائيًا");
    } catch (error: any) { toast.error(error?.message || "تعذر تنفيذ الحذف النهائي"); }
  }
  return <DashboardLayout><BarcodeScanner open={barcodeTarget !== null} onOpenChange={open => { if (!open) setBarcodeTarget(null); }} title={barcodeTarget === "permit" ? "مسح رقم الإذن" : "مسح كود الصنف"} description={barcodeTarget === "permit" ? "وجّه الكاميرا نحو رقم الإذن أو QR الخاص به" : "وجّه الكاميرا نحو كود الصنف أو QR الخاص به"} onDetected={value => { if (barcodeTarget === "permit") setPermitFilter(value); else setItemFilter(value); setBarcodeTarget(null); }} /><div className="mx-auto w-full min-w-0 max-w-[1500px] space-y-6"><PageHeader eyebrow={meta.eyebrow} title={meta.title} description={meta.description} action={<div className="grid w-full min-w-0 max-w-full grid-cols-1 gap-2 sm:grid-cols-2 lg:flex lg:w-auto lg:flex-wrap lg:items-center"><Button type="button" variant="outline" onClick={() => setLocation("/?focus=daily-work-center")} className="h-11 rounded-xl border-[#b9d4d9] bg-white/90 px-4 font-bold text-[#0d4f62] hover:bg-[#eef7f7]"><ArrowRight className="ml-2 h-4 w-4" />مركز العمل اليومي</Button><Button variant="outline" onClick={() => setImportOpen(true)} className="modern-button h-11 rounded-xl border-[#b9d4d9] bg-white/90 px-4 font-bold text-[#0d4f62] hover:bg-[#eef7f7]"><Upload className="ml-2 h-4 w-4" />استيراد حركات</Button>{kind === "disbursements" && user && !["viewer", "reviewer", "reports"].includes(user.role ?? "") ? <Button type="button" variant="outline" onClick={() => setBatchDialogOpen(true)} className="h-11 rounded-xl border-[#0d7180] bg-white px-4 font-bold text-[#0d4f62] hover:bg-[#eef7f7]"><Package className="ml-2 h-4 w-4" />إذن متعدد الأصناف</Button> : null}<Button onClick={() => { setEditing(undefined); setDialogOpen(true); }} style={{ "--movement-accent": meta.accent } as React.CSSProperties} className="movement-page-new-button modern-button h-11 gap-2 rounded-xl px-4 font-bold text-white sm:px-5 lg:h-12 lg:px-6 lg:text-[15px]"><span className="inventory-action-icon movement-action-icon flex h-7 w-7 shrink-0 items-center justify-center rounded-lg shadow-inner lg:h-8 lg:w-8"><Icon className="h-4 w-4 lg:h-5 lg:w-5" strokeWidth={2.4} /></span>{meta.button}</Button></div>} />      <section className="rounded-[1.5rem] border border-[#dce7ee] bg-gradient-to-l from-[#f7fbfc] via-white to-[#fbfdff] p-4 shadow-[0_12px_36px_rgba(18,44,84,0.055)]">
        <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[#d08a3b]">MOVEMENT STATEMENT</p>
            <h3 className="mt-1 text-lg font-black text-[#102a43]">ملخص كشف الحركة</h3>
          </div>
          <Badge className="w-fit rounded-full border border-[#b9d4d9] bg-white px-3 py-1.5 text-[11px] font-black text-[#0d4f62]">النطاق: {totalScopeLabel}</Badge>
        </div>
        <div className={`grid gap-3 ${showMovementFinancialDetails ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
          <Card className="border-[#dce7ee] bg-white shadow-sm"><CardContent className="flex items-center gap-4 p-4"><div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#e8f1f2] text-[#0d4f62]"><Icon className="h-5 w-5" /></div><div><p className="text-xs font-bold text-slate-400">عدد الأذونات والحركات</p><p className="mt-1 text-2xl font-black text-[#102a43]">{totalRows}</p></div></CardContent></Card>
          <Card className="border-[#dce7ee] bg-white shadow-sm"><CardContent className="flex items-center gap-4 p-4"><div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#fff4df] text-[#a96821]"><ArrowDownToLine className="h-5 w-5" /></div><div><p className="text-xs font-bold text-slate-400">إجمالي الكميات</p><p className="mt-1 text-2xl font-black text-[#102a43]">{formatQuantity(totalQuantity)}</p></div></CardContent></Card>
          {showMovementFinancialDetails ? <Card className="border-[#dce7ee] bg-white shadow-sm"><CardContent className="flex items-center gap-4 p-4"><div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#e7f3f1] text-[#0d806c]"><Settings2 className="h-5 w-5" /></div><div><p className="text-xs font-bold text-slate-400">إجمالي القيمة</p><p className="mt-1 text-2xl font-black text-[#0d806c]">{formatQuantity(totalValue)} ج.م</p></div></CardContent></Card> : null}
        </div>
      </section>
      <Card className="movement-filter-card overflow-hidden rounded-[1.5rem] border-[#d6eaec] bg-white shadow-[0_18px_50px_rgba(18,44,84,0.06)]"><div className="border-b border-[#edf2f5] bg-[#fbfdff] px-5 py-4"><div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"><div><p className="flex items-center gap-2 text-sm font-black text-[#102a43]"><Search className="h-4 w-4 text-[#0d7180]" />بحث وفلاتر الحركات</p><p className="mt-1 text-xs leading-6 text-slate-400">ابحث برقم الإذن أو الصنف، ثم استخدم الفلاتر المتقدمة عند الحاجة.</p></div><Badge className="w-fit rounded-full bg-[#e8f7f6] px-3 py-1.5 text-[11px] font-black text-[#0d806c]">{visibleRows.length} نتيجة حالية</Badge></div></div><CardContent className="movement-filter-content flex flex-wrap items-end gap-3 p-5">
        <label className="min-w-56 flex-1 space-y-1 text-xs font-bold text-slate-500">بحث الصنف أو الكود<div className="flex items-center gap-2"><Input value={itemFilter} onChange={event => setItemFilter(event.target.value)} onKeyDown={event => { if (event.key === "Enter") applyFilters(); }} placeholder="اكتب اسم الصنف أو الكود" className="h-10 rounded-xl" /><Button type="button" variant="outline" size="icon" onClick={() => setBarcodeTarget("item")} className="h-10 w-10 shrink-0 rounded-xl" aria-label="مسح كود الصنف"><ScanLine className="h-4 w-4" /></Button><VoiceInputButton onText={text => setItemFilter(normalizeVoiceSearchText(text))} label="البحث الصوتي باسم الصنف أو الكود" /></div></label>
        <label className="min-w-44 flex-1 space-y-1 text-xs font-bold text-slate-500">بحث برقم الإذن<div className="flex items-center gap-2"><Input value={permitFilter} onChange={event => setPermitFilter(event.target.value)} onKeyDown={event => { if (event.key === "Enter") applyFilters(); }} placeholder="مثال: 1024 أو إذن-1024" className="h-10 rounded-xl" /><Button type="button" variant="outline" size="icon" onClick={() => setBarcodeTarget("permit")} className="h-10 w-10 shrink-0 rounded-xl" aria-label="مسح رقم الإذن"><ScanLine className="h-4 w-4" /></Button><VoiceInputButton onText={text => setPermitFilter(normalizeVoiceSearchText(text))} label="البحث الصوتي برقم الإذن" /></div></label>
        <Button type="button" onClick={applyFilters} className="h-10 rounded-xl bg-[#0d806c] px-5 font-black text-white shadow-md shadow-[#0d806c]/20 hover:bg-[#096b5a]"><Search className="ml-2 h-4 w-4" />بحث</Button>
        <Button type="button" variant="outline" onClick={() => setAdvancedFiltersOpen(value => !value)} aria-expanded={advancedFiltersOpen} className="h-10 rounded-xl border-[#b9d4d9] text-[#0d4f62]"><Filter className="ml-2 h-4 w-4" />الفلاتر المتقدمة<ChevronDown className={`mr-1 h-4 w-4 transition-transform ${advancedFiltersOpen ? "rotate-180" : ""}`} /></Button>
        <Button type="button" variant="outline" onClick={clearFilters} disabled={!activeFilterLabels.length && !itemFilter && !permitFilter} className="h-10 rounded-xl border-[#b9d4d9] text-[#0d4f62]">مسح الفلاتر</Button>
        <Button type="button" onClick={() => openColumnChooser("pdf")} disabled={!visibleRows.length || movementPdfBuilding} className="h-10 rounded-xl bg-[#a96821] px-4 font-black text-white shadow-md shadow-[#a96821]/20 hover:bg-[#8f571a]"><FileText className="ml-2 h-4 w-4" />{movementPdfBuilding ? "جاري تجهيز PDF" : "تصدير نتائج البحث PDF"}</Button>{kind === "transfers" && <Button type="button" onClick={() => openColumnChooser("excel")} disabled={!visibleRows.length} className="h-10 rounded-xl bg-[#0d806c] px-4 font-black text-white shadow-md shadow-[#0d806c]/20 hover:bg-[#096b5a]"><FileSpreadsheet className="ml-2 h-4 w-4" />تصدير نتائج البحث Excel</Button>}
      {activeFilterLabels.length ? <div className="flex w-full flex-wrap items-center gap-2 border-t border-[#edf2f5] pt-4"><span className="text-xs font-black text-slate-500">الفلاتر النشطة:</span>{activeFilterLabels.map(label => <Badge key={label} className="rounded-full border border-[#b9d4d9] bg-[#f0f8f8] px-3 py-1.5 text-[11px] font-bold text-[#0d4f62]">{label}</Badge>)}</div> : null}</CardContent></Card>
      {advancedFiltersOpen ? <div className="movement-advanced-filters flex flex-wrap items-end gap-3 rounded-2xl border border-[#dce7ee] bg-[#f8fcfd] p-4">
        <label className="min-w-56 flex-1 space-y-1 text-xs font-bold text-slate-500">{kind === "additions" ? "لِزوم الإضافة" : kind === "disbursements" ? "لِزوم الصرف" : "لِزوم الارتجاع / الملاحظات"}<select value={purposeFilter} onChange={event => setPurposeFilter(event.target.value)} className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm font-semibold text-[#102a43]"><option value="">كل القيم</option>{purposeOptions.map(option => <option key={option.value} value={option.value}>{`${option.value} (${option.count})`}</option>)}</select></label>
        <label className="space-y-1 text-xs font-bold text-slate-500">من تاريخ<Input type="date" value={fromDate} onChange={event => setFromDate(event.target.value)} className="h-10 rounded-xl" /></label><label className="space-y-1 text-xs font-bold text-slate-500">إلى تاريخ<Input type="date" value={toDate} onChange={event => setToDate(event.target.value)} className="h-10 rounded-xl" /></label>
        {kind === "additions" && <label className="min-w-48 space-y-1 text-xs font-bold text-slate-500">المورد<select value={supplierFilter} onChange={event => setSupplierFilter(event.target.value)} className="h-10 w-full rounded-xl border border-input bg-background px-3"><option value="all">كل الموردين</option>{suppliers.data?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
        {kind === "disbursements" && <label className="min-w-48 space-y-1 text-xs font-bold text-slate-500">العميل / الجهة<select value={customerFilter} onChange={event => setCustomerFilter(event.target.value)} className="h-10 w-full rounded-xl border border-input bg-background px-3"><option value="all">كل العملاء والجهات</option>{customers.data?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
        <Button type="button" onClick={applyFilters} className="h-10 rounded-xl bg-[#0d7180] px-5 font-black text-white">تطبيق الفلاتر المتقدمة</Button>
      </div> : null}
<Card className="modern-card border-0 bg-white/85 shadow-[0_10px_30px_rgba(18,44,84,0.055)] backdrop-blur-sm"><CardContent className="p-0">{query.isLoading && !query.data ? <LoadingRows columns={7} /> : query.error && !query.data ? <EmptyTable title="تعذر تحميل الحركات" description="راجع صلاحية الحساب واتصال قاعدة البيانات." icon={AlertTriangle} /> : !visibleRows.length ? <EmptyTable title={query.error ? "لا توجد نسخة محلية محفوظة" : "لا توجد حركات بعد"} description={query.error ? "اتصل بالإنترنت مرة واحدة لتحميل البيانات وحفظها محلياً." : "ابدأ بتسجيل أول حركة باستخدام الزر أعلى الصفحة."} icon={Icon} /> : <><div className="overflow-x-auto"><table className="movement-data-table table-auto w-max min-w-[780px] text-right"><thead><tr className="bg-[#fbfdff] text-[11px] font-black text-slate-400"><th className="px-6 py-4">اسم الصنف</th><th className="px-4 py-4">التاريخ</th><th className="px-4 py-4">رقم الإذن</th><th className="px-4 py-4">الكود</th><th className="px-4 py-4">الكمية</th>{kind === "additions" ? <th className="px-4 py-4">لِزوم الإضافة</th> : kind === "disbursements" ? <th className="px-4 py-4">لِزوم الصرف</th> : <th className="px-4 py-4">لِزوم الارتجاع</th>}{showMovementFinancialDetails ? <><th className="px-4 py-4">سعر الوحدة</th><th className="px-4 py-4">الإجمالي</th></> : null}<th className="px-4 py-4">صورة الإذن</th>{kind === "transfers" && <th className="px-4 py-4">التفاصيل</th>}<th className="px-6 py-4">إجراء</th></tr></thead><tbody className="divide-y divide-[#f0f4f6]">{visibleRows.map(row => <tr key={row.id} className="transition-colors hover:bg-[#fbfdff]"><td dir="auto" className="px-6 py-4 font-bold text-[#102a43] [unicode-bidi:plaintext]"><button type="button" onClick={() => applyInlineMovementFilter("item", row.itemName || row.itemCode)} className="text-right underline decoration-dotted underline-offset-4 hover:text-[#0d7180]" title="تصفية كل حركات هذا الصنف"><TableTextTooltip value={row.itemName} /></button></td><td className="px-4 py-4 text-sm text-slate-500">{formatInventoryDate(row.date)}</td><td className="px-4 py-3"><button type="button" onClick={() => setSelectedPermit(row.eznNum)} className="rounded-lg px-2 py-1 font-mono text-xs font-black text-[#0d4f62] underline decoration-dotted underline-offset-4 transition hover:bg-[#e8f7f6] hover:text-[#095d69]" title="عرض كل تفاصيل الإذن">{row.eznNum}</button>{isMovementCancellationReversal(row) ? <Badge className="mr-1 bg-slate-100 text-slate-700">قيد عكسي</Badge> : null}{getCancellationAudit(row) ? <div className="mt-1 max-w-[240px] space-y-0.5 rounded-lg bg-red-50 px-2 py-1.5 text-[10px] leading-5 text-red-800"><div className="flex items-center gap-1"><Badge className="bg-red-100 text-red-800">ملغى</Badge><span>بواسطة {getCancellationAudit(row)?.userName}</span></div><p className="break-words"><strong>السبب:</strong> {getCancellationAudit(row)?.reason}</p>{(getCancellationAudit(row)?.warehouseBefore ?? getCancellationAudit(row)?.balanceBefore) !== undefined ? <p>الرصيد قبل/بعد: {formatQuantity(Number(getCancellationAudit(row)?.warehouseBefore ?? getCancellationAudit(row)?.balanceBefore))} ← {formatQuantity(Number(getCancellationAudit(row)?.warehouseAfter ?? getCancellationAudit(row)?.balanceAfter))}</p> : null}</div> : null}</td><td className="px-4 py-4 font-mono text-xs text-slate-400"><button type="button" onClick={() => applyInlineMovementFilter("item", row.itemCode)} className="underline decoration-dotted underline-offset-4 hover:text-[#0d7180]" title="تصفية كل حركات هذا الكود">{row.itemCode}</button></td><td className="px-4 py-4 font-black" style={{ color: meta.accent }}>{formatQuantity(row.quantity)}</td><td dir="auto" className="min-w-[150px] max-w-[380px] px-5 py-4 text-sm font-semibold leading-6 text-slate-700 whitespace-normal break-words [unicode-bidi:plaintext]"><TableTextTooltip value={kind === "additions" ? (row.purpose || "—") : kind === "disbursements" ? (formatDisbursementPurpose(row.disburseType) || "—") : (row.notes || "—")} /></td>{showMovementFinancialDetails ? <><td className="px-4 py-4 text-sm font-bold text-[#0d4f62]">{formatQuantity(row.unitPrice)} ج.م</td><td className="px-4 py-4 text-sm font-black text-[#102a43]">{formatQuantity(row.totalValue)} ج.م</td></> : null}<td className="px-4 py-4">{row.documentImageUrl ? <div className="flex flex-wrap gap-1"><button type="button" onClick={() => setPermitPreview({ url: row.documentImageUrl, name: withReportProjectFile(`smart-inventory-permit-${row.eznNum || row.id}.jpg`, movementActiveProjectName) })} className="inline-flex items-center gap-1 rounded-lg bg-[#e8f1f2] px-2 py-1 text-[11px] font-bold text-[#0d4f62] hover:bg-[#d7ecef]"><ImageIcon className="h-3.5 w-3.5" />عرض الإذن</button><a href={row.documentImageUrl} download={withReportProjectFile(`smart-inventory-permit-${row.eznNum || row.id}.jpg`, movementActiveProjectName)} className="inline-flex items-center gap-1 rounded-lg bg-[#0d4f62] px-2 py-1 text-[11px] font-bold text-white hover:bg-[#0a4150]"><Download className="h-3.5 w-3.5" />تنزيل</a></div> : <span className="text-xs text-slate-300">غير مرفق</span>}</td>{kind === "transfers" && <td dir="auto" className="max-w-[220px] px-4 py-4 text-xs text-slate-400 [unicode-bidi:plaintext]"><TableTextTooltip value={row.disburseType || row.notes || "—"} /></td>}<td className="px-6 py-4"><div className="flex flex-wrap gap-1"><Button variant="ghost" size="icon" disabled={isMovementCancellationReversal(row) || Boolean(getCancellationAudit(row))} onClick={() => { setEditing(row); setDialogOpen(true); }} title={isMovementCancellationReversal(row) || getCancellationAudit(row) ? "الحركة مقفلة للتعديل" : "تعديل الحركة"} className="h-9 w-9 rounded-lg text-slate-400 hover:bg-[#e8f1f2] hover:text-[#0d4f62]"><Edit3 className="h-4 w-4" /></Button>{user?.role === "admin" && !isMovementCancellationReversal(row) && !getCancellationAudit(row) ? <Button variant="ghost" size="sm" onClick={() => void remove(row)} aria-label={`إلغاء الحركة ${row.eznNum}`} title="إلغاء موثق بقيد عكسي" disabled={cancelAddition.isPending || cancelDisbursement.isPending || cancelTransfer.isPending} className="h-9 whitespace-nowrap rounded-lg px-2 text-amber-700 hover:bg-amber-50 hover:text-amber-800"><RotateCcw className="ml-1 h-4 w-4" />إلغاء</Button> : null}{user?.role === "admin" && Boolean(getCancellationAudit(row)) ? <Button variant="ghost" size="sm" onClick={() => void permanentlyDelete(row)} aria-label={`حذف نهائي للإذن ${row.eznNum}`} title="حذف نهائي لا يمكن التراجع عنه" disabled={permanentlyDeleteAddition.isPending || permanentlyDeleteDisbursement.isPending || permanentlyDeleteTransfer.isPending} className="h-9 whitespace-nowrap rounded-lg px-2 text-red-700 hover:bg-red-50 hover:text-red-800"><Trash2 className="ml-1 h-4 w-4" />حذف نهائي</Button> : null}</div></td></tr>)}</tbody></table></div><div className="movement-table-pagination flex flex-wrap items-center justify-between gap-3 border-t border-[#d5e9ed] bg-[#f8fcfd] px-5 py-4" dir="rtl"><p className="text-xs font-black text-[#0d4f62]">عرض {(page - 1) * 50 + 1}–{Math.min(totalRows, page * 50)} من {totalRows} حركة · الصفحة {page} من {pageCount}</p><div className="flex items-center gap-2"><button type="button" onClick={() => setPage(current => Math.max(1, current - 1))} disabled={page <= 1 || query.isFetching} className="rounded-xl border border-[#93c7d1] bg-white px-4 py-2 text-xs font-black text-[#0d4f62] shadow-sm hover:bg-[#eaf8fa] disabled:cursor-not-allowed disabled:opacity-40">السابقة</button><button type="button" onClick={() => setPage(current => Math.min(pageCount, current + 1))} disabled={page >= pageCount || query.isFetching} className="rounded-xl bg-[#0d7180] px-4 py-2 text-xs font-black text-white shadow-sm hover:bg-[#095d69] disabled:cursor-not-allowed disabled:opacity-40">{query.isFetching ? "جارٍ التحميل" : "التالية"}</button></div></div></>}</CardContent></Card>{activeFilterLabels.length ? <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#b9d4d9] bg-[#f4fafb] px-4 py-3 text-xs" aria-label="الفلاتر المطبقة"><span className="font-black text-[#0d4f62]">الفلاتر الحالية:</span>{activeFilterLabels.map(label => <Badge key={label} variant="outline" className="rounded-full border-[#9fcbd0] bg-white text-[#0d4f62]">{label}</Badge>)}<button type="button" onClick={clearFilters} className="mr-auto font-black text-[#bd5147] underline underline-offset-4">إلغاء الكل</button></div> : null}{/* movement dialogs */}<Drawer open={Boolean(selectedPermit)} onOpenChange={open => { if (!open) setSelectedPermit(null); }}><DrawerContent className="max-h-[92vh] w-[calc(100vw-2rem)] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-3xl bg-white p-0 sm:w-[min(96vw,1100px)] sm:max-w-5xl lg:w-[min(94vw,1600px)] lg:max-w-[1600px]" dir="rtl"><DrawerTitle className="sr-only">تفاصيل الإذن</DrawerTitle><DialogHeader className="border-b border-[#e5eef1] bg-gradient-to-l from-[#eef8f7] to-white px-6 py-5"><DialogTitle className="flex items-center gap-2 text-xl font-black text-[#102a43]"><FileText className="h-5 w-5 text-[#0d7180]" />تفاصيل الإذن رقم {selectedPermit || ""}</DialogTitle><DialogDescription>تم تجميع كل البنود المرتبطة بهذا الرقم من جداول الإضافة والصرف والتحويل والمرتجع.</DialogDescription></DialogHeader>{permitDetails.isLoading ? <div className="flex min-h-52 items-center justify-center gap-2 p-8 text-sm font-bold text-[#0d4f62]"><Loader2 className="h-5 w-5 animate-spin" />جارٍ تحميل تفاصيل الإذن...</div> : permitDetails.error ? <div className="m-6 rounded-2xl border border-red-100 bg-red-50 p-6 text-center text-sm font-bold text-red-700">تعذر تحميل تفاصيل الإذن. راجع الصلاحيات واتصال قاعدة البيانات.</div> : <div className="space-y-5 p-5"><div className="grid gap-3 sm:grid-cols-5"><div className="rounded-2xl bg-[#f7fbfc] p-4"><p className="text-xs font-bold text-slate-400">عدد البنود</p><p className="mt-1 text-2xl font-black text-[#102a43]">{permitDetailRows.length}</p></div><div className="rounded-2xl bg-[#e8f1f2] p-4"><p className="text-xs font-bold text-slate-400">إجمالي الكمية</p><p className="mt-1 text-2xl font-black text-[#0d4f62]">{formatQuantity(permitDetailRows.reduce((sum, { row }) => sum + Number(row.quantity ?? 0), 0))}</p></div><div className="rounded-2xl bg-[#eef8f7] p-4"><p className="text-xs font-bold text-slate-400">إضافات</p><p className="mt-1 text-2xl font-black text-[#0d806c]">{permitDetails.data?.additions.length ?? 0}</p></div><div className="rounded-2xl bg-[#fff4f2] p-4"><p className="text-xs font-bold text-slate-400">صرف</p><p className="mt-1 text-2xl font-black text-[#bd5147]">{permitDetails.data?.disbursements.length ?? 0}</p></div><div className="rounded-2xl bg-[#fff8e9] p-4"><p className="text-xs font-bold text-slate-400">تحويل/مرتجع</p><p className="mt-1 text-2xl font-black text-[#a96821]">{permitDetails.data?.transfers.length ?? 0}</p></div></div>{permitDetailRows.length ? <div className="overflow-x-auto rounded-2xl border border-[#dce7ee]"><table className="w-full min-w-[980px] text-right text-sm lg:min-w-0 lg:table-fixed"><thead className="bg-[#0d4f62] text-xs font-black text-white"><tr><th className="px-4 py-3">النوع</th><th className="px-4 py-3">التاريخ</th><th className="px-4 py-3">الصنف</th><th className="px-4 py-3">الكود</th><th className="px-4 py-3">الكمية</th><th className="px-4 py-3">المخزن / الجهة</th><th className="px-4 py-3">البيان</th><th className="px-4 py-3">صورة الإذن</th></tr></thead><tbody className="divide-y divide-[#eef3f5]">{permitDetailRows.map(({ type, row }) => <tr key={`${type}-${row.id}`} className="odd:bg-[#fbfdff] hover:bg-[#eef8f7]"><td className="px-4 py-3"><Badge className={type === "صرف" ? "bg-red-50 text-red-700" : type === "إضافة" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}>{type}</Badge></td><td className="whitespace-nowrap px-4 py-3 text-slate-500">{formatInventoryDate(row.date)}</td><td className="px-4 py-3 font-black text-[#102a43]">{row.itemName || row.itemName === "" ? row.itemName : row.itemName || "—"}</td><td className="px-4 py-3 font-mono text-xs text-slate-500">{row.itemCode || "—"}</td><td className="px-4 py-3 font-black text-[#0d4f62]">{formatQuantity(row.quantity)}</td><td className="px-4 py-3 text-slate-600">{row.supplier || row.destination || row.store || row.fromStore || row.toStore || "—"}</td><td className="max-w-[260px] px-4 py-3 text-slate-600">{row.purpose || row.disburseType || row.transferType || row.notes || "—"}</td><td className="px-4 py-3">{row.documentImageUrl ? <button type="button" onClick={() => setPermitPreview({ url: row.documentImageUrl, name: withReportProjectFile(`smart-inventory-permit-${selectedPermit}.jpg`, movementActiveProjectName) })} className="inline-flex items-center gap-1 rounded-lg bg-[#e8f1f2] px-3 py-2 text-xs font-black text-[#0d4f62] hover:bg-[#d7ecef]"><ImageIcon className="h-4 w-4" />عرض الصورة</button> : <span className="text-xs text-slate-300">غير مرفقة</span>}</td></tr>)}</tbody></table></div> : <div className="rounded-2xl border border-dashed border-[#b9d4d9] bg-[#f7fbfc] p-10 text-center text-sm font-bold text-slate-500">لا توجد بنود بهذا الرقم ضمن المخازن المسموح لك بها.</div>}<p className="text-xs leading-6 text-slate-400">يمكن الضغط على زر «عرض الصورة» لمعاينة صورة الإذن، ثم تنزيلها من نافذة المعاينة.</p></div>}<DialogFooter className="border-t border-[#e5eef1] px-5 py-4"><Button type="button" variant="outline" onClick={() => setSelectedPermit(null)} className="rounded-xl">إغلاق والعودة للنتائج</Button></DialogFooter></DrawerContent></Drawer><Dialog open={Boolean(permitPreview)} onOpenChange={nextOpen => { if (!nextOpen) setPermitPreview(null); }}><DialogContent showCloseButton={false} className="max-w-4xl rounded-2xl bg-white p-3" dir="rtl" onPointerDownOutside={event => event.preventDefault()} onEscapeKeyDown={event => { event.preventDefault(); setPermitPreview(null); }}><div className="flex items-center justify-between gap-3 border-b border-[#edf2f5] pb-3"><Button type="button" variant="outline" onClick={() => setPermitPreview(null)} className="rounded-xl border-[#b9d4d9] text-[#0d4f62]"><ArrowRight className="ml-2 h-4 w-4" />رجوع إلى الحركات</Button><div className="text-right"><DialogTitle className="text-lg font-black text-[#102a43]">معاينة صورة الإذن</DialogTitle><DialogDescription>أغلِق المعاينة فقط للعودة إلى جدول الحركات.</DialogDescription></div></div>{permitPreview ? <div className="mt-3 flex min-h-[55vh] items-center justify-center overflow-auto rounded-xl bg-slate-950/5 p-2"><img src={permitPreview.url} alt={`صورة ${permitPreview.name}`} className="max-h-[70vh] max-w-full rounded-xl object-contain" /></div> : null}<DialogFooter><Button type="button" variant="outline" onClick={() => setPermitPreview(null)} className="rounded-xl">إغلاق والعودة</Button>{permitPreview ? <a href={permitPreview.url} download={permitPreview.name} className="inline-flex h-10 items-center justify-center rounded-xl bg-[#0d4f62] px-4 text-sm font-bold text-white hover:bg-[#0a4150]"><Download className="ml-2 h-4 w-4" />تنزيل الصورة</a> : null}</DialogFooter></DialogContent></Dialog><Dialog open={pdfColumnsOpen} onOpenChange={setPdfColumnsOpen}><DialogContent className="max-w-2xl rounded-2xl bg-white" dir="rtl"><DialogHeader><DialogTitle className="text-xl font-black text-[#102a43]">اختيار أعمدة {columnExportTarget === "excel" ? "Excel" : "PDF"}</DialogTitle><DialogDescription>حدد الأعمدة التي تريد إظهارها أو إخفاءها قبل {columnExportTarget === "excel" ? "تصدير ملف Excel" : "فتح معاينة PDF"}. يجب اختيار عمود واحد على الأقل.</DialogDescription></DialogHeader><div className="rounded-xl border border-dashed border-[#b9d4d9] bg-[#f8fcfc] p-3"><p className="mb-2 text-xs font-bold text-[#0d4f62]">اسحب البطاقات لترتيب الأعمدة؛ سيُستخدم الترتيب نفسه في PDF.</p><div className="flex flex-wrap gap-2">{selectedPdfColumns.filter(column => movementColumns.includes(column as never)).map(column => <button key={`drag-${column}`} type="button" draggable onDragStart={event => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", column); }} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); movePdfColumn(event.dataTransfer.getData("text/plain") as ExportColumnKey, column); }} className="inline-flex cursor-grab items-center gap-1 rounded-lg border border-[#9fcbd0] bg-white px-2.5 py-1.5 text-xs font-bold text-[#0d4f62] shadow-sm active:cursor-grabbing"><GripVertical className="h-3.5 w-3.5" />{movementPdfColumnLabels[column]}</button>)}</div></div><div className="mt-3 grid gap-3 sm:grid-cols-2">{movementColumns.map(column => <label key={column} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition-colors ${selectedPdfColumns.includes(column) ? "border-[#0d7180] bg-[#eef7f7]" : "border-[#dce7ee] bg-white"}`}><input type="checkbox" checked={selectedPdfColumns.includes(column)} onChange={() => togglePdfColumn(column)} className="h-4 w-4 accent-[#0d7180]" /><span className="text-sm font-bold text-[#102a43]">{movementPdfColumnLabels[column]}</span></label>)}</div><DialogFooter><Button type="button" variant="outline" onClick={() => setPdfColumnsOpen(false)} className="rounded-xl">إلغاء</Button><Button type="button" onClick={() => { const next = [...movementColumns]; setSelectedPdfColumns(next); saveColumnOrder(next); }} variant="outline" className="rounded-xl">إظهار الكل</Button><Button type="button" onClick={() => void confirmColumnChoice()} disabled={!selectedPdfColumns.length} className="rounded-xl bg-[#0d4f62] text-white hover:bg-[#0a4150]">{columnExportTarget === "excel" ? "تصدير Excel" : "فتح معاينة PDF"}</Button></DialogFooter></DialogContent></Dialog><Dialog open={Boolean(movementPdfPreviewUrl) || movementPdfBuilding} onOpenChange={nextOpen => { if (!nextOpen && !movementPdfBuilding) closeMovementPdfPreview(); }}><DialogContent showCloseButton={false} className="max-h-[94vh] w-[min(94vw,1200px)] max-w-[1200px] overflow-y-auto rounded-2xl bg-white p-4" dir="rtl" onPointerDownOutside={event => event.preventDefault()}><div className="flex items-center justify-between gap-3 border-b border-[#edf2f5] pb-3"><Button type="button" variant="outline" onClick={closeMovementPdfPreview} disabled={movementPdfBuilding} className="rounded-xl border-[#b9d4d9] text-[#0d4f62]"><ArrowRight className="ml-2 h-4 w-4" />رجوع إلى الحركات</Button><div className="text-right"><DialogTitle className="text-lg font-black text-[#102a43]">معاينة نتائج البحث PDF</DialogTitle><DialogDescription>{movementPdfTitle} · {visibleRows.length} نتيجة مفلترة</DialogDescription></div></div><div className="mt-3 min-h-[58vh] overflow-hidden rounded-xl border border-[#dce7ee] bg-slate-100 shadow-inner md:min-h-[68vh]">{movementPdfBuilding ? <PdfLoadingPanel progress={movementPdfProgress} etaSeconds={movementPdfEtaSeconds} detail="يتم ترتيب نتائج البحث وتنسيق الأعمدة والتاريخ والصور قبل عرض المعاينة..." /> : movementPdfPreviewUrl ? <iframe ref={movementPdfIframeRef} src={movementPdfPreviewUrl} title="معاينة نتائج البحث PDF" className="h-[48vh] w-full bg-white md:h-[70vh]" /> : null}</div><DialogFooter className="pdf-action-toolbar flex flex-col items-stretch gap-2 pt-3 [&>button]:w-full"><Button type="button" variant="outline" onClick={closeMovementPdfPreview} className="rounded-xl">إغلاق والعودة</Button><Button type="button" variant="outline" onClick={openMovementPdfExternally} disabled={!movementPdfPreviewUrl} className="rounded-xl"><Eye className="ml-2 h-4 w-4" />معاينة خارجية</Button><Button type="button" variant="outline" onClick={printMovementPdfPreview} disabled={!movementPdfPreviewUrl} className="rounded-xl"><Printer className="ml-2 h-4 w-4" />طباعة</Button><Button type="button" onClick={downloadMovementPdfPreview} disabled={!movementPdfPreviewUrl} className="rounded-xl bg-[#0d4f62] text-white hover:bg-[#0a4150]"><Download className="ml-2 h-4 w-4" />تنزيل PDF</Button></DialogFooter></DialogContent></Dialog><MovementDialog kind={kind} open={dialogOpen} onOpenChange={setDialogOpen} editing={editing} onSaved={() => query.refetch()} /><DisbursementBatchDialog open={batchDialogOpen} onOpenChange={setBatchDialogOpen} onSaved={() => { void query.refetch(); void utils.dashboard.summary.invalidate(); void utils.items.list.invalidate(); void utils.items.warehouseStocks.invalidate(); }} /><MovementImportDialog kind={kind} open={importOpen} onOpenChange={setImportOpen} onImported={() => { void query.refetch(); void utils.dashboard.summary.invalidate(); void utils.items.list.invalidate(); }} /></div></DashboardLayout>;
}

export function AdditionsPage() { return <MovementPage kind="additions" />; }
export function DisbursementsPage() { return <MovementPage kind="disbursements" />; }
export function TransfersPage() { return <MovementPage kind="transfers" />; }
export function ProjectReturnsTodayPage() { return <MovementPage kind="transfers" preset="returnsToday" />; }

type ForecastSelectableItem = { code: string; name: string; unit?: string | null; currentStock: number; suggestedOrderQty: number; stagnant: boolean; daysSinceLastDisbursement?: number | null; severity: string }; function formatSelectedForecastItems(items: ForecastSelectableItem[]) { return items.map(item => `- ${item.name} (${item.code})${item.unit ? ` · ${item.unit}` : ""} | الرصيد: ${item.currentStock} | ${item.stagnant ? (item.daysSinceLastDisbursement != null ? `راكد منذ ${item.daysSinceLastDisbursement} يوم` : "لم يُصرف من قبل") : `طلب مقترح: ${item.suggestedOrderQty}`}`).join(String.fromCharCode(10)); } function SmartForecastCard({ selectedItems, onToggleSelect, onSelectAllVisible, onClearSelection, onSendSelectedNotification, canSendCustomNotification }: { selectedItems: ForecastSelectableItem[]; onToggleSelect: (item: ForecastSelectableItem) => void; onSelectAllVisible: (items: ForecastSelectableItem[]) => void; onClearSelection: () => void; onSendSelectedNotification: (items: ForecastSelectableItem[]) => void; canSendCustomNotification: boolean }) {
  const [severity, setSeverity] = useState<"critical" | "warning" | "watch" | "stagnant">("critical");
  const [search, setSearch] = useState("");
  const [abcClass, setAbcClass] = useState<"" | "A" | "B" | "C">(""); const [hideInactiveZero, setHideInactiveZero] = useState(true); const [cardItemId, setCardItemId] = useState<number>(); const [cardOpen, setCardOpen] = useState(false);
  const summary = trpc.alerts.forecastSummary.useQuery();
  const forecast = trpc.alerts.smartForecast.useQuery({ severity, hideInactiveZero, abcClass: abcClass || undefined, search: search || undefined, page: 1, pageSize: 50 });
  const tabs = [{ key: "critical", label: "حرج", value: hideInactiveZero ? (summary.data?.criticalActive ?? summary.data?.critical ?? 0) : (summary.data?.critical ?? 0) }, { key: "warning", label: "تحذير", value: summary.data?.warning ?? 0 }, { key: "watch", label: "مراقبة", value: summary.data?.watch ?? 0 }, { key: "stagnant", label: "راكد", value: summary.data?.stagnant ?? 0 }] as const;
  const visibleItems: ForecastSelectableItem[] = (forecast.data?.rows ?? []).map(row => ({ code: row.code, name: row.name, unit: row.unit, currentStock: row.currentStock, suggestedOrderQty: row.suggestedOrderQty, stagnant: Boolean(row.stagnant), daysSinceLastDisbursement: row.daysSinceLastDisbursement, severity: row.severity ?? severity })); const selectedCodes = new Set(selectedItems.map(item => item.code)); return <Card className="overflow-hidden border-0 bg-white/90 shadow-[0_10px_30px_rgba(18,44,84,0.055)] dark:border dark:border-slate-800 dark:bg-slate-900"><CardContent className="space-y-5 p-4 sm:p-5" dir="rtl"><div className="flex flex-wrap items-center justify-between gap-3"><div className="min-w-0"><p className="text-xs font-black tracking-[0.16em] text-[#0d7180] dark:text-teal-400">PREDICTIVE STOCK</p><h3 className="mt-1 text-xl font-black text-[#102a43] dark:text-slate-100">التوقع الذكي للنقص</h3><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">معدل الصرف الفعلي يوضح كم يومًا يكفي الرصيد الحالي.</p></div><div className="grid w-full grid-cols-2 gap-2 text-center text-xs font-black sm:w-auto sm:grid-cols-4">{tabs.map(tab => <button key={tab.key} type="button" onClick={() => setSeverity(tab.key)} className={`rounded-xl px-3 py-2 transition-colors ${severity === tab.key ? "bg-[#0d7180] text-white dark:bg-[#0d7180] dark:text-white" : "bg-slate-50 text-[#0d7180] hover:bg-slate-100 dark:bg-slate-800 dark:text-teal-300 dark:hover:bg-slate-700"}`}>{tab.value}<span className="block text-[10px]">{tab.label}</span></button>)}</div></div><div className="grid gap-3 md:grid-cols-[1fr_180px]"><Input value={search} onChange={event => setSearch(event.target.value)} placeholder="ابحث بالاسم أو الكود" className="rounded-xl dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-400" /><select onChange={event => setAbcClass(event.target.value as typeof abcClass)} value={abcClass} className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"><option value="">كل تصنيفات ABC</option><option value="A">ABC - A</option><option value="B">ABC - B</option><option value="C">ABC - C</option></select></div><div className="flex flex-wrap items-center justify-between gap-2"><label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-slate-600 dark:text-slate-300"><input type="checkbox" checked={hideInactiveZero} onChange={event => setHideInactiveZero(event.target.checked)} className="h-4 w-4 accent-[#0d7180]" /><span>إخفاء المنتهية (رصيد 0 بدون حد طلب) ({summary.data?.inactiveZero ?? 0})</span></label><div className="flex flex-wrap items-center gap-2"><Button type="button" variant="outline" size="sm" onClick={() => onSelectAllVisible(visibleItems)} disabled={!visibleItems.length} className="rounded-xl text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700">تحديد الكل</Button><Button type="button" variant="outline" size="sm" onClick={onClearSelection} disabled={!selectedItems.length} className="rounded-xl text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700">مسح التحديد</Button></div></div>{selectedItems.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#b9d4d9] bg-[#f0f8f8] p-3 dark:border-slate-700 dark:bg-slate-800"><span className="text-xs font-black text-[#0d4f62] dark:text-teal-300">تم تحديد {selectedItems.length} صنف</span><div className="flex flex-wrap items-center gap-2">{canSendCustomNotification && <Button type="button" size="sm" onClick={() => onSendSelectedNotification(selectedItems)} className="rounded-xl bg-[#0d7180] text-xs text-white hover:bg-[#095b66] dark:bg-[#0d7180] dark:hover:bg-[#095b66]">إرسال كإشعار مخصص</Button>}<Button type="button" variant="outline" size="sm" onClick={() => { const text = formatSelectedForecastItems(selectedItems); if (navigator.clipboard?.writeText) { void navigator.clipboard.writeText(text).then(() => toast.success("تم نسخ ملخص الأصناف المحددة")).catch(() => toast.error("تعذر نسخ الملخص")); } else { toast.error("المتصفح لا يدعم النسخ التلقائي"); } }} className="rounded-xl border-[#0d7180]/40 text-xs font-bold text-[#0d7180] dark:border-teal-500/40 dark:bg-slate-900 dark:text-teal-300 dark:hover:bg-slate-700">نسخ للواتساب</Button></div></div>}{forecast.isLoading ? <LoadingRows columns={4} /> : forecast.error ? <p className="rounded-xl bg-red-50 p-4 text-sm font-bold text-red-700 dark:bg-red-950/40 dark:text-red-300">تعذر تحميل التوقع الذكي.</p> : !forecast.data?.rows.length ? <EmptyTable title="لا توجد أصناف ضمن هذا التصنيف" description="جرّب تغيير التبويب أو الفلاتر." icon={Activity} /> : <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{forecast.data.rows.map(row => { const selectableItem: ForecastSelectableItem = { code: row.code, name: row.name, unit: row.unit, currentStock: row.currentStock, suggestedOrderQty: row.suggestedOrderQty, stagnant: Boolean(row.stagnant), daysSinceLastDisbursement: row.daysSinceLastDisbursement, severity: row.severity ?? severity }; const isSelected = selectedCodes.has(row.code); return <article key={row.code} onClick={() => { if (row.id) { setCardItemId(row.id); setCardOpen(true); } }} className={`cursor-pointer overflow-hidden rounded-2xl border p-4 transition-colors ${isSelected ? "border-[#0d7180] bg-[#f0f8f8] dark:border-teal-500 dark:bg-slate-800" : "border-[#e5eef1] bg-[#fbfdff] hover:border-primary/40 dark:border-slate-700 dark:bg-slate-800/80 dark:hover:border-teal-500/50"}`}><div className="flex items-start justify-between gap-2"><div className="flex min-w-0 items-start gap-2"><label onClick={event => event.stopPropagation()} className="mt-0.5 flex shrink-0 cursor-pointer items-center"><input type="checkbox" checked={isSelected} onClick={event => event.stopPropagation()} onChange={() => onToggleSelect(selectableItem)} aria-label={`تحديد ${row.name}`} className="h-4 w-4 accent-[#0d7180]" /></label><div className="min-w-0"><h4 className="break-words font-black text-[#102a43] dark:text-slate-100">{row.name}</h4><p className="mt-1 break-all font-mono text-xs text-slate-400 dark:text-slate-400">{row.code} · {row.unit || "—"}</p></div></div><span className="shrink-0 rounded-full bg-purple-50 px-2.5 py-1 text-xs font-black text-purple-700 dark:bg-purple-950/50 dark:text-purple-300">ABC {row.abcClass}</span></div><div className="mt-4 flex flex-wrap items-end justify-between gap-2"><div className="min-w-0"><p className="text-xs text-slate-500 dark:text-slate-400">الرصيد الحالي</p><p className="break-words text-xl font-black text-[#0d7180] dark:text-teal-300">{row.currentStock}</p></div><div className="min-w-0 text-left"><p className="text-xs text-slate-500 dark:text-slate-400">{row.stagnant ? "راكد منذ" : "يكفي"}</p><p className={`break-words text-lg font-black ${row.stagnant ? "text-amber-700 dark:text-amber-300" : "text-[#bd5147] dark:text-red-400"}`}>{row.stagnant ? (row.daysSinceLastDisbursement != null ? `${row.daysSinceLastDisbursement} يوم` : "لم يُصرف من قبل") : (row.daysOfCover == null ? "غير محدد" : `${row.daysOfCover.toFixed(1)} يوم`)}</p>{row.stagnant && row.lastDisbursementDate ? <p className="break-words text-[10px] text-slate-500 dark:text-slate-400">آخر صرف: {row.lastDisbursementDate}</p> : null}</div></div><div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-700"><div className="h-full rounded-full bg-[#bd5147]" style={{ width: `${Math.min(100, Math.max(4, ((row.daysOfCover ?? 0) / 14) * 100))}%` }} /></div><div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs"><span className="font-bold text-slate-500 dark:text-slate-400">المعدل: {row.dailyRate.toFixed(2)} / يوم</span><span className="font-black text-[#a96821] dark:text-amber-400">طلب مقترح: {row.suggestedOrderQty}</span></div>{(row.reorderLevel ?? 0) > 0 && <p className="mt-2 text-xs font-bold text-slate-600 dark:text-slate-300">حد الطلب: {row.reorderLevel}</p>}{row.lowConfidence && <p className="mt-3 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] font-bold text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">بيانات قليلة — التوقع مبدئي</p>}<p className="mt-3 text-xs font-bold text-[#0d7180] dark:text-teal-400">عرض كارت الصنف</p></article>; })}</div>}<ItemCardPreviewDialog itemId={cardItemId} open={cardOpen} onOpenChange={setCardOpen} /></CardContent></Card>;
}

export function AlertsPage() {
  const { user } = useAuth();
  const summary = trpc.dashboard.summary.useQuery();
  const securityNotifications = trpc.governance.securityNotifications.useQuery(undefined, { enabled: user?.role === "admin" }); const [cardItemId, setCardItemId] = useState<number>(); const [cardOpen, setCardOpen] = useState(false);
  const managementUsers = trpc.governance.users.useQuery(undefined, { enabled: user?.role === "admin" });
  const sentNotifications = trpc.notifications.sent.useQuery(undefined, { enabled: user?.role === "admin" });
  const sentRows = sentNotifications.data ?? [];
  const [revokedLoginIds, setRevokedLoginIds] = useState<number[]>([]);
  const markSecurityNotificationsRead = trpc.governance.markSecurityNotificationsRead.useMutation({ onSuccess: () => securityNotifications.refetch() });
  const revokeLoginSession = trpc.governance.revokeLoginSession.useMutation({ onSuccess: result => { setRevokedLoginIds(ids => ids.includes(result.loginLogId) ? ids : [...ids, result.loginLogId]); toast.success("تم إنهاء الجلسة المشبوهة"); void securityNotifications.refetch(); }, onError: error => toast.error(error.message || "تعذر إنهاء الجلسة") });
  const unreadSecurityNotifications = (securityNotifications.data ?? []).filter(item => !item.isRead);
  const [customTitle, setCustomTitle] = useState("");
  const [customMessage, setCustomMessage] = useState("");
  const [customPriority, setCustomPriority] = useState<"low" | "normal" | "high" | "critical">("normal");
  const [customRecipientIds, setCustomRecipientIds] = useState<number[]>([]);
  const createCustomNotification = trpc.notifications.create.useMutation({ onSuccess: () => { setCustomTitle(""); setCustomMessage(""); setCustomPriority("normal"); setCustomRecipientIds([]); toast.success("تم إرسال الإشعار إلى المستلمين المحددين"); }, onError: error => toast.error(error.message || "تعذر إرسال الإشعار") });
  const [activeTab, setActiveTab] = useState<"stock" | "notifications" | "security">("stock"); const [selectedForecastItems, setSelectedForecastItems] = useState<ForecastSelectableItem[]>([]); const handleToggleForecastItem = (item: ForecastSelectableItem) => setSelectedForecastItems(prev => prev.some(existing => existing.code === item.code) ? prev.filter(existing => existing.code !== item.code) : [...prev, item]); const handleSelectAllVisible = (items: ForecastSelectableItem[]) => setSelectedForecastItems(prev => { const map = new Map(prev.map(i => [i.code, i])); items.forEach(i => map.set(i.code, i)); return Array.from(map.values()); }); const handleSendSelectedNotification = (items: ForecastSelectableItem[]) => { const allStagnant = items.every(i => i.stagnant); setCustomTitle(allStagnant ? "متابعة أصناف راكدة" : "طلب توريد / متابعة أصناف"); setCustomMessage(formatSelectedForecastItems(items)); setActiveTab("notifications"); };




  return <DashboardLayout><div className="mx-auto max-w-[1500px] space-y-7"><PageHeader eyebrow="MONITORING / ALERTS" title="التنبيهات الذكية" description="تنبيهات المخزون والتنبيهات الأمنية المهمة للمدير." action={<Badge className="rounded-full bg-[#fff0ed] px-4 py-2 text-[#bd5147] hover:bg-[#fff0ed]">نسبة التنبيه: {summary.data?.thresholdPercentage ?? 20}%</Badge>} /><div className="flex flex-wrap gap-2 rounded-2xl border border-[#e5eef1] bg-white/85 p-1.5 shadow-sm dark:border-slate-800 dark:bg-slate-900"><button type="button" onClick={() => setActiveTab("stock")} className={`flex-1 min-w-[140px] rounded-xl px-4 py-2.5 text-sm font-black transition-colors ${activeTab === "stock" ? "bg-[#0d7180] text-white" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"}`}>المخزون والنقص</button><button type="button" onClick={() => setActiveTab("notifications")} className={`flex-1 min-w-[140px] rounded-xl px-4 py-2.5 text-sm font-black transition-colors ${activeTab === "notifications" ? "bg-[#0d7180] text-white" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"}`}>الإشعارات الإدارية</button>{user?.role === "admin" && <button type="button" onClick={() => setActiveTab("security")} className={`flex flex-1 min-w-[160px] items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-black transition-colors ${activeTab === "security" ? "bg-[#0d7180] text-white" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"}`}><span>سجل الدخول والأمان</span>{unreadSecurityNotifications.length > 0 && <Badge className={`rounded-full px-2 py-0.5 text-[11px] font-black ${activeTab === "security" ? "bg-white text-[#0d7180]" : "bg-[#fff0ed] text-[#bd5147] dark:bg-red-950/60 dark:text-red-300"}`}>{unreadSecurityNotifications.length}</Badge>}</button>}</div>{activeTab === "stock" && <SmartForecastCard selectedItems={selectedForecastItems} onToggleSelect={handleToggleForecastItem} onSelectAllVisible={handleSelectAllVisible} onClearSelection={() => setSelectedForecastItems([])} onSendSelectedNotification={handleSendSelectedNotification} canSendCustomNotification={user?.role === "admin"} />}{activeTab === "notifications" && user?.role !== "admin" && <HelpRequestCard />}{activeTab === "notifications" && user?.role === "admin" && <Card className="overflow-hidden border-0 bg-white/85 shadow-[0_10px_30px_rgba(18,44,84,0.055)] dark:border dark:border-slate-800 dark:bg-slate-900"><CardContent className="space-y-4 p-4 sm:p-5"><div><p className="text-xs font-black uppercase tracking-[0.2em] text-[#0d7180] dark:text-teal-400">CUSTOM NOTIFICATIONS</p><h3 className="mt-1 text-xl font-black text-[#102a43]">إرسال إشعار مخصص</h3><p className="mt-1 text-sm text-slate-500">اختر إرسال الإشعار للجميع أو لمستخدمين محددين داخل جرس الإشعارات.</p></div><div className="grid gap-3 md:grid-cols-[1fr_180px]"><Input value={customTitle} onChange={event => setCustomTitle(event.target.value)} placeholder="عنوان الإشعار" className="rounded-xl" /><select value={customPriority} onChange={event => setCustomPriority(event.target.value as typeof customPriority)} className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm"><option value="low">أولوية منخفضة</option><option value="normal">أولوية عادية</option><option value="high">أولوية عالية</option><option value="critical">حرجة</option></select></div><div className="space-y-3 rounded-xl border border-[#dce7ee] bg-[#f8fcfc] p-3"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-black text-[#102a43]">المستلمون</p><label className="inline-flex items-center gap-2 text-sm font-bold text-[#0d4f62]"><input type="checkbox" checked={customRecipientIds.length === 0} onChange={event => { if (event.target.checked) setCustomRecipientIds([]); }} className="h-4 w-4 accent-[#0d7180]" />كل المستخدمين</label></div><p className="text-xs text-slate-500">عند اختيار مستخدمين محددين، لن يظهر الإشعار لغيرهم.</p>{managementUsers.isLoading ? <p className="text-xs text-slate-400">جاري تحميل قائمة المستخدمين...</p> : managementUsers.error ? <p className="text-xs font-bold text-red-600">تعذر تحميل قائمة المستخدمين.</p> : <div className="grid max-h-44 gap-2 overflow-y-auto sm:grid-cols-2">{(managementUsers.data ?? []).map(managedUser => <label key={managedUser.id} className="flex cursor-pointer items-center gap-2 rounded-lg bg-white px-3 py-2 text-xs font-bold text-[#102a43]"><input type="checkbox" checked={customRecipientIds.includes(managedUser.id)} onChange={event => setCustomRecipientIds(ids => event.target.checked ? [...ids, managedUser.id] : ids.filter(id => id !== managedUser.id))} className="h-4 w-4 accent-[#0d7180]" /><span className="min-w-0 truncate">{managedUser.name || managedUser.email || `مستخدم ${managedUser.id}`}</span>{managedUser.role === "admin" ? <span className="text-[10px] text-[#a96821]">مدير</span> : null}</label>)}</div>}</div>{selectedForecastItems.length > 0 && <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#b9d4d9] bg-[#f0f8f8] p-2.5 dark:border-slate-700 dark:bg-slate-800">{selectedForecastItems.map(item => <span key={item.code} className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 text-xs font-bold text-[#0d4f62] shadow-sm dark:bg-slate-900 dark:text-teal-300"><span>{item.name} ({item.code})</span><button type="button" onClick={() => setSelectedForecastItems(prev => prev.filter(x => x.code !== item.code))} aria-label={`إزالة ${item.name}`} className="rounded-full px-1 text-slate-400 hover:bg-slate-100 hover:text-red-600 dark:hover:bg-slate-800 dark:hover:text-red-400">×</button></span>)}</div>}<Textarea value={customMessage} onChange={event => setCustomMessage(event.target.value)} placeholder="اكتب نص الإشعار..." className="min-h-24 rounded-xl dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-400" /><div className="flex justify-end"><Button type="button" onClick={() => createCustomNotification.mutate({ recipientUserIds: customRecipientIds, notificationType: "custom", title: customTitle, message: customMessage, priority: customPriority, link: null })} disabled={createCustomNotification.isPending || !customTitle.trim() || !customMessage.trim()} className="rounded-xl bg-[#0d7180] text-white hover:bg-[#095b66]">{createCustomNotification.isPending ? "جاري الإرسال..." : "إرسال الإشعار"}</Button></div></CardContent></Card>}{activeTab === "notifications" && user?.role === "admin" && <Card className="overflow-hidden border-0 bg-white/85 shadow-[0_10px_30px_rgba(18,44,84,0.055)] dark:border dark:border-slate-800 dark:bg-slate-900"><CardContent className="space-y-3 p-4 sm:p-5"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-black uppercase tracking-[0.2em] text-[#0d7180] dark:text-teal-400">READ RECEIPTS</p><h3 className="mt-1 text-xl font-black text-[#102a43]">حالة قراءة الإشعارات الإدارية</h3><p className="mt-1 text-sm text-slate-500">يعرض هذا السجل حالة كل مستلم ووقت فتح الإشعار.</p></div><Badge className="bg-[#e8f7f6] text-[#0d4f62]">{sentRows.filter(row => row.notification.isRead).length ?? 0} تم فتحها</Badge></div>{sentNotifications.isLoading ? <LoadingRows columns={4} /> : sentNotifications.error ? <p className="text-sm text-red-600">تعذر تحميل سجل قراءة الإشعارات.</p> : !sentRows.length ? <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">لا توجد إشعارات مرسلة بعد.</p> : <div className="max-h-80 overflow-x-auto overflow-y-auto rounded-xl border border-[#e5eef1] dark:border-slate-700"><div className="min-w-[680px]"><div className="grid grid-cols-[1.2fr_1fr_1fr_1fr] gap-2 bg-[#f8fcfc] px-3 py-3 text-xs font-black text-slate-500"><span>الإشعار</span><span>المستلم</span><span>الحالة</span><span>وقت الفتح</span></div>{sentRows.map(row => <div key={row.notification.id} className="grid grid-cols-[1.2fr_1fr_1fr_1fr] gap-2 border-t border-[#eef3f5] px-3 py-3 text-xs"><span className="font-black text-[#102a43]">{row.notification.title}</span><span className="truncate text-slate-600">{row.recipientName || row.recipientEmail || `مستخدم ${row.notification.recipientUserId ?? ""}`}</span><span className={row.notification.isRead ? "font-bold text-emerald-700" : "font-bold text-amber-700"}>{row.notification.isRead ? "تم الفتح" : "لم يُفتح بعد"}</span><span className="text-slate-500">{row.notification.readAt ? new Date(row.notification.readAt).toLocaleString("ar-EG") : "—"}</span></div>)}</div></div>}</CardContent></Card>}{activeTab === "notifications" && user?.role === "admin" && <HelpRequestsAdminCard />}{activeTab === "security" && user?.role === "admin" && <Card className="overflow-hidden border-0 bg-white/85 shadow-[0_10px_30px_rgba(18,44,84,0.055)] dark:border dark:border-slate-800 dark:bg-slate-900"><CardContent className="p-0"><div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf2f5] bg-[#fffaf0] p-4 sm:p-5 dark:border-slate-800 dark:bg-amber-950/30"><div><p className="text-xs font-black uppercase tracking-[0.2em] text-[#a96821]">SECURITY ALERTS</p><h3 className="mt-1 text-xl font-black text-[#102a43]">تنبيهات الدخول من أجهزة جديدة</h3><p className="mt-1 text-sm text-slate-500">{unreadSecurityNotifications.length ? `يوجد ${unreadSecurityNotifications.length} تنبيه غير مقروء` : "لا توجد تنبيهات دخول جديدة غير مقروءة"}</p></div>{unreadSecurityNotifications.length > 0 && <Button type="button" variant="outline" onClick={() => markSecurityNotificationsRead.mutate()} disabled={markSecurityNotificationsRead.isPending} className="rounded-xl border-[#d08a3b] text-[#8c5c1d]">تحديد الكل كمقروء</Button>}</div>{securityNotifications.isLoading ? <LoadingRows columns={3} /> : securityNotifications.error ? <p className="p-5 text-sm text-slate-400">تعذر تحميل تنبيهات الدخول.</p> : (securityNotifications.data ?? []).length === 0 ? <EmptyTable title="لا توجد تنبيهات دخول" description="سيظهر تنبيه هنا عند دخول مستخدم من جهاز أو متصفح جديد." icon={Monitor} /> : <div className="space-y-3 p-5">{(securityNotifications.data ?? []).map(notification => <article key={notification.id} className={`rounded-2xl border p-4 ${notification.isRead ? "border-slate-100 bg-slate-50/70" : "border-[#f0dfbe] bg-[#fffaf0]"}`}><div className="flex items-start gap-3"><div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#a96821]"><Monitor className="h-5 w-5" /></div><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-black text-[#102a43]">{notification.title}</h4><time className="text-xs text-slate-400">{new Date(notification.createdAt).toLocaleString("en-US")}</time></div><p className="mt-2 text-sm leading-7 text-slate-600">{notification.message}</p>{notification.loginLogId != null && <Button type="button" onClick={() => { const loginLogId = notification.loginLogId; if (loginLogId != null && window.confirm("سيتم إنهاء جلسة المستخدم فوراً ولن يستطيع متابعة استخدام التطبيق بهذه الجلسة. هل تريد المتابعة؟")) revokeLoginSession.mutate({ loginLogId }); }} disabled={revokeLoginSession.isPending || revokedLoginIds.includes(notification.loginLogId)} className={`mt-3 rounded-xl ${revokedLoginIds.includes(notification.loginLogId) ? "bg-slate-300 text-slate-600" : "bg-[#bd5147] text-white hover:bg-[#a53f37]"}`}>{revokedLoginIds.includes(notification.loginLogId) ? "تم إنهاء الجلسة" : "إنهاء الجلسة فوراً"}</Button>}</div></div></article>)}</div>}</CardContent></Card>}
      {activeTab === "stock" && <Card className="modern-card overflow-hidden border-0 bg-white/85 shadow-[0_10px_30px_rgba(18,44,84,0.055)] backdrop-blur-sm dark:border dark:border-slate-800 dark:bg-slate-900"><CardContent className="p-0">{summary.isLoading ? <LoadingRows columns={5} /> : !summary.data?.lowStock.length ? <EmptyTable title="كل شيء مستقر" description="لا توجد أصناف تحت مستوى التنبيه الحالي." icon={Package} /> : <div className="overflow-x-auto"><table className="w-full min-w-[700px] text-right"><thead><tr className="bg-[#fffaf9] text-[11px] font-black text-slate-400"><th className="px-6 py-4">الصنف</th><th className="px-4 py-4">الكود</th><th className="px-4 py-4">الرصيد الحالي</th><th className="px-4 py-4">حد الطلب</th><th className="px-6 py-4">التوصية</th></tr></thead><tbody className="divide-y divide-[#f0f4f6]">{summary.data.lowStock.map(item => <tr key={item.id} onClick={() => { if (item.id) { setCardItemId(item.id); setCardOpen(true); } }} className="cursor-pointer hover:bg-muted/50"><td className="px-6 py-5 font-bold text-[#102a43]">{item.name}</td><td className="px-4 py-5 font-mono text-xs text-slate-400">{item.code}</td><td className="px-4 py-5 font-black text-[#bd5147]">{formatQuantity(item.currentStock)}</td><td className="px-4 py-5 text-slate-500">{formatQuantity(item.reorderLevel)}</td><td className="px-6 py-5"><span className="inline-flex items-center gap-2 rounded-full bg-[#fff0ed] px-3 py-1.5 text-xs font-bold text-[#bd5147]"><AlertTriangle className="h-3.5 w-3.5" />يُفضّل إنشاء طلب توريد</span></td></tr>)}</tbody></table></div>}</CardContent></Card>}<ItemCardPreviewDialog itemId={cardItemId} open={cardOpen} onOpenChange={setCardOpen} /></div></DashboardLayout>;
}

function parseReportRunSummary(value?: string | null): Record<string, any> {
  if (!value) return {};
  try { return JSON.parse(value); } catch { return {}; }
}

export function SettingsPage() {
  const { user } = useAuth();
  const settingsActiveProject = useActiveProjectState().resolved.project;
  const settingsProjectName = settingsActiveProject ? projectLabel(settingsActiveProject) : "";
  const settings = trpc.settings.list.useQuery();
  const preferences = trpc.preferences.get.useQuery();
  const [settingsSection, setSettingsSection] = useState<"user" | "manager">("user");
  const [syncStatus, setSyncStatus] = useState<"idle" | "syncing" | "synced" | "error">("idle");
  const updatePreferences = trpc.preferences.update.useMutation({ onMutate: () => setSyncStatus("syncing"), onSuccess: () => setSyncStatus("synced"), onError: () => setSyncStatus("error") });
  const update = trpc.settings.updateThreshold.useMutation();
  const updateForecastSetting = trpc.settings.update.useMutation();
  const updateReports = trpc.settings.updateReportConfig.useMutation();
  const reportSchedulerStatus = trpc.settings.reportSchedulerStatus.useQuery({ projectId: settingsActiveProject?.id ?? null });
  const inventoryUtils = trpc.useUtils();
  const [executivePdfBuilding, setExecutivePdfBuilding] = useState(false);
  const runDailyReportNow = trpc.settings.runDailyReportNow.useMutation({
    onSuccess: result => { void reportSchedulerStatus.refetch(); toast.success(result.status === "success" ? "تم تشغيل التقرير وإرسال القنوات المتاحة" : "تم تجاوز التشغيل لأن التقرير نُفذ بالفعل"); },
    onError: error => toast.error(error.message || "تعذر تشغيل التقرير الآن"),
  });
  const whatsappConfig = trpc.whatsapp.getConfig.useQuery();
  const backupEmailTest = trpc.governance.backupEmailTest.useMutation();
  const saveWhatsAppPhone = trpc.whatsapp.savePhone.useMutation();
  const testWhatsApp = trpc.whatsapp.testMessage.useMutation();
  const uploadLogo = trpc.settings.uploadCompanyLogo.useMutation();
  const clearLogo = trpc.settings.clearCompanyLogo.useMutation();
  const [percentage, setPercentage] = useState("20");
  const [recipients, setRecipients] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [defaultSupplier, setDefaultSupplier] = useState("");
  const [defaultCustomer, setDefaultCustomer] = useState("");
  const [watermarkEnabled, setWatermarkEnabled] = useState(true);
  const [watermarkOpacity, setWatermarkOpacity] = useState("0.08");
  const [watermarkScale, setWatermarkScale] = useState("0.42");
  const [watermarkPosition, setWatermarkPosition] = useState<"center" | "top" | "bottom">("center");
  const [watermarkRepeat, setWatermarkRepeat] = useState(false);
  const [scheduleEnabled, setScheduleEnabled] = useState(true);
  const [scheduleTime, setScheduleTime] = useState("17:00");
  const [forecastLeadTime, setForecastLeadTime] = useState("7");
  const [forecastSafetyStock, setForecastSafetyStock] = useState("3");
  const [whatsappPhone, setWhatsappPhone] = useState("");
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(null);
  const [numberScale, setNumberScale] = useState<"small" | "normal" | "large">(() => typeof window !== "undefined" ? (window.localStorage.getItem("smart-inventory-number-scale") as "small" | "normal" | "large" | null) || "normal" : "normal");
  const [compactButtonShape, setCompactButtonShape] = useState<"circle" | "rounded" | "square">(() => { if (typeof window === "undefined") return "circle"; const value = window.localStorage.getItem("smart-inventory-quick-actions-shape"); return value === "rounded" || value === "square" ? value : "circle"; });
  const [compactButtonColor, setCompactButtonColor] = useState<"status" | "teal" | "purple" | "orange">(() => { if (typeof window === "undefined") return "status"; const value = window.localStorage.getItem("smart-inventory-quick-actions-color"); return value === "teal" || value === "purple" || value === "orange" ? value : "status"; });
  const [compactButtonEdge, setCompactButtonEdge] = useState<"right" | "left">(() => typeof window !== "undefined" && window.localStorage.getItem("smart-inventory-quick-actions-edge") === "left" ? "left" : "right");
  const quickActionOptions = [{ path: "/additions", label: "تسجيل إضافة", description: "فتح نموذج الإضافة بسرعة" }, { path: "/disbursements", label: "تسجيل صرف", description: "فتح نموذج الصرف بسرعة" }, { path: "/transfers", label: "مرتجع أو تحويل", description: "فتح إدارة المرتجعات والتحويلات" }];
  const iconOptions = RAILWAY_APP_ICON_OPTIONS;
  const defaultQuickActionPaths = quickActionOptions.map(item => item.path);
  const defaultIconId = "teal";
  const [quickActionPaths, setQuickActionPaths] = useState<string[]>(() => { if (typeof window === "undefined") return defaultQuickActionPaths; try { const saved = JSON.parse(window.localStorage.getItem("smart-inventory-quick-actions") || "null"); return Array.isArray(saved) && saved.length ? saved : defaultQuickActionPaths; } catch { return defaultQuickActionPaths; } });
  const [draggedQuickAction, setDraggedQuickAction] = useState<string | null>(null);
  const [dropTargetQuickAction, setDropTargetQuickAction] = useState<string | null>(null);
  const [hapticEnabled, setHapticEnabled] = useState(true);
  const [notificationSound, setNotificationSound] = useState<NotificationSoundId>(() => getNotificationSoundPreference());
  const [notificationVolume, setNotificationVolumeState] = useState(() => Math.round(getNotificationVolume() * 100));
  useEffect(() => { enableNotificationAudioPreference(); setNotificationSound(getNotificationSoundPreference()); setNotificationVolumeState(Math.round(getNotificationVolume() * 100)); }, []);
  const preferencesReady = useRef(false);
  const [customIconUrl, setCustomIconUrl] = useState<string | null>(() => typeof window !== "undefined" ? window.localStorage.getItem("smart-inventory-custom-icon") : null);
  const [selectedIconId, setSelectedIconId] = useState(() => typeof window !== "undefined" ? window.localStorage.getItem("smart-inventory-icon-choice") || defaultIconId : defaultIconId);
  useEffect(() => { document.documentElement.dataset.numberScale = numberScale; window.localStorage.setItem("smart-inventory-number-scale", numberScale); window.dispatchEvent(new Event("smart-inventory-number-scale")); }, [numberScale]);
  useEffect(() => { window.localStorage.setItem("smart-inventory-quick-actions-shape", compactButtonShape); window.localStorage.setItem("smart-inventory-quick-actions-color", compactButtonColor); window.localStorage.setItem("smart-inventory-quick-actions-edge", compactButtonEdge); window.dispatchEvent(new Event("smart-inventory-quick-action-style")); }, [compactButtonShape, compactButtonColor, compactButtonEdge]);
  useEffect(() => { window.localStorage.setItem("smart-inventory-quick-actions", JSON.stringify(quickActionPaths)); window.dispatchEvent(new Event("smart-inventory-quick-actions")); if (preferencesReady.current) void updatePreferences.mutateAsync({ quickActions: quickActionPaths, hapticEnabled }); }, [quickActionPaths]);
  useEffect(() => { if (!preferences.data) return; preferencesReady.current = true; setQuickActionPaths(preferences.data.quickActions); setHapticEnabled(preferences.data.hapticEnabled); window.localStorage.setItem("smart-inventory-quick-actions", JSON.stringify(preferences.data.quickActions)); setSyncStatus("synced"); }, [preferences.data]);
  useEffect(() => { if (!preferencesReady.current) return; void updatePreferences.mutateAsync({ quickActions: quickActionPaths, hapticEnabled }); }, [hapticEnabled]);
  useEffect(() => { const icon = selectedIconId === "custom" && customIconUrl ? { id: "custom", url: customIconUrl } : iconOptions.find(item => item.id === selectedIconId) ?? iconOptions[0]; window.localStorage.setItem("smart-inventory-icon-choice", icon.id); document.querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="apple-touch-icon"]').forEach(link => { link.href = icon.url; }); }, [selectedIconId, customIconUrl]);
  const chooseCustomAppIcon = async (event: React.ChangeEvent<HTMLInputElement>) => { const file = event.target.files?.[0]; event.target.value = ""; if (!file) return; if (!file.type.startsWith("image/") || file.size > 2 * 1024 * 1024) return toast.error("اختر صورة PNG أو JPG أو WEBP بحد أقصى 2 ميجابايت"); try { const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file); }); setCustomIconUrl(dataUrl); setSelectedIconId("custom"); window.localStorage.setItem("smart-inventory-custom-icon", dataUrl); toast.success("تم اعتماد الأيقونة المخصصة لهذا الجهاز"); } catch { toast.error("تعذر قراءة صورة الأيقونة"); } };
  const resetManagerDraft = () => { setPercentage("20"); setRecipients(""); setEnabled(true); setDefaultSupplier(""); setDefaultCustomer(""); setWatermarkEnabled(true); setWatermarkOpacity("0.08"); setWatermarkScale("0.42"); setWatermarkPosition("center"); setWatermarkRepeat(false); setScheduleEnabled(true); setScheduleTime("17:00"); setForecastLeadTime("7"); setForecastSafetyStock("3"); setWhatsappPhone(""); toast.success("تمت استعادة القيم الافتراضية محلياً — اضغط حفظ لتطبيقها"); };
  const restorePersonalizationDefaults = () => { setQuickActionPaths(defaultQuickActionPaths); setHapticEnabled(true); setCompactButtonShape("circle"); setCompactButtonColor("status"); setCompactButtonEdge("right"); setCustomIconUrl(null); setSelectedIconId(defaultIconId); window.localStorage.removeItem("smart-inventory-custom-icon"); window.localStorage.removeItem("smart-inventory-quick-actions-position"); window.dispatchEvent(new Event("smart-inventory-quick-action-position-reset")); toast.success("تمت استعادة إعدادات القائمة والزر والأيقونة الافتراضية"); };
  useEffect(() => {
    const rows = settings.data ?? [];
    // عزل المشاريع: تُقرأ إعدادات الجدولة من نطاق المشروع النشط أولاً، ثم القيم العامة كاحتياط.
    const scopeSuffix = settingsActiveProject ? `:${settingsActiveProject.id}` : "";
    const pickSetting = (key: string) => rows.find(item => item.key === `${key}${scopeSuffix}`) ?? rows.find(item => item.key === key);
    const threshold = rows.find(item => item.key === "threshold_percentage");
    const recipientRow = pickSetting("report_recipients");
    const enabledRow = rows.find(item => item.key === "reports_enabled");
    const defaultSupplierRow = rows.find(item => item.key === "report_default_supplier");
    const defaultCustomerRow = rows.find(item => item.key === "report_default_customer");
    const watermarkEnabledRow = rows.find(item => item.key === "report_watermark_enabled");
    const watermarkOpacityRow = rows.find(item => item.key === "report_watermark_opacity");
    const watermarkScaleRow = rows.find(item => item.key === "report_watermark_scale");
    const watermarkPositionRow = rows.find(item => item.key === "report_watermark_position");
    const watermarkRepeatRow = rows.find(item => item.key === "report_watermark_repeat");
    const scheduleEnabledRow = rows.find(item => item.key === "report_schedule_enabled");
    const scheduleTimeRow = rows.find(item => item.key === "report_schedule_time");
    const forecastLeadTimeRow = rows.find(item => item.key === "forecast_lead_time_days");
    const forecastSafetyStockRow = rows.find(item => item.key === "forecast_safety_stock_days");
    if (threshold) setPercentage(threshold.value);
    if (recipientRow) setRecipients(recipientRow.value);
    if (enabledRow) setEnabled(enabledRow.value !== "false");
    if (defaultSupplierRow) setDefaultSupplier(defaultSupplierRow.value);
    if (defaultCustomerRow) setDefaultCustomer(defaultCustomerRow.value);
    if (watermarkEnabledRow) setWatermarkEnabled(watermarkEnabledRow.value !== "false");
    if (watermarkOpacityRow) setWatermarkOpacity(watermarkOpacityRow.value);
    if (watermarkScaleRow) setWatermarkScale(watermarkScaleRow.value);
    if (watermarkPositionRow && ["center", "top", "bottom"].includes(watermarkPositionRow.value)) setWatermarkPosition(watermarkPositionRow.value as "center" | "top" | "bottom");
    if (watermarkRepeatRow) setWatermarkRepeat(watermarkRepeatRow.value === "true");
    if (scheduleEnabledRow) setScheduleEnabled(scheduleEnabledRow.value !== "false");
    if (scheduleTimeRow) setScheduleTime(scheduleTimeRow.value);
    if (forecastLeadTimeRow) setForecastLeadTime(forecastLeadTimeRow.value);
    if (forecastSafetyStockRow) setForecastSafetyStock(forecastSafetyStockRow.value);
  }, [settings.data, settingsActiveProject?.id]);
  useEffect(() => {
    if (whatsappConfig.data?.phone) {
      setWhatsappPhone(whatsappConfig.data.phone);
    }
  }, [whatsappConfig.data]);
  async function saveThreshold(event: React.FormEvent) {
    event.preventDefault();
    try { await update.mutateAsync({ percentage: Number(percentage) }); await settings.refetch(); toast.success("تم حفظ نسبة التنبيه"); }
    catch (error: any) { toast.error(error?.message || "تعذر حفظ الإعداد"); }
  }
  async function saveReports(event: React.FormEvent) {
    event.preventDefault();
    try { await updateReports.mutateAsync({ recipients, enabled, defaultSupplier, defaultCustomer, watermarkEnabled, watermarkOpacity: Number(watermarkOpacity), watermarkScale: Number(watermarkScale), watermarkPosition, watermarkRepeat, scheduleEnabled, scheduleTime, projectId: settingsActiveProject?.id ?? null }); await Promise.all([updateForecastSetting.mutateAsync({ key: "forecast_lead_time_days", value: forecastLeadTime, description: "مدة التوريد المستخدمة في التوقع الذكي بالأيام" }), updateForecastSetting.mutateAsync({ key: "forecast_safety_stock_days", value: forecastSafetyStock, description: "مخزون الأمان المستخدم في التوقع الذكي بالأيام" })]); await settings.refetch(); toast.success("تم حفظ إعدادات التقارير والأسماء الافتراضية"); }
    catch (error: any) { toast.error(error?.message || "تعذر حفظ إعدادات التقارير"); }
  }
  async function downloadExecutiveReportPdf() {
    if (executivePdfBuilding) return;
    const lastRun = reportSchedulerStatus.data?.lastRun;
    if (!lastRun || lastRun.status !== "success") return toast.info("شغّل التقرير بنجاح أولاً حتى يتوفر ملف PDF");
    setExecutivePdfBuilding(true);
    try {
      let summary: Record<string, any> = {};
      try { summary = JSON.parse(lastRun.resultSummary || "{}"); } catch { summary = {}; }
      const [items, forecastData] = await Promise.all([
        inventoryUtils.items.list.fetch(),
        inventoryUtils.alerts.smartForecast.fetch({ severity: "critical", page: 1, pageSize: 50 }),
      ]);
      const executiveForecasts = (forecastData.rows ?? []).map((row: any) => ({ code: String(row.code), name: String(row.name), daysOfCover: row.daysOfCover, suggestedOrderQty: row.suggestedOrderQty, abcClass: row.abcClass, severity: row.severity }));
      const rows = items.map((item: any) => ({
        code: String(item.code ?? "—"),
        name: String(item.name ?? "—"),
        category: String(item.category || "بدون تصنيف"),
        unit: String(item.unit || "وحدة"),
        currentStock: Number(item.currentStock ?? 0),
        reorderLevel: Number(item.reorderLevel ?? 0),
        unitPrice: Number(item.unitPrice ?? 0),
        imageUrl: item.imageUrl ?? null,
      }));
      const reportDate = String(lastRun.reportDate || new Date().toISOString().slice(0, 10));
      const doc = await buildInventoryPdf(rows, {
        columns: ["code", "name", "category", "unit", "currentStock", "reorderLevel", "image"],
        logo: companyLogoUrl,
        title: withReportProject("التقرير التنفيذي اليومي - Smart Inventory", settingsProjectName),
        date: new Date(lastRun.completedAt ?? lastRun.startedAt),
        executiveForecasts,
        summary: [
          `تاريخ التقرير: ${reportDate}`,
          `منخفض المخزون: ${Number(summary.lowStockCount ?? 0)} · أصناف حرجة: ${Number(summary.criticalCount ?? 0)}`,
          `حركات الصرف اليوم: ${Number(summary.totalTodayMovements ?? 0)} · بدون مبنى: ${Number(summary.unassigned ?? 0)}`,
        ],
      });
      const url = URL.createObjectURL(doc.output("blob"));
      const link = document.createElement("a");
      link.href = url;
      link.download = withReportProjectFile(`smart-inventory-executive-report-${reportDate}.pdf`, settingsProjectName);
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      toast.success("تم تنزيل التقرير التنفيذي بصيغة PDF");
    } catch (error: any) {
      toast.error(error?.message || "تعذر إنشاء التقرير التنفيذي PDF");
    } finally { setExecutivePdfBuilding(false); }
  }
  async function saveWhatsApp(event: React.FormEvent) {
    event.preventDefault();
    try {
      await saveWhatsAppPhone.mutateAsync({ phone: whatsappPhone });
      await whatsappConfig.refetch();
      toast.success("تم حفظ رقم واتساب بنجاح");
    } catch (error: any) {
      toast.error(error?.message || "تعذر حفظ رقم واتساب");
    }
  }
  async function clearCompanyLogo() {
    if (!companyLogoUrl && !logoDataUrl) return toast.info("لا يوجد شعار محفوظ لمسحه");
    if (!window.confirm("هل تريد مسح شعار الشركة؟ لن يظهر الشعار في تقارير PDF الجديدة.")) return;
    try {
      await clearLogo.mutateAsync();
      setLogoDataUrl(null);
      await settings.refetch();
      toast.success("تم مسح شعار الشركة ولن يظهر في التقارير الجديدة");
    } catch (error: any) { toast.error(error?.message || "تعذر مسح شعار الشركة"); }
  }
  async function chooseCompanyLogo(event: React.ChangeEvent<HTMLInputElement>) { const file = event.target.files?.[0]; event.target.value = ""; if (!file) return; if (!file.type.startsWith("image/") || file.size > 5 * 1024 * 1024) return toast.error("اختر صورة صالحة بحد أقصى 5 ميجابايت"); try { const dataBase64 = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file); }); await uploadLogo.mutateAsync({ fileName: file.name, contentType: file.type as "image/jpeg" | "image/png" | "image/webp", dataBase64 }); setLogoDataUrl(dataBase64); await settings.refetch(); toast.success("تم تغيير شعار الشركة بنجاح"); } catch (error: any) { toast.error(error?.message || "تعذر تغيير شعار الشركة"); } }
  async function testNotificationSound() {
    enableNotificationAudioPreference();
    unlockNotificationAudio();
    const played = await playNotificationTone({ frequency: 620, duration: 0.28 });
    if (played) toast.success("تم تشغيل صوت الاختبار بنجاح");
    else toast.error("تعذر تشغيل الصوت. اضغط السماح للصوت وتأكد من أن صوت الهاتف والمتصفح غير مكتوم.");
  }
  async function sendTestWhatsApp() {
    try {
      const result = await testWhatsApp.mutateAsync({ phone: whatsappPhone });
      if (result.success) {
        toast.success("تم إرسال رسالة واتساب التجريبية بنجاح");
      } else {
        toast.error(result.error || "فشل إرسال رسالة واتساب التجريبية");
      }
    } catch (error: any) {
      toast.error(error?.message || "تعذر إرسال رسالة واتساب التجريبية");
    }
  }
  const companyLogoUrl = resolveCompanyLogoUrl(settings.data?.find(item => item.key === "company_logo_url")?.value);
  const lastReportSummary = parseReportRunSummary(reportSchedulerStatus.data?.lastRun?.resultSummary);
  async function sendReportEmailTest() {
    try {
      await backupEmailTest.mutateAsync();
      toast.success("تم إرسال رسالة اختبار SMTP إلى بريد المدير");
    } catch (error: any) {
      toast.error(error?.message || "فشل اختبار SMTP. راجع أسرار البريد في إعدادات المشروع.");
    }
  }
  return <DashboardLayout><div className={`settings-page settings-view-${settingsSection} mx-auto max-w-[1200px] space-y-7`}><PageHeader eyebrow="SYSTEM / CONFIGURATION" title="إعدادات النظام" description="اضبط التنبيهات والتقارير والتخصيص من مكان واحد. تبقى بيانات SMTP سرية، وتُضاف من إعدادات المشروع." /> <section className="settings-section-switcher rounded-3xl border border-[#dce7ee] bg-white/90 p-2 shadow-sm backdrop-blur-md" aria-label="نوع الإعدادات"><div className="grid grid-cols-2 gap-2"><button type="button" onClick={() => setSettingsSection("user")} aria-pressed={settingsSection === "user"} className={`rounded-2xl px-4 py-3 text-right transition ${settingsSection === "user" ? "bg-[#0d4f62] text-white shadow-md" : "bg-transparent text-[#0d4f62] hover:bg-[#e8f7f6]"}`}><span className="block text-sm font-black">إعدادات المستخدم</span><span className={`mt-1 block text-[11px] ${settingsSection === "user" ? "text-white/75" : "text-slate-400"}`}>المظهر والاختصارات والصوت</span></button><button type="button" onClick={() => setSettingsSection("manager")} aria-pressed={settingsSection === "manager"} className={`rounded-2xl px-4 py-3 text-right transition ${settingsSection === "manager" ? "bg-[#a96821] text-white shadow-md" : "bg-transparent text-[#8c5c1d] hover:bg-[#fff7ea]"}`}><span className="block text-sm font-black">إعدادات المدير والنظام</span><span className={`mt-1 block text-[11px] ${settingsSection === "manager" ? "text-white/75" : "text-slate-400"}`}>التقارير والشعار والتنبيهات</span></button></div></section><nav aria-label="أقسام الإعدادات" className="sticky top-2 z-20 overflow-x-auto rounded-2xl border border-[#dce7ee] bg-white/90 p-2 shadow-sm backdrop-blur-md"><div className="flex min-w-max items-center gap-2 text-xs font-black text-[#0d4f62]"><a href="#settings-logo" className="rounded-xl bg-[#e8f7f6] px-3 py-2 hover:bg-[#d7f0ef]">الشعار</a><a href="#settings-display" className="rounded-xl px-3 py-2 hover:bg-[#eef7f7]">العرض</a><a href="#settings-quick" className="rounded-xl px-3 py-2 hover:bg-[#eef7f7]">الاختصارات</a><a href="#settings-app" className="rounded-xl px-3 py-2 hover:bg-[#eef7f7]">الأيقونة</a><a href="#settings-alerts" className="rounded-xl px-3 py-2 hover:bg-[#eef7f7]">التنبيهات</a><a href="#settings-reports" className="rounded-xl px-3 py-2 hover:bg-[#eef7f7]">التقارير</a><a href="#settings-whatsapp" className="rounded-xl px-3 py-2 hover:bg-[#eef7f7]">واتساب</a><a href="#settings-projects" className="rounded-xl px-3 py-2 hover:bg-[#eef7f7]">المشاريع</a></div></nav><section className="settings-action-bar flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#dce7ee] bg-white/95 p-3 shadow-sm" aria-label="حفظ واستعادة إعدادات الصفحة"><div><p className="text-sm font-black text-[#102a43]">تحكم الإعدادات</p><p className="mt-1 text-[11px] text-slate-400">إعدادات المستخدم تُحفظ تلقائياً، وإعدادات المدير تُحفظ عند الضغط على حفظ.</p></div><div className="flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={() => window.history.back()} className="rounded-xl border-[#b9d4d9] text-[#0d4f62]">رجوع</Button><Button type="button" variant="outline" onClick={() => { if (settingsSection === "user") restorePersonalizationDefaults(); else resetManagerDraft(); }} className="rounded-xl border-[#d8b37b] text-[#8c5c1d]">استعادة الافتراضي</Button><Button type="button" onClick={() => { if (settingsSection === "user") { toast.success("إعدادات المستخدم محفوظة تلقائياً"); return; } (document.getElementById("settings-threshold-form") as HTMLFormElement | null)?.requestSubmit(); (document.getElementById("settings-reports-form") as HTMLFormElement | null)?.requestSubmit(); (document.getElementById("settings-whatsapp-form") as HTMLFormElement | null)?.requestSubmit(); toast.success("تم إرسال إعدادات المدير للحفظ"); }} className="rounded-xl bg-[#0d4f62] text-white hover:bg-[#0a4150]">حفظ التغييرات</Button></div></section><Card className="settings-user-card modern-card border-0 bg-white/85 shadow-[0_10px_30px_rgba(18,44,84,0.055)] backdrop-blur-sm" id="settings-sound"><CardContent className="flex flex-wrap items-center justify-between gap-4 p-5"><div className="flex items-center gap-3"><div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#e8f1f2] text-[#0d4f62]"><Volume2 className="h-5 w-5" /></div><div><p className="font-black text-[#102a43]">اختبار صوت الإشعارات والرسائل</p><p className="mt-1 text-xs leading-6 text-slate-500">اضغط لتشغيل نغمة فعلية والتأكد من السماح بالصوت في الهاتف والمتصفح.</p></div></div><div className="flex min-w-[220px] flex-1 flex-wrap items-center gap-3 sm:flex-none"><label className="flex min-w-[150px] flex-1 items-center gap-2 text-xs font-bold text-[#102a43]"><span className="sr-only">نغمة الإشعارات</span><select value={notificationSound} onChange={event => { const value = event.target.value as NotificationSoundId; setNotificationSound(value); setNotificationSoundPreference(value); }} className="h-10 w-full rounded-xl border border-[#b9d4d9] bg-white px-3 font-bold text-[#102a43]" aria-label="نغمة الإشعارات">{(Object.entries(notificationSoundPresets) as [NotificationSoundId, typeof notificationSoundPresets[NotificationSoundId]][]).map(([id, preset]) => <option key={id} value={id}>{preset.label}</option>)}</select></label><label className="flex min-w-[150px] flex-1 items-center gap-2 text-xs font-bold text-[#102a43]" title={`مستوى الصوت ${notificationVolume}%`}><span className="sr-only">مستوى الصوت</span><input type="range" min="0" max="100" step="5" value={notificationVolume} onChange={event => { const value = Number(event.target.value); setNotificationVolumeState(value); setNotificationVolume(value / 100); }} className="w-full accent-[#0d4f62]" aria-label={`مستوى الصوت ${notificationVolume}%`} /><span className="w-10 text-center tabular-nums">{notificationVolume}%</span></label></div><Button type="button" onClick={() => void testNotificationSound()} className="gap-2 rounded-xl bg-[#0d4f62] text-white hover:bg-[#0a4150]"><Volume2 className="h-4 w-4" />اختبار الصوت</Button></CardContent></Card><div className="grid gap-6 lg:grid-cols-2"><div className="lg:col-span-2 rounded-2xl border border-[#dce7ee] bg-[#f8fcfc] px-4 py-3"><p className="text-xs font-black uppercase tracking-[0.18em] text-[#0d7180]">IDENTITY & DISPLAY</p><p className="mt-1 text-sm font-bold text-[#102a43]">هوية التطبيق وطريقة ظهوره</p></div><Card className="settings-manager-card modern-card border-0 bg-white/85 shadow-[0_10px_30px_rgba(18,44,84,0.055)] backdrop-blur-sm" id="settings-logo"><CardContent className="p-6 md:p-8"><div className="mb-6 flex items-center gap-4"><div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#e8f1f2] text-[#0d4f62]"><ImageIcon className="h-6 w-6" /></div><div><p className="text-lg font-black text-[#102a43]">شعار الشركة</p><p className="mt-1 text-xs leading-6 text-slate-400">غيّر الشعار الذي يظهر في ترويسة تقارير PDF والمعاينات. الصيغ المدعومة: JPG وPNG وWEBP، بحد أقصى 5 ميجابايت.</p></div></div><div className="flex flex-col gap-5 sm:flex-row sm:items-center"><div className="flex h-28 w-28 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-[#dce7ee] bg-[#f7fbfc]">{logoDataUrl || companyLogoUrl ? <img src={logoDataUrl || companyLogoUrl || ""} alt="معاينة شعار الشركة" className="h-full w-full object-contain p-2" /> : <ImageIcon className="h-8 w-8 text-slate-300" />}</div><label className="flex flex-1 cursor-pointer items-center justify-between gap-4 rounded-2xl border-2 border-dashed border-[#b9d4d9] bg-[#f7fbfc] p-4 hover:border-[#0d4f62]"><input type="file" accept="image/*" className="hidden" onChange={chooseCompanyLogo} /><span><span className="block font-black text-[#102a43]">{uploadLogo.isPending ? "جارٍ رفع الشعار..." : logoDataUrl || companyLogoUrl ? "اختيار شعار جديد" : "رفع شعار الشركة"}</span><span className="mt-1 block text-xs text-slate-400">سيتم حفظ الشعار واستخدامه تلقائياً في التقارير التالية.</span></span><Upload className="h-5 w-5 text-[#0d4f62]" /></label><Button type="button" variant="outline" onClick={() => void clearCompanyLogo()} disabled={clearLogo.isPending || (!companyLogoUrl && !logoDataUrl)} className="w-full rounded-xl border-[#e6b7b2] font-bold text-[#bd5147] hover:bg-[#fff4f2] sm:w-auto"><Trash2 className="ml-2 h-4 w-4" />{clearLogo.isPending ? "جارٍ مسح الشعار..." : "مسح الشعار"}</Button></div></CardContent></Card><Card className="settings-user-card modern-card border-0 bg-white/85 shadow-[0_10px_30px_rgba(18,44,84,0.055)] backdrop-blur-sm" id="settings-display"><CardContent className="p-6 md:p-8"><div className="mb-6 flex items-center gap-4"><div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#fff4df] text-[#a96821]"><Settings2 className="h-6 w-6" /></div><div><p className="text-lg font-black text-[#102a43]">حجم أرقام الجداول</p><p className="mt-1 text-xs leading-6 text-slate-400">اختر الحجم الذي يوضح الكميات والأكواد والتواريخ، مع حفظ الإعداد لهذا الجهاز.</p></div></div><div className="flex flex-col gap-4 sm:flex-row sm:items-center"><select value={numberScale} onChange={event => setNumberScale(event.target.value as "small" | "normal" | "large")} className="h-11 rounded-xl border border-[#b9d4d9] bg-white px-4 font-bold text-[#102a43] sm:w-64"><option value="small">صغير</option><option value="normal">متوسط</option><option value="large">كبير وواضح</option></select><p className="text-xs text-slate-400">يُطبّق فوراً على الجداول وحقول الأرقام دون تغيير البيانات.</p></div></CardContent></Card><Card className="settings-user-card modern-card border-0 bg-white/85 shadow-[0_10px_30px_rgba(18,44,84,0.055)] backdrop-blur-sm" id="settings-quick"><CardContent className="p-6 md:p-8"><div className="mb-6 flex items-center gap-4"><div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#e8f1f2] text-[#0d4f62]"><Settings2 className="h-6 w-6" /></div><div><div className="flex flex-wrap items-center gap-3"><p className="text-lg font-black text-[#102a43]">إجراءات القائمة السريعة</p><span role="status" aria-live="polite" className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-black ${syncStatus === "synced" ? "bg-emerald-50 text-emerald-700" : syncStatus === "syncing" ? "bg-amber-50 text-amber-700" : syncStatus === "error" ? "bg-red-50 text-red-700" : "bg-slate-100 text-slate-500"}`}>{syncStatus === "synced" ? "✓ تمت المزامنة" : syncStatus === "syncing" ? "جارٍ حفظ التغييرات..." : syncStatus === "error" ? "تعذر حفظ التغييرات" : "في انتظار المزامنة"}</span></div><p className="mt-1 text-xs leading-6 text-slate-400">اختر الإجراءات الأكثر استخداماً لتظهر داخل الزر العائم. يجب إبقاء إجراء واحد على الأقل مفعلاً.</p></div></div><div className="grid gap-3 sm:grid-cols-3">{quickActionPaths.map(path => quickActionOptions.find(option => option.path === path)).filter(Boolean).map(option => <label key={option!.path} draggable onDragStart={() => { setDraggedQuickAction(option!.path); triggerHaptic(12, hapticEnabled); }} onDragOver={event => event.preventDefault()} onDrop={() => { if (!draggedQuickAction || draggedQuickAction === option!.path) return; setQuickActionPaths(current => { const next = [...current]; const from = next.indexOf(draggedQuickAction); const to = next.indexOf(option!.path); next.splice(from, 1); next.splice(to, 0, draggedQuickAction); return next; }); triggerHaptic(18, hapticEnabled); setDraggedQuickAction(null); }} onPointerDown={() => { setDraggedQuickAction(option!.path); triggerHaptic(12, hapticEnabled); }} onPointerEnter={() => { setDropTargetQuickAction(option!.path); if (!draggedQuickAction || draggedQuickAction === option!.path) return; setQuickActionPaths(current => { const next = [...current]; const from = next.indexOf(draggedQuickAction); const to = next.indexOf(option!.path); next.splice(from, 1); next.splice(to, 0, draggedQuickAction); return next; }); }} onPointerUp={() => { triggerHaptic(18, hapticEnabled); setDropTargetQuickAction(null); setDraggedQuickAction(null); }} className={dropTargetQuickAction === option!.path && draggedQuickAction ? "touch-none flex cursor-grab items-center gap-3 rounded-2xl border border-[#d08a3b] bg-[#fff4df] p-4 shadow-md ring-2 ring-[#d08a3b]/25 transition-all active:cursor-grabbing" : "touch-none flex cursor-grab items-center gap-3 rounded-2xl border border-[#e5eef1] bg-[#fbfdff] p-4 transition-all hover:border-[#8ebac1] active:cursor-grabbing"}><GripVertical className="h-5 w-5 shrink-0 text-slate-300" /><input type="checkbox" checked readOnly className="h-5 w-5 accent-[#0d4f62]" /><span><span className="block font-bold text-[#102a43]">{option!.label}</span><span className="mt-1 block text-xs text-slate-400">{option!.description}</span></span></label>)}{quickActionOptions.filter(option => !quickActionPaths.includes(option.path)).map(option => <label key={option.path} className="flex cursor-pointer items-center gap-3 rounded-2xl border border-dashed border-[#d8e6e9] bg-white p-4 opacity-75 hover:border-[#8ebac1]"><input type="checkbox" checked={false} onChange={() => setQuickActionPaths(current => [...current, option.path])} className="h-5 w-5 accent-[#0d4f62]" /><span><span className="block font-bold text-[#102a43]">{option.label}</span><span className="mt-1 block text-xs text-slate-400">إضافة إلى القائمة السريعة</span></span></label>)}</div><div className="mt-5 grid gap-4 rounded-2xl border border-[#e5eef1] bg-[#fbfdff] p-4 sm:grid-cols-2"><label className="space-y-2 text-xs font-bold text-[#102a43]"><span className="block">شكل الزر المصغّر</span><select value={compactButtonShape} onChange={event => setCompactButtonShape(event.target.value as "circle" | "rounded" | "square")} className="h-10 w-full rounded-xl border border-[#b9d4d9] bg-white px-3"><option value="circle">دائري</option><option value="rounded">مستدير</option><option value="square">مربع بحواف ناعمة</option></select></label><label className="space-y-2 text-xs font-bold text-[#102a43]"><span className="block">لون الزر المصغّر</span><select value={compactButtonColor} onChange={event => setCompactButtonColor(event.target.value as "status" | "teal" | "purple" | "orange")} className="h-10 w-full rounded-xl border border-[#b9d4d9] bg-white px-3"><option value="status">حسب حالة الاتصال: أخضر / أحمر</option><option value="teal">تركوازي</option><option value="purple">بنفسجي</option><option value="orange">برتقالي</option></select></label><label className="space-y-2 text-xs font-bold text-[#102a43]"><span className="block">موضع الزر المصغّر</span><select value={compactButtonEdge} onChange={event => setCompactButtonEdge(event.target.value as "right" | "left")} className="h-10 w-full rounded-xl border border-[#b9d4d9] bg-white px-3"><option value="right">الحافة اليمنى</option><option value="left">الحافة اليسرى</option></select></label><p className="text-xs leading-5 text-slate-400 sm:col-span-2">عند اختيار «حسب حالة الاتصال» يتغير لون الزر تلقائياً إلى الأخضر عند الاتصال والأحمر عند انقطاع الإنترنت.</p></div><div className="mt-4 flex flex-wrap items-center justify-between gap-3"><div className="flex flex-wrap items-center gap-4"><p className="text-xs text-slate-400">اسحب البطاقات لإعادة ترتيبها، ويمكنك تفعيل إجراء غير ظاهر من البطاقات المنقطة.</p><label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-[#0d4f62]"><input type="checkbox" checked={hapticEnabled} onChange={event => setHapticEnabled(event.target.checked)} className="h-4 w-4 accent-[#0d4f62]" />اهتزاز عند السحب والإفلات</label></div><Button type="button" variant="outline" onClick={restorePersonalizationDefaults} className="rounded-xl border-[#b9d4d9] text-[#0d4f62]">استعادة الإعدادات الافتراضية</Button></div></CardContent></Card><Card className="settings-user-card modern-card border-0 bg-white/85 shadow-[0_10px_30px_rgba(18,44,84,0.055)] backdrop-blur-sm" id="settings-app"><CardContent className="p-6 md:p-8"><div className="mb-6 flex items-center gap-4"><div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#e8f1f2] text-[#0d4f62]"><ImageIcon className="h-6 w-6" /></div><div><p className="text-lg font-black text-[#102a43]">أيقونة التطبيق</p><p className="mt-1 text-xs leading-6 text-slate-400">اختر مظهراً جاهزاً لأيقونة Smart Inventory على هذا الجهاز.</p></div></div><div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{iconOptions.map(icon => <button key={icon.id} type="button" onClick={() => setSelectedIconId(icon.id)} className={`rounded-2xl border p-2 text-center transition-all ${selectedIconId === icon.id ? "border-[#0d4f62] bg-[#eef8f8] shadow-md" : "border-[#e5eef1] bg-white hover:border-[#8ebac1]"}`}><img src={icon.url} alt={icon.label} className="mx-auto h-16 w-16 rounded-xl object-cover" /><span className="mt-2 block text-xs font-bold text-[#102a43]">{icon.label}</span></button>)}<button type="button" onClick={() => customIconUrl && setSelectedIconId("custom")} disabled={!customIconUrl} className={`rounded-2xl border p-2 text-center transition-all ${selectedIconId === "custom" ? "border-[#0d4f62] bg-[#eef8f8] shadow-md" : "border-dashed border-[#b9d4d9] bg-white hover:border-[#8ebac1]"}`}><span className="mx-auto flex h-16 w-16 items-center justify-center overflow-hidden rounded-xl bg-[#f4fafb]">{customIconUrl ? <img src={customIconUrl} alt="الأيقونة المخصصة" className="h-full w-full object-cover" /> : <ImageIcon className="h-7 w-7 text-slate-300" />}</span><span className="mt-2 block text-xs font-bold text-[#102a43]">أيقونتي المخصصة</span></button></div><div className="mt-4 flex flex-wrap justify-between gap-3"><label className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-[#b9d4d9] px-4 py-2.5 text-xs font-bold text-[#0d4f62] hover:border-[#0d4f62]"><input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={chooseCustomAppIcon} /><Upload className="h-4 w-4" />رفع صورة مخصصة</label><Button type="button" variant="outline" onClick={restorePersonalizationDefaults} className="rounded-xl border-[#b9d4d9] text-[#0d4f62]">استعادة الأيقونة والقائمة</Button></div><p className="mt-3 text-xs leading-6 text-slate-400">يتم حفظ الصورة المخصصة على هذا الجهاز فقط، بحد أقصى 2 ميجابايت. استخدم صورة مربعة واضحة للحصول على أفضل نتيجة.</p></CardContent></Card><div className="lg:col-span-2 rounded-2xl border border-[#cfe3f7] bg-[#f4f9ff] px-4 py-3"><p className="text-xs font-black uppercase tracking-[0.18em] text-[#0d7180]">PROJECTS</p><p className="mt-1 text-sm font-bold text-[#102a43]">المشاريع وعزل المخزون والحركات بين المشاريع</p></div><ProjectsManagerCard /><div className="lg:col-span-2 rounded-2xl border border-[#f1dfbd] bg-[#fffaf2] px-4 py-3"><p className="text-xs font-black uppercase tracking-[0.18em] text-[#a96821]">ALERTS & REPORTS</p><p className="mt-1 text-sm font-bold text-[#102a43]">التنبيهات والتقارير والإرسال التلقائي</p></div><Card className="modern-card border-0 bg-white/85 shadow-[0_10px_30px_rgba(18,44,84,0.055)] backdrop-blur-sm lg:col-span-2 settings-manager-card" id="settings-alerts"><CardContent className="p-6 md:p-8"><div className="mb-7 flex items-center gap-4"><div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#e8f1f2] text-[#0d4f62]"><Settings2 className="h-6 w-6" /></div><div><p className="text-lg font-black text-[#102a43]">نسبة تنبيه انخفاض المخزون</p><p className="mt-1 text-xs leading-6 text-slate-400">تُستخدم لحساب الأصناف التي تحتاج إلى متابعة في لوحة التحكم.</p></div></div><form id="settings-threshold-form" onSubmit={saveThreshold} className="space-y-5"><Field label="النسبة المئوية" required><div className="relative max-w-xs"><Input type="number" min="0" max="100" step="1" value={percentage} onChange={event => setPercentage(event.target.value)} className="h-12 rounded-xl pl-12 text-lg font-black" required /><span className="absolute left-4 top-1/2 -translate-y-1/2 font-black text-[#d08a3b]">%</span></div></Field><div className="rounded-2xl border border-[#f5e4c8] bg-[#fffaf2] p-4 text-sm leading-7 text-[#8a632f]">مثال: عند ضبط النسبة على 20%، سيظهر الصنف في التنبيهات عندما يساوي رصيده الحالي 20% أو أقل من حد الطلب.</div><Button type="submit" disabled={update.isPending} className="h-11 rounded-xl bg-[#0d4f62] px-6 font-bold text-white hover:bg-[#0a4150]">{update.isPending && <Loader2 className="ml-2 h-4 w-4 animate-spin" />}حفظ الإعداد</Button></form></CardContent></Card><Card className="settings-manager-card modern-card border-0 bg-white/85 shadow-[0_10px_30px_rgba(18,44,84,0.055)] backdrop-blur-sm" id="settings-reports"><CardContent className="p-6 md:p-8"><div className="mb-7 flex items-center gap-4"><div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#fff5e7] text-[#a96821]"><BellIcon /></div><div><p className="text-lg font-black text-[#102a43]">التقارير والتنبيهات</p><p className="mt-1 text-xs leading-6 text-slate-400">اكتب بريد المدير أو أكثر من مستلم، مفصولين بفاصلة أو سطر جديد.</p></div></div><form id="settings-reports-form" onSubmit={saveReports} className="space-y-5"><Field label="مستلمو التقارير"><Textarea value={recipients} onChange={event => setRecipients(event.target.value)} placeholder="manager@example.com\nwarehouse@example.com" className="min-h-28 rounded-xl" /></Field><div className="grid gap-4 sm:grid-cols-2"><Field label="اسم المورد الافتراضي"><Input value={defaultSupplier} onChange={event => setDefaultSupplier(event.target.value)} placeholder="مثال: مورد الشركة" className="h-11 rounded-xl" /></Field><Field label="مدة التوريد (يوم)"><Input type="number" min="0" value={forecastLeadTime} onChange={event => setForecastLeadTime(event.target.value)} className="h-11 rounded-xl" /></Field><Field label="مخزون الأمان (يوم)"><Input type="number" min="0" value={forecastSafetyStock} onChange={event => setForecastSafetyStock(event.target.value)} className="h-11 rounded-xl" /></Field><Field label="اسم العميل الافتراضي"><Input value={defaultCustomer} onChange={event => setDefaultCustomer(event.target.value)} placeholder="مثال: العميل الرئيسي" className="h-11 rounded-xl" /></Field><label className="flex items-center gap-3 rounded-xl border border-[#e5eef1] bg-[#fbfdff] px-3 py-3 text-sm font-bold text-[#102a43]"><input type="checkbox" checked={watermarkEnabled} onChange={event => setWatermarkEnabled(event.target.checked)} className="h-5 w-5 accent-[#0d4f62]" />تفعيل العلامة المائية في تقارير PDF</label><Field label="شفافية العلامة المائية (0.02 إلى 0.25)"><Input type="number" min="0.02" max="0.25" step="0.01" value={watermarkOpacity} onChange={event => setWatermarkOpacity(event.target.value)} className="h-11 rounded-xl" /></Field><Field label="حجم العلامة المائية (0.2 إلى 0.8)"><Input type="number" min="0.2" max="0.8" step="0.05" value={watermarkScale} onChange={event => setWatermarkScale(event.target.value)} className="h-11 rounded-xl" /></Field><Field label="موضع العلامة المائية"><select value={watermarkPosition} onChange={event => setWatermarkPosition(event.target.value as "center" | "top" | "bottom")} className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm"><option value="center">المنتصف</option><option value="top">أعلى الصفحة</option><option value="bottom">أسفل الصفحة</option></select></Field><label className="flex items-center gap-3 rounded-xl border border-[#e5eef1] bg-[#fbfdff] px-3 py-3 text-sm font-bold text-[#102a43]"><input type="checkbox" checked={watermarkRepeat} onChange={event => setWatermarkRepeat(event.target.checked)} className="h-5 w-5 accent-[#0d4f62]" />تكرار العلامة المائية داخل الصفحة</label></div><p className="rounded-2xl border border-[#dcebee] bg-[#f4fafb] p-4 text-xs leading-6 text-[#386672]">تُستخدم هذه الأسماء تلقائياً في تقارير PDF عند عدم وجود مورد أو عميل محدد للحركة، ويمكن تغييرها لاحقاً من إعدادات النظام.</p><label className="flex cursor-pointer items-center justify-between rounded-2xl border border-[#e5eef1] bg-[#fbfdff] px-4 py-4"><span><span className="block font-bold text-[#102a43]">تفعيل التنبيهات الدورية</span><span className="mt-1 block text-xs text-slate-400">يشمل تنبيه النقص والتقارير اليومية والأسبوعية.</span></span><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} className="h-5 w-5 accent-[#0d4f62]" /></label><div className="rounded-2xl border border-[#dcebee] bg-[#f4fafb] p-4 text-xs leading-6 text-[#386672]">بعد إضافة بيانات SMTP في أسرار المشروع، سيرسل النظام البريد تلقائياً. قبل ذلك سيستخدم إشعار المالك كبديل آمن، ولن يفقد التقرير.</div><div className="grid gap-4 rounded-2xl border border-[#dcebee] bg-[#fbfdff] p-4 sm:grid-cols-2"><label className="flex items-center gap-3 text-sm font-bold text-[#102a43]"><input type="checkbox" checked={scheduleEnabled} onChange={event => setScheduleEnabled(event.target.checked)} className="h-5 w-5 accent-[#0d4f62]" /><span><span className="block">التقرير اليومي التلقائي</span><span className="mt-1 block text-xs font-normal text-slate-400">يعمل داخل الخادم بتوقيت القاهرة، ويعالج الموعد الفائت بعد إعادة التشغيل.</span></span></label><label className="space-y-2 text-xs font-bold text-[#102a43]"><span className="flex items-center gap-2"><Clock3 className="h-4 w-4 text-[#0d4f62]" />وقت التنفيذ</span><Input type="time" value={scheduleTime} onChange={event => setScheduleTime(event.target.value)} className="h-11 rounded-xl" /></label><div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white p-3"><div className="text-xs leading-6 text-slate-500"><b className="text-[#102a43]">حالة التقارير:</b> {settingsProjectName ? <span>المشروع: <b className="text-[#0d4f62]">{settingsProjectName}</b> · </span> : <span className="font-bold text-amber-700">لم يُحدَّد مشروع نشط · </span>}{reportSchedulerStatus.data?.lastRun ? `${reportSchedulerStatus.data.lastRun.status === "success" ? "نجح" : reportSchedulerStatus.data.lastRun.status === "failed" ? "فشل" : "قيد التنفيذ"} — ${new Date(reportSchedulerStatus.data.lastRun.completedAt ?? reportSchedulerStatus.data.lastRun.startedAt).toLocaleString("ar-EG", { timeZone: "Africa/Cairo" })}` : "لم يتم تشغيل التقرير بعد"}<span className="mt-1 block text-[11px] text-slate-400">يُحفظ سجل التشغيل داخل النظام، ويظهر ملخصه في إشعارات المديرين. يعمل البريد وواتساب فقط بعد اكتمال إعداداتهما.</span>{reportSchedulerStatus.data?.lastRun?.status === "success" && <span className={`mt-2 block text-[11px] font-black ${lastReportSummary.email ? "text-emerald-700" : "text-amber-700"}`}>{lastReportSummary.email ? "✓ تم إرسال البريد الإلكتروني فعلياً" : "! لم يتم إرسال البريد — تم استخدام إشعار النظام كبديل"}{lastReportSummary.managers ? ` · إشعارات داخلية: ${lastReportSummary.managers}` : ""}</span>}<span className="mx-2 text-slate-300">•</span> المنطقة الزمنية: توقيت القاهرة</div><div className="flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={() => runDailyReportNow.mutate({ projectId: settingsActiveProject?.id ?? null })} disabled={runDailyReportNow.isPending} className="rounded-xl border-[#0d4f62] text-[#0d4f62]">{runDailyReportNow.isPending ? <Loader2 className="ml-2 h-4 w-4 animate-spin" /> : <PlayCircle className="ml-2 h-4 w-4" />}تشغيل الآن</Button><Button type="button" onClick={() => void downloadExecutiveReportPdf()} disabled={executivePdfBuilding || runDailyReportNow.isPending || reportSchedulerStatus.data?.lastRun?.status !== "success"} className="rounded-xl bg-[#0d4f62] text-white hover:bg-[#0a4150]">{executivePdfBuilding ? <Loader2 className="ml-2 h-4 w-4 animate-spin" /> : <Download className="ml-2 h-4 w-4" />}{executivePdfBuilding ? "جاري تجهيز PDF" : "تنزيل التقرير التنفيذي (PDF)"}</Button></div></div></div><div className="flex flex-wrap gap-2"><Button type="submit" disabled={updateReports.isPending} className="h-11 rounded-xl bg-[#0d4f62] px-6 font-bold text-white hover:bg-[#0a4150]">{updateReports.isPending && <Loader2 className="ml-2 h-4 w-4 animate-spin" />}حفظ إعدادات التقارير</Button><Button type="button" variant="outline" onClick={() => void sendReportEmailTest()} disabled={backupEmailTest.isPending} className="h-11 rounded-xl border-sky-300 px-5 font-bold text-sky-800 hover:bg-sky-50">{backupEmailTest.isPending && <Loader2 className="ml-2 h-4 w-4 animate-spin" />}اختبار البريد الإلكتروني</Button></div></form></CardContent></Card><div className="lg:col-span-2 rounded-2xl border border-[#dce7ee] bg-[#f8fcfc] px-4 py-3"><p className="text-xs font-black uppercase tracking-[0.18em] text-[#0d7180]">MESSAGING</p><p className="mt-1 text-sm font-bold text-[#102a43]">قنوات الإشعارات الخارجية</p></div><Card className="border-0 bg-white shadow-[0_10px_30px_rgba(18,44,84,0.055)] lg:col-span-2 settings-manager-card" id="settings-whatsapp"><CardContent className="p-6 md:p-8"><div className="mb-7 flex items-center justify-between"><div className="flex items-center gap-4"><div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600"><Phone className="h-6 w-6" /></div><div><p className="text-lg font-black text-[#102a43]">إشعارات واتساب الرسمية</p><p className="mt-1 text-xs leading-6 text-slate-400">اربط رقم هاتف الموظف أو المدير لإرسال تنبيهات النواقص والتقارير عبر Meta Cloud API.</p></div></div><Badge className={`rounded-full px-3 py-1 text-xs font-bold ${whatsappConfig.data?.configured ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>{whatsappConfig.data?.configured ? "مفاتيح Meta مفعّلة" : "في انتظار مفاتيح Meta"}</Badge></div><form id="settings-whatsapp-form" onSubmit={saveWhatsApp} className="space-y-5"><div className="grid gap-4 sm:grid-cols-2"><Field label="رقم المستلم على واتساب (مع رمز الدولة)"><Input value={whatsappPhone} onChange={event => setWhatsappPhone(event.target.value)} placeholder="مثال: 201012345678+" /></Field><div className="flex items-end gap-3"><Button type="submit" disabled={saveWhatsAppPhone.isPending} className="h-11 flex-1 rounded-xl bg-[#0d4f62] px-6 font-bold text-white hover:bg-[#0a4150]">{saveWhatsAppPhone.isPending && <Loader2 className="ml-2 h-4 w-4 animate-spin" />}حفظ الرقم</Button><Button type="button" variant="outline" onClick={sendTestWhatsApp} disabled={testWhatsApp.isPending} className="h-11 rounded-xl border-emerald-600 text-emerald-700 hover:bg-emerald-50">{testWhatsApp.isPending && <Loader2 className="ml-2 h-4 w-4 animate-spin" />}إرسال رسالة تجريبية</Button></div></div><div className="rounded-2xl border border-emerald-100 bg-emerald-50/50 p-4 text-xs leading-7 text-emerald-900">للبدء الفعلي، أضف <code>WHATSAPP_ACCESS_TOKEN</code> و <code>WHATSAPP_PHONE_NUMBER_ID</code> في أسرار المشروع. يمكنك قراءة ملف <code>whatsapp-guide.md</code> في المشروع للاطلاع على طريقة الحصول عليها من لوحة مطوري Meta خطوة بخطوة.</div></form></CardContent></Card></div></div></DashboardLayout>;
}

function BellIcon() { return <AlertTriangle className="h-6 w-6 text-[#f5c27b]" />; }
