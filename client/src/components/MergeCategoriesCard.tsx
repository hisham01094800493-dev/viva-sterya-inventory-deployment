import { useEffect, useMemo, useState } from "react";
import { Check, Layers, Loader2, Merge, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";

export interface MergeCategoriesCardProps {
  projectId: number | null;
  projectName?: string;
}

export default function MergeCategoriesCard({
  projectId,
  projectName,
}: MergeCategoriesCardProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [targetCategory, setTargetCategory] = useState("");

  const utils = trpc.useUtils();
  const categoriesQuery = trpc.reconciliation.categorySummary.useQuery({
    projectId: projectId ?? null,
  });

  useEffect(() => {
    setSelectedCategories([]);
    setTargetCategory("");
    setSearchQuery("");
  }, [projectId]);

  const categories = categoriesQuery.data ?? [];

  const filteredCategories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return categories;
    return categories.filter((item) => item.category.toLowerCase().includes(q));
  }, [categories, searchQuery]);

  const countByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of categories) {
      map.set(item.category, item.count);
    }
    return map;
  }, [categories]);

  const trimmedTarget = targetCategory.trim();

  const affectedItemsCount = useMemo(() => {
    return selectedCategories.reduce(
      (sum, cat) => sum + (countByCategory.get(cat) ?? 0),
      0
    );
  }, [selectedCategories, countByCategory]);

  const mergeMutation = trpc.reconciliation.mergeCategories.useMutation({
    onSuccess: async (result) => {
      toast.success(
        `تم دمج التصنيفات بنجاح وتحديث ${result.updatedCount} صنف تحت "${trimmedTarget}".`
      );
      setSelectedCategories([]);
      setTargetCategory("");
      await Promise.all([
        categoriesQuery.refetch(),
        utils.reconciliation.categorySummary.invalidate(),
      ]);
    },
    onError: (err) => {
      toast.error(err.message || "تعذر دمج التصنيفات المحددة. يرجى المحاولة مرة أخرى.");
    },
  });

  const toggleCategory = (category: string) => {
    setSelectedCategories((prev) => {
      if (prev.includes(category)) {
        return prev.filter((item) => item !== category);
      }
      return [...prev, category];
    });
  };

  const handleSelectTarget = (category: string) => {
    setTargetCategory(category);
  };

  const handleClearSelection = () => {
    setSelectedCategories([]);
    setTargetCategory("");
  };

  const handleMerge = () => {
    if (selectedCategories.length < 2) {
      toast.error("يرجى اختيار تصنيفين على الأقل لإجراء الدمج.");
      return;
    }
    if (!trimmedTarget) {
      toast.error("يرجى إدخال الاسم الموحّد الجديد.");
      return;
    }

    const scopeText = projectName ? ` في مشروع "${projectName}"` : "";
    const confirmed = window.confirm(
      `هل أنت متأكد من دمج ${selectedCategories.length} تصنيفات (${affectedItemsCount} صنف متأثر)${scopeText} تحت الاسم الموحّد "${trimmedTarget}"؟`
    );
    if (!confirmed) return;

    mergeMutation.mutate({
      projectId: projectId ?? null,
      sourceCategories: selectedCategories,
      targetCategory: trimmedTarget,
    });
  };

  const canMerge =
    selectedCategories.length >= 2 &&
    trimmedTarget.length > 0 &&
    !mergeMutation.isPending;

  return (
    <Card
      dir="rtl"
      className="border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900"
    >
      <CardHeader className="space-y-2 pb-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-lg font-bold text-slate-900 dark:text-slate-100">
              <Layers className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
              <span>دمج وتوحيد التصنيفات</span>
            </CardTitle>
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              اختر تصنيفين أو أكثر متشابهين وادمجهما تحت اسم موحد واحد لتنظيف قوائم الأصناف والتقارير.
            </p>
            {projectName && (
              <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                المشروع الحالي: {projectName}
              </p>
            )}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => categoriesQuery.refetch()}
            disabled={categoriesQuery.isFetching}
            className="w-full shrink-0 gap-1.5 sm:w-auto dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RefreshCw
              className={`h-4 w-4 ${categoriesQuery.isFetching ? "animate-spin" : ""}`}
            />
            <span>تحديث القائمة</span>
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        <div className="relative">
          <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ابحث بسرعة لتصفية التصنيفات..."
            className="pr-9 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
          />
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
            <span>
              التصنيفات المتاحة: {filteredCategories.length}
              {searchQuery.trim() ? ` من ${categories.length}` : ""}
            </span>
            {selectedCategories.length > 0 && (
              <div className="flex items-center gap-3">
                <span className="font-medium text-emerald-700 dark:text-emerald-400">
                  المحدد: {selectedCategories.length} تصنيف ({affectedItemsCount} صنف)
                </span>
                <button
                  type="button"
                  onClick={handleClearSelection}
                  className="underline hover:text-slate-900 dark:hover:text-slate-200"
                >
                  إلغاء التحديد
                </button>
              </div>
            )}
          </div>

          {categoriesQuery.isLoading ? (
            <div className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 py-10 text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>جارٍ تحميل التصنيفات...</span>
            </div>
          ) : categoriesQuery.isError ? (
            <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              تعذر تحميل التصنيفات: {categoriesQuery.error.message}
            </div>
          ) : filteredCategories.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 py-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
              {categories.length === 0
                ? "لا توجد تصنيفات متاحة حالياً."
                : "لا توجد تصنيفات مطابقة لبحثك."}
            </div>
          ) : (
            <div className="grid max-h-80 grid-cols-1 gap-2.5 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50/60 p-3 sm:grid-cols-2 lg:grid-cols-3 dark:border-slate-800 dark:bg-slate-950/50">
              {filteredCategories.map(({ category, count }) => {
                const isSelected = selectedCategories.includes(category);
                const isTarget = trimmedTarget === category;
                return (
                  <div
                    key={category}
                    className={`flex items-center justify-between gap-2 rounded-lg border p-2.5 transition-colors ${
                      isSelected
                        ? "border-emerald-500 bg-emerald-50 dark:border-emerald-500/80 dark:bg-emerald-950/40"
                        : "border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
                    }`}
                  >
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleCategory(category)}
                        className="h-4 w-4 shrink-0 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 dark:border-slate-600 dark:bg-slate-950"
                      />
                      <span className="min-w-0 truncate text-sm font-medium text-slate-800 dark:text-slate-100">
                        {category}
                      </span>
                      <span className="shrink-0 text-xs font-semibold text-slate-500 dark:text-slate-400">
                        ({count})
                      </span>
                    </label>

                    {isSelected && (
                      <button
                        type="button"
                        onClick={() => handleSelectTarget(category)}
                        title="استخدام هذا الاسم كاسم موحد"
                        className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                          isTarget
                            ? "bg-emerald-600 text-white dark:bg-emerald-500"
                            : "bg-slate-200 text-slate-700 hover:bg-emerald-100 hover:text-emerald-800 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-emerald-900/60 dark:hover:text-emerald-300"
                        }`}
                      >
                        {isTarget && <Check className="h-3 w-3" />}
                        <span>{isTarget ? "الاسم الموحد" : "اعتماد"}</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="space-y-1.5">
            <label
              htmlFor="merge-target-category"
              className="block text-sm font-semibold text-slate-800 dark:text-slate-200"
            >
              الاسم الموحّد الجديد
            </label>
            <Input
              id="merge-target-category"
              type="text"
              maxLength={128}
              value={targetCategory}
              onChange={(e) => setTargetCategory(e.target.value)}
              placeholder="مثال: أدوات كهربائية"
              className="bg-white dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
            />
          </div>

          <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {selectedCategories.length < 2
                ? "اختر تصنيفين على الأقل لتفعيل زر الدمج."
                : !trimmedTarget
                ? "أدخل الاسم الموحّد الجديد أو اختره من التصنيفات المحددة."
                : `سيتم دمج ${selectedCategories.length} تصنيفات (${affectedItemsCount} صنف) تحت "${trimmedTarget}".`}
            </p>
            <Button
              type="button"
              onClick={handleMerge}
              disabled={!canMerge}
              className="w-full shrink-0 gap-2 bg-emerald-600 text-white hover:bg-emerald-700 sm:w-auto dark:bg-emerald-600 dark:hover:bg-emerald-500"
            >
              {mergeMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Merge className="h-4 w-4" />
              )}
              <span>دمج التصنيفات المحددة</span>
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
