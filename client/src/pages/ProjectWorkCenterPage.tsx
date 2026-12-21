import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, Building2, CalendarDays, ChevronLeft, ChevronRight, Edit3, Loader2, Plus, RefreshCw, RotateCcw, Warehouse } from "lucide-react";
import DashboardLayout from "@/components/DashboardLayout";
import { useActiveProjectState } from "@/components/ProjectSwitcher";
import { PageHeader } from "@/components/patterns/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { MovementDialog, type MovementRow } from "@/pages/InventoryPages";
import { cairoDateKey, formatCairoDateLabel, parseProjectWorkCenterLocation } from "@/lib/projectWorkCenter";
import { trpc } from "@/lib/trpc";

const FINANCIAL_PREFERENCE_KEY = "movement-financial-columns-v1";
const quantityFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
const moneyFormat = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const formatQuantity = (value: unknown) => quantityFormat.format(Number(value ?? 0));
const formatMoney = (value: unknown) => `${moneyFormat.format(Number(value ?? 0))} EGP`;

type DailyMovementType = "disbursements" | "additions" | "returns";
const movementOptions: Array<{ id: DailyMovementType; label: string; singular: string; plural: string; icon: typeof ArrowUpFromLine; color: string; activeClass: string }> = [
  { id: "disbursements", label: "الصرف", singular: "إذن صرف جديد", plural: "أذونات الصرف", icon: ArrowUpFromLine, color: "text-[#bd5147]", activeClass: "border-[#bd5147] bg-[#fff1ef] text-[#a63f37] dark:bg-red-950/50 dark:text-red-200" },
  { id: "additions", label: "الإضافة", singular: "إذن إضافة جديد", plural: "أذونات الإضافة", icon: ArrowDownToLine, color: "text-[#0d806c]", activeClass: "border-[#0d806c] bg-[#eaf8f2] text-[#08705d] dark:bg-emerald-950/50 dark:text-emerald-200" },
  { id: "returns", label: "الارتجاع", singular: "إذن ارتجاع جديد", plural: "أذونات الارتجاع", icon: RotateCcw, color: "text-[#a96821]", activeClass: "border-[#c57b2b] bg-[#fff7e8] text-[#945f1f] dark:bg-amber-950/50 dark:text-amber-200" },
];

function SummaryCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return <Card className="border-[#dce7ee] bg-white shadow-[0_10px_28px_rgba(18,44,84,.055)] dark:border-slate-700 dark:bg-slate-900">
    <CardContent className="p-4 sm:p-5">
      <p className="text-xs font-bold text-slate-500 dark:text-slate-400">{label}</p>
      <p className="mt-2 truncate text-xl font-black text-[#0d4f62] dark:text-cyan-200 sm:text-2xl" dir="ltr">{value}</p>
      <p className="mt-1 text-[10px] font-semibold text-slate-400 dark:text-slate-500">{detail}</p>
    </CardContent>
  </Card>;
}

export default function ProjectWorkCenterPage({ initialType }: { initialType?: DailyMovementType }) {
  const utils = trpc.useUtils();
  const [location] = useLocation();
  const routeParams = useMemo(() => parseProjectWorkCenterLocation(location), [location]);
  const [day, setDay] = useState(() => routeParams.date ?? cairoDateKey());
  const [type, setType] = useState<DailyMovementType>(() => initialType ?? "disbursements");
  const [page, setPage] = useState(1);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingMovement, setEditingMovement] = useState<MovementRow>();
  const activeProjectState = useActiveProjectState();
  const activeProjectQuery = trpc.projects.active.useQuery(undefined, { refetchOnWindowFocus: true });
  const activeProject = activeProjectState.resolved.project;
  const persistedProjectId = activeProjectQuery.data?.id ?? null;
  const requestedProjectUnavailable = routeParams.projectId != null &&
    !activeProjectState.isLoading &&
    (!activeProjectState.projectsAvailable || !activeProjectState.projects.some(project => project.id === routeParams.projectId));
  const waitingForRequestedProject = routeParams.projectId != null &&
    !requestedProjectUnavailable && persistedProjectId !== routeParams.projectId;
  const projectReady = activeProjectState.projectsAvailable
    ? Boolean(activeProject?.id && persistedProjectId === activeProject.id && !requestedProjectUnavailable && !waitingForRequestedProject && !activeProjectState.isSwitching)
    : routeParams.projectId == null;
  const permissions = trpc.permissions.mine.useQuery();
  const preferences = trpc.preferences.get.useQuery();
  const canWrite = permissions.data?.readOnly === false;
  const canViewFinancialDetails = permissions.data?.allowedReports.includes("warehouse-financial-details") ?? false;
  const financialPreferenceEnabled = preferences.data?.reportColumnOrder?.[FINANCIAL_PREFERENCE_KEY]?.includes("visible") ?? false;
  const showFinancialDetails = canViewFinancialDetails && financialPreferenceEnabled;
  const queryInput = useMemo(() => ({ projectId: activeProject?.id ?? undefined, page, pageSize: 50, fromDate: day || undefined, toDate: day || undefined }), [activeProject?.id, day, page]);
  const disbursements = trpc.disbursements.listPaged.useQuery(queryInput, { enabled: Boolean(projectReady && day && type === "disbursements"), refetchOnWindowFocus: true });
  const additions = trpc.additions.listPaged.useQuery(queryInput, { enabled: Boolean(projectReady && day && type === "additions"), refetchOnWindowFocus: true });
  const returnsInput = useMemo(() => ({ ...queryInput, transferTypeSearch: "مرتجع" }), [queryInput]);
  const returns = trpc.transfers.listPaged.useQuery(returnsInput, { enabled: Boolean(projectReady && day && type === "returns"), refetchOnWindowFocus: true });
  const activeQuery = type === "disbursements" ? disbursements : type === "additions" ? additions : returns;
  const rows = (activeQuery.data?.rows ?? []) as MovementRow[];
  const totalCount = activeQuery.data?.total ?? 0;
  const pageCount = activeQuery.data?.pageCount ?? 1;
  const option = movementOptions.find(item => item.id === type)!;
  const ActiveIcon = option.icon;

  useEffect(() => {
    if (!routeParams.date) return;
    setDay(routeParams.date);
    setPage(1);
  }, [routeParams.date]);

  useEffect(() => {
    if (!initialType) return;
    setType(initialType);
    setPage(1);
  }, [initialType]);

  async function refreshAfterSave() {
    await Promise.all([
      utils.disbursements.listPaged.invalidate(),
      utils.additions.listPaged.invalidate(),
      utils.transfers.listPaged.invalidate(),
      utils.dashboard.summary.invalidate(),
      utils.items.list.invalidate(),
      utils.items.warehouseStocks.invalidate(),
    ]);
  }

  const projectLabel = activeProject?.name || activeProject?.code || "المشروع النشط";
  const noActiveProject = !activeProjectState.isLoading && activeProjectState.projectsAvailable && !activeProject?.id;
  const movementDetail = (row: MovementRow) => type === "additions"
    ? row.purpose || row.notes || "—"
    : type === "disbursements"
      ? row.disburseType || row.notes || "—"
      : row.notes || row.transferType || "مرتجع من عميل";
  const movementLocation = (row: MovementRow) => type === "returns"
    ? `${row.fromStore || "غير محدد"} ← ${row.toStore || "المخزن"}`
    : row.store || "غير محدد";

  return <DashboardLayout>
    <div className="mx-auto w-full min-w-0 max-w-[1500px] space-y-5 sm:space-y-7">
      <PageHeader
        eyebrow="PROJECT OPERATIONS / DAILY MOVEMENTS"
        title="مركز العمل اليومي للمشروع"
        description="تابع أذونات الصرف والإضافة والارتجاع للمشروع النشط، واختر نوع الحركة والتاريخ من شاشة واحدة."
        actions={<Button type="button" onClick={() => { setEditingMovement(undefined); setDialogOpen(true); }} disabled={!projectReady || !canWrite} className="h-11 w-full rounded-xl bg-[#0d4f62] px-5 font-black text-white hover:bg-[#0a4150] sm:w-auto"><Plus className="h-4 w-4" />{option.singular}</Button>}
      />

      <Card className="overflow-hidden rounded-2xl border-[#b9d4d9] bg-gradient-to-l from-[#eff8f7] via-white to-[#f8fbfc] shadow-[0_12px_32px_rgba(18,44,84,.06)] dark:border-slate-700 dark:from-slate-900 dark:via-slate-900 dark:to-slate-800">
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white text-[#0d7180] shadow-sm dark:bg-slate-800 dark:text-cyan-200"><Building2 className="h-5 w-5" /></span>
            <div className="min-w-0"><p className="text-[10px] font-black uppercase tracking-[0.16em] text-[#0d7180] dark:text-cyan-300">المشروع النشط المحدد للنظام</p><p className="mt-1 truncate text-lg font-black text-[#102a43] dark:text-slate-100">{activeProjectState.isLoading || waitingForRequestedProject ? "جارٍ تحميل المشروع..." : !activeProjectState.projectsAvailable ? "تعذر تحميل المشروع النشط" : projectLabel}</p>{activeProject?.code ? <p className="mt-0.5 font-mono text-[10px] text-slate-500 dark:text-slate-400">{activeProject.code}</p> : null}</div>
          </div>
          <label className="flex items-center gap-2 text-xs font-black text-[#102a43] dark:text-slate-200"><CalendarDays className="h-4 w-4 text-[#0d7180]" /><span>تاريخ المتابعة</span><Input type="date" value={day} onChange={event => { setDay(event.target.value); setPage(1); }} className="h-11 w-[155px] rounded-xl border-[#cbdfe2] bg-white dark:border-slate-600 dark:bg-slate-800" aria-label="اختر تاريخ حركات المشروع" /></label>
          <p className="w-full text-[11px] font-semibold text-slate-500 dark:text-slate-400">عرض {option.plural} بتاريخ <strong className="text-[#0d4f62] dark:text-cyan-200">{formatCairoDateLabel(day)}</strong>. تغيير المشروع يتم من محدد المشروع في الشريط العلوي.</p>
        </CardContent>
      </Card>

      {noActiveProject ? <Card className="border-amber-200 bg-amber-50"><CardContent className="p-4 text-sm font-bold leading-7 text-amber-900">لم يتم اختيار مشروع نشط لهذا الحساب. اختر مشروعاً من محدد المشاريع أعلى الشاشة، أو اطلب من المدير تخصيص مشروع لحسابك.</CardContent></Card> : null}
      {!activeProjectState.projectsAvailable && !activeProjectState.isLoading ? <Card className="border-red-200 bg-red-50"><CardContent className="p-4 text-sm font-bold leading-7 text-red-800">تعذر قراءة المشروع النشط. حدّث الشاشة أو راجع صلاحية الوصول للمشاريع.</CardContent></Card> : null}
      {requestedProjectUnavailable ? <Card className="border-amber-200 bg-amber-50"><CardContent className="p-4 text-sm font-bold leading-7 text-amber-900">المشروع المرتبط بإشعار التقرير اليومي غير متاح لهذا الحساب. لم يتم عرض حركات مشروع آخر.</CardContent></Card> : null}
      {waitingForRequestedProject ? <Card className="border-sky-200 bg-sky-50"><CardContent className="flex items-center gap-2 p-4 text-sm font-bold text-sky-900"><Loader2 className="h-4 w-4 animate-spin" />جارٍ فتح حركات المشروع المرتبط بالإشعار...</CardContent></Card> : null}

      {projectReady ? <>
        <div className="grid grid-cols-3 gap-2 rounded-2xl border border-[#dce7ee] bg-white p-2 shadow-sm dark:border-slate-700 dark:bg-slate-900" role="group" aria-label="اختيار نوع الحركة اليومية">
          {movementOptions.map(item => {
            const Icon = item.icon;
            const selected = type === item.id;
            return <button key={item.id} type="button" aria-pressed={selected} onClick={() => { if (type !== item.id) { setType(item.id); setPage(1); setEditingMovement(undefined); setDialogOpen(false); } }} className={`flex min-h-12 items-center justify-center gap-2 rounded-xl border px-2 py-2 text-xs font-black transition-colors sm:text-sm ${selected ? item.activeClass : "border-transparent bg-transparent text-slate-500 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800"}`}><Icon className={`h-4 w-4 ${selected ? "" : item.color}`} /><span>{item.label}</span></button>;
          })}
        </div>

        <section className="grid gap-3 sm:grid-cols-3" aria-label={`ملخص ${option.plural}`}>
          <SummaryCard label="عدد الحركات / أسطر الأذونات" value={formatQuantity(totalCount)} detail="ضمن المشروع والتاريخ المحددين" />
          <SummaryCard label={`إجمالي كمية ${option.label}`} value={formatQuantity(activeQuery.data?.totalQuantity)} detail="محسوبة من الحركات المطابقة للتاريخ والنوع" />
          <SummaryCard label={`إجمالي قيمة ${option.label}`} value={showFinancialDetails ? formatMoney(activeQuery.data?.totalValue) : "مخفية"} detail={showFinancialDetails ? "حسب صلاحية وتفضيل التفاصيل المالية" : "التفاصيل المالية مخفية أو غير مصرح بها"} />
        </section>

        <Card className="overflow-hidden rounded-2xl border-[#dce7ee] shadow-[0_12px_32px_rgba(18,44,84,.055)] dark:border-slate-700 dark:bg-slate-900">
          <CardHeader className="flex flex-col gap-3 border-b border-[#edf2f5] bg-white p-4 dark:border-slate-700 dark:bg-slate-900 sm:flex-row sm:items-center sm:justify-between sm:p-5">
            <div><CardTitle className="flex items-center gap-2 text-base font-black text-[#102a43] dark:text-slate-100 sm:text-lg"><ActiveIcon className={`h-5 w-5 ${option.color}`} />{option.plural} {projectLabel} · {formatCairoDateLabel(day)}</CardTitle><p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">تظهر حركات المشروع النشط فقط، مع الحفاظ على نوع الإذن المختار.</p></div>
            <div className="flex items-center gap-2"><Badge variant="outline" className="rounded-full border-[#cbdfe2] bg-white px-3 py-1 font-black text-[#0d4f62] dark:border-slate-600 dark:bg-slate-800 dark:text-cyan-200">{formatQuantity(totalCount)} حركة</Badge><Button type="button" variant="outline" size="icon" onClick={() => void activeQuery.refetch()} disabled={activeQuery.isFetching} aria-label="تحديث الحركات" className="h-10 w-10 rounded-xl border-[#cbdfe2] text-[#0d4f62] dark:border-slate-600 dark:bg-slate-800 dark:text-cyan-200"><RefreshCw className={`h-4 w-4 ${activeQuery.isFetching ? "animate-spin" : ""}`} /></Button></div>
          </CardHeader>
          <CardContent className="bg-white p-0 dark:bg-slate-900">
            {activeProjectState.isLoading || activeProjectState.isSwitching || activeQuery.isLoading || activeQuery.isFetching ? <div className="flex min-h-44 items-center justify-center gap-2 text-sm font-bold text-slate-500 dark:text-slate-300"><Loader2 className="h-5 w-5 animate-spin text-[#0d7180]" />جارٍ تحميل {option.plural}...</div> : activeQuery.error ? <div className="p-5 text-sm font-bold text-red-700 dark:text-red-300">تعذر تحميل الحركة. راجع صلاحية الاطلاع على هذا النوع أو حاول التحديث.</div> : rows.length === 0 ? <div className="px-5 py-12 text-center"><span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#f1f7f8] text-[#0d7180] dark:bg-slate-800 dark:text-cyan-200"><ActiveIcon className="h-5 w-5" /></span><h3 className="mt-3 text-sm font-black text-[#102a43] dark:text-slate-100">لا توجد {option.plural} في هذا التاريخ</h3><p className="mt-1 text-xs leading-6 text-slate-500 dark:text-slate-400">غيّر التاريخ أو اختر نوع حركة آخر، أو أنشئ {option.singular} للمشروع النشط.</p></div> : <>
              <div className="space-y-3 p-3 md:hidden">{rows.map(row => <article key={row.id} className="rounded-xl border border-[#e2ecee] bg-white p-3 shadow-sm dark:border-slate-700 dark:bg-slate-800"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="truncate text-sm font-black text-[#102a43] dark:text-slate-100">{row.itemName || row.itemCode}</p><p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">كود {row.itemCode} · إذن {row.eznNum}</p></div>{canWrite ? <Button type="button" variant="outline" size="icon" onClick={() => { setEditingMovement(row); setDialogOpen(true); }} aria-label={`تعديل إذن ${row.eznNum}`} className="h-9 w-9 shrink-0 rounded-lg"><Edit3 className="h-4 w-4" /></Button> : null}</div><div className="mt-3 grid grid-cols-2 gap-2 text-[11px]"><div className="rounded-lg bg-[#f7fafb] p-2 dark:bg-slate-900"><span className="block text-slate-400">الكمية</span><strong className="mt-1 block text-[#0d4f62] dark:text-cyan-200">{formatQuantity(row.quantity)}</strong></div><div className="rounded-lg bg-[#f7fafb] p-2 dark:bg-slate-900"><span className="block text-slate-400">{type === "returns" ? "من → إلى" : "المخزن"}</span><strong className="mt-1 block truncate text-[#0d4f62] dark:text-cyan-200">{movementLocation(row)}</strong></div><div className="col-span-2 rounded-lg bg-[#f7fafb] p-2 dark:bg-slate-900"><span className="block text-slate-400">البيان</span><strong className="mt-1 block truncate text-slate-700 dark:text-slate-200">{movementDetail(row)}</strong></div>{showFinancialDetails ? <div className="col-span-2 rounded-lg bg-[#fff9f1] p-2 dark:bg-amber-950/40"><span className="block text-slate-400">القيمة</span><strong className="mt-1 block text-[#945f1f] dark:text-amber-200">{formatMoney(row.totalValue)}</strong></div> : null}</div></article>)}</div>
              <div className="hidden overflow-x-auto md:block"><table className="w-full min-w-[820px] text-right text-sm"><thead className="bg-[#f7fafb] text-[11px] font-black text-slate-500 dark:bg-slate-800 dark:text-slate-300"><tr><th className="px-4 py-3">رقم الإذن</th><th className="px-4 py-3">الصنف / الكود</th><th className="px-4 py-3">{type === "returns" ? "المصدر ← المستلم" : "المخزن"}</th><th className="px-4 py-3">الكمية</th>{showFinancialDetails ? <th className="px-4 py-3">القيمة</th> : null}<th className="px-4 py-3">البيان</th>{canWrite ? <th className="px-4 py-3">إجراء</th> : null}</tr></thead><tbody className="divide-y divide-[#edf2f5] dark:divide-slate-700">{rows.map(row => <tr key={row.id} className="hover:bg-[#f8fbfc] dark:hover:bg-slate-800"><td className="whitespace-nowrap px-4 py-3 font-bold text-slate-600 dark:text-slate-300">{row.eznNum}</td><td className="px-4 py-3"><strong className="block text-[#102a43] dark:text-slate-100">{row.itemName || "صنف غير محدد"}</strong><span className="mt-1 block font-mono text-[10px] text-slate-400">{row.itemCode}</span></td><td className="px-4 py-3"><span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200"><Warehouse className="h-3.5 w-3.5 text-[#0d7180]" />{movementLocation(row)}</span></td><td className="px-4 py-3 font-black text-[#0d4f62] dark:text-cyan-200">{formatQuantity(row.quantity)}</td>{showFinancialDetails ? <td className="px-4 py-3 font-bold text-[#945f1f] dark:text-amber-200">{formatMoney(row.totalValue)}</td> : null}<td className="max-w-64 truncate px-4 py-3 text-xs text-slate-500 dark:text-slate-400" title={movementDetail(row)}>{movementDetail(row)}</td>{canWrite ? <td className="px-4 py-3"><Button type="button" variant="outline" size="icon" onClick={() => { setEditingMovement(row); setDialogOpen(true); }} aria-label={`تعديل إذن ${row.eznNum}`} className="h-9 w-9 rounded-lg"><Edit3 className="h-4 w-4" /></Button></td> : null}</tr>)}</tbody></table></div>
              <div className="flex items-center justify-between gap-3 border-t border-[#edf2f5] px-4 py-3 dark:border-slate-700"><Button type="button" variant="outline" size="sm" onClick={() => setPage(value => Math.max(1, value - 1))} disabled={page <= 1 || activeQuery.isFetching} className="rounded-xl"><ChevronRight className="h-4 w-4" />السابق</Button><span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">صفحة {page} من {pageCount}</span><Button type="button" variant="outline" size="sm" onClick={() => setPage(value => Math.min(pageCount, value + 1))} disabled={page >= pageCount || activeQuery.isFetching} className="rounded-xl">التالي<ChevronLeft className="h-4 w-4" /></Button></div>
            </>}
          </CardContent>
        </Card>
      </> : null}

      {permissions.data?.readOnly ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-bold leading-6 text-amber-900">حسابك للعرض فقط؛ يمكنك متابعة الحركات اليومية لكن لا يمكنك تسجيل أو تعديل إذن.</p> : null}
      <MovementDialog kind={type === "additions" ? "additions" : type === "disbursements" ? "disbursements" : "transfers"} open={dialogOpen} onOpenChange={setDialogOpen} editing={editingMovement} defaultDate={day} defaultTransferType={type === "returns" ? "مرتجع من عميل" : undefined} onSaved={() => { void refreshAfterSave(); }} />
    </div>
  </DashboardLayout>;
}
