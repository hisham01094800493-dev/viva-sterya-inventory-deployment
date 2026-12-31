import DashboardLayout from "@/components/DashboardLayout";
import { EquipmentCustodyTracker } from "@/components/EquipmentCustodyTracker";
import { useActiveProjectState } from "@/components/ProjectSwitcher";
import { trpc } from "@/lib/trpc";

export default function EquipmentCustodyPage() {
  const activeProjectState = useActiveProjectState();
  const activeProjectId = activeProjectState.resolved.project?.id ?? null;
  const inventoryItems = trpc.items.list.useQuery(undefined, { staleTime: 30_000 });

  return (
    <DashboardLayout>
      <div className="mx-auto w-full max-w-[1450px] space-y-6" dir="rtl">
        <div>
          <p className="mb-2 text-[10px] font-black uppercase tracking-[0.27em] text-[#d08a3b]">
            WORKSPACE / EQUIPMENT CUSTODY
          </p>
          <h1 className="text-3xl font-black text-[#102a43] dark:text-white">
            متابعة عُهد العدد والأجهزة
          </h1>
        </div>
        <EquipmentCustodyTracker
          projectId={activeProjectId ?? null}
          projectName={activeProjectState.resolved.project?.name}
          items={(inventoryItems.data ?? []).map(item => ({
            id: Number(item.id),
            code: item.code ?? null,
            name: String(item.name ?? ""),
            unit: item.unit ?? null,
          }))}
        />
      </div>
    </DashboardLayout>
  );
}
