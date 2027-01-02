import { TRPCError } from "@trpc/server";
import { parse as parseCookie } from "cookie";
import { z } from "zod";
import { eq, isNull } from "drizzle-orm";
import { additions, items, itemWarehouseBalances, transfers, warehouses } from "../drizzle/schema";
import { getForecastRows, invalidateForecastCache } from "./stockForecast";
import { buildActivityCleanupAuditDetails } from "./activityCleanup";
import {
  getDb,
  createAddition,
  createAdditionBatch,
  createDisbursement,
  createDisbursementBatch,
  createItem,
  importItems,
  importMovements,
  createTransfer,
  deleteItem,
  cancelAddition,
  cancelDisbursement,
  cancelTransfer,
  permanentlyDeleteCanceledMovement,
  undoDeletedMovement,
  undoUpdatedMovement,
  getMovementSnapshot,
  clearAuditLogs,
  getInventoryRows,
  getVoiceStockQueryData,
  getVoiceMovementQueryData,
  getItemByCode,
  getItemCard,
  getMainWarehouseItemCards,
  getWarehouseItemCards,
  listWarehouseBalanceSummaries,
  suggestNextItemCode,
  getItemById,
  getLatestPermitSummaries,
  getRecentMovements,
  getMovementAnalytics,
  getReportDataset,
  getInventoryReportStockRows,
  getPermitDetails,
  getCompanyInventoryAuditReport,
  getSettingValue,
  getUserPreferences,
  upsertUserPreferences,
  setUserOnboardingCompleted,
  InventoryError,
  listAdditions,
  listAdditionsByPermit,
  listAdditionsPaged,
  listSupplierAccount,
  listCustomerAccount,
  listDisbursements,
  listDisbursementsPaged,
  listItems,
  listWarehouseStockRows,
  listWarehouseLowStockItems,
  listItemsPaged,
  listItemCategories,
  listSettings,
  listTransfers,
  listTransfersPaged,
  listWarehouses,
  listWarehousesForAccess,
  listWarehousesByUsage,
  listWarehousesByUsageForAccess,
  listBuildings,
  getBuildingCostComparison,
  createBuilding,
  updateBuilding,
  deleteBuilding,
  createWarehouse,
  deleteEmptyWarehouse,
  updateWarehouse,
  listSuppliersWithProjectActivity,
  createSupplier,
  updateSupplier,
  deleteSupplier,
  listCustomersWithProjectActivity,
  createCustomer,
  updateCustomer,
  deleteCustomer,
  updateAddition,
  updateAdditionPermit,
  updateDisbursement,
  updateItem,
  renameWarehouseItemCategory,
  updateItemImage,
  updateAdditionDocumentImage,
  updateDisbursementDocumentImage,
  updateTransfer,
  clearMovementDocumentImage,
  upsertSetting,
  createAuditLog,
  listAuditLogs,
  listMovementCancellationAudits,
  listShareActivity,
  clearShareActivity,
  clearLoginActivity,
  listLoginAuditLogs,
  listSecurityNotifications,
  markSecurityNotificationsRead,
  createNotification,
  listNotificationsCreatedBy,
  listNotificationsForUser,
  markNotificationRead,
  markAllNotificationsRead,
  clearReadNotifications,
  deleteUserNotifications,
  createHelpRequest,
  listHelpRequests,
  listHelpRequestsForUser,
  markHelpRequestRead,
  updateHelpRequestStatus,
  revokeLoginSession,
  listUsersForManagement,
  updateManagedUserRole,
  listUserAbsences,
  createUserAbsence,
  updateUserAbsence,
  deleteUserAbsence,
  getUserAbsenceTotals,
  getUserPermissionSettings,
  hasAdditionPermitNumber,
  listProjects,
  listActiveProjectsForUser,
  getProjectById,
  createProject,
  updateProject,
  archiveProject,
  getUserProjectPermissions,
  getActiveProjectForUser,
  setActiveProjectForUser,
  getMovementWarehouseIds,
  getWarehouseProjectIds,
  getMovementProjectId,
  getBuildingProjectId,
  listManagedUserPermissions,
  upsertUserPermissionSettings,
  exportBackupSnapshot,
  restoreBackupSnapshot,
  resetOperationalData,
  createBackupRecord,
  listBackupRecords,
  listChatConversations,
  listChatUsers,
  listChatMessages,
  createPrivateConversation,
  sendChatMessage,
  markChatConversationRead,
  deleteChatMessage,
  cleanupOldChatMessages,
  deleteAllChatMessages,
  getBackupSnapshotFromRecord,
  getBackupDownloadUrl,
  getMonthlyBackupScheduleConfig,
  getNextMonthlyBackupExecution,
  saveMonthlyBackupSchedule,
  getBackupVerificationConfig,
  listBackupVerificationRuns,
  runLatestBackupVerification,
  runIsolatedFullBackupRestore,
  getNextWeeklyBackupExecution,
  saveBackupVerificationSchedule,
  cleanupExpiredBackupRecords,
  sendBackupEmailTest, sendCompressedBackupEmail,
  listUserDrafts,
  createUserDraft,
  updateUserDraft,
  deleteUserDraft,
  listPartialDeliveryOrders,
  upsertPartialDeliveryOrder,
  deletePartialDeliveryOrder,
} from "./db";
import { resolveProjectScope } from "./projectScope";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { whatsappRouter } from "./whatsappRouter";
import { adminProcedure, managementProcedure, entryProcedure, writePermissionProcedure, itemCreateProcedure, reviewProcedure, permissionProcedure, reportPermissionProcedure, protectedProcedure, publicProcedure, router, canAccessWarehouses } from "./_core/trpc";
import { COOKIE_NAME } from "@shared/const";
import { ITEM_TYPES } from "@shared/itemSpec";
import { uploadItemImage } from "./itemImageUpload";
import { uploadCompanyLogo } from "./companyLogoUpload";
import { uploadDocumentImage } from "./documentImageUpload";
import { storageDelete } from "./storage";
import { createHeartbeatJob, updateHeartbeatJob } from "./_core/heartbeat";
import { transcribeAudio } from "./_core/voiceTranscription";
import { buildVoiceStockQueryResult, consumeVoiceRateLimit } from "./voiceStockQuery";
import { buildVoiceMovementQueryResult } from "./voiceMovementQuery";
import { configureReportHeartbeat, getReportSchedulerConfig, runDailyExecutiveReport, saveReportSchedulerConfig } from "./reportScheduler";

const DEFAULT_GOOGLE_SEARCH_ENGINE_ID = "01b5a823a6a9140c6";
const voiceRateLimit = new Map<number, number[]>();

function rethrowInventoryError(error: unknown): never {
  if (error instanceof InventoryError) {
    const code =
      error.kind === "NOT_FOUND"
        ? "NOT_FOUND"
        : error.kind === "CONFLICT"
          ? "CONFLICT"
          : error.kind === "UNAVAILABLE"
            ? "INTERNAL_SERVER_ERROR"
            : "BAD_REQUEST";
    throw new TRPCError({ code, message: error.message });
  }
  const message = error instanceof Error ? error.message : String(error);
  if (message.startsWith("Failed query:")) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "تعذر حفظ البيانات بسبب عدم توافق قاعدة البيانات مع نسخة البرنامج. يرجى تطبيق آخر تحديثات قاعدة البيانات ثم إعادة المحاولة." });
  throw error;
}

async function safe<T>(work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    rethrowInventoryError(error);
  }
}

function getItemUpdateDatabaseErrorDetails(error: unknown) {
  const chain: Record<string, unknown>[] = [];
  const seen = new Set<object>();
  let current: unknown = error;

  while (current && typeof current === "object" && !seen.has(current) && chain.length < 5) {
    seen.add(current);
    const record = current as Record<string, unknown>;
    chain.push(record);
    current = record.cause;
  }

  const driverError = chain.find(record =>
    typeof record.code === "string" || typeof record.errno === "number" || typeof record.sqlState === "string"
  );
  const wrappedQueryError = chain.find(record =>
    typeof record.message === "string" && record.message.startsWith("Failed query:")
  );
  const rawMessage = driverError?.sqlMessage ?? driverError?.message;
  const schemaErrorCodes = new Set([
    "ER_BAD_FIELD_ERROR",
    "ER_NO_SUCH_TABLE",
    "ER_CANT_DROP_FIELD_OR_KEY",
    "ER_DUP_FIELDNAME",
    "ER_TABLE_EXISTS_ERROR",
    "ER_WRONG_VALUE_COUNT_ON_ROW",
    "ER_BAD_NULL_ERROR",
  ]);
  const safeSchemaMessage =
    typeof rawMessage === "string" &&
    typeof driverError?.code === "string" &&
    schemaErrorCodes.has(driverError.code)
      ? rawMessage.replace(/[\r\n\t]+/g, " ").slice(0, 500)
      : undefined;

  return {
    isDatabaseError: Boolean(driverError || wrappedQueryError),
    errorName: typeof chain[0]?.name === "string" ? chain[0].name : "Error",
    dbCode: typeof driverError?.code === "string" ? driverError.code : undefined,
    dbErrno: typeof driverError?.errno === "number" ? driverError.errno : undefined,
    sqlState: typeof driverError?.sqlState === "string" ? driverError.sqlState : undefined,
    dbMessage: safeSchemaMessage,
  };
}

async function runItemUpdateDatabaseStep<T>(
  context: { requestId?: string; itemId: number; stage: string },
  work: () => Promise<T>
) {
  try {
    return await work();
  } catch (error) {
    const details = getItemUpdateDatabaseErrorDetails(error);
    if (details.isDatabaseError) {
      console.error("[items.update] database failure", {
        requestId: context.requestId,
        itemId: context.itemId,
        stage: context.stage,
        errorName: details.errorName,
        dbCode: details.dbCode,
        dbErrno: details.dbErrno,
        sqlState: details.sqlState,
        dbMessage: details.dbMessage,
      });
    }
    rethrowInventoryError(error);
  }
}

function canViewWarehouse(allowedWarehouseIds: number[], warehouseId: number | null | undefined) {
  return !allowedWarehouseIds.length || (warehouseId != null && allowedWarehouseIds.includes(warehouseId));
}

function assertWarehouseAccess(permissions: { allowedWarehouseIds: number[] }, warehouseIds: Array<number | null | undefined>) {
  if (!canAccessWarehouses(permissions.allowedWarehouseIds, warehouseIds)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية الوصول إلى هذا المخزن" });
  }
}

async function assertExistingMovementAccess(type: "addition" | "disbursement" | "transfer", id: number, permissions: { allowedWarehouseIds: number[] }) {
  const warehouseIds = await safe(() => getMovementWarehouseIds(type, id));
  if (!warehouseIds.length) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الحركة غير موجود" });
  // حركات قديمة بلا warehouseId (null): فحص الصلاحية على null بيرفض
  // التعديل حتى لو المستخدم معندوش تقييد مخازن أصلًا. نعدّي الحالة
  // اللي كل مخازنها null؛ اختيار مخزن جديد صراحة بيمر بفحص منفصل.
  const knownIds = warehouseIds.filter((id): id is number => typeof id === "number");
  if (knownIds.length) assertWarehouseAccess(permissions, knownIds);
  return warehouseIds;
}

/**
 * يضمن أن كل مخزن ممرّر في عملية كتابة ينتمي إلى المشروع النشط.
 * المخازن القديمة بلا مشروع (projectId = null) تُقبل كمسار توافق رجعي.
 */
async function assertWarehousesInProject(
  projectId: number | null,
  warehouseIds: Array<number | null | undefined>
) {
  if (projectId == null) return;
  const ids = Array.from(new Set(warehouseIds.filter((id): id is number => Number.isInteger(id) && Number(id) > 0)));
  if (!ids.length) return;
  const rows = await safe(() => getWarehouseProjectIds(ids));
  if (rows.length !== ids.length) {
    throw new TRPCError({ code: "NOT_FOUND", message: "أحد المخازن المحددة غير موجود" });
  }
  if (rows.some(row => row.projectId != null && row.projectId !== projectId)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا يمكن استخدام مخزن تابع لمشروع آخر" });
  }
}

/** يضمن أن المبنى المراد تعديله يتبع المشروع النشط. */
async function assertBuildingInProject(buildingId: number, projectId: number | null) {
  if (projectId == null) return;
  const buildingProjectId = await safe(() => getBuildingProjectId(buildingId));
  if (buildingProjectId === undefined) {
    throw new TRPCError({ code: "NOT_FOUND", message: "المبنى غير موجود" });
  }
  if (buildingProjectId != null && buildingProjectId !== projectId) {
    throw new TRPCError({ code: "FORBIDDEN", message: "لا يمكن تعديل مبنى تابع لمشروع آخر" });
  }
}

/** يضمن أن الحركة المراد تعديلها/إلغاؤها تتبع المشروع النشط. */
async function assertMovementInProject(
  type: "addition" | "disbursement" | "transfer",
  id: number,
  projectId: number | null
) {
  if (projectId == null) return;
  const movementProjectId = await safe(() => getMovementProjectId(type, id));
  if (movementProjectId === undefined) {
    throw new TRPCError({ code: "NOT_FOUND", message: "سجل الحركة غير موجود" });
  }
  if (movementProjectId != null && movementProjectId !== projectId) {
    throw new TRPCError({ code: "FORBIDDEN", message: "هذه الحركة تتبع مشروعًا آخر" });
  }
}

/** يضمن أن الصنف تابع للمشروع النشط قبل قراءته أو تعديله. */
function assertItemInProject(item: { projectId?: number | null } | null | undefined, projectId: number | null) {
  if (!item || projectId == null) return;
  if (item.projectId != null && item.projectId !== projectId) {
    throw new TRPCError({ code: "FORBIDDEN", message: "هذا الصنف يتبع مشروعًا آخر" });
  }
}

const optionalSpecNumber = z
  .preprocess(
    value => (value === "" || value === undefined ? null : value),
    z.coerce.number().positive().nullable()
  )
  .optional();

const optionalPalletAreaM2 = z.preprocess(
  value => (value === "" || value === undefined ? null : value),
  z.coerce.number().positive().nullable()
).optional();
const optionalCartonsPerPallet = z.preprocess(
  value => (value === "" || value === undefined ? null : value),
  z.coerce.number().int().positive().nullable()
).optional();
const optionalQuantityPerCarton = z.preprocess(
  value => (value === "" || value === undefined ? null : value),
  z.coerce.number().positive().nullable()
).optional();

const itemSpecShape = {
  itemType: z.enum(ITEM_TYPES).nullable().optional(),
  sizeLengthCm: optionalSpecNumber,
  sizeWidthCm: optionalSpecNumber,
  tone: z.string().trim().max(64).nullable().optional(),
  thicknessCm: optionalSpecNumber,
  specGroupKey: z.string().trim().max(128).nullable().optional(),
  tilesPerCarton: optionalSpecNumber,
  areaPerCarton: optionalSpecNumber,
  cartonsPerPallet: optionalCartonsPerPallet,
};

const itemInput = z.object({
  code: z.string().trim().max(64).optional(),
  warehouseId: z.number().int().positive().nullable().optional(),
  name: z.string().trim().min(1, "اسم الصنف مطلوب").max(500),
  itemStatus: z.string().trim().min(1, "حالة الصنف مطلوبة").max(64).default("جديد"),
  initialStock: z.coerce.number().min(0).default(0),
  reorderLevel: z.coerce.number().min(0).default(0),
  category: z.string().trim().max(128).nullable().optional(),
  unit: z.string().trim().max(64).nullable().optional(),
  palletAreaM2: optionalPalletAreaM2,
  quantityPerCarton: optionalQuantityPerCarton,
  unitPrice: z.coerce.number().min(0).default(0),
  ...itemSpecShape,
});

const importItemInput = z.object({
  code: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(500),
  initialStock: z.coerce.number().min(0).default(0),
  reorderLevel: z.coerce.number().min(0).default(0),
  category: z.string().trim().max(128).nullable().optional(),
  unit: z.string().trim().max(64).nullable().optional(),
  unitPrice: z.coerce.number().min(0).optional(),
  ...itemSpecShape,
});

const warehouseUpdateInput = z.object({ id: z.number().int().positive(), name: z.string().trim().min(1).max(128) });
const warehouseCreateInput = z.object({
  name: z.string().trim().min(1, "اسم المخزن مطلوب").max(128),
  slot: z.number().int().positive().optional(),
  codePrefix: z.number().int().positive().optional(),
  projectId: z.number().int().positive().optional(),
});
const buildingInput = z.object({ name: z.string().trim().min(1).max(180), code: z.string().trim().min(1).max(64), type: z.enum(["owned_building", "subcontractor"]).default("owned_building"), budget: z.coerce.number().min(0).default(0) });
const buildingUpdateInput = buildingInput.partial().extend({ id: z.number().int().positive() });
const supplierInput = z.object({ name: z.string().trim().min(1).max(180), phone: z.string().trim().max(64).nullable().optional(), email: z.string().trim().email().max(320).nullable().optional(), address: z.string().trim().max(1000).nullable().optional(), notes: z.string().trim().max(2000).nullable().optional() });
const supplierUpdateInput = supplierInput.partial().extend({ id: z.number().int().positive() });
const customerInput = z.object({ name: z.string().trim().min(1).max(180), phone: z.string().trim().max(64).nullable().optional(), email: z.string().trim().email().max(320).nullable().optional(), address: z.string().trim().max(1000).nullable().optional(), notes: z.string().trim().max(2000).nullable().optional() });
const customerUpdateInput = customerInput.partial().extend({ id: z.number().int().positive() });
const additionInput = z.object({
  date: z.string().trim().min(1, "التاريخ مطلوب").max(32),
  eznNum: z.string().trim().min(1, "رقم الإذن مطلوب").max(64),
  itemCode: z.string().trim().max(64).optional(),
  itemName: z.string().trim().max(500).optional(),
  unit: z.string().trim().max(64).nullable().optional(),
  palletAreaM2: optionalPalletAreaM2,
  quantityPerCarton: optionalQuantityPerCarton,
  store: z.string().trim().max(128).nullable().optional(),
  warehouseId: z.number().int().positive().nullable().optional(),
  quantity: z.coerce.number().positive("الكمية يجب أن تكون أكبر من صفر"),
  purpose: z.string().trim().max(500).nullable().optional(),
  supplier: z.string().trim().max(128).nullable().optional(),
  supplierId: z.number().int().positive().nullable().optional(),
  category: z.string().trim().max(128).nullable().optional(),
  intakeType: z.enum(["purchase", "used_asset"]).optional(),
  sourceLocation: z.string().trim().max(180).nullable().optional(),
  itemCondition: z.string().trim().max(64).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  unitPrice: z.coerce.number().min(0).optional(),
  clientRequestId: z.string().trim().min(16).max(64).nullable().optional(),
}).superRefine((value, ctx) => {
  if (!value.itemCode && !value.itemName) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["itemCode"], message: "أدخل كود الصنف أو اسم الصنف الجديد" });
  }
});
const additionBatchInput = additionInput.omit({ itemCode: true, quantity: true, unitPrice: true, clientRequestId: true }).extend({
  clientRequestId: z.string().trim().min(16).max(48),
  lines: z.array(z.object({ itemCode: z.string().trim().min(1, "كود الصنف مطلوب").max(64), quantity: z.coerce.number().positive(), unitPrice: z.coerce.number().min(0).optional(), warehouseId: z.number().int().positive() })).min(2).max(50),
});

const additionPermitUpdateInput = z.object({
  id: z.number().int().positive(), date: z.string().trim().min(1).max(32), eznNum: z.string().trim().min(1).max(64),
  store: z.string().trim().max(128).nullable().optional(), warehouseId: z.number().int().positive().nullable().optional(),
  palletAreaM2: optionalPalletAreaM2,
  purpose: z.string().trim().max(500).nullable().optional(), supplier: z.string().trim().max(128).nullable().optional(), supplierId: z.number().int().positive().nullable().optional(), category: z.string().trim().max(128).nullable().optional(),
  intakeType: z.enum(["purchase", "used_asset"]).optional(), sourceLocation: z.string().trim().max(500).nullable().optional(), itemCondition: z.string().trim().max(128).nullable().optional(), notes: z.string().trim().max(2000).nullable().optional(),
  lines: z.array(z.object({ itemCode: z.string().trim().min(1).max(64), quantity: z.coerce.number().positive(), unitPrice: z.coerce.number().min(0).optional() })).min(1).max(50),
});
const disbursementInput = z.object({
  date: z.string().trim().min(1, "التاريخ مطلوب").max(32),
  eznNum: z.string().trim().min(1, "رقم الإذن مطلوب").max(64),
  itemCode: z.string().trim().min(1, "كود الصنف مطلوب").max(64),
  destination: z.string().trim().max(128).nullable().optional(),
  customerId: z.number().int().positive().nullable().optional(),
  buildingId: z.number().int().positive().nullable().optional(),
  quantity: z.coerce.number().refine(value => value !== 0, "الكمية لا يمكن أن تساوي صفراً"),
  notes: z.string().trim().max(1000).nullable().optional(),
  store: z.string().trim().max(128).nullable().optional(),
  warehouseId: z.number().int().positive().nullable().optional(),
  disburseType: z.string().trim().max(128).nullable().optional(),
  unitPrice: z.coerce.number().min(0).optional(),
  clientRequestId: z.string().trim().min(16).max(64).nullable().optional(),
});

const disbursementBatchInput = z.object({
  date: z.string().trim().min(1).max(32),
  eznNum: z.string().trim().min(1).max(64),
  warehouseId: z.number().int().positive(),
  buildingId: z.number().int().positive().nullable().optional(),
  destination: z.string().trim().max(128).nullable().optional(),
  customerId: z.number().int().positive().nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  disburseType: z.string().trim().max(128).nullable().optional(),
  clientRequestId: z.string().trim().min(16).max(40),
  lines: z.array(z.object({
    itemCode: z.string().trim().min(1).max(64),
    quantity: z.coerce.number().positive(),
    unitPrice: z.coerce.number().min(0).optional(),
  })).min(1).max(50),
});

const cancelMovementInput = z.object({
  id: z.number().int().positive(),
  reason: z.string().trim().min(5).max(1000),
});

const movementImportRow = z.object({
  type: z.enum(["addition", "disbursement", "transfer"]),
  date: z.string().trim().min(1).max(32),
  eznNum: z.string().trim().min(1).max(64),
  itemCode: z.string().trim().min(1).max(64),
  quantity: z.coerce.number().positive(),
  store: z.string().trim().max(128).nullable().optional(),
  purpose: z.string().trim().max(500).nullable().optional(),
  supplier: z.string().trim().max(128).nullable().optional(),
  category: z.string().trim().max(128).nullable().optional(),
  destination: z.string().trim().max(128).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  disburseType: z.string().trim().max(128).nullable().optional(),
  fromStore: z.string().trim().max(128).nullable().optional(),
  toStore: z.string().trim().max(128).nullable().optional(),
  transferType: z.string().trim().max(64).nullable().optional(),
  unitPrice: z.coerce.number().min(0).optional(),
});

const transferInput = z.object({
  date: z.string().trim().min(1, "التاريخ مطلوب").max(32),
  eznNum: z.string().trim().min(1, "رقم الإذن مطلوب").max(64),
  itemCode: z.string().trim().min(1, "كود الصنف مطلوب").max(64),
  fromStore: z.string().trim().max(128).nullable().optional(),
  toStore: z.string().trim().max(128).nullable().optional(),
  fromWarehouseId: z.number().int().positive().nullable().optional(),
  toWarehouseId: z.number().int().positive().nullable().optional(),
  fromCustomerId: z.number().int().positive().nullable().optional(),
  toCustomerId: z.number().int().positive().nullable().optional(),
  quantity: z.coerce.number().positive("الكمية يجب أن تكون أكبر من صفر"),
  notes: z.string().trim().max(1000).nullable().optional(),
  transferType: z.string().trim().max(64).nullable().optional(),
  unitPrice: z.coerce.number().min(0).optional(),
  clientRequestId: z.string().trim().min(16).max(64).nullable().optional(),
});

export const appRouter = router({
  system: systemRouter,
  whatsapp: whatsappRouter,
  voice: router({
    transcribe: permissionProcedure("inventory").input(z.object({ audioDataBase64: z.string().min(20).max(8_000_000), mimeType: z.string().trim().regex(/^audio\//).max(100), language: z.string().trim().max(20).optional() })).mutation(async ({ ctx, input }) => {
      if (!consumeVoiceRateLimit(voiceRateLimit, ctx.user.id)) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "تم تجاوز حد البحث الصوتي. حاول بعد دقيقة." });
      const result = await transcribeAudio({ audioUrl: `data:${input.mimeType};base64,${input.audioDataBase64}`, language: input.language ?? "ar" });
      if ("error" in result) throw new TRPCError({ code: "BAD_REQUEST", message: result.error, cause: result });
      if (Number(result.duration ?? 0) > 20) throw new TRPCError({ code: "BAD_REQUEST", message: "مدة التسجيل الصوتي لا يجب أن تتجاوز 20 ثانية" });
      return { text: result.text, language: result.language };
    }),
    movementQuery: permissionProcedure("inventory").input(z.object({ query: z.string().trim().min(1).max(240) })).query(({ ctx, input }) => safe(async () => {
      const scope = await resolveProjectScope(ctx.user.id, ctx.user.role);
      const data = await getVoiceMovementQueryData(ctx.permissions.allowedWarehouseIds, scope.projectId);
      return buildVoiceMovementQueryResult({ query: input.query, ...data, allowedWarehouseIds: ctx.permissions.allowedWarehouseIds, canViewFinancialDetails: ctx.permissions.allowedReports.includes("warehouse-financial-details") });
    })),
  }),

  warehouses: router({
    list: protectedProcedure.query(async ({ ctx }) => { const permissions = await safe(() => getUserPermissionSettings(ctx.user.id, ctx.user.role)); const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return safe(() => listWarehousesForAccess(permissions.allowedWarehouseIds, scope.projectId)); }),
    listByUsage: protectedProcedure.query(async ({ ctx }) => { const permissions = await safe(() => getUserPermissionSettings(ctx.user.id, ctx.user.role)); const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return safe(() => listWarehousesByUsageForAccess(permissions.allowedWarehouseIds, scope.projectId)); }),
    create: managementProcedure.input(warehouseCreateInput).mutation(async ({ input, ctx }) => {
      const scope = await resolveProjectScope(ctx.user.id, ctx.user.role);
      let projectId = scope.projectId;
      if (input.projectId != null) {
        // اختيار مشروع آخر متاح للمدير العام فقط، مع التحقق من حالة المشروع داخل createWarehouse.
        if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية إنشاء مخزن في مشروع آخر" });
        projectId = input.projectId;
      }
      if (projectId == null) throw new TRPCError({ code: "BAD_REQUEST", message: "لا يوجد مشروع نشط لإنشاء المخزن" });
      const result = await safe(() => createWarehouse({ name: input.name, projectId, slot: input.slot }));
      await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "create", entity: "warehouse", entityId: result?.id, details: { userId: ctx.user.id, projectId, warehouseId: result?.id, name: result?.name, slot: result?.slot } });
      return result;
    }),
    update: adminProcedure.input(warehouseUpdateInput).mutation(({ input }) => safe(() => updateWarehouse(input))),
    deleteEmpty: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ input, ctx }) => {
      const scope = await resolveProjectScope(ctx.user.id, ctx.user.role);
      const result = await safe(() => deleteEmptyWarehouse({ id: input.id, projectId: scope.projectId }));
      await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "delete", entity: "warehouse", entityId: input.id, details: { warehouseId: input.id, name: result.warehouse.name, references: result.references } });
      return result;
    }),
  }),
  buildings: router({
    list: protectedProcedure.query(async ({ ctx }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return safe(() => listBuildings(scope.projectId)); }),
    create: protectedProcedure.input(buildingInput).mutation(async ({ input, ctx }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return safe(() => createBuilding({ ...input, projectId: scope.projectId })); }),
    update: protectedProcedure.input(buildingUpdateInput).mutation(async ({ input, ctx }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); await assertBuildingInProject(input.id, scope.projectId); return safe(() => updateBuilding(input)); }),
    delete: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ input, ctx }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); await assertBuildingInProject(input.id, scope.projectId); return safe(() => deleteBuilding({ id: input.id, projectId: scope.projectId })); }),
  }),
  suppliers: router({
    list: permissionProcedure("suppliers").query(async ({ ctx }) => {
      const scope = await resolveProjectScope(ctx.user.id, ctx.user.role);
      return safe(() => listSuppliersWithProjectActivity(ctx.permissions.allowedWarehouseIds, scope.projectId));
    }),
    create: protectedProcedure.input(supplierInput).mutation(async ({ input, ctx }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return safe(() => createSupplier(scope.projectId != null ? { ...input, projectId: scope.projectId } : input)); }),
    update: protectedProcedure.input(supplierUpdateInput).mutation(async ({ input, ctx }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return safe(() => updateSupplier({ ...input, projectId: scope.projectId })); }),
    delete: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ input, ctx }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return safe(() => deleteSupplier(input.id, scope.projectId)); }),
  }),
  customers: router({
    list: permissionProcedure("customers").query(async ({ ctx }) => {
      const scope = await resolveProjectScope(ctx.user.id, ctx.user.role);
      return safe(() => listCustomersWithProjectActivity(ctx.permissions.allowedWarehouseIds, scope.projectId));
    }),
    create: protectedProcedure.input(customerInput).mutation(async ({ input, ctx }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return safe(() => createCustomer(scope.projectId != null ? { ...input, projectId: scope.projectId } : input)); }),
    update: protectedProcedure.input(customerUpdateInput).mutation(async ({ input, ctx }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return safe(() => updateCustomer({ ...input, projectId: scope.projectId })); }),
    delete: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ input, ctx }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return safe(() => deleteCustomer(input.id, scope.projectId)); }),
  }),
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),

  items: router({
    list: permissionProcedure("inventory")
      .input(z.object({ search: z.string().optional(), warehouseId: z.number().int().positive().optional() }).optional())
      .query(async ({ ctx, input }) => {
        const permissions = await safe(() => getUserPermissionSettings(ctx.user.id, ctx.user.role));
        if (input?.warehouseId && !canViewWarehouse(permissions.allowedWarehouseIds, input.warehouseId))
          throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية رؤية هذا المخزن" });
        const scope = await resolveProjectScope(ctx.user.id, ctx.user.role);
        const rows = await safe(() => listItems(
          input?.search,
          input?.warehouseId,
          scope.projectId,
          permissions.allowedWarehouseIds
        ));
        return permissions.allowedWarehouseIds.length
          ? rows.filter(row => canViewWarehouse(permissions.allowedWarehouseIds, row.warehouseId))
          : rows;
      }),
    warehouseStocks: permissionProcedure("inventory")
      .input(z.object({ warehouseId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const permissions = await safe(() => getUserPermissionSettings(ctx.user.id, ctx.user.role));
        if (!canViewWarehouse(permissions.allowedWarehouseIds, input.warehouseId)) throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية رؤية هذا المخزن" });
        const scope = await resolveProjectScope(ctx.user.id, ctx.user.role);
        const rows = await safe(() => listWarehouseStockRows(input.warehouseId, scope.projectId));
        const canViewFinancialDetails = permissions.allowedReports.includes("warehouse-financial-details");
        return canViewFinancialDetails ? rows : rows.map(({ unitPrice: _unitPrice, ...row }) => row);
      }),
    warehouseLowStock: permissionProcedure("inventory").query(async ({ ctx }) => { const permissions = await safe(() => getUserPermissionSettings(ctx.user.id, ctx.user.role)); const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); const rows = await safe(() => listWarehouseLowStockItems(scope.projectId)); return permissions.allowedWarehouseIds.length ? rows.filter(row => canViewWarehouse(permissions.allowedWarehouseIds, row.warehouseId)) : rows; }),
    warehouseBalanceSummaries: permissionProcedure("inventory").query(async ({ ctx }) => { const permissions = await safe(() => getUserPermissionSettings(ctx.user.id, ctx.user.role)); const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); const rows = await safe(() => listWarehouseBalanceSummaries(scope.projectId)); return permissions.allowedWarehouseIds.length ? rows.filter(row => permissions.allowedWarehouseIds.includes(row.id)) : rows; }),
    listPaged: permissionProcedure("inventory")
      .input(z.object({ search: z.string().optional(), warehouseId: z.number().int().positive().optional(), category: z.string().optional(), conditionFilter: z.enum(["all", "used_return", "new"]).default("all"), stockFilter: z.enum(["all", "low", "healthy"]).default("all"), sortBy: z.enum(["name", "code", "stock"]).default("name"), page: z.number().int().positive().default(1), pageSize: z.number().int().min(10).max(100).default(24) }))
      .query(async ({ ctx, input }) => {
        const permissions = await safe(() => getUserPermissionSettings(ctx.user.id, ctx.user.role));
        if (input.warehouseId && !canViewWarehouse(permissions.allowedWarehouseIds, input.warehouseId)) throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية رؤية هذا المخزن" });
        const scope = await resolveProjectScope(ctx.user.id, ctx.user.role);
        const result = await safe(() => listItemsPaged(input, permissions.allowedWarehouseIds, scope.projectId));
        const canViewFinancialDetails = permissions.allowedReports.includes("warehouse-financial-details");
        return canViewFinancialDetails ? result : { ...result, items: result.items.map(({ unitPrice: _unitPrice, ...item }) => item) };
      }),
    categories: permissionProcedure("inventory").query(async ({ ctx }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return safe(() => listItemCategories(ctx.permissions.allowedWarehouseIds, scope.projectId)); }),
    voiceStockQuery: permissionProcedure("inventory").input(z.object({ query: z.string().trim().min(1).max(200) })).query(({ ctx, input }) => safe(async () => {
      const scope = await resolveProjectScope(ctx.user.id, ctx.user.role);
      const data = await getVoiceStockQueryData(ctx.permissions.allowedWarehouseIds, scope.projectId);
      return buildVoiceStockQueryResult({ ...data, query: input.query, allowedWarehouseIds: ctx.permissions.allowedWarehouseIds });
    })),
    getById: permissionProcedure("inventory").input(z.object({ id: z.number().int().positive() })).query(async ({ ctx, input }) => { const permissions = await safe(() => getUserPermissionSettings(ctx.user.id, ctx.user.role)); const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); const item = await safe(() => getItemById(input.id)); assertItemInProject(item, scope.projectId); if (item && !canViewWarehouse(permissions.allowedWarehouseIds, item.warehouseId)) throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية رؤية هذا الصنف" }); return item; }),
    getByCode: permissionProcedure("inventory").input(z.object({ code: z.string().trim().min(1) })).query(async ({ ctx, input }) => { const permissions = await safe(() => getUserPermissionSettings(ctx.user.id, ctx.user.role)); const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); const item = await safe(() => getItemByCode(input.code, permissions.allowedWarehouseIds, scope.projectId)); assertItemInProject(item, scope.projectId); if (item && !canViewWarehouse(permissions.allowedWarehouseIds, item.warehouseId)) throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية رؤية هذا الصنف" }); return item; }),
    card: reportPermissionProcedure("item-card").input(z.object({ id: z.number().int().positive() })).query(async ({ ctx, input }) => { const permissions = ctx.permissions; const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); const item = await safe(() => getItemById(input.id)); assertItemInProject(item, scope.projectId); if (item && !canViewWarehouse(permissions.allowedWarehouseIds, item.warehouseId)) throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية رؤية هذا الصنف" }); return safe(() => getItemCard(input.id, permissions.allowedWarehouseIds, scope.projectId)); }),
    mainWarehouseCards: permissionProcedure("inventory").query(async ({ ctx }) => { const permissions = ctx.permissions; const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return safe(() => getMainWarehouseItemCards(permissions.allowedWarehouseIds, scope.projectId)); }),
    warehouseCards: permissionProcedure("inventory")
      .input(z.object({ warehouseId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => { const permissions = ctx.permissions; const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); if (!canViewWarehouse(permissions.allowedWarehouseIds, input.warehouseId)) throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية رؤية هذا المخزن" }); await assertWarehousesInProject(scope.projectId, [input.warehouseId]); return safe(() => getWarehouseItemCards(input.warehouseId, permissions.allowedWarehouseIds, scope.projectId)); }),
    nextCode: protectedProcedure.input(z.object({ warehouseId: z.number().int().positive().nullable().optional() }).optional()).query(async ({ ctx, input }) => {
      const permissions = await safe(() => getUserPermissionSettings(ctx.user.id, ctx.user.role));
      assertWarehouseAccess(permissions, [input?.warehouseId]);
      const scope = await resolveProjectScope(ctx.user.id, ctx.user.role);
      if (input?.warehouseId != null) await assertWarehousesInProject(scope.projectId, [input.warehouseId]);
      return safe(() => suggestNextItemCode(input?.warehouseId));
    }),
    uploadImage: writePermissionProcedure("inventory")
      .input(z.object({
        itemId: z.number().int().positive(),
        fileName: z.string().trim().min(1).max(128),
        contentType: z.enum(["image/jpeg", "image/png", "image/webp"]),
        dataBase64: z.string().min(20).max(7_000_000),
      }))
      .mutation(async ({ input, ctx }) => { const item = await safe(() => getItemById(input.itemId)); if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "الصنف غير موجود" }); assertWarehouseAccess(ctx.permissions, [item.warehouseId]); const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); assertItemInProject(item, scope.projectId); return safe(() => uploadItemImage(input)); }),
    clearImage: writePermissionProcedure("inventory")
      .input(z.object({ itemId: z.number().int().positive() }))
      .mutation(async ({ input, ctx }) => { const item = await safe(() => getItemById(input.itemId)); if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "الصنف غير موجود" }); assertWarehouseAccess(ctx.permissions, [item.warehouseId]); const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); assertItemInProject(item, scope.projectId); return safe(() => updateItemImage(input.itemId, null, null)); }),
    create: itemCreateProcedure.input(itemInput).mutation(async ({ input, ctx }) => { assertWarehouseAccess(ctx.permissions, [input.warehouseId]); const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); await assertWarehousesInProject(scope.projectId, [input.warehouseId]); const result = await safe(() => createItem({ ...input, projectId: scope.projectId })); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "create", entity: "item", entityId: result?.id, details: { code: result?.code, name: result?.name } }); return result; }),
    importBulk: itemCreateProcedure
      .input(z.object({ rows: z.array(importItemInput).min(1).max(5000) }))
      .mutation(async ({ input, ctx }) => { if (ctx.permissions.allowedWarehouseIds.length) throw new TRPCError({ code: "FORBIDDEN", message: "الاستيراد الجماعي يتطلب صلاحية إدارة جميع المخازن" }); const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return safe(() => importItems(input.rows, scope.projectId)); }),
    importMovements: protectedProcedure
      .input(z.object({ rows: z.array(movementImportRow).min(1).max(5000) }))
      .mutation(async ({ input, ctx }) => { const permissions = await safe(() => getUserPermissionSettings(ctx.user.id, ctx.user.role)); if (permissions.allowedWarehouseIds.length || permissions.readOnly) throw new TRPCError({ code: "FORBIDDEN", message: "استيراد الحركات يتطلب صلاحية إدارة جميع المخازن" }); const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return safe(() => importMovements(input.rows, scope.projectId)); }),
    update: writePermissionProcedure("inventory")
      .input(itemInput.partial().extend({ id: z.number().int().positive() }))
      .mutation(async ({ input, ctx }) => {
        const diagnosticContext = {
          requestId: ctx.req.get("x-vercel-id") ?? ctx.req.get("x-request-id") ?? undefined,
          itemId: input.id,
        };
        const existing = await runItemUpdateDatabaseStep(
          { ...diagnosticContext, stage: "loadItem" },
          () => getItemById(input.id)
        );
        if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "الصنف غير موجود" });
        assertWarehouseAccess(ctx.permissions, [existing.warehouseId, input.warehouseId]);
        const scope = await resolveProjectScope(ctx.user.id, ctx.user.role);
        assertItemInProject(existing, scope.projectId); if (input.warehouseId != null) await assertWarehousesInProject(scope.projectId, [input.warehouseId]);
        const result = await runItemUpdateDatabaseStep(
          { ...diagnosticContext, stage: "updateItem" },
          () => updateItem(input)
        );
        await runItemUpdateDatabaseStep(
          { ...diagnosticContext, stage: "createAuditLog" },
          () => createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "update", entity: "item", entityId: input.id, details: input })
        );
        return result;
      }),
    renameCategory: writePermissionProcedure("inventory")
      .input(z.object({ warehouseId: z.number().int().positive(), fromCategory: z.string().trim().min(1).max(120), toCategory: z.string().trim().min(1).max(120) }))
      .mutation(async ({ input, ctx }) => { assertWarehouseAccess(ctx.permissions, [input.warehouseId]); const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); await assertWarehousesInProject(scope.projectId, [input.warehouseId]); const result = await safe(() => renameWarehouseItemCategory(input)); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "update", entity: "item_category", entityId: input.warehouseId, details: { ...input, updatedCount: result.updatedCount } }); return result; }),
    delete: adminProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ input, ctx }) => { const existing = await safe(() => getItemById(input.id)); if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "الصنف غير موجود" }); const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); assertItemInProject(existing, scope.projectId); const result = await safe(() => deleteItem(input.id)); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "delete", entity: "item", entityId: input.id }); return result; }), archivedIds: permissionProcedure("inventory").query(async () => { const raw = await safe(() => getSettingValue("archived_item_ids", "[]")); try { const parsed = JSON.parse(raw || "[]"); return Array.isArray(parsed) ? Array.from(new Set(parsed.filter((value): value is number => Number.isInteger(value) && value > 0))) : []; } catch { return []; } }), setArchived: writePermissionProcedure("inventory").input(z.object({ id: z.number().int().positive(), archived: z.boolean() })).mutation(async ({ input, ctx }) => { const raw = await safe(() => getSettingValue("archived_item_ids", "[]")); let current: number[] = []; try { const parsed = JSON.parse(raw || "[]"); if (Array.isArray(parsed)) current = parsed.filter((value): value is number => Number.isInteger(value) && value > 0); } catch { current = []; } const nextSet = new Set(current); if (input.archived) nextSet.add(input.id); else nextSet.delete(input.id); const next = Array.from(nextSet).sort((a, b) => a - b); await safe(() => upsertSetting({ key: "archived_item_ids", value: JSON.stringify(next), allowEmpty: true, description: "Archived item IDs (JSON array)" })); invalidateForecastCache(); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: input.archived ? "archive" : "restore", entity: "item", entityId: input.id, details: { archived: input.archived } }); return { archivedIds: next }; }),
  }),

  additions: router({
    list: permissionProcedure("additions")
      .input(z.object({ limit: z.number().int().min(1).max(500).default(100) }).optional())
      .query(({ input, ctx }) => safe(async () => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return listAdditions(input?.limit ?? 100, ctx.permissions.allowedWarehouseIds, scope.projectId); })),
    listPaged: permissionProcedure("additions").input(z.object({ projectId: z.number().int().positive().optional(), page: z.number().int().positive().default(1), pageSize: z.number().int().min(10).max(100).default(50), itemSearch: z.string().trim().optional(), permitSearch: z.string().trim().optional(), purposeSearch: z.string().trim().optional(), fromDate: z.string().trim().optional(), toDate: z.string().trim().optional(), supplierId: z.number().int().positive().optional() })).query(({ input, ctx }) => safe(async () => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return listAdditionsPaged(input, ctx.permissions.allowedWarehouseIds, scope.projectId); })),
    checkPermitNumber: permissionProcedure("additions").input(z.object({ eznNum: z.string().trim().min(1).max(64), excludeId: z.number().int().positive().optional() })).query(async ({ input, ctx }) => {
      const scope = await resolveProjectScope(ctx.user.id, ctx.user.role);
      if (input.excludeId) await assertMovementInProject("addition", input.excludeId, scope.projectId);
      return safe(() => hasAdditionPermitNumber(input.eznNum, scope.projectId, input.excludeId));
    }),
    account: reportPermissionProcedure("supplier-account").input(z.object({ supplierId: z.number().int().positive() })).query(async ({ ctx, input }) => {
      const permissions = await safe(() => getUserPermissionSettings(ctx.user.id, ctx.user.role));
      const scope = await resolveProjectScope(ctx.user.id, ctx.user.role);
      const rows = await safe(() => listSupplierAccount(input.supplierId, permissions.allowedWarehouseIds, scope.projectId));
      const canViewFinancialDetails = permissions.allowedReports.includes("warehouse-financial-details");
      return canViewFinancialDetails ? rows : rows.map(({ unitPrice: _unitPrice, totalValue: _totalValue, ...row }) => row);
    }),
    create: writePermissionProcedure("additions").input(additionInput).mutation(async ({ input, ctx }) => { assertWarehouseAccess(ctx.permissions, [input.warehouseId]); const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); const result = await safe(() => createAddition({ ...input, projectId: scope.projectId })); invalidateForecastCache(); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "create", entity: "addition", entityId: result?.id, details: { itemCode: input.itemCode, quantity: input.quantity, projectId: scope.projectId } }); return result; }),
    createBatch: writePermissionProcedure("additions").input(additionBatchInput).mutation(async ({ input, ctx }) => {
      const scope = await resolveProjectScope(ctx.user.id, ctx.user.role);
      const warehouseIds = Array.from(new Set([input.warehouseId, ...input.lines.map(line => line.warehouseId)].filter((id): id is number => id != null)));
      assertWarehouseAccess(ctx.permissions, warehouseIds);
      await assertWarehousesInProject(scope.projectId, warehouseIds);
      const result = await safe(() => createAdditionBatch({ ...input, projectId: scope.projectId, userId: ctx.user.id, userName: ctx.user.name }));
      invalidateForecastCache();
      return result;
    }),
    update: writePermissionProcedure("additions")
      .input(additionInput.partial().extend({ id: z.number().int().positive() }))
      .mutation(async ({ input, ctx }) => { const existing = await assertExistingMovementAccess("addition", input.id, ctx.permissions); assertWarehouseAccess(ctx.permissions, [input.warehouseId ?? existing[0]]); const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); await assertMovementInProject("addition", input.id, scope.projectId); await assertWarehousesInProject(scope.projectId, [input.warehouseId ?? existing[0]]); const previousSnapshot = await safe(() => getMovementSnapshot("addition", input.id)); const result = await safe(() => updateAddition(input)); const undoAuditLogId = await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "update", entity: "addition", entityId: input.id, details: { previousSnapshot, changes: input } }); return { ...result, undoAuditLogId }; }),
    byPermit: permissionProcedure("additions").input(z.object({ permitNumber: z.string().trim().min(1).max(64) })).query(async ({ input, ctx }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return safe(() => listAdditionsByPermit(input.permitNumber, ctx.permissions.allowedWarehouseIds, scope.projectId)); }),
    updatePermit: writePermissionProcedure("additions").input(additionPermitUpdateInput).mutation(async ({ input, ctx }) => {
      const existing = await assertExistingMovementAccess("addition", input.id, ctx.permissions);
      assertWarehouseAccess(ctx.permissions, [input.warehouseId ?? existing[0]]);
      const scope = await resolveProjectScope(ctx.user.id, ctx.user.role);
      await assertMovementInProject("addition", input.id, scope.projectId);
      await assertWarehousesInProject(scope.projectId, [input.warehouseId ?? existing[0]]);
      const previousSnapshot = await safe(() => getMovementSnapshot("addition", input.id));
      const result = await safe(() => updateAdditionPermit({ ...input, projectId: scope.projectId }));
      await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "update", entity: "addition_permit", entityId: input.id, details: { previousSnapshot, changes: input, lineCount: input.lines.length } });
      invalidateForecastCache();
      return result;
    }),
    uploadDocumentImage: writePermissionProcedure("additions")
      .input(z.object({ movementId: z.number().int().positive(), fileName: z.string().trim().min(1).max(128), contentType: z.enum(["image/jpeg", "image/png", "image/webp"]), dataBase64: z.string().min(20).max(7_000_000) }))
      .mutation(async ({ input, ctx }) => { await assertExistingMovementAccess("addition", input.movementId, ctx.permissions); const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); await assertMovementInProject("addition", input.movementId, scope.projectId); return safe(() => uploadDocumentImage({ ...input, movementType: "addition" })); }),
    clearDocumentImage: writePermissionProcedure("additions").input(z.object({ movementId: z.number().int().positive() })).mutation(async ({ input, ctx }) => {
      await assertExistingMovementAccess("addition", input.movementId, ctx.permissions);
      const scope = await resolveProjectScope(ctx.user.id, ctx.user.role);
      await assertMovementInProject("addition", input.movementId, scope.projectId);
      const result = await safe(() => clearMovementDocumentImage("addition", input.movementId));
      if (result.imageKey) { try { await storageDelete(result.imageKey); } catch (error) { console.warn("[Storage] Failed to delete addition document image:", error); } }
      await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "clear_document_image", entity: "addition", entityId: input.movementId });
      return result;
    }),
    cancel: adminProcedure.input(cancelMovementInput).mutation(async ({ input, ctx }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); await assertMovementInProject("addition", input.id, scope.projectId); const result = await safe(() => cancelAddition({ ...input, userId: ctx.user.id, userName: ctx.user.name })); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "cancel_movement", entity: "addition", entityId: input.id, details: { projectId: scope.projectId, reason: input.reason ?? null } }); return result; }),
    permanentlyDeleteCanceled: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ input, ctx }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); await assertMovementInProject("addition", input.id, scope.projectId); const result = await safe(() => permanentlyDeleteCanceledMovement("addition", input.id)); for (const imageKey of result.imageKeys) { try { await storageDelete(imageKey); } catch (error) { console.warn("[Storage] Failed to delete permanently deleted addition image:", error); } } return result; }),
  }),

  disbursements: router({
    list: permissionProcedure("disbursements")
      .input(z.object({ limit: z.number().int().min(1).max(500).default(100) }).optional())
      .query(({ input, ctx }) => safe(async () => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return listDisbursements(input?.limit ?? 100, ctx.permissions.allowedWarehouseIds, scope.projectId); })),
    listPaged: permissionProcedure("disbursements").input(z.object({ projectId: z.number().int().positive().optional(), page: z.number().int().positive().default(1), pageSize: z.number().int().min(10).max(100).default(50), itemSearch: z.string().trim().optional(), permitSearch: z.string().trim().optional(), purposeSearch: z.string().trim().optional(), fromDate: z.string().trim().optional(), toDate: z.string().trim().optional(), customerId: z.number().int().positive().optional() })).query(({ input, ctx }) => safe(async () => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return listDisbursementsPaged(input, ctx.permissions.allowedWarehouseIds, scope.projectId); })),
    account: reportPermissionProcedure("customer-account").input(z.object({ customerId: z.number().int().positive() })).query(async ({ ctx, input }) => {
      const permissions = await safe(() => getUserPermissionSettings(ctx.user.id, ctx.user.role));
      const scope = await resolveProjectScope(ctx.user.id, ctx.user.role);
      const rows = await safe(() => listCustomerAccount(input.customerId, permissions.allowedWarehouseIds, scope.projectId));
      const canViewFinancialDetails = permissions.allowedReports.includes("warehouse-financial-details");
      return canViewFinancialDetails ? rows : rows.map(({ unitPrice: _unitPrice, totalValue: _totalValue, ...row }) => row);
    }),
    create: writePermissionProcedure("disbursements")
      .input(disbursementInput)
      .mutation(async ({ input, ctx }) => { assertWarehouseAccess(ctx.permissions, [input.warehouseId]); const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); await assertWarehousesInProject(scope.projectId, [input.warehouseId]); const result = await safe(() => createDisbursement({ ...input, projectId: scope.projectId })); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "create", entity: "disbursement", entityId: result?.id, details: { itemCode: input.itemCode, quantity: input.quantity, projectId: scope.projectId } }); return result; }),
    batch: writePermissionProcedure("disbursements").input(disbursementBatchInput).mutation(async ({ input, ctx }) => { assertWarehouseAccess(ctx.permissions, [input.warehouseId]); const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); await assertWarehousesInProject(scope.projectId, [input.warehouseId]); return safe(() => createDisbursementBatch({ ...input, projectId: scope.projectId, userId: ctx.user.id, userName: ctx.user.name })); }),
    update: writePermissionProcedure("disbursements")
      .input(disbursementInput.partial().extend({ id: z.number().int().positive() }))
      .mutation(async ({ input, ctx }) => { const existing = await assertExistingMovementAccess("disbursement", input.id, ctx.permissions); assertWarehouseAccess(ctx.permissions, [input.warehouseId ?? existing[0]]); const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); await assertMovementInProject("disbursement", input.id, scope.projectId); await assertWarehousesInProject(scope.projectId, [input.warehouseId ?? existing[0]]); const previousSnapshot = await safe(() => getMovementSnapshot("disbursement", input.id)); const result = await safe(() => updateDisbursement(input)); invalidateForecastCache(); const undoAuditLogId = await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "update", entity: "disbursement", entityId: input.id, details: { previousSnapshot, changes: input } }); return { ...result, undoAuditLogId }; }),
    uploadDocumentImage: writePermissionProcedure("disbursements")
      .input(z.object({ movementId: z.number().int().positive(), fileName: z.string().trim().min(1).max(128), contentType: z.enum(["image/jpeg", "image/png", "image/webp"]), dataBase64: z.string().min(20).max(7_000_000) }))
      .mutation(async ({ input, ctx }) => { await assertExistingMovementAccess("disbursement", input.movementId, ctx.permissions); const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); await assertMovementInProject("disbursement", input.movementId, scope.projectId); return safe(() => uploadDocumentImage({ ...input, movementType: "disbursement" })); }),
    clearDocumentImage: writePermissionProcedure("disbursements").input(z.object({ movementId: z.number().int().positive() })).mutation(async ({ input, ctx }) => {
      await assertExistingMovementAccess("disbursement", input.movementId, ctx.permissions);
      const scope = await resolveProjectScope(ctx.user.id, ctx.user.role);
      await assertMovementInProject("disbursement", input.movementId, scope.projectId);
      const result = await safe(() => clearMovementDocumentImage("disbursement", input.movementId));
      if (result.imageKey) { try { await storageDelete(result.imageKey); } catch (error) { console.warn("[Storage] Failed to delete disbursement document image:", error); } }
      await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "clear_document_image", entity: "disbursement", entityId: input.movementId });
      return result;
    }),
    cancel: adminProcedure.input(cancelMovementInput).mutation(async ({ input, ctx }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); await assertMovementInProject("disbursement", input.id, scope.projectId); const result = await safe(() => cancelDisbursement({ ...input, userId: ctx.user.id, userName: ctx.user.name })); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "cancel_movement", entity: "disbursement", entityId: input.id, details: { projectId: scope.projectId, reason: input.reason ?? null } }); return result; }),
    permanentlyDeleteCanceled: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ input, ctx }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); await assertMovementInProject("disbursement", input.id, scope.projectId); const result = await safe(() => permanentlyDeleteCanceledMovement("disbursement", input.id)); for (const imageKey of result.imageKeys) { try { await storageDelete(imageKey); } catch (error) { console.warn("[Storage] Failed to delete permanently deleted disbursement image:", error); } } return result; }),
  }),

  transfers: router({
    list: permissionProcedure("transfers")
      .input(z.object({ limit: z.number().int().min(1).max(500).default(100) }).optional())
      .query(({ input, ctx }) => safe(async () => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return listTransfers(input?.limit ?? 100, ctx.permissions.allowedWarehouseIds, scope.projectId); })),
    listPaged: permissionProcedure("transfers").input(z.object({ projectId: z.number().int().positive().optional(), page: z.number().int().positive().default(1), pageSize: z.number().int().min(10).max(100).default(50), itemSearch: z.string().trim().optional(), permitSearch: z.string().trim().optional(), purposeSearch: z.string().trim().optional(), transferTypeSearch: z.string().trim().optional(), fromDate: z.string().trim().optional(), toDate: z.string().trim().optional() })).query(({ input, ctx }) => safe(async () => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return listTransfersPaged(input, ctx.permissions.allowedWarehouseIds, scope.projectId); })),
    create: writePermissionProcedure("transfers").input(transferInput).mutation(async ({ input, ctx }) => { assertWarehouseAccess(ctx.permissions, [input.fromWarehouseId, input.toWarehouseId]); const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); await assertWarehousesInProject(scope.projectId, [input.fromWarehouseId, input.toWarehouseId]); const result = await safe(() => createTransfer({ ...input, projectId: scope.projectId })); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "create", entity: "transfer", entityId: result?.id, details: { itemCode: input.itemCode, quantity: input.quantity, transferType: input.transferType, projectId: scope.projectId } }); return result; }),
    update: writePermissionProcedure("transfers")
      .input(transferInput.partial().extend({ id: z.number().int().positive() }))
      .mutation(async ({ input, ctx }) => { const existing = await assertExistingMovementAccess("transfer", input.id, ctx.permissions); assertWarehouseAccess(ctx.permissions, [input.fromWarehouseId ?? existing[0], input.toWarehouseId ?? existing[1]]); const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); await assertMovementInProject("transfer", input.id, scope.projectId); await assertWarehousesInProject(scope.projectId, [input.fromWarehouseId ?? existing[0], input.toWarehouseId ?? existing[1]]); const previousSnapshot = await safe(() => getMovementSnapshot("transfer", input.id)); const result = await safe(() => updateTransfer(input)); const undoAuditLogId = await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "update", entity: "transfer", entityId: input.id, details: { previousSnapshot, changes: input } }); return { ...result, undoAuditLogId }; }),
    uploadDocumentImage: writePermissionProcedure("transfers")
      .input(z.object({ movementId: z.number().int().positive(), fileName: z.string().trim().min(1).max(128), contentType: z.enum(["image/jpeg", "image/png", "image/webp"]), dataBase64: z.string().min(20).max(7_000_000) }))
      .mutation(async ({ input, ctx }) => { await assertExistingMovementAccess("transfer", input.movementId, ctx.permissions); const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); await assertMovementInProject("transfer", input.movementId, scope.projectId); return safe(() => uploadDocumentImage({ ...input, movementType: "transfer" })); }),
    clearDocumentImage: writePermissionProcedure("transfers").input(z.object({ movementId: z.number().int().positive() })).mutation(async ({ input, ctx }) => {
      await assertExistingMovementAccess("transfer", input.movementId, ctx.permissions);
      const scope = await resolveProjectScope(ctx.user.id, ctx.user.role);
      await assertMovementInProject("transfer", input.movementId, scope.projectId);
      const result = await safe(() => clearMovementDocumentImage("transfer", input.movementId));
      if (result.imageKey) { try { await storageDelete(result.imageKey); } catch (error) { console.warn("[Storage] Failed to delete transfer document image:", error); } }
      await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "clear_document_image", entity: "transfer", entityId: input.movementId });
      return result;
    }),
    cancel: adminProcedure.input(cancelMovementInput).mutation(async ({ input, ctx }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); await assertMovementInProject("transfer", input.id, scope.projectId); const result = await safe(() => cancelTransfer({ ...input, userId: ctx.user.id, userName: ctx.user.name })); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "cancel_movement", entity: "transfer", entityId: input.id, details: { projectId: scope.projectId, reason: input.reason ?? null } }); return result; }),
    permanentlyDeleteCanceled: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ input, ctx }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); await assertMovementInProject("transfer", input.id, scope.projectId); const result = await safe(() => permanentlyDeleteCanceledMovement("transfer", input.id)); for (const imageKey of result.imageKeys) { try { await storageDelete(imageKey); } catch (error) { console.warn("[Storage] Failed to delete permanently deleted transfer image:", error); } } return result; }),
  }),

  reports: router({
    dataset: permissionProcedure("reports").input(z.object({ includeRows: z.boolean().default(false), fromDate: z.string().trim().optional(), toDate: z.string().trim().optional(), permitSearch: z.string().trim().optional(), incomingFromSearch: z.string().trim().optional(), outgoingToSearch: z.string().trim().optional(), additionPurposeSearch: z.string().trim().optional(), disbursementPurposeSearch: z.string().trim().optional(), returnPurposeSearch: z.string().trim().optional() })).query(async ({ input, ctx }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return safe(() => getReportDataset(input, ctx.permissions.allowedWarehouseIds, scope.projectId)); }),
    inventoryStocks: permissionProcedure("reports").query(async ({ ctx }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return safe(() => getInventoryReportStockRows(ctx.permissions.allowedWarehouseIds, scope.projectId)); }),
    permitDetails: permissionProcedure("reports").input(z.object({ permitNumber: z.string().trim().min(1).max(64) })).query(async ({ input, ctx }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return safe(() => getPermitDetails(input.permitNumber, ctx.permissions.allowedWarehouseIds, scope.projectId)); }),
    inventoryAudit: permissionProcedure("reports").input(z.object({ projectId: z.number().int().positive().nullable().optional() }).optional()).query(async ({ ctx }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return safe(() => getCompanyInventoryAuditReport(ctx.permissions.allowedWarehouseIds, scope.projectId)); }),
    buildingCostComparison: permissionProcedure("reports").input(z.object({ fromDate: z.string().trim().optional(), toDate: z.string().trim().optional() }).default({})).query(async ({ ctx, input }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); return safe(() => getBuildingCostComparison(input, ctx.permissions.allowedWarehouseIds, scope.projectId)); }),
  }),

  dashboard: router({
    movementAnalytics: permissionProcedure("dashboard")
      .input(z.object({ warehouseId: z.number().int().positive().nullable().default(null) }))
      .query(({ ctx, input }) =>
        safe(async () => {
          const permissions = await getUserPermissionSettings(ctx.user.id, ctx.user.role);
          const scope = await resolveProjectScope(ctx.user.id, ctx.user.role);
          const [rows, configuredThreshold] = await Promise.all([
            getInventoryRows(permissions.allowedWarehouseIds, scope.projectId),
            getSettingValue("threshold_percentage", "20"),
          ]);
          const visibleRows = permissions.allowedWarehouseIds.length ? rows.filter(row => canViewWarehouse(permissions.allowedWarehouseIds, row.warehouseId)) : rows;
          const thresholdPercentage = Math.min(100, Math.max(0, Number(configuredThreshold) || 20));
          if (input.warehouseId && !canViewWarehouse(permissions.allowedWarehouseIds, input.warehouseId)) throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية رؤية هذا المخزن" });
          return getMovementAnalytics(visibleRows, thresholdPercentage, input.warehouseId, permissions.allowedWarehouseIds, scope.projectId);
        }),
      ),
    summary: permissionProcedure("dashboard").query(async ({ ctx }) =>
      safe(async () => {
        const permissions = await getUserPermissionSettings(ctx.user.id, ctx.user.role);
        const scope = await resolveProjectScope(ctx.user.id, ctx.user.role);
        const [rows, movements, latestPermits, configuredThreshold] = await Promise.all([
          getInventoryRows(permissions.allowedWarehouseIds, scope.projectId),
          getRecentMovements(8, permissions.allowedWarehouseIds, scope.projectId),
          getLatestPermitSummaries(permissions.allowedWarehouseIds, scope.projectId),
          getSettingValue("threshold_percentage", "20"),
        ]);
        const visibleRows = permissions.allowedWarehouseIds.length ? rows.filter(row => canViewWarehouse(permissions.allowedWarehouseIds, row.warehouseId)) : rows;
        const visibleMovements = permissions.allowedWarehouseIds.length ? {
          additions: movements.additions.filter(row => canViewWarehouse(permissions.allowedWarehouseIds, row.warehouseId)),
          disbursements: movements.disbursements.filter(row => canViewWarehouse(permissions.allowedWarehouseIds, row.warehouseId)),
          transfers: movements.transfers.filter(row => canViewWarehouse(permissions.allowedWarehouseIds, row.fromWarehouseId) || canViewWarehouse(permissions.allowedWarehouseIds, row.toWarehouseId)),
        } : movements;
        const thresholdPercentage = Math.min(100, Math.max(0, Number(configuredThreshold) || 20));
        const lowStock = visibleRows.filter(item => {
          const current = Number(item.currentStock ?? 0);
          const reorder = Number(item.reorderLevel ?? 0);
          if (reorder <= 0) return current <= 0;
          return current <= reorder * (thresholdPercentage / 100);
        });
        const total = (field: "currentStock" | "incomingStock" | "outgoingStock") =>
          visibleRows.reduce((sum, item) => sum + Number(item[field] ?? 0), 0);
        const itemCountsByWarehouse = Array.from(visibleRows.reduce((counts, item) => {
          const warehouseId = item.warehouseId ?? null;
          counts.set(warehouseId, (counts.get(warehouseId) ?? 0) + 1);
          return counts;
        }, new Map<number | null, number>()).entries()).map(([warehouseId, count]) => ({ warehouseId, count }));
        const analytics = await getMovementAnalytics(visibleRows, thresholdPercentage, null, permissions.allowedWarehouseIds, scope.projectId);
        return {
          stats: {
            totalItems: visibleRows.length,
            lowStockCount: lowStock.length,
            totalCurrentStock: total("currentStock"),
            totalIncoming: total("incomingStock"),
            totalOutgoing: total("outgoingStock"),
            itemCountsByWarehouse,
          },
          thresholdPercentage,
          lowStock,
          recentMovements: visibleMovements,
          latestPermits,
          analytics,
        };
      }),
    ),
  }),

  alerts: router({
    smartForecast: permissionProcedure("alerts")
      .input(z.object({ warehouseId: z.number().int().positive().nullable().optional(), severity: z.enum(["critical", "warning", "watch", "ok", "stagnant"]).nullable().optional(), abcClass: z.enum(["A", "B", "C"]).nullable().optional(), search: z.string().trim().max(200).optional(), hideInactiveZero: z.boolean().optional().default(true), page: z.number().int().positive().default(1), pageSize: z.number().int().min(5).max(100).default(25) }))
      .query(({ input, ctx }) => safe(async () => {
        if (input.warehouseId && ctx.permissions.allowedWarehouseIds.length && !ctx.permissions.allowedWarehouseIds.includes(input.warehouseId)) throw new TRPCError({ code: "FORBIDDEN", message: "لا تملك صلاحية رؤية هذا المخزن" });
        const scope = await resolveProjectScope(ctx.user.id, ctx.user.role);
        const [leadTime, safetyStock] = await Promise.all([getSettingValue("forecast_lead_time_days", "7"), getSettingValue("forecast_safety_stock_days", "3")]);
        const rows = await getForecastRows(ctx.permissions.allowedWarehouseIds, { leadTimeDays: Math.max(0, Number(leadTime) || 7), safetyStockDays: Math.max(0, Number(safetyStock) || 3) }, scope.projectId);
        const search = input.search?.toLowerCase();
        const filtered = rows.filter(row => (!input.warehouseId || row.warehouseId === input.warehouseId) && (!input.hideInactiveZero || input.severity === "stagnant" || !row.isInactiveZero) && (input.severity === "stagnant" ? row.stagnant : (!input.severity || row.severity === input.severity)) && (!input.abcClass || row.abcClass === input.abcClass) && (!search || row.name.toLowerCase().includes(search) || row.code.toLowerCase().includes(search)));
        const start = (input.page - 1) * input.pageSize;
        return { rows: filtered.slice(start, start + input.pageSize), total: filtered.length, page: input.page, pageSize: input.pageSize, pageCount: Math.max(1, Math.ceil(filtered.length / input.pageSize)) };
      })),
    forecastSummary: permissionProcedure("alerts").query(({ ctx }) => safe(async () => {
      const scope = await resolveProjectScope(ctx.user.id, ctx.user.role);
      const [leadTime, safetyStock] = await Promise.all([getSettingValue("forecast_lead_time_days", "7"), getSettingValue("forecast_safety_stock_days", "3")]);
      const rows = await getForecastRows(ctx.permissions.allowedWarehouseIds, { leadTimeDays: Math.max(0, Number(leadTime) || 7), safetyStockDays: Math.max(0, Number(safetyStock) || 3) }, scope.projectId);
      return { critical: rows.filter(row => row.severity === "critical").length, criticalActive: rows.filter(row => row.severity === "critical" && !row.isInactiveZero).length, inactiveZero: rows.filter(row => row.isInactiveZero).length, warning: rows.filter(row => row.severity === "warning").length, watch: rows.filter(row => row.severity === "watch").length, ok: rows.filter(row => row.severity === "ok").length, stagnant: rows.filter(row => row.stagnant).length, suggestedValue: rows.reduce((sum, row) => sum + row.suggestedOrderQty * row.consumptionValue90 / Math.max(1, row.dailyRate90 * 90), 0) };
    })),
  }),

  notifications: router({
    list: protectedProcedure.query(({ ctx }) => safe(() => listNotificationsForUser(ctx.user.id, 100))),
    sent: adminProcedure.query(({ ctx }) => safe(() => listNotificationsCreatedBy(ctx.user.id, 500))),
    markRead: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(({ ctx, input }) => safe(() => markNotificationRead({ id: input.id, userId: ctx.user.id }))),
    markAllRead: protectedProcedure.mutation(({ ctx }) => safe(() => markAllNotificationsRead(ctx.user.id))),
    clearRead: protectedProcedure.mutation(async ({ ctx }) => { const result = await safe(() => clearReadNotifications(ctx.user.id)); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "clear_read_notifications", entity: "notifications", details: { deleted: result.deleted } }); return result; }),
    clearMine: protectedProcedure.mutation(({ ctx }) => safe(() => deleteUserNotifications(ctx.user.id))),
    submitHelpRequest: protectedProcedure.input(z.object({ title: z.string().trim().min(3).max(255), message: z.string().trim().min(5).max(5000), priority: z.enum(["low", "normal", "high", "critical"]).default("normal") })).mutation(({ ctx, input }) => safe(() => createHelpRequest({ senderUserId: ctx.user.id, ...input }))),
    helpRequests: adminProcedure.query(() => safe(() => listHelpRequests(300))),
    myHelpRequests: protectedProcedure.query(({ ctx }) => safe(() => listHelpRequestsForUser(ctx.user.id, 100))),
    markHelpRequestRead: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(({ ctx, input }) => safe(() => markHelpRequestRead({ id: input.id, ownerUserId: ctx.user.id }))),
    updateHelpRequestStatus: adminProcedure.input(z.object({ id: z.number().int().positive(), status: z.enum(["new", "in_progress", "completed"]) })).mutation(({ ctx, input }) => safe(() => updateHelpRequestStatus({ id: input.id, ownerUserId: ctx.user.id, status: input.status }))),
    create: adminProcedure.input(z.object({ recipientUserIds: z.array(z.number().int().positive()).max(500).default([]), notificationType: z.string().trim().min(1).max(64), title: z.string().trim().min(1).max(255), message: z.string().trim().min(1).max(5000), priority: z.enum(["low", "normal", "high", "critical"]).default("normal"), link: z.string().trim().max(500).nullable().optional() })).mutation(({ ctx, input }) => safe(async () => { const recipientUserIds = input.recipientUserIds.length ? input.recipientUserIds : (await listUsersForManagement()).map(user => user.id); const { recipientUserIds: _recipientUserIds, ...notification } = input; return Promise.all(recipientUserIds.map(recipientUserId => createNotification({ ...notification, recipientUserId, createdBy: ctx.user.id }))); })),
  }),

  chat: router({
    users: permissionProcedure("chat").query(({ ctx }) => safe(() => listChatUsers(ctx.user.id))),
    conversations: permissionProcedure("chat").query(({ ctx }) => safe(() => listChatConversations(ctx.user.id))),
    messages: permissionProcedure("chat").input(z.object({ conversationId: z.number().int().positive(), limit: z.number().int().min(1).max(100).default(40), beforeId: z.number().int().positive().optional() })).query(({ ctx, input }) => safe(() => listChatMessages({ userId: ctx.user.id, ...input }))),
    createPrivate: permissionProcedure("chat").input(z.object({ participantUserIds: z.array(z.number().int().positive()).min(1).max(49), title: z.string().trim().max(255).nullable().optional() })).mutation(({ ctx, input }) => safe(() => createPrivateConversation({ userId: ctx.user.id, ...input }))),
    send: permissionProcedure("chat").input(z.object({ conversationId: z.number().int().positive(), body: z.string().trim().max(5000).default(""), attachment: z.object({ dataBase64: z.string().min(20).max(12_000_000), name: z.string().trim().min(1).max(255), mime: z.enum(["image/jpeg", "image/png", "image/webp", "application/pdf", "audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg"]), size: z.number().int().positive().max(8 * 1024 * 1024) }).optional() })).mutation(({ ctx, input }) => safe(() => sendChatMessage({ userId: ctx.user.id, ...input }))),
    markRead: permissionProcedure("chat").input(z.object({ conversationId: z.number().int().positive() })).mutation(({ ctx, input }) => safe(() => markChatConversationRead({ userId: ctx.user.id, ...input }))),
    deleteMessage: adminProcedure.input(z.object({ messageId: z.number().int().positive() })).mutation(({ ctx, input }) => safe(async () => { const result = await deleteChatMessage({ messageId: input.messageId, adminUserId: ctx.user.id }); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "delete_chat_message", entity: "chat_message", entityId: input.messageId, details: { reason: "admin_moderation" } }); return result; })),
    cleanupOldMessages: adminProcedure.mutation(({ ctx }) => safe(async () => { const result = await cleanupOldChatMessages({ adminUserId: ctx.user.id, olderThanDays: 30 }); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "cleanup_old_chat_messages", entity: "chat_message", details: { olderThanDays: 30, deletedMessages: result.deletedMessages, deletedReceipts: result.deletedReceipts } }); return result; })),
    deleteAllMessages: adminProcedure.mutation(({ ctx }) => safe(async () => { const result = await deleteAllChatMessages({ adminUserId: ctx.user.id }); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "delete_all_chat_messages", entity: "chat_message", details: result }); return result; })),
  }),

  governance: router({
    audit: managementProcedure.query(() => safe(() => listAuditLogs(300))),
    movementCancellations: adminProcedure.query(() => safe(() => listMovementCancellationAudits(5000))),
    undoDeletedMovement: adminProcedure.input(z.object({ auditLogId: z.number().int().positive() })).mutation(async ({ input, ctx }) => { const result = await safe(() => undoDeletedMovement(input.auditLogId)); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "undo_delete", entity: result.entity, entityId: result.originalId, details: { originalAuditLogId: input.auditLogId } }); return result; }),
    undoUpdatedMovement: adminProcedure.input(z.object({ auditLogId: z.number().int().positive() })).mutation(async ({ input, ctx }) => { const result = await safe(() => undoUpdatedMovement(input.auditLogId)); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "undo_update", entity: result.entity, entityId: result.originalId, details: { originalAuditLogId: input.auditLogId } }); return result; }),
    clearAuditLogs: adminProcedure.input(z.object({ includeMovements: z.boolean().optional() }).optional()).mutation(async ({ input, ctx }) => { const result = await safe(() => clearAuditLogs({ includeMovements: input?.includeMovements })); if (!input?.includeMovements) { await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "clear_audit", entity: "audit_logs", details: { deleted: result.deleted } }); } return result; }),
    shareActivity: managementProcedure.query(() => safe(() => listShareActivity(300))),
    clearShareActivity: adminProcedure.mutation(async ({ ctx }) => { const result = await safe(() => clearShareActivity()); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "clear_activity", entity: "share_activity", details: buildActivityCleanupAuditDetails(result.deleted) }); return result; }),
    clearLoginActivity: adminProcedure.mutation(async ({ ctx }) => { const result = await safe(() => clearLoginActivity()); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "clear_activity", entity: "login_activity", details: buildActivityCleanupAuditDetails(result.deleted) }); return result; }),
    loginLogs: adminProcedure.query(() => safe(() => listLoginAuditLogs(300))),
    securityNotifications: adminProcedure.query(() => safe(() => listSecurityNotifications(100))),
    markSecurityNotificationsRead: adminProcedure.mutation(() => safe(() => markSecurityNotificationsRead())),
    revokeLoginSession: adminProcedure.input(z.object({ loginLogId: z.number().int().positive() })).mutation(async ({ input, ctx }) => { const result = await safe(() => revokeLoginSession({ loginLogId: input.loginLogId, revokedBy: ctx.user.id })); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "revoke_session", entity: "login_session", entityId: input.loginLogId, details: { reason: "admin_security_action" } }); return result; }),
    users: adminProcedure.query(() => safe(() => listUsersForManagement())),
    updateUserRole: adminProcedure.input(z.object({ id: z.number().int().positive(), role: z.enum(["user", "admin", "manager", "operator", "reviewer", "reports", "viewer"]) })).mutation(async ({ input, ctx }) => { const result = await safe(() => updateManagedUserRole(input)); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "update_role", entity: "user", entityId: input.id, details: { role: input.role } }); return result; }),
    absenceList: protectedProcedure.query(({ ctx }) => safe(() => listUserAbsences(ctx.user.id))),
    absenceTotals: managementProcedure.query(() => safe(() => getUserAbsenceTotals())),
    absenceAdminList: adminProcedure.query(() => safe(() => listUserAbsences())),
    absenceCreate: adminProcedure.input(z.object({ userId: z.number().int().positive(), startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), days: z.number().int().min(1).max(366) })).mutation(async ({ input, ctx }) => { const result = await safe(() => createUserAbsence(input)); await createNotification({ recipientUserId: result.userId, createdBy: ctx.user.id, notificationType: "user_absence", title: "تم تسجيل غيابك", message: `تم تسجيل غيابك ابتداءً من ${result.startDate} لمدة ${result.days} يومًا.`, priority: "normal" }); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "create", entity: "user_absence", entityId: result.id, details: input }); return result; }),
    absenceUpdate: adminProcedure.input(z.object({ id: z.number().int().positive(), startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), days: z.number().int().min(1).max(366) })).mutation(async ({ input, ctx }) => { const result = await safe(() => updateUserAbsence(input)); await createNotification({ recipientUserId: result.userId, createdBy: ctx.user.id, notificationType: "user_absence", title: "تم تعديل غيابك", message: `تم تعديل غيابك ليبدأ في ${result.startDate} لمدة ${result.days} يومًا.`, priority: "normal" }); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "update", entity: "user_absence", entityId: input.id, details: input }); return result; }),
    absenceDelete: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ input, ctx }) => { const result = await safe(() => deleteUserAbsence(input.id)); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "delete", entity: "user_absence", entityId: input.id }); return result; }),
    backupExport: adminProcedure.query(async ({ ctx }) => { const scope = await resolveProjectScope(ctx.user.id, ctx.user.role); const result = await safe(() => exportBackupSnapshot(scope.projectId)); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "export", entity: "backup", details: { schemaVersion: result.schemaVersion, projectId: scope.projectId } }); return result; }),
    backupCreate: adminProcedure.mutation(async ({ ctx }) => { const result = await safe(() => createBackupRecord({ userId: ctx.user.id, userName: ctx.user.name, backupType: "manual" })); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "create", entity: "backup", entityId: result.record.id, details: { fileName: result.record.fileName } }); return result; }),
    backupList: adminProcedure.query(() => safe(() => listBackupRecords(100))),
    backupDownload: adminProcedure.input(z.object({ id: z.number().int().positive() })).query(async ({ input }) => safe(() => getBackupSnapshotFromRecord(input.id))),
    backupDownloadUrl: adminProcedure.input(z.object({ id: z.number().int().positive() })).query(async ({ input }) => safe(() => getBackupDownloadUrl(input.id))),
    backupMonthlySchedule: adminProcedure.query(() => safe(() => getMonthlyBackupScheduleConfig())),
    backupMonthlySetSchedule: adminProcedure.input(z.object({ enabled: z.boolean(), retentionCount: z.number().int().min(1).max(120).default(12) })).mutation(async ({ input, ctx }) => {
      const current = await safe(() => getMonthlyBackupScheduleConfig());
      const sessionToken = parseCookie(ctx.req.headers.cookie ?? "")[COOKIE_NAME] ?? "";
      const isExternal = Boolean(process.env.BUILT_IN_FORGE_API_URL && process.env.BUILT_IN_FORGE_API_KEY);
      let taskUid = current.taskUid ?? `local:monthly-backup:${ctx.user.id}`;
      let nextExecutionAt = input.enabled ? getNextMonthlyBackupExecution() : null;
      if (input.enabled && isExternal) {
        const job = current.taskUid && !current.taskUid.startsWith("local:")
          ? await updateHeartbeatJob(current.taskUid, { cron: "0 0 2 1 *", path: "/api/scheduled/monthly-backup", method: "POST", description: "نسخة احتياطية شهرية مضغوطة من Smart Inventory", enable: true }, sessionToken)
          : await createHeartbeatJob({ name: "smart-inventory-monthly-backup", cron: "0 0 2 1 *", path: "/api/scheduled/monthly-backup", method: "POST", description: "نسخة احتياطية شهرية مضغوطة من Smart Inventory" }, sessionToken);
        taskUid = current.taskUid && !current.taskUid.startsWith("local:") ? current.taskUid : (job as { taskUid: string }).taskUid;
        nextExecutionAt = job.nextExecutionAt ? new Date(job.nextExecutionAt) : nextExecutionAt;
      }
      const saved = await safe(() => saveMonthlyBackupSchedule({ taskUid, enabled: input.enabled, nextExecutionAt, retentionCount: input.retentionCount }));
      await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: input.enabled ? "enable_monthly_backup" : "disable_monthly_backup", entity: "backup", details: { taskUid, nextExecutionAt, retentionCount: input.retentionCount } });
      return saved;
    }),
    backupVerificationConfig: adminProcedure.query(() => safe(() => getBackupVerificationConfig())),
    backupVerificationRuns: adminProcedure.query(() => safe(() => listBackupVerificationRuns(30))),
    backupVerificationRunNow: adminProcedure.mutation(async ({ ctx }) => {
      const result = await safe(() => runLatestBackupVerification("manual"));
      await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "verify_restore", entity: "backup", entityId: result.backupRecordId, details: { runId: result.runId, status: result.status, runType: "manual" } });
      return result;
    }),
    backupVerificationRunIsolatedFull: adminProcedure.mutation(async ({ ctx }) => {
      const result = await safe(() => runIsolatedFullBackupRestore());
      await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "verify_restore", entity: "backup", entityId: result.backupRecordId, details: { runId: result.runId, status: result.status, runType: "isolated_full", testDatabase: "testDatabase" in result ? result.testDatabase : null } });
      return result;
    }),
    backupCleanupExpired: adminProcedure.mutation(async ({ ctx }) => {
      const result = await safe(() => cleanupExpiredBackupRecords({ retentionDays: 30 }));
      await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "cleanup_expired_backups", entity: "backup", details: result });
      return result;
    }),
    backupEmailTest: adminProcedure.mutation(async ({ ctx }) => {
      const result = await safe(() => sendBackupEmailTest());
      await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "send_backup_email_test", entity: "backup", details: { recipient: result.recipient } });
      return result;
    }),
    sendCompressedBackupEmail: adminProcedure.mutation(({ ctx }) => safe(() => sendCompressedBackupEmail({ id: ctx.user.id, name: ctx.user.name ?? undefined }))), backupVerificationSetSchedule: adminProcedure.input(z.object({ enabled: z.boolean(), cronExpression: z.string().trim().regex(/^\S+(?:\s+\S+){5}$/, "صيغة الجدولة يجب أن تحتوي 6 حقول").default("0 0 2 * * 0") })).mutation(async ({ input, ctx }) => {
      const config = await safe(() => getBackupVerificationConfig());
      if (!input.enabled && !config?.scheduleCronTaskUid) return { config: null, nextExecutionAt: null };
      const localSchedule = Boolean(config?.scheduleCronTaskUid?.startsWith("local:")) || !process.env.BUILT_IN_FORGE_API_URL || !process.env.BUILT_IN_FORGE_API_KEY;
      if (localSchedule) {
        const taskUid = config?.scheduleCronTaskUid?.startsWith("local:") ? config.scheduleCronTaskUid : `local:backup-restore:${ctx.user.id}`;
        const nextExecutionAt = input.enabled ? getNextWeeklyBackupExecution() : null;
        const saved = await safe(() => saveBackupVerificationSchedule({ taskUid, cronExpression: input.cronExpression, nextExecutionAt, enabled: input.enabled }));
        await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: input.enabled ? "enable_restore_verification_schedule" : "disable_restore_verification_schedule", entity: "backup", details: { taskUid, cronExpression: input.cronExpression, nextExecutionAt } });
        return { config: saved, nextExecutionAt };
      }
      const sessionToken = parseCookie(ctx.req.headers.cookie ?? "")[COOKIE_NAME] ?? "";
      const job = config?.scheduleCronTaskUid
        ? await updateHeartbeatJob(config.scheduleCronTaskUid, { cron: input.cronExpression, path: "/api/scheduled/backup-restore-verification", method: "POST", description: "اختبار أسبوعي آمن لاستعادة أحدث نسخة احتياطية", enable: input.enabled }, sessionToken)
        : await createHeartbeatJob({ name: "smart-inventory-backup-restore-verification", cron: input.cronExpression, path: "/api/scheduled/backup-restore-verification", method: "POST", description: "اختبار أسبوعي آمن لاستعادة أحدث نسخة احتياطية" }, sessionToken);
      const taskUid = config?.scheduleCronTaskUid ?? (job as { taskUid: string }).taskUid;
      const nextExecutionAt = job.nextExecutionAt ? new Date(job.nextExecutionAt) : null;
      const saved = await safe(() => saveBackupVerificationSchedule({ taskUid, cronExpression: input.cronExpression, nextExecutionAt, enabled: input.enabled }));
      await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: input.enabled ? "enable_restore_verification_schedule" : "disable_restore_verification_schedule", entity: "backup", details: { taskUid, cronExpression: input.cronExpression, nextExecutionAt: job.nextExecutionAt ?? null } });
      return { config: saved, nextExecutionAt: job.nextExecutionAt ?? null };
    }),
    backupRestoreRecord: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ input, ctx }) => { const result = await safe(() => getBackupSnapshotFromRecord(input.id)); const restored = await safe(() => restoreBackupSnapshot(result.snapshot)); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "restore", entity: "backup", entityId: input.id, details: { fileName: result.record.fileName } }); return restored; }),
    backupRestore: adminProcedure.input(z.object({ snapshot: z.any() })).mutation(async ({ input, ctx }) => { const result = await safe(() => restoreBackupSnapshot(input.snapshot)); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "restore", entity: "backup", details: { schemaVersion: input.snapshot?.schemaVersion } }); return result; }),
    resetOperationalData: adminProcedure.input(z.object({ confirmation: z.literal("ابدأ استخدام جديد"), backupConfirmed: z.literal(true) })).mutation(async ({ ctx }) => { const result = await safe(() => resetOperationalData({ userId: ctx.user.id, userName: ctx.user.name })); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "reset_operational_data", entity: "inventory", details: { deleted: result.counts, backupExportedAt: result.snapshot.exportedAt } }); return result; }),
  }),

  activity: router({
    recordShare: protectedProcedure.input(z.object({ fileType: z.enum(["pdf", "excel"]), reportTitle: z.string().trim().min(1).max(255), fileName: z.string().trim().min(1).max(255), channel: z.enum(["native", "whatsapp", "email"]), status: z.enum(["shared", "cancelled", "unsupported", "failed"]) })).mutation(({ ctx, input }) => safe(() => createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "share_report", entity: input.fileType, entityId: input.fileName, details: { reportTitle: input.reportTitle, fileName: input.fileName, channel: input.channel, status: input.status } }))),
  }),
  webSearch: router({
    config: protectedProcedure.query(() => ({
      searchEngineId: process.env.GOOGLE_SEARCH_ENGINE_ID?.trim() || DEFAULT_GOOGLE_SEARCH_ENGINE_ID,
    })),
    query: protectedProcedure
      .input(z.object({ query: z.string().trim().min(2).max(160) }))
      .mutation(async ({ input }) => {
        const apiKey = process.env.GOOGLE_SEARCH_API_KEY?.trim();
        const searchEngineId = process.env.GOOGLE_SEARCH_ENGINE_ID?.trim();
        if (!apiKey || !searchEngineId) throw new Error("البحث داخل البرنامج غير مفعّل بعد. أضف GOOGLE_SEARCH_API_KEY و GOOGLE_SEARCH_ENGINE_ID إلى إعدادات النشر.");
        const url = new URL("https://www.googleapis.com/customsearch/v1");
        url.searchParams.set("key", apiKey);
        url.searchParams.set("cx", searchEngineId);
        url.searchParams.set("q", input.query);
        url.searchParams.set("num", "8");
        const response = await fetch(url);
        const payload = await response.json().catch(() => null) as { items?: Array<{ title?: string; link?: string; snippet?: string }>; error?: { message?: string } } | null;
        if (!response.ok) {
          const googleMessage = payload?.error?.message || "تعذر الاتصال بخدمة بحث Google.";
          if (response.status === 403 && googleMessage.toLowerCase().includes("custom search json api")) {
            throw new Error("مفتاح Google موجود، لكن مشروع Google Cloud لا يملك صلاحية Custom Search JSON API. فعّل الواجهة للمشروع المرتبط بالمفتاح أو استخدم مفتاحًا من مشروع مفعّلة عليه.");
          }
          throw new Error(googleMessage);
        }
        return (payload?.items ?? []).map(item => ({ title: item.title || "نتيجة بحث", link: item.link || "", snippet: item.snippet || "" })).filter(item => item.link);
      }),
  }),
  projects: router({
    list: protectedProcedure.query(({ ctx }) => safe(() => listActiveProjectsForUser(ctx.user.id, ctx.user.role))),
    listAll: adminProcedure.query(() => safe(() => listProjects(true))),
    getById: protectedProcedure.input(z.object({ id: z.number().int().positive() })).query(({ input }) => safe(() => getProjectById(input.id))),
    myAccess: protectedProcedure.query(({ ctx }) => safe(() => getUserProjectPermissions(ctx.user.id, ctx.user.role))),
    active: protectedProcedure.query(({ ctx }) => safe(() => getActiveProjectForUser(ctx.user.id, ctx.user.role))),
    create: adminProcedure.input(z.object({ name: z.string().trim().min(1).max(180), code: z.string().trim().min(2).max(64), description: z.string().trim().max(5000).nullable().optional() })).mutation(async ({ ctx, input }) => { const result = await safe(() => createProject(input)); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "create", entity: "project", entityId: result?.id, details: input }); return result; }),
    update: adminProcedure.input(z.object({ id: z.number().int().positive(), name: z.string().trim().min(1).max(180).optional(), code: z.string().trim().min(2).max(64).optional(), description: z.string().trim().max(5000).nullable().optional() })).mutation(async ({ ctx, input }) => { const result = await safe(() => updateProject(input)); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "update", entity: "project", entityId: input.id, details: input }); return result; }),
    archive: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => { const result = await safe(() => archiveProject(input.id)); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "archive", entity: "project", entityId: input.id }); return result; }),
    setActive: protectedProcedure.input(z.object({ projectId: z.number().int().positive() })).mutation(async ({ ctx, input }) => { const result = await safe(() => setActiveProjectForUser({ userId: ctx.user.id, role: ctx.user.role, projectId: input.projectId })); await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "set_active", entity: "project", entityId: input.projectId }); return result; }),
  }),
  permissions: router({
    mine: protectedProcedure.query(({ ctx }) => safe(() => getUserPermissionSettings(ctx.user.id, ctx.user.role))),
    list: adminProcedure.query(() => safe(() => listManagedUserPermissions())),
    update: adminProcedure.input(z.object({ userId: z.number().int().positive(), allowedScreens: z.array(z.enum(["dashboard", "inventory", "additions", "disbursements", "transfers", "suppliers", "customers", "reports", "alerts", "chat", "stock-adjustments", "settings", "drafts"])).max(30), allowedReports: z.array(z.enum(["inventory-summary", "movement-reports", "item-card", "supplier-account", "customer-account", "adjustments", "warehouse-financial-details", "item-create", "item-create-disabled"])).max(30), allowedWarehouseIds: z.array(z.number().int().positive()).max(100), allowedProjectIds: z.array(z.number().int().positive()).max(100).default([]), readOnly: z.boolean() })).mutation(({ input }) => safe(() => upsertUserPermissionSettings(input))),
  }),

  preferences: router({
    get: protectedProcedure.query(({ ctx }) => safe(() => getUserPreferences(ctx.user.id))),
    update: protectedProcedure
      .input(z.object({ quickActions: z.array(z.string().trim().min(1).max(64)).min(1).max(10), hapticEnabled: z.boolean(), reportColumnOrder: z.record(z.string().trim().min(1).max(64), z.array(z.string().trim().min(1).max(64)).max(20)).optional(), activeProjectId: z.number().int().positive().nullable().optional() }))
      .mutation(({ ctx, input }) =>
        safe(async () => {
          // عزل الصلاحيات: لا يجوز تغيير المشروع النشط عبر تحديث التفضيلات إلا بعد التحقق من
          // أن المستخدم يملك صلاحية الوصول لهذا المشروع (نفس تحقق setActiveProjectForUser).
          if (input.activeProjectId != null) {
            await setActiveProjectForUser({ userId: ctx.user.id, role: ctx.user.role, projectId: input.activeProjectId });
          }
          return upsertUserPreferences({ userId: ctx.user.id, ...input });
        }),
      ),
    setOnboardingCompleted: protectedProcedure.input(z.object({ completed: z.boolean() })).mutation(({ ctx, input }) => safe(() => setUserOnboardingCompleted(ctx.user.id, input.completed))),
  }),
  drafts: router({
    list: permissionProcedure("drafts").query(({ ctx }) => safe(() => listUserDrafts(ctx.user.id))),
    create: writePermissionProcedure("drafts").input(z.object({ kind: z.enum(["note", "movement", "stock_adjustment"]), title: z.string().trim().min(1).max(255), body: z.string().max(20000), payload: z.string().max(50000).nullable().optional() })).mutation(({ ctx, input }) => safe(() => createUserDraft({ userId: ctx.user.id, ...input }))),
    update: writePermissionProcedure("drafts").input(z.object({ id: z.number().int().positive(), kind: z.enum(["note", "movement", "stock_adjustment"]).optional(), title: z.string().trim().min(1).max(255).optional(), body: z.string().max(20000).optional(), payload: z.string().max(50000).nullable().optional() })).mutation(({ ctx, input }) => safe(() => updateUserDraft({ userId: ctx.user.id, ...input }))),
    delete: writePermissionProcedure("drafts").input(z.object({ id: z.number().int().positive() })).mutation(({ ctx, input }) => safe(() => deleteUserDraft(input.id, ctx.user.id))),
  }),
  partialDeliveries: router({
    list: permissionProcedure("drafts")
      .input(
        z
          .object({
            projectId: z.number().int().positive().nullable().optional(),
            allProjects: z.boolean().optional(),
          })
          .optional()
      )
      .query(({ ctx, input }) =>
        safe(() => {
          const includeAll =
            Boolean(input?.allProjects) && ctx.user.role === "admin";
          return listPartialDeliveryOrders(input?.projectId ?? null, includeAll);
        })
      ),
    upsert: writePermissionProcedure("drafts")
      .input(
        z.object({
          id: z.string().trim().min(1).max(100),
          projectId: z.number().int().positive().nullable().optional(),
          orderNumber: z.string().trim().min(1).max(120),
          supplierName: z.string().trim().min(1).max(255),
          orderDate: z.string().trim().min(1).max(32),
          expectedDate: z.string().trim().max(32).nullable().optional(),
          notes: z.string().max(20000).default(""),
          linesJson: z.string().max(200000).default("[]"),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const result = await safe(() =>
          upsertPartialDeliveryOrder({
            ...input,
            userId: ctx.user.id,
          })
        );
        if (input.expectedDate) {
          try {
            const parsedLines = JSON.parse(input.linesJson || "[]");
            const lines = Array.isArray(parsedLines) ? parsedLines : [];
            const isIncomplete = lines.some((line: any) => {
              const ordered = Number(line?.orderedQty ?? 0);
              const deliveredFromArray = Array.isArray(line?.deliveries)
                ? line.deliveries.reduce((sum: number, d: any) => sum + Number(d?.quantity ?? 0), 0)
                : 0;
              const delivered = typeof line?.delivered === "number" ? line.delivered : deliveredFromArray;
              return ordered > 0 && delivered < ordered;
            });
            if (isIncomplete) {
              const today = new Date();
              today.setHours(0, 0, 0, 0);
              const expected = new Date(input.expectedDate + "T00:00:00");
              if (!Number.isNaN(expected.getTime())) {
                const diffDays = Math.ceil((expected.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
                if (diffDays <= 3) {
                  const isOverdue = diffDays < 0;
                  await createNotification({
                    recipientUserId: ctx.user.id,
                    createdBy: ctx.user.id,
                    notificationType: "partial_delivery",
                    title: (isOverdue ? "توريد متأخر: أمر شراء #" : "موعد توريد قريب: أمر شراء #") + input.orderNumber,
                    message: isOverdue
                      ? "أمر الشراء #" + input.orderNumber + " (" + input.supplierName + ") غير مكتمل وتجاوز موعد التوريد المتوقع (" + input.expectedDate + ")."
                      : "أمر الشراء #" + input.orderNumber + " (" + input.supplierName + ") غير مكتمل وموعد توريده المتوقع خلال " + diffDays + " يوم (" + input.expectedDate + ").",
                    priority: isOverdue ? "critical" : "high",
                    link: "/partial-deliveries",
                  });
                }
              }
            }
          } catch (notifyErr) {
            console.warn("Failed to create partial delivery notification:", notifyErr);
          }
        }
        return result;
      }),
    bulkImport: writePermissionProcedure("drafts")
      .input(
        z.object({
          orders: z
            .array(
              z.object({
                id: z.string().trim().min(1).max(100),
                projectId: z.number().int().positive().nullable().optional(),
                orderNumber: z.string().trim().min(1).max(120),
                supplierName: z.string().trim().min(1).max(255),
                orderDate: z.string().trim().min(1).max(32),
                expectedDate: z.string().trim().max(32).nullable().optional(),
                notes: z.string().max(20000).default(""),
                linesJson: z.string().max(200000).default("[]"),
              })
            )
            .max(500),
        })
      )
      .mutation(({ ctx, input }) =>
        safe(async () => {
          const imported = [];
          for (const order of input.orders) {
            const saved = await upsertPartialDeliveryOrder({
              ...order,
              userId: ctx.user.id,
            });
            if (saved) imported.push(saved);
          }
          return { count: imported.length, orders: imported };
        })
      ),
    delete: writePermissionProcedure("drafts")
      .input(z.object({ id: z.string().trim().min(1).max(100) }))
      .mutation(({ input }) => safe(() => deletePartialDeliveryOrder(input.id))),
    autoMatches: permissionProcedure("drafts")
      .input(z.object({ projectId: z.number().int().positive().nullable().optional() }).optional())
      .query(({ input }) => safe(async () => {
        const db = await getDb();
        if (!db) return {} as Record<string, Array<{ id: string; date: string; quantity: number; permitNumber: string; note: string; isAuto: true }>>;
        const orders = await listPartialDeliveryOrders(input?.projectId ?? null, false);
        if (!orders.length) return {};
        const additionRows = await db
          .select({
            id: additions.id,
            itemCode: additions.itemCode,
            itemName: additions.itemName,
            quantity: additions.quantity,
            date: additions.date,
            eznNum: additions.eznNum,
            supplier: additions.supplier,
          })
          .from(additions)
          .where(input?.projectId ? eq(additions.projectId, input.projectId) : isNull(additions.projectId));

        type ParsedLine = { id?: string; itemCode?: string; itemName?: string; orderedQty?: number; deliveries?: Array<{ quantity?: number; permitNumber?: string }> };
        type ParsedOrder = { id: string; orderDate: string; supplierName: string; lines: ParsedLine[] };
        const parsedOrders: ParsedOrder[] = orders
          .map(order => {
            let lines: ParsedLine[] = [];
            try { lines = JSON.parse(order.linesJson || "[]"); } catch { lines = []; }
            return { id: order.id, orderDate: String(order.orderDate || "").trim(), supplierName: String(order.supplierName || "").trim().toLowerCase(), lines: Array.isArray(lines) ? lines : [] };
          })
          .sort((a, b) => a.orderDate.localeCompare(b.orderDate));

        const sortedAdditions = [...additionRows]
          .filter(a => Number(a.quantity) > 0)
          .sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")) || a.id - b.id);

        const remainingByKey = new Map<string, number>();
        const manualPermitsByKey = new Map<string, Set<string>>();
        for (const order of parsedOrders) {
          for (const line of order.lines) {
            const key = `${order.id}::${line.id ?? ""}`;
            const ordered = Number(line.orderedQty ?? 0);
            const manualDelivered = (line.deliveries ?? []).reduce((s, d) => s + (Number(d?.quantity ?? 0) || 0), 0);
            remainingByKey.set(key, Math.max(0, Number((ordered - manualDelivered).toFixed(3))));
            const permits = new Set<string>();
            for (const d of line.deliveries ?? []) {
              const p = String(d?.permitNumber ?? "").trim().toLowerCase();
              if (p) permits.add(p);
            }
            manualPermitsByKey.set(key, permits);
          }
        }

        const result: Record<string, Array<{ id: string; date: string; quantity: number; permitNumber: string; note: string; isAuto: true }>> = {};
        for (const add of sortedAdditions) {
          const addCode = String(add.itemCode ?? "").trim().toLowerCase();
          const addName = String(add.itemName ?? "").trim().toLowerCase();
          const addDate = String(add.date ?? "").trim();
          const addPermit = String(add.eznNum ?? "").trim().toLowerCase();
          const addSupplier = String(add.supplier ?? "").trim().toLowerCase();
          let available = Number(add.quantity ?? 0);
          if (!(available > 0)) continue;

          for (const order of parsedOrders) {
            if (available <= 0) break;
            if (order.orderDate && addDate && addDate < order.orderDate) continue;
            for (const line of order.lines) {
              if (available <= 0) break;
              const lineCode = String(line.itemCode ?? "").trim().toLowerCase();
              const lineName = String(line.itemName ?? "").trim().toLowerCase();
              const matched = lineCode ? lineCode === addCode : (Boolean(lineName) && lineName === addName);
              if (!matched) continue;
              const key = `${order.id}::${line.id ?? ""}`;
              if (addPermit && manualPermitsByKey.get(key)?.has(addPermit)) {
                available = 0;
                break;
              }
              const rem = remainingByKey.get(key) ?? 0;
              if (rem <= 0) continue;
              const take = Number(Math.min(available, rem).toFixed(3));
              if (take <= 0) continue;
              remainingByKey.set(key, Number((rem - take).toFixed(3)));
              available = Number((available - take).toFixed(3));
              const noteParts = ["مرتبط تلقائياً من إذن إضافة"];
              if (addSupplier && order.supplierName && add.supplier) noteParts.push(String(add.supplier).trim());
              (result[key] ??= []).push({
                id: `auto-${add.id}-${line.id ?? "x"}`,
                date: addDate,
                quantity: take,
                permitNumber: String(add.eznNum ?? "").trim(),
                note: noteParts.join(" • "),
                isAuto: true,
              });
            }
          }
        }
        return result;
      })),
  }),
  settings: router({
    list: protectedProcedure.query(() => safe(() => listSettings())),
    uploadCompanyLogo: adminProcedure
      .input(z.object({ fileName: z.string().trim().min(1).max(128), contentType: z.enum(["image/jpeg", "image/png", "image/webp"]), dataBase64: z.string().min(20).max(7_000_000) }))
      .mutation(({ input }) => safe(() => uploadCompanyLogo(input))),
    clearCompanyLogo: adminProcedure.mutation(({ ctx }) => safe(async () => {
      await upsertSetting({ key: "company_logo_url", value: "", allowEmpty: true, description: "رابط شعار الشركة العام المستخدم في تقارير PDF" });
      await createAuditLog({ userId: ctx.user.id, userName: ctx.user.name, action: "clear_company_logo", entity: "settings", details: { setting: "company_logo_url" } });
      return { cleared: true };
    })),
    update: adminProcedure
      .input(
        z.object({
          key: z.string().trim().min(1).max(128),
          value: z.string().trim().min(1).max(500),
          description: z.string().trim().max(500).nullable().optional(),
        }),
      )
      .mutation(({ input }) => safe(() => upsertSetting(input))),
    updateReportConfig: adminProcedure
      .input(z.object({ recipients: z.string().max(2000), enabled: z.boolean(), defaultSupplier: z.string().max(255), defaultCustomer: z.string().max(255), watermarkEnabled: z.boolean(), watermarkOpacity: z.coerce.number().min(0.02).max(0.25), watermarkScale: z.coerce.number().min(0.2).max(0.8), watermarkPosition: z.enum(["center", "top", "bottom"]), watermarkRepeat: z.boolean(), scheduleEnabled: z.boolean().default(true), scheduleTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default("17:00"), projectId: z.number().int().positive().nullable().optional() }))
      .mutation(({ input, ctx }) =>
        safe(async () => {
          // عزل المشاريع: عند تحديد مشروع تُكتب إعدادات المستلمين والجدولة داخل نطاقه فقط.
          const scopeSuffix = input.projectId == null ? "" : `:${input.projectId}`;
          await upsertSetting({ key: `report_recipients${scopeSuffix}`, value: input.recipients || "", allowEmpty: true, description: input.projectId == null ? "مستلمو التقارير مفصولون بفاصلة أو سطر جديد" : `مستلمو تقارير المشروع #${input.projectId}` });
          await upsertSetting({ key: "reports_enabled", value: String(input.enabled), description: "تفعيل التقارير والتنبيهات الدورية" });
          await upsertSetting({ key: "report_default_supplier", value: input.defaultSupplier || "", allowEmpty: true, description: "اسم المورد الافتراضي الظاهر في إعدادات وتقارير الإضافة" });
          await upsertSetting({ key: "report_default_customer", value: input.defaultCustomer || "", allowEmpty: true, description: "اسم العميل الافتراضي الظاهر في إعدادات وتقارير الصرف" });
          await upsertSetting({ key: "report_watermark_enabled", value: String(input.watermarkEnabled), description: "تفعيل العلامة المائية في تقارير PDF" });
          await upsertSetting({ key: "report_watermark_opacity", value: String(input.watermarkOpacity), description: "شفافية العلامة المائية في تقارير PDF" });
          await upsertSetting({ key: "report_watermark_scale", value: String(input.watermarkScale), description: "حجم العلامة المائية في تقارير PDF" });
          await upsertSetting({ key: "report_watermark_position", value: input.watermarkPosition, description: "موضع العلامة المائية في تقارير PDF" });
          await upsertSetting({ key: "report_watermark_repeat", value: String(input.watermarkRepeat), description: "تكرار العلامة المائية داخل صفحة PDF" });
          const saved = await saveReportSchedulerConfig({ enabled: input.scheduleEnabled, time: input.scheduleTime, projectId: input.projectId ?? null });
          const sessionToken = parseCookie(ctx.req.headers.cookie ?? "")[COOKIE_NAME] ?? "";
          const heartbeat = await configureReportHeartbeat({ enabled: input.scheduleEnabled, userSession: sessionToken });
          return { ...saved, heartbeat };
        }),
      ),
    reportSchedulerStatus: managementProcedure
      .input(z.object({ projectId: z.number().int().positive().nullable().optional() }).optional())
      .query(({ input }) => safe(() => getReportSchedulerConfig(input?.projectId ?? null))),
    runDailyReportNow: managementProcedure
      .input(z.object({ projectId: z.number().int().positive().nullable().optional() }).optional())
      .mutation(({ input }) => safe(() => runDailyExecutiveReport({ force: true, projectId: input?.projectId ?? null }))),
    updateThreshold: adminProcedure
      .input(z.object({ percentage: z.coerce.number().min(0).max(100) }))
      .mutation(({ input }) =>
        safe(() =>
          upsertSetting({
            key: "threshold_percentage",
            value: String(input.percentage),
            description: "نسبة تنبيه انخفاض المخزون من حد الطلب",
          }),
        ),
      ),
  }), approvals: router({ list: protectedProcedure.query(() => safe(async () => { const raw = await getSettingValue("quick_approval_requests", "[]"); try { const parsed = JSON.parse(raw || "[]"); return Array.isArray(parsed) ? parsed : []; } catch { return []; } })), create: protectedProcedure.input(z.object({ title: z.string().trim().min(2).max(160), requestType: z.enum(["purchase", "disbursement", "transfer", "other"]).default("purchase"), priority: z.enum(["normal", "high", "critical"]).default("normal"), itemsSummary: z.string().trim().max(4000).default(""), notes: z.string().trim().max(2000).default(""), projectId: z.number().int().positive().nullable().optional() })).mutation(({ input, ctx }) => safe(async () => { const raw = await getSettingValue("quick_approval_requests", "[]"); let current: any[] = []; try { const parsed = JSON.parse(raw || "[]"); if (Array.isArray(parsed)) current = parsed; } catch { current = []; } const item = { id: "apr-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7), title: input.title, requestType: input.requestType, priority: input.priority, itemsSummary: input.itemsSummary, notes: input.notes, projectId: input.projectId ?? null, status: "pending" as const, requestedByUserId: ctx.user.id, requestedByName: ctx.user.name || ctx.user.email || "\u0645\u0633\u062a\u062e\u062f\u0645", createdAt: new Date().toISOString(), decidedByUserId: null as number | null, decidedByName: null as string | null, decidedAt: null as string | null, decisionNote: "" }; const next = [item, ...current]; await upsertSetting({ key: "quick_approval_requests", value: JSON.stringify(next), allowEmpty: true, description: "Quick approval requests (JSON array)" }); return item; })), decide: protectedProcedure.input(z.object({ id: z.string().min(1), decision: z.enum(["approved", "rejected"]), decisionNote: z.string().trim().max(1000).default("") })).mutation(({ input, ctx }) => safe(async () => { if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "\u0627\u0644\u0627\u0639\u062a\u0645\u0627\u062f \u0623\u0648 \u0627\u0644\u0631\u0641\u0636 \u0645\u062a\u0627\u062d \u0644\u0644\u0645\u062f\u064a\u0631 \u0641\u0642\u0637" }); const raw = await getSettingValue("quick_approval_requests", "[]"); let current: any[] = []; try { const parsed = JSON.parse(raw || "[]"); if (Array.isArray(parsed)) current = parsed; } catch { current = []; } const idx = current.findIndex((r) => r && r.id === input.id); if (idx === -1) throw new TRPCError({ code: "NOT_FOUND", message: "\u0627\u0644\u0637\u0644\u0628 \u063a\u064a\u0631 \u0645\u0648\u062c\u0648\u062f" }); const updated = { ...current[idx], status: input.decision, decidedByUserId: ctx.user.id, decidedByName: ctx.user.name || ctx.user.email || "\u0627\u0644\u0645\u062f\u064a\u0631", decidedAt: new Date().toISOString(), decisionNote: input.decisionNote }; const next = [...current]; next[idx] = updated; await upsertSetting({ key: "quick_approval_requests", value: JSON.stringify(next), allowEmpty: true, description: "Quick approval requests (JSON array)" }); return updated; })), delete: protectedProcedure.input(z.object({ id: z.string().min(1) })).mutation(({ input, ctx }) => safe(async () => { const raw = await getSettingValue("quick_approval_requests", "[]"); let current: any[] = []; try { const parsed = JSON.parse(raw || "[]"); if (Array.isArray(parsed)) current = parsed; } catch { current = []; } const target = current.find((r) => r && r.id === input.id); if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "\u0627\u0644\u0637\u0644\u0628 \u063a\u064a\u0631 \u0645\u0648\u062c\u0648\u062f" }); if (ctx.user.role !== "admin" && target.requestedByUserId !== ctx.user.id) throw new TRPCError({ code: "FORBIDDEN", message: "\u063a\u064a\u0631 \u0645\u0633\u0645\u0648\u062d \u0628\u062d\u0630\u0641 \u0647\u0630\u0627 \u0627\u0644\u0637\u0644\u0628" }); const next = current.filter((r) => !(r && r.id === input.id)); await upsertSetting({ key: "quick_approval_requests", value: JSON.stringify(next), allowEmpty: true, description: "Quick approval requests (JSON array)" }); return { deleted: true, id: input.id }; })), }),
  custody: router({ list: protectedProcedure.input(z.object({ projectId: z.number().int().positive().nullable().optional() }).optional()).query(({ input }) => safe(async () => { const raw = await getSettingValue(`equipment_custody_v1:${input?.projectId ?? "global"}`, "[]"); try { const parsed = JSON.parse(raw || "[]"); return Array.isArray(parsed) ? parsed : []; } catch { return []; } })), save: protectedProcedure.input(z.object({ projectId: z.number().int().positive().nullable().optional(), records: z.array(z.any()) })).mutation(({ input }) => safe(async () => { await upsertSetting({ key: `equipment_custody_v1:${input.projectId ?? "global"}`, value: JSON.stringify(input.records), allowEmpty: true, description: "Equipment custody records (JSON array)" }); return { count: input.records.length }; })), }), auditSnapshots: router({ list: protectedProcedure.input(z.object({ projectId: z.number().int().positive().nullable().optional() }).optional()).query(({ input }) => safe(async () => { const raw = await getSettingValue(`monthly_audit_snapshots_v1:${input?.projectId ?? "global"}`, "[]"); try { const parsed = JSON.parse(raw || "[]"); return Array.isArray(parsed) ? parsed : []; } catch { return []; } })), save: protectedProcedure.input(z.object({ projectId: z.number().int().positive().nullable().optional(), snapshots: z.array(z.any()) })).mutation(({ input }) => safe(async () => { await upsertSetting({ key: `monthly_audit_snapshots_v1:${input.projectId ?? "global"}`, value: JSON.stringify(input.snapshots), allowEmpty: true, description: "Monthly audit snapshots (JSON array)" }); return { count: input.snapshots.length }; })), }), reconciliation: router({ categorySummary: protectedProcedure.input(z.object({ projectId: z.number().int().positive().nullable().optional() }).optional()).query(({ ctx, input }) => safe(async () => { if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "هذه الأداة متاحة للمدير فقط" }); const db = await getDb(); if (!db) return []; const rows = await db.select({ category: items.category }).from(items).where(input?.projectId != null ? eq(items.projectId, input.projectId) : undefined); const counts = new Map<string, number>(); for (const row of rows) { const cat = String(row.category ?? "").trim(); if (!cat) continue; counts.set(cat, (counts.get(cat) ?? 0) + 1); } return Array.from(counts.entries()).map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count || a.category.localeCompare(b.category, "ar")); })), mergeCategories: protectedProcedure.input(z.object({ projectId: z.number().int().positive().nullable().optional(), sourceCategories: z.array(z.string().trim().min(1)).min(1), targetCategory: z.string().trim().min(1).max(128), })).mutation(({ ctx, input }) => safe(async () => { if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "هذه الأداة متاحة للمدير فقط" }); const db = await getDb(); if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "تعذر الاتصال بقاعدة البيانات" }); const sourceSet = new Set(input.sourceCategories.map(c => c.trim()).filter(Boolean)); const target = input.targetCategory.trim(); const rows = await db.select({ id: items.id, category: items.category }).from(items).where(input.projectId != null ? eq(items.projectId, input.projectId) : undefined); const idsToUpdate = rows.filter(row => sourceSet.has(String(row.category ?? "").trim()) && String(row.category ?? "").trim() !== target).map(row => row.id); if (!idsToUpdate.length) return { updatedCount: 0 }; await db.transaction(async (tx) => { for (const id of idsToUpdate) { await tx.update(items).set({ category: target }).where(eq(items.id, id)); } }); return { updatedCount: idsToUpdate.length }; })), report: protectedProcedure.input(z.object({ projectId: z.number().int().positive().nullable().optional() }).optional()).query(({ input, ctx }) => { if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "Admin only" }); return safe(async () => { const db = await getDb(); if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" }); const allItems = input?.projectId != null ? await db.select().from(items).where(eq(items.projectId, input.projectId)) : await db.select().from(items); const allBalances = await db.select().from(itemWarehouseBalances); const allWarehouses = input?.projectId != null ? await db.select().from(warehouses).where(eq(warehouses.projectId, input.projectId)) : await db.select().from(warehouses); const whMap = new Map(allWarehouses.map((w) => [w.id, w])); const byItem = new Map<number, typeof allBalances>(); for (const row of allBalances) { const list = byItem.get(row.itemId) ?? []; list.push(row); byItem.set(row.itemId, list); } const mismatches: Array<{ id: number; code: string; name: string; unit: string | null; itemsStock: number; balancesStock: number; diff: number }> = []; const multiWarehouse: Array<{ id: number; code: string; name: string; unit: string | null; warehouses: Array<{ warehouseId: number; warehouseName: string; stock: number }> }> = []; for (const item of allItems) { const rows = byItem.get(item.id) ?? []; const itemsStock = Number(item.currentStock ?? 0); const balancesStock = rows.reduce((sum, r) => sum + Number(r.currentStock ?? 0), 0); const diff = itemsStock - balancesStock; if (Math.abs(diff) > 0.001) { mismatches.push({ id: item.id, code: item.code, name: item.name, unit: item.unit ?? null, itemsStock, balancesStock, diff }); } const positiveRows = rows.filter((r) => Number(r.currentStock ?? 0) > 0); if (positiveRows.length > 1) { multiWarehouse.push({ id: item.id, code: item.code, name: item.name, unit: item.unit ?? null, warehouses: positiveRows.map((r) => ({ warehouseId: r.warehouseId, warehouseName: whMap.get(r.warehouseId)?.name ?? `#${r.warehouseId}`, stock: Number(r.currentStock ?? 0) })) }); } } const zeroRowsCount = allBalances.filter((r) => Number(r.currentStock ?? 0) === 0).length; return { mismatches, multiWarehouse, zeroRowsCount }; }); }), syncMismatches: protectedProcedure.input(z.object({ projectId: z.number().int().positive().nullable().optional(), itemIds: z.array(z.number().int().positive()).optional() }).optional()).mutation(({ input, ctx }) => { if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "Admin only" }); return safe(async () => { const db = await getDb(); if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" }); const allItems = input?.projectId != null ? await db.select().from(items).where(eq(items.projectId, input.projectId)) : await db.select().from(items); const allBalances = await db.select().from(itemWarehouseBalances); const sums = new Map<number, number>(); for (const row of allBalances) { sums.set(row.itemId, (sums.get(row.itemId) ?? 0) + Number(row.currentStock ?? 0)); } const filterIds = input?.itemIds ? new Set(input.itemIds) : null; let updatedCount = 0; for (const item of allItems) { if (!sums.has(item.id)) continue; if (filterIds && !filterIds.has(item.id)) continue; const target = sums.get(item.id) ?? 0; if (Math.abs(Number(item.currentStock ?? 0) - target) > 0.001) { await db.update(items).set({ currentStock: target.toFixed(3) }).where(eq(items.id, item.id)); updatedCount++; } } invalidateForecastCache(); return { updatedCount }; }); }), cleanZeroRows: protectedProcedure.mutation(({ ctx }) => { if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "Admin only" }); return safe(async () => { const db = await getDb(); if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" }); const allBalances = await db.select().from(itemWarehouseBalances); let deletedCount = 0; for (const row of allBalances) { if (Number(row.currentStock ?? 0) === 0) { await db.delete(itemWarehouseBalances).where(eq(itemWarehouseBalances.id, row.id)); deletedCount++; } } return { deletedCount }; }); }), initialStockPreview: protectedProcedure.input(z.object({ projectId: z.number().int().positive().nullable().optional() }).optional()).query(({ input, ctx }) => { if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "Admin only" }); return safe(async () => { const db = await getDb(); if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" }); const allItems = input?.projectId != null ? await db.select().from(items).where(eq(items.projectId, input.projectId)) : await db.select().from(items); const allWarehouses = input?.projectId != null ? await db.select().from(warehouses).where(eq(warehouses.projectId, input.projectId)) : await db.select().from(warehouses); const whMap = new Map(allWarehouses.map((w) => [w.id, w.name])); return allItems.filter((item) => Number(item.initialStock ?? 0) > 0).sort((a, b) => (a.name || "").localeCompare(b.name || "", "ar")).map((item) => ({ id: item.id, code: item.code, name: item.name, unit: item.unit ?? null, warehouseId: item.warehouseId ?? null, warehouseName: item.warehouseId != null ? (whMap.get(item.warehouseId) ?? `#${item.warehouseId}`) : null, initialStock: Number(item.initialStock ?? 0), currentStock: Number(item.currentStock ?? 0), unitPrice: Number(item.unitPrice ?? 0) })); }); }), convertInitialStockToPermits: protectedProcedure.input(z.object({ projectId: z.number().int().positive().nullable().optional(), itemIds: z.array(z.number().int().positive()).optional(), targetType: z.enum(["return_transfer", "used_asset_addition"]).default("return_transfer"), permitNumber: z.string().trim().min(1).max(64), permitMode: z.enum(["single", "sequential"]).default("single"), date: z.string().trim().min(8).max(32), sourceLocation: z.string().trim().max(200).optional(), itemCondition: z.enum(["good", "needs_repair", "damaged"]).optional(), notes: z.string().trim().max(500).optional() })).mutation(({ input, ctx }) => { if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "Admin only" }); return safe(async () => { const db = await getDb(); if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" }); const formatPermitNumber = (base: string, mode: "single" | "sequential", index: number) => { if (mode === "single") return base; const m = base.match(/^(.*?)(\d+)([^\d]*)$/); if (!m) return `${base}-${index + 1}`; return `${m[1]}${String(Number(m[2]) + index).padStart(m[2].length, "0")}${m[3]}`; }; const result = await db.transaction(async (tx) => { const allItems = input.projectId != null ? await tx.select().from(items).where(eq(items.projectId, input.projectId)) : await tx.select().from(items); const allWarehouses = input.projectId != null ? await tx.select().from(warehouses).where(eq(warehouses.projectId, input.projectId)) : await tx.select().from(warehouses); const whMap = new Map(allWarehouses.map((w) => [w.id, w.name])); const filterIds = input.itemIds && input.itemIds.length > 0 ? new Set(input.itemIds) : null; const targets = allItems.filter((item) => Number(item.initialStock ?? 0) > 0 && (!filterIds || filterIds.has(item.id))).sort((a, b) => (a.name || "").localeCompare(b.name || "", "ar")); let convertedCount = 0; let totalQty = 0; for (let i = 0; i < targets.length; i++) { const item = targets[i]; const qty = Number(item.initialStock ?? 0); const unitPrice = Number(item.unitPrice ?? 0); const totalValue = qty * unitPrice; const eznNum = formatPermitNumber(input.permitNumber, input.permitMode, i); const whName = item.warehouseId != null ? (whMap.get(item.warehouseId) ?? `#${item.warehouseId}`) : ""; if (input.targetType === "used_asset_addition") { await tx.insert(additions).values({ date: input.date, eznNum, itemCode: item.code, itemName: item.name, quantity: qty.toFixed(3), warehouseId: item.warehouseId ?? null, store: whName, unitPrice: unitPrice.toFixed(2), totalValue: totalValue.toFixed(2), projectId: item.projectId ?? null, intakeType: "used_asset", sourceLocation: input.sourceLocation?.trim() || "عهدة قديمة", itemCondition: input.itemCondition ?? "good", notes: input.notes?.trim() || "استلام موجودات مستعملة — تحويل من رصيد أول المدة", category: item.category ?? null }); } else { await tx.insert(transfers).values({ date: input.date, eznNum, itemCode: item.code, quantity: qty.toFixed(3), transferType: "مرتجع", toWarehouseId: item.warehouseId ?? null, toStore: whName, fromStore: input.sourceLocation?.trim() || "مرتجع مستعمل / عهدة قديمة", unitPrice: unitPrice.toFixed(2), totalValue: totalValue.toFixed(2), projectId: item.projectId ?? null, notes: input.notes?.trim() || "مرتجع مستعمل — تحويل من رصيد أول المدة" }); } await tx.update(items).set({ initialStock: "0.000", incomingStock: (Number(item.incomingStock ?? 0) + qty).toFixed(3) }).where(eq(items.id, item.id)); convertedCount++; totalQty += qty; } return { convertedCount, totalQty }; }); invalidateForecastCache(); return result; }); }), }), });

export type AppRouter = typeof appRouter;
