import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  like,
  lt,
  lte, ne, notInArray,
  not,
  or,
  sql,
  sum,
} from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import dns from "node:dns/promises";
import AdmZip from "adm-zip";
import {
  additions,
  disbursements,
  InsertAddition,
  InsertDisbursement,
  InsertItem,
  InsertSetting,
  InsertTransfer,
  InsertUser,
  suppliers,
  customers,
  customerProjects,
  supplierProjects,
  warehouses,
  buildings,
  itemWarehouseBalances,
  items,
  settings,  userPreferences,
  drafts,
  partialDeliveryOrders,
  userPermissions,
  transfers,
  auditLogs,
  loginAuditLogs,
  securityNotifications,
  notifications,
  chatConversations,
  chatMembers,
  chatMessages,
  chatMessageReceipts,
  revokedSessions,
  backupRecords,
  backupVerificationConfigs,
  backupVerificationRuns,
  projects,
  reportSchedulerRuns,
  User,
  userAbsences,
  users,
} from "../drizzle/schema";
import { ENV } from "./_core/env";
import { storageGetSignedUrl, storagePut } from "./storage";
import { sendConfiguredEmail } from "./email";
import { resolveItemListMovementTotals } from "./itemListMovementTotals";
import {
  DEFAULT_QUICK_ACTIONS,
  normalizeQuickActions,
  normalizeReportColumnOrder,
  parseQuickActions,
  type ReportColumnOrder,
} from "@shared/userPreferences";
import {
  ItemSpecError,
  normalizeItemSpec,
  type ItemSpecInput,
  type ItemType,
} from "@shared/itemSpec";

export { InventoryError } from "./db/errors";
export {
  getDb,
  checkDatabaseReadiness,
  closeDatabasePool,
  requireDb,
  getPool,
} from "./db/connection";
export {
  toScaled,
  fromScaled,
  toMoneyScaled,
  fromMoneyScaled,
  toPositiveInteger,
  calculateTotalValue,
  calculateStockDelta,
} from "./db/scale";
import { InventoryError } from "./db/errors";
import { assertProjectCode, canAccessProject, chooseFallbackProject, parseAllowedProjectIds } from "./projectAccess";
import { buildBuildingCostComparison } from "./buildingCostComparison";
import { applyCustomerAccountTransferNetting } from "./customerAccountTransferNetting";
import { calculateConsumptionBaseline, isConsumptionAnomaly } from "./consumptionAnalytics";
import { getDb, getPool, requireDb } from "./db/connection";
import {
  toScaled,
  fromScaled,
  toMoneyScaled,
  fromMoneyScaled,
  toPositiveInteger,
  calculateTotalValue,
  calculateStockDelta,
} from "./db/scale";

/** Store all inventory decimal values as scaled integers during calculations. */
function resultInsertId(result: unknown): number {
  const header = Array.isArray(result) ? result[0] : result;
  const insertId = Number((header as { insertId?: number })?.insertId ?? 0);
  if (!insertId) {
    throw new InventoryError("CONFLICT", "تعذر الحصول على رقم السجل الجديد");
  }
  return insertId;
}

async function getItemForUpdate(tx: any, code: string, projectId?: number | null) {
  // الكود مسموح بتكراره بين المشاريع، لذا يجب حصر البحث داخل مشروع الحركة.
  const rows = await tx
    .select()
    .from(items)
    .where(
      and(
        eq(items.code, code),
        projectId != null ? eq(items.projectId, projectId) : undefined
      )
    )
    .limit(1)
    .for("update");
  const item = rows[0];
  if (!item) {
    throw new InventoryError("NOT_FOUND", `الصنف ذو الكود ${code} غير موجود`);
  }
  return item;
}

async function getItemForCancellation(
  tx: any,
  code: string,
  projectId?: number | null,
  itemName?: string | null
) {
  try {
    return await getItemForUpdate(tx, code, projectId);
  } catch (error) {
    if (!(error instanceof InventoryError) || error.kind !== "NOT_FOUND") throw error;
    // توافق رجعي للأذونات القديمة: لا نستخدم صنفًا من مشروع آخر إلا إذا كان
    // الكود فريدًا تمامًا، حتى لا يتأثر رصيد مشروع غير مقصود.
    const fallbackRows = await tx
      .select()
      .from(items)
      .where(eq(items.code, code))
      .limit(2)
      .for("update");
    if (fallbackRows.length === 1 && (!itemName?.trim() || fallbackRows[0].name?.trim() === itemName.trim())) {
      return fallbackRows[0];
    }

    // إذا تغيّر كود الصنف بعد تسجيل الإذن، نستخدم اسم الإذن القديم فقط إذا
    // كان الاسم فريدًا داخل المشروع (أو فريدًا على مستوى النظام).
    const name = itemName?.trim();
    if (name) {
      const projectNameRows = await tx
        .select()
        .from(items)
        .where(and(eq(items.name, name), projectId != null ? eq(items.projectId, projectId) : undefined))
        .limit(2)
        .for("update");
      if (projectNameRows.length === 1) return projectNameRows[0];

      const globalNameRows = await tx
        .select()
        .from(items)
        .where(eq(items.name, name))
        .limit(2)
        .for("update");
      if (globalNameRows.length === 1) return globalNameRows[0];
    }
    throw error;
  }
}

async function getItemByIdForUpdate(tx: any, id: number) {
  const rows = await tx
    .select()
    .from(items)
    .where(eq(items.id, id))
    .limit(1)
    .for("update");
  const item = rows[0];
  if (!item) {
    throw new InventoryError("NOT_FOUND", "الصنف غير موجود");
  }
  return item;
}

/**
 * توافق رجعي للأذونات القديمة أثناء التعديل: إذا تغيّر كود الصنف أو
 * انتقل لمشروع آخر بعد تسجيل الإذن، نسترجع الصنف الصحيح بالاسم الفريد
 * داخل المشروع (أو على مستوى النظام) بدل رفض التعديل كله. لا يُستخدم
 * صنف غامض؛ لو الاسم غير فريد يبقى الخطأ الأصلي كما هو.
 */
async function getItemForMovementUpdate(
  tx: any,
  code: string,
  projectId?: number | null,
  itemName?: string | null
) {
  try {
    return await getItemForUpdate(tx, code, projectId);
  } catch (error) {
    if (!(error instanceof InventoryError) || error.kind !== "NOT_FOUND") throw error;
    const name = itemName?.trim();
    if (name) {
      const projectNameRows = await tx
        .select()
        .from(items)
        .where(and(eq(items.name, name), projectId != null ? eq(items.projectId, projectId) : undefined))
        .limit(2)
        .for("update");
      if (projectNameRows.length === 1) return projectNameRows[0];
      const globalNameRows = await tx
        .select()
        .from(items)
        .where(eq(items.name, name))
        .limit(2)
        .for("update");
      if (globalNameRows.length === 1) return globalNameRows[0];
    }
    throw error;
  }
}

/**
 * حلّ مخزن حركة قديمة دون رفض التعديل: لو كان المخزن القديم بلا
 * warehouseId واسمه النصي لم يعد موجودًا في دليل المخازن (اتحذف أو
 * اتغير اسمه أو اتنقل لمشروع آخر)، نرجع null بدل خطأ «غير موجود»
 * ونسيب الحفظ يكمل مع الحفاظ على القيمة الأصلية عند عدم تغيير المخزن.
 * لو المستخدم اختار مخزنًا جديدًا صراحة فالحل الصارم يبقى مطلوبًا.
 */
async function resolveWarehouseForUpdate(
  tx: any,
  warehouseId?: number | null,
  warehouseName?: string | null,
  projectId?: number | null,
  options: { strict?: boolean } = {}
) {
  try {
    return await resolveWarehouseId(tx, warehouseId, warehouseName, projectId);
  } catch (error) {
    if (options.strict) throw error;
    if (error instanceof InventoryError && error.kind === "NOT_FOUND") return null;
    throw error;
  }
}

async function applyStockDelta(
  tx: any,
  item: any,
  deltas: { incoming: number; outgoing: number; current: number },
  options: { allowNegativeCurrent?: boolean } = {}
) {
  const next = calculateStockDelta(item, deltas, options);
  await tx.update(items).set(next).where(eq(items.id, item.id)); return { ...item, ...next };
}

function normalizeItemCode(code: string) {
  const normalized = code.trim();
  if (!normalized) throw new InventoryError("BAD_REQUEST", "كود الصنف مطلوب");
  return normalized;
}

export function normalizeItemName(name: string) {
  const normalized = name.trim();
  if (!normalized) throw new InventoryError("BAD_REQUEST", "اسم الصنف مطلوب");
  return normalized;
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) {
    throw new Error("User openId is required for upsert");
  }

  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot upsert user: database not available");
    return;
  }

  try {
    const values: InsertUser = { openId: user.openId };
    const updateSet: Record<string, unknown> = {};
    const textFields = ["name", "email", "loginMethod"] as const;
    type TextField = (typeof textFields)[number];

    const assignNullable = (field: TextField) => {
      const value = user[field];
      if (value === undefined) return;
      const normalized = value ?? null;
      values[field] = normalized;
      updateSet[field] = normalized;
    };

    textFields.forEach(assignNullable);

    if (user.lastSignedIn !== undefined) {
      values.lastSignedIn = user.lastSignedIn;
      updateSet.lastSignedIn = user.lastSignedIn;
    }
    if (user.role !== undefined) {
      values.role = user.role;
      updateSet.role = user.role;
    } else if (user.openId === ENV.ownerOpenId) {
      values.role = "admin";
      updateSet.role = "admin";
    }

    if (!values.lastSignedIn) values.lastSignedIn = new Date();
    if (Object.keys(updateSet).length === 0)
      updateSet.lastSignedIn = new Date();

    await db
      .insert(users)
      .values(values)
      .onDuplicateKeyUpdate({ set: updateSet });
  } catch (error) {
    console.error("[Database] Failed to upsert user:", error);
    throw error;
  }
}

export async function getUserByOpenId(
  openId: string
): Promise<User | undefined> {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get user: database not available");
    return undefined;
  }

  const result = await db
    .select()
    .from(users)
    .where(eq(users.openId, openId))
    .limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export function buildGoogleOpenId(googleId: string) {
  const normalized = googleId.trim();
  if (!normalized)
    throw new InventoryError("BAD_REQUEST", "معرّف Google غير صالح");
  return `google:${normalized}`;
}

export function resolveGoogleUserRole(
  email: string | null,
  existingRole?: User["role"],
  configuredAdminEmail = ENV.ownerEmail
): User["role"] {
  const normalizedEmail = email?.trim().toLowerCase();
  const normalizedAdminEmail = configuredAdminEmail.trim().toLowerCase();
  if (
    normalizedEmail &&
    normalizedAdminEmail &&
    normalizedEmail === normalizedAdminEmail
  )
    return "admin";
  return existingRole ?? "user";
}

export async function upsertGoogleUser(input: {
  googleId: string;
  name: string;
  email: string | null;
}): Promise<User> {
  const db = await requireDb();
  const openId = buildGoogleOpenId(input.googleId);
  const email = input.email?.trim().toLowerCase() || null;
  const existingByOpenId = (
    await db.select().from(users).where(eq(users.openId, openId)).limit(1)
  )[0];
  if (existingByOpenId) {
    await db
      .update(users)
      .set({
        name: input.name || existingByOpenId.name,
        email: email ?? existingByOpenId.email,
        loginMethod: "google",
        role: resolveGoogleUserRole(
          email ?? existingByOpenId.email,
          existingByOpenId.role
        ),
        lastSignedIn: new Date(),
      })
      .where(eq(users.id, existingByOpenId.id));
    return (
      await db
        .select()
        .from(users)
        .where(eq(users.id, existingByOpenId.id))
        .limit(1)
    )[0]!;
  }

  const existingByEmail = email
    ? (await db.select().from(users).where(eq(users.email, email)).limit(1))[0]
    : undefined;
  if (existingByEmail) {
    await db
      .update(users)
      .set({
        openId,
        name: input.name || existingByEmail.name,
        email,
        loginMethod: "google",
        role: resolveGoogleUserRole(email, existingByEmail.role),
        lastSignedIn: new Date(),
      })
      .where(eq(users.id, existingByEmail.id));
    return (
      await db
        .select()
        .from(users)
        .where(eq(users.id, existingByEmail.id))
        .limit(1)
    )[0]!;
  }

  const role = resolveGoogleUserRole(email);
  const result = await db.insert(users).values({
    openId,
    name: input.name || "مستخدم Google",
    email,
    loginMethod: "google",
    role,
    lastSignedIn: new Date(),
  });
  const id = resultInsertId(result);
  return (await db.select().from(users).where(eq(users.id, id)).limit(1))[0]!;
}

export async function listWarehouses(projectId?: number | null) {
  const db = await requireDb();
  const rows = await db
    .select()
    .from(warehouses)
    .where(projectId == null ? undefined : eq(warehouses.projectId, projectId))
    .orderBy(warehouses.slot);
  return rows;
}

export async function listBuildings(projectId?: number | null) {
  const db = await requireDb();
  return db
    .select()
    .from(buildings)
    .where(
      and(
        eq(buildings.status, "active"),
        projectId == null ? undefined : eq(buildings.projectId, projectId)
      )
    )
    .orderBy(asc(buildings.id));
}
export async function createBuilding(input: { name: string; code: string; type?: "owned_building" | "subcontractor"; budget?: number; projectId?: number | null }) {
  const db = await requireDb();
  const name = input.name.trim();
  const code = input.code.trim();
  if (!name) throw new InventoryError("BAD_REQUEST", "اسم المبنى مطلوب");
  if (!code) throw new InventoryError("BAD_REQUEST", "كود المبنى مطلوب");
  try {
    const projectId = await resolveWriteProjectId(db, input.projectId);
    const result = await db.insert(buildings).values({ name, code, type: input.type ?? "owned_building", budget: String(Math.max(0, Number(input.budget ?? 0))), projectId });
    const id = resultInsertId(result);
    return (await db.select().from(buildings).where(eq(buildings.id, id)).limit(1))[0];
  } catch (error: any) {
    if (error?.code === "ER_DUP_ENTRY") throw new InventoryError("CONFLICT", "اسم أو كود المبنى مستخدم بالفعل");
    throw error;
  }
}

export async function updateBuilding(input: { id: number; name?: string; code?: string; type?: "owned_building" | "subcontractor"; budget?: number }) {
  const db = await requireDb();
  const updates: Record<string, unknown> = {};
  if (input.name !== undefined) { const name = input.name.trim(); if (!name) throw new InventoryError("BAD_REQUEST", "اسم المبنى مطلوب"); updates.name = name; }
  if (input.code !== undefined) { const code = input.code.trim(); if (!code) throw new InventoryError("BAD_REQUEST", "كود المبنى مطلوب"); updates.code = code; }
  if (input.type !== undefined) updates.type = input.type;
  if (input.budget !== undefined) updates.budget = String(Math.max(0, Number(input.budget)));
  try {
    await db.update(buildings).set(updates as any).where(eq(buildings.id, input.id));
  } catch (error: any) {
    if (error?.code === "ER_DUP_ENTRY") throw new InventoryError("CONFLICT", "اسم أو كود المبنى مستخدم بالفعل");
    throw error;
  }
  const row = (await db.select().from(buildings).where(eq(buildings.id, input.id)).limit(1))[0];
  if (!row) throw new InventoryError("NOT_FOUND", "المبنى غير موجود");
  return row;
}
export async function deleteBuilding(input: { id: number; projectId?: number | null }) {
  const db = await requireDb();
  const row = (await db.select().from(buildings).where(and(eq(buildings.id, input.id), input.projectId != null ? eq(buildings.projectId, input.projectId) : undefined)).limit(1))[0];
  if (!row) throw new InventoryError("NOT_FOUND", "المبنى غير موجود");
  const refs = await db.select({ id: disbursements.id }).from(disbursements).where(eq(disbursements.buildingId, input.id)).limit(1);
  if (refs[0]) throw new InventoryError("CONFLICT", "لا يمكن حذف المبنى لأنه مرتبط بأذونات صرف أو معاملات سابقة");
  await db.update(buildings).set({ status: "archived" }).where(eq(buildings.id, input.id));
  return row;
}

export async function getBuildingCostComparison(input: { fromDate?: string; toDate?: string }, allowedWarehouseIds: number[] = [], projectId?: number | null) {
  const db = await requireDb();
  const [buildingRows, movementRows] = await Promise.all([
    db.select().from(buildings).where(and(eq(buildings.status, "active"), projectId != null ? eq(buildings.projectId, projectId) : undefined)).orderBy(asc(buildings.id)),
    db.select({ buildingId: disbursements.buildingId, quantity: disbursements.quantity, totalValue: disbursements.totalValue, date: disbursements.date, itemCode: disbursements.itemCode, itemName: disbursements.itemName, category: items.category, unit: items.unit, warehouseId: disbursements.warehouseId }).from(disbursements).leftJoin(items, and(eq(disbursements.itemCode, items.code), projectId != null ? eq(items.projectId, projectId) : undefined)).where(projectId != null ? eq(disbursements.projectId, projectId) : undefined),
  ]);
  const visibleMovements = allowedWarehouseIds.length
    ? movementRows.filter(row => row.warehouseId == null || allowedWarehouseIds.includes(row.warehouseId))
    : movementRows;
  return buildBuildingCostComparison(buildingRows, visibleMovements, input);
}
export async function listWarehousesForAccess(
  allowedWarehouseIds: number[] | null,
  projectId?: number | null
) {
  const rows = await listWarehouses(projectId);
  return allowedWarehouseIds?.length
    ? rows.filter(row => allowedWarehouseIds.includes(row.id))
    : rows;
}

type WarehouseUsageCandidate = { id: number; slot: number; name: string };
type WarehouseUsageRow = { warehouseId: number | null; usageCount: unknown };

export function rankWarehousesByUsage<T extends WarehouseUsageCandidate>(
  warehouseRows: T[],
  usageRows: WarehouseUsageRow[]
) {
  const usageByWarehouse = new Map<number, number>();
  for (const row of usageRows) {
    if (row.warehouseId === null) continue;
    usageByWarehouse.set(
      row.warehouseId,
      (usageByWarehouse.get(row.warehouseId) ?? 0) + Number(row.usageCount ?? 0)
    );
  }
  return warehouseRows
    .map(warehouse => ({
      ...warehouse,
      usageCount: usageByWarehouse.get(warehouse.id) ?? 0,
    }))
    .sort(
      (left, right) =>
        right.usageCount - left.usageCount || left.slot - right.slot
    );
}

export async function listWarehousesByUsage(projectId?: number | null) {
  const db = await requireDb();
  const [
    warehouseRows,
    additionsUsage,
    disbursementsUsage,
    transferSourcesUsage,
    transferDestinationsUsage,
  ] = await Promise.all([
    db
      .select()
      .from(warehouses)
      .where(projectId == null ? undefined : eq(warehouses.projectId, projectId))
      .orderBy(warehouses.slot),
    db
      .select({ warehouseId: additions.warehouseId, usageCount: count() })
      .from(additions)
      .where(
        and(
          not(isNull(additions.warehouseId)),
          projectId == null ? undefined : eq(additions.projectId, projectId)
        )
      )
      .groupBy(additions.warehouseId),
    db
      .select({ warehouseId: disbursements.warehouseId, usageCount: count() })
      .from(disbursements)
      .where(
        and(
          not(isNull(disbursements.warehouseId)),
          projectId == null ? undefined : eq(disbursements.projectId, projectId)
        )
      )
      .groupBy(disbursements.warehouseId),
    db
      .select({ warehouseId: transfers.fromWarehouseId, usageCount: count() })
      .from(transfers)
      .where(
        and(
          not(isNull(transfers.fromWarehouseId)),
          projectId == null ? undefined : eq(transfers.projectId, projectId)
        )
      )
      .groupBy(transfers.fromWarehouseId),
    db
      .select({ warehouseId: transfers.toWarehouseId, usageCount: count() })
      .from(transfers)
      .where(
        and(
          not(isNull(transfers.toWarehouseId)),
          projectId == null ? undefined : eq(transfers.projectId, projectId)
        )
      )
      .groupBy(transfers.toWarehouseId),
  ]);
  return rankWarehousesByUsage(warehouseRows, [
    ...additionsUsage,
    ...disbursementsUsage,
    ...transferSourcesUsage,
    ...transferDestinationsUsage,
  ]);
}
export async function listWarehousesByUsageForAccess(
  allowedWarehouseIds: number[] | null,
  projectId?: number | null
) {
  const rows = await listWarehousesByUsage(projectId);
  return allowedWarehouseIds?.length
    ? rows.filter(row => allowedWarehouseIds.includes(row.id))
    : rows;
}

export async function listWarehouseBalanceSummaries(projectId?: number | null) {
  const db = await requireDb();
  const [warehouseRows, balanceRows, incomingRows] = await Promise.all([
    db
      .select({
        id: warehouses.id,
        slot: warehouses.slot,
        name: warehouses.name,
      })
      .from(warehouses)
      .where(projectId != null ? eq(warehouses.projectId, projectId) : undefined)
      .orderBy(warehouses.slot),
    db
      .select({
        warehouseId: itemWarehouseBalances.warehouseId,
        itemCount: count(itemWarehouseBalances.itemId),
        balance: sum(itemWarehouseBalances.currentStock),
      })
      .from(itemWarehouseBalances)
      .leftJoin(items, eq(items.id, itemWarehouseBalances.itemId))
      .where(projectId != null ? eq(items.projectId, projectId) : undefined)
      .groupBy(itemWarehouseBalances.warehouseId),
    db
      .select({
        warehouseId: additions.warehouseId,
        incoming: sum(additions.quantity),
      })
      .from(additions)
      .where(and(not(isNull(additions.warehouseId)), projectId != null ? eq(additions.projectId, projectId) : undefined))
      .groupBy(additions.warehouseId),
  ]);
  const balancesByWarehouse = new Map(
    balanceRows.map(row => [
      row.warehouseId,
      {
        itemCount: Number(row.itemCount ?? 0),
        balance: Number(row.balance ?? 0),
      },
    ])
  );
  const incomingByWarehouse = new Map(
    incomingRows.map(row => [row.warehouseId, Number(row.incoming ?? 0)])
  );
  return warehouseRows.map(warehouse => ({
    ...warehouse,
    ...(balancesByWarehouse.get(warehouse.id) ?? { itemCount: 0, balance: 0 }),
    incoming: incomingByWarehouse.get(warehouse.id) ?? 0,
  }));
}

export async function deleteEmptyWarehouse(input: { id: number; projectId?: number | null }) {
  const db = await requireDb();
  return db.transaction(async (tx: any) => {
    const warehouseRows = await tx
      .select()
      .from(warehouses)
      .where(eq(warehouses.id, input.id))
      .limit(1)
      .for("update");
    const warehouse = warehouseRows[0];
    if (!warehouse) throw new InventoryError("NOT_FOUND", "المخزن غير موجود");
    if (input.projectId != null && warehouse.projectId != null && warehouse.projectId !== input.projectId) {
      throw new InventoryError("BAD_REQUEST", "لا يمكن حذف مخزن تابع لمشروع آخر");
    }

    const [itemRows, balanceRows, additionRows, disbursementRows, transferFromRows, transferToRows, permissionRows, auditRows] = await Promise.all([
      tx.select({ count: count() }).from(items).where(eq(items.warehouseId, input.id)),
      tx.select({ count: count(), balance: sum(itemWarehouseBalances.currentStock) }).from(itemWarehouseBalances).where(eq(itemWarehouseBalances.warehouseId, input.id)),
      tx.select({ count: count() }).from(additions).where(eq(additions.warehouseId, input.id)),
      tx.select({ count: count() }).from(disbursements).where(eq(disbursements.warehouseId, input.id)),
      tx.select({ count: count() }).from(transfers).where(eq(transfers.fromWarehouseId, input.id)),
      tx.select({ count: count() }).from(transfers).where(eq(transfers.toWarehouseId, input.id)),
      tx.select({ allowedWarehouses: userPermissions.allowedWarehouses }).from(userPermissions),
      tx.select({ count: count() }).from(auditLogs).where(and(eq(auditLogs.entity, "warehouse"), eq(auditLogs.entityId, String(input.id)))),
    ]);
    const permissionCount = permissionRows.filter((row: { allowedWarehouses: string | null }) => {
      const raw = String(row.allowedWarehouses ?? "");
      try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) && parsed.some(value => Number(value) === input.id);
      } catch {
        return raw.split(/[^0-9]+/).filter(Boolean).some(value => Number(value) === input.id);
      }
    }).length;
    const references = {
      items: Number(itemRows[0]?.count ?? 0),
      balances: Number(balanceRows[0]?.count ?? 0),
      balance: Number(balanceRows[0]?.balance ?? 0),
      additions: Number(additionRows[0]?.count ?? 0),
      disbursements: Number(disbursementRows[0]?.count ?? 0),
      transfers: Number(transferFromRows[0]?.count ?? 0) + Number(transferToRows[0]?.count ?? 0),
      permissions: permissionCount,
      audit: Number(auditRows[0]?.count ?? 0),
    };
    const hasReferences = Object.entries(references).some(([key, value]) => key === "balance" ? Math.abs(Number(value)) > 0.000001 : Number(value) > 0);
    if (hasReferences) {
      const reasons = [
        references.items ? `${references.items} صنف` : "",
        references.balances || references.balance ? `${references.balances} رصيدًا (${references.balance})` : "",
        references.additions ? `${references.additions} إضافة` : "",
        references.disbursements ? `${references.disbursements} صرف` : "",
        references.transfers ? `${references.transfers} تحويل` : "",
        references.permissions ? `${references.permissions} صلاحية` : "",
        references.audit ? `${references.audit} سجل تدقيق` : "",
      ].filter(Boolean).join("، ");
      throw new InventoryError("CONFLICT", `لا يمكن حذف المخزن «${warehouse.name}» لوجود ارتباطات: ${reasons}`);
    }
    await tx.delete(warehouses).where(eq(warehouses.id, input.id));
    return { deleted: true, warehouse, references };
  });
}

/**
 * يتحقق من أن المخزن ينتمي إلى المشروع النشط.
 * عند عدم وجود مشروع نشط نحافظ على توافق السجلات القديمة غير المرتبطة بمشروع.
 */
export function assertWarehouseBelongsToProject(
  warehouse: { id: number; projectId?: number | null },
  activeProjectId?: number | null,
) {
  if (activeProjectId == null) return warehouse;
  if (warehouse.projectId !== activeProjectId) {
    throw new InventoryError("BAD_REQUEST", "المخزن المحدد لا يتبع المشروع النشط");
  }
  return warehouse;
}

export async function updateWarehouse(input: { id: number; name: string }) {
  const db = await requireDb();
  const name = input.name.trim();
  if (!name) throw new InventoryError("BAD_REQUEST", "اسم المخزن مطلوب");
  try {
    await db
      .update(warehouses)
      .set({ name })
      .where(eq(warehouses.id, input.id));
  } catch (error: any) {
    if (error?.code === "ER_DUP_ENTRY")
      throw new InventoryError("CONFLICT", "اسم المخزن مستخدم بالفعل");
    throw error;
  }
  const rows = await db
    .select()
    .from(warehouses)
    .where(eq(warehouses.id, input.id))
    .limit(1);
  if (!rows[0]) throw new InventoryError("NOT_FOUND", "المخزن غير موجود");
  return rows[0];
}

/**
 * يختار أصغر رقم مخزن موجب غير مستخدم داخل المشروع.
 * يعتمد على مجموعة الأرقام المستخدمة (وليس أعلى رقم فقط) حتى يُعاد استخدام
 * الفجوات الناتجة عن حذف مخازن، مع منع التكرار داخل المشروع نفسه.
 */
export function pickNextWarehouseSlot(usedSlots: Array<number | string | null | undefined>): number {
  const used = new Set<number>();
  for (const value of usedSlots) {
    const slot = Number(value);
    if (Number.isInteger(slot) && slot > 0) used.add(slot);
  }
  let candidate = 1;
  while (used.has(candidate)) candidate += 1;
  return candidate;
}

/**
 * إنشاء مخزن جديد داخل مشروع محدد.
 *
 * - يتحقق من أن الاسم غير فارغ وبحد قاعدة البيانات (128 حرفًا).
 * - يتحقق من وجود المشروع وأن حالته active.
 * - يمنع تكرار اسم المخزن داخل المشروع نفسه.
 * - إذا لم يُمرَّر slot يختار أصغر رقم متاح داخل المشروع.
 * - يعالج تعارضات السباق على القيد الفريد (project_id, slot) بإعادة المحاولة
 *   عند اختيار الرقم تلقائيًا، ويرفض التعارض صراحةً عند تمرير slot يدويًا.
 * - لا يغيّر أي أرصدة أو أصناف أو حركات.
 */
export async function createWarehouse(input: {
  name: string;
  projectId: number;
  slot?: number;
  codePrefix?: number;
}) {
  const db = await requireDb();
  const name = input.name.trim();
  if (!name) throw new InventoryError("BAD_REQUEST", "اسم المخزن مطلوب");
  if (name.length > 128)
    throw new InventoryError("BAD_REQUEST", "اسم المخزن يجب ألا يتجاوز 128 حرفًا");
  if (!Number.isInteger(input.projectId) || input.projectId <= 0)
    throw new InventoryError("BAD_REQUEST", "المشروع غير موجود");

  const project = await getProjectById(input.projectId);
  if (!project) throw new InventoryError("NOT_FOUND", "المشروع غير موجود");
  if (project.status !== "active")
    throw new InventoryError("BAD_REQUEST", "لا يمكن إنشاء مخزن داخل مشروع مؤرشف");

  const explicitSlot = input.slot;
  if (explicitSlot != null && (!Number.isInteger(explicitSlot) || explicitSlot <= 0))
    throw new InventoryError("BAD_REQUEST", "رقم المخزن يجب أن يكون رقمًا صحيحًا موجبًا");

  const assertNameAvailable = async () => {
    const duplicateName = await db
      .select({ id: warehouses.id })
      .from(warehouses)
      .where(and(eq(warehouses.projectId, input.projectId), eq(warehouses.name, name)))
      .limit(1);
    if (duplicateName[0])
      throw new InventoryError("CONFLICT", "اسم المخزن مستخدم داخل هذا المشروع");
  };

  if (explicitSlot != null) {
    const duplicateSlot = await db
      .select({ id: warehouses.id })
      .from(warehouses)
      .where(and(eq(warehouses.projectId, input.projectId), eq(warehouses.slot, explicitSlot)))
      .limit(1);
    if (duplicateSlot[0])
      throw new InventoryError("CONFLICT", "رقم المخزن مستخدم داخل هذا المشروع");
  }

  // عند اختيار الرقم تلقائيًا نعيد المحاولة عند تعارض القيد الفريد الناتج عن طلب متزامن.
  const maxAttempts = explicitSlot != null ? 1 : 5;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    await assertNameAvailable();

    let slot = explicitSlot;
    if (slot == null) {
      const usedRows = await db
        .select({ slot: warehouses.slot })
        .from(warehouses)
        .where(eq(warehouses.projectId, input.projectId));
      slot = pickNextWarehouseSlot(usedRows.map(row => row.slot));
    }

    try {
      const result = await db.insert(warehouses).values({
        name,
        projectId: input.projectId,
        slot,
        codePrefix: input.codePrefix ?? slot,
      });
      const id = resultInsertId(result);
      const row = (
        await db.select().from(warehouses).where(eq(warehouses.id, id)).limit(1)
      )[0];
      if (!row) throw new InventoryError("UNAVAILABLE", "تعذر قراءة المخزن بعد الإنشاء");
      return row;
    } catch (error: any) {
      if (error?.code === "ER_DUP_ENTRY") {
        if (explicitSlot != null)
          throw new InventoryError("CONFLICT", "رقم المخزن مستخدم داخل هذا المشروع");
        // قد يكون الاسم أُضيف بواسطة طلب متزامن، أو أن رقم المخزن المختار سُبق.
        // نعيد المحاولة بعد إعادة قراءة الأرقام المستخدمة.
        continue;
      }
      throw error;
    }
  }

  throw new InventoryError("CONFLICT", "تعذر اختيار رقم مخزن متاح، حاول مرة أخرى");
}

/**
 * Resolves the project a write should be attributed to.
 * Falls back to the MAIN project when the caller did not supply one, so that
 * newly created rows are never left with a NULL project_id (which would make
 * them invisible to every project-scoped read).
 */
async function resolveWriteProjectId(
  tx: any,
  projectId?: number | null
): Promise<number | null> {
  if (projectId != null) return projectId;
  try {
    const rows = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.code, "MAIN"))
      .limit(1);
    return rows[0]?.id ?? null;
  } catch {
    return null;
  }
}

async function resolveWarehouseId(
  tx: any,
  warehouseId?: number | null,
  warehouseName?: string | null,
  projectId?: number | null
) {
  const normalizedName = warehouseName?.trim();
  // عزل المشاريع: أسماء المخازن قد تتكرر بين المشاريع، لذلك عند توفر projectId
  // يجب حصر البحث داخل المشروع نفسه حتى لا تُرحَّل حركة إلى مخزن مشروع آخر.
  const projectCondition =
    projectId != null ? eq(warehouses.projectId, projectId) : undefined;
  const warehouseSelection = {
    id: warehouses.id,
    projectId: warehouses.projectId,
    slot: warehouses.slot,
    name: warehouses.name,
  };
  const rows = warehouseId
    ? await tx
        .select(warehouseSelection)
        .from(warehouses)
        .where(and(eq(warehouses.id, warehouseId), projectCondition))
        .limit(1)
        .for("update")
    : normalizedName
      ? await tx
          .select(warehouseSelection)
          .from(warehouses)
          .where(and(eq(warehouses.name, normalizedName), projectCondition))
          .limit(1)
          .for("update")
      : await tx
          .select(warehouseSelection)
          .from(warehouses)
          .where(and(eq(warehouses.slot, 1), projectCondition))
          .limit(1)
          .for("update");
  const warehouse = rows[0];
  if (!warehouse)
    throw new InventoryError(
      "NOT_FOUND",
      normalizedName
        ? `المخزن «${normalizedName}» غير موجود`
        : "المخزن الرئيسي غير موجود"
    );
  return warehouse;
}

async function applyWarehouseBalanceDelta(
  tx: any,
  itemId: number,
  warehouseId: number,
  delta: number,
  options: { allowNegativeCurrent?: boolean } = {}
) {
  if (!delta) return;
  const rows = await tx
    .select()
    .from(itemWarehouseBalances)
    .where(
      and(
        eq(itemWarehouseBalances.itemId, itemId),
        eq(itemWarehouseBalances.warehouseId, warehouseId)
      )
    )
    .limit(1)
    .for("update");
  const balance = rows[0];
  const next = toScaled(balance?.currentStock ?? 0) + delta;
  if (next < 0 && !options.allowNegativeCurrent)
    throw new InventoryError(
      "BAD_REQUEST",
      "لا يمكن أن يصبح رصيد المخزن سالباً"
    );
  if (balance) {
    await tx
      .update(itemWarehouseBalances)
      .set({ currentStock: fromScaled(next) })
      .where(eq(itemWarehouseBalances.id, balance.id));
  } else {
    await tx
      .insert(itemWarehouseBalances)
      .values({ itemId, warehouseId, currentStock: fromScaled(next) });
  }
}

export async function listCustomers() {
  const db = await requireDb();
  return db.select().from(customers).orderBy(desc(customers.updatedAt));
}

export async function listCustomersWithProjectActivity(
  allowedWarehouseIds: number[] = [],
  projectId?: number | null,
) {
  const db = await requireDb();
  if (projectId == null) return [];
  const linkedRows = await db.select({ customer: customers }).from(customerProjects).innerJoin(customers, eq(customerProjects.customerId, customers.id)).where(eq(customerProjects.projectId, projectId)).orderBy(desc(customers.updatedAt)).catch(error => {
    console.warn("[ProjectScope] customer_projects is unavailable; using legacy customer directory fallback:", error instanceof Error ? error.message : error);
    return [];
  });
  const [disbursementActivity, transferSourceActivity, transferDestinationActivity] = await Promise.all([
    db.select({ customerId: disbursements.customerId, count: count() })
      .from(disbursements)
      .where(and(
        projectId != null ? eq(disbursements.projectId, projectId) : undefined,
        allowedWarehouseIds.length ? inArray(disbursements.warehouseId, allowedWarehouseIds) : undefined,
        sql`${disbursements.customerId} is not null`,
      ))
      .groupBy(disbursements.customerId),
    db.select({ customerId: transfers.fromCustomerId, count: count() })
      .from(transfers)
      .where(and(
        projectId != null ? eq(transfers.projectId, projectId) : undefined,
        allowedWarehouseIds.length ? or(inArray(transfers.fromWarehouseId, allowedWarehouseIds), inArray(transfers.toWarehouseId, allowedWarehouseIds)) : undefined,
        sql`${transfers.fromCustomerId} is not null`,
      ))
      .groupBy(transfers.fromCustomerId),
    db.select({ customerId: transfers.toCustomerId, count: count() })
      .from(transfers)
      .where(and(
        projectId != null ? eq(transfers.projectId, projectId) : undefined,
        allowedWarehouseIds.length ? or(inArray(transfers.fromWarehouseId, allowedWarehouseIds), inArray(transfers.toWarehouseId, allowedWarehouseIds)) : undefined,
        sql`${transfers.toCustomerId} is not null`,
      ))
      .groupBy(transfers.toCustomerId),
  ]);
  const activity = new Map<number, number>();
  for (const row of disbursementActivity) if (row.customerId != null) activity.set(row.customerId, Number(row.count));
  for (const row of transferSourceActivity) if (row.customerId != null) activity.set(row.customerId, (activity.get(row.customerId) ?? 0) + Number(row.count));
  for (const row of transferDestinationActivity) if (row.customerId != null) activity.set(row.customerId, (activity.get(row.customerId) ?? 0) + Number(row.count));
  const activityIds = Array.from(activity.keys());
  // لا تعرض سجلات الدليل العام كبديل؛ كل جهة يجب أن تكون مربوطة بالمشروع
  // أو مستخدمة في حركة تخص المشروع نفسه.
  const activityRows = activityIds.length ? await db.select().from(customers).where(inArray(customers.id, activityIds)) : [];
  const rowsById = new Map<number, typeof customers.$inferSelect>();
  for (const { customer } of linkedRows) rowsById.set(customer.id, customer);
  for (const row of activityRows) rowsById.set(row.id, row);
  return Array.from(rowsById.values())
    .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime())
    .map(row => ({ ...row, activeProjectMovementCount: activity.get(row.id) ?? 0, hasActivityInActiveProject: (activity.get(row.id) ?? 0) > 0 }));
}

function isMissingPartyProjectLinksTable(error: unknown, tableName: string) {
  const seen = new Set<object>();
  let current: unknown = error;
  const messages: string[] = [];
  const codes: string[] = [];
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const record = current as Record<string, unknown>;
    if (typeof record.code === "string") codes.push(record.code);
    if (typeof record.message === "string") messages.push(record.message);
    if (typeof record.sqlMessage === "string") messages.push(record.sqlMessage);
    current = record.cause;
  }
  const text = messages.join(" ").toLowerCase();
  const tableMentioned = text.includes(tableName.toLowerCase());
  return tableMentioned && (
    codes.includes("ER_NO_SUCH_TABLE") ||
    /table .+ doesn't exist|table .+ does not exist|unknown table/.test(text)
  );
}

export async function deleteCustomer(id: number, projectId: number | null | undefined) {
  const db = await requireDb();
  if (projectId == null) throw new InventoryError("BAD_REQUEST", "يجب اختيار مشروع قبل حذف العميل أو الجهة");
  const row = (await db.select().from(customers).where(eq(customers.id, id)).limit(1))[0];
  if (!row) throw new InventoryError("NOT_FOUND", "العميل أو الجهة غير موجود");
  const [disb, transfer, projectLink] = await Promise.all([
    db.select({ id: disbursements.id }).from(disbursements).where(and(eq(disbursements.customerId, id), eq(disbursements.projectId, projectId))).limit(1),
    db.select({ id: transfers.id }).from(transfers).where(and(eq(transfers.projectId, projectId), or(eq(transfers.fromCustomerId, id), eq(transfers.toCustomerId, id)))).limit(1),
    db.select({ projectId: customerProjects.projectId }).from(customerProjects).where(and(eq(customerProjects.customerId, id), eq(customerProjects.projectId, projectId))).limit(1).catch(error => {
      if (isMissingPartyProjectLinksTable(error, "customer_projects")) return [];
      throw error;
    }),
  ]);
  if (disb[0] || transfer[0]) throw new InventoryError("CONFLICT", "لا يمكن حذف العميل لأنه مرتبط بأذونات أو تحويلات في هذا المشروع");
  if (!projectLink[0]) {
    const [allDisbursements, allTransfers] = await Promise.all([
      db.select({ id: disbursements.id }).from(disbursements).where(eq(disbursements.customerId, id)).limit(1),
      db.select({ id: transfers.id }).from(transfers).where(or(eq(transfers.fromCustomerId, id), eq(transfers.toCustomerId, id))).limit(1),
    ]);
    if (allDisbursements[0] || allTransfers[0]) throw new InventoryError("CONFLICT", "لا يمكن حذف العميل لأنه مرتبط بأذونات أو تحويلات محفوظة");
    const missingLinksTable = await db.select({ projectId: customerProjects.projectId }).from(customerProjects).where(eq(customerProjects.customerId, id)).limit(1).then(() => false).catch(error => {
      if (isMissingPartyProjectLinksTable(error, "customer_projects")) return true;
      throw error;
    });
    if (missingLinksTable) {
      await db.delete(customers).where(eq(customers.id, id));
      return row;
    }
  }
  if (!projectLink[0]) throw new InventoryError("NOT_FOUND", "العميل أو الجهة غير موجود في المشروع الحالي");
  await db.delete(customerProjects).where(and(eq(customerProjects.customerId, id), eq(customerProjects.projectId, projectId)));
  const [otherProjects, allDisbursements, allTransfers] = await Promise.all([
    db.select({ projectId: customerProjects.projectId }).from(customerProjects).where(eq(customerProjects.customerId, id)).limit(1),
    db.select({ id: disbursements.id }).from(disbursements).where(eq(disbursements.customerId, id)).limit(1),
    db.select({ id: transfers.id }).from(transfers).where(or(eq(transfers.fromCustomerId, id), eq(transfers.toCustomerId, id))).limit(1),
  ]);
  if (!otherProjects[0] && !allDisbursements[0] && !allTransfers[0]) await db.delete(customers).where(eq(customers.id, id));
  return row;
}

export async function createCustomer(input: {
  name: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  notes?: string | null;
  projectId?: number | null;
}) {
  const db = await requireDb();
  const name = input.name.trim();
  if (!name)
    throw new InventoryError("BAD_REQUEST", "اسم العميل أو الجهة مطلوب");
  try {
    const result = await db.insert(customers).values({
      name,
      phone: input.phone?.trim() || null,
      email: input.email?.trim() || null,
      address: input.address?.trim() || null,
      notes: input.notes?.trim() || null,
    });
    const id = resultInsertId(result);
    if (input.projectId != null) {
      try {
        await db.insert(customerProjects).values({ customerId: id, projectId: input.projectId });
      } catch (error) {
        console.warn("[ProjectScope] customer_projects link deferred:", error instanceof Error ? error.message : error);
      }
    }
    const rows = await db
      .select()
      .from(customers)
      .where(eq(customers.id, id))
      .limit(1);
    return rows[0];
  } catch (error: any) {
    if (error?.code === "ER_DUP_ENTRY")
      throw new InventoryError(
        "CONFLICT",
        `العميل أو الجهة ${name} موجود بالفعل`
      );
    throw error;
  }
}

export async function updateCustomer(input: {
  id: number;
  projectId: number | null | undefined;
  name?: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  notes?: string | null;
}) {
  const db = await requireDb();
  if (input.projectId == null) throw new InventoryError("BAD_REQUEST", "يجب اختيار مشروع قبل تعديل العميل أو الجهة");
  const [projectLink, projectDisbursement, projectTransfer] = await Promise.all([
    db.select({ projectId: customerProjects.projectId }).from(customerProjects).where(and(eq(customerProjects.customerId, input.id), eq(customerProjects.projectId, input.projectId))).limit(1).catch(error => {
      if (isMissingPartyProjectLinksTable(error, "customer_projects")) return [];
      throw error;
    }),
    db.select({ id: disbursements.id }).from(disbursements).where(and(eq(disbursements.customerId, input.id), eq(disbursements.projectId, input.projectId))).limit(1),
    db.select({ id: transfers.id }).from(transfers).where(and(eq(transfers.projectId, input.projectId), or(eq(transfers.fromCustomerId, input.id), eq(transfers.toCustomerId, input.id)))).limit(1),
  ]);
  if (!projectLink[0] && !projectDisbursement[0] && !projectTransfer[0]) throw new InventoryError("NOT_FOUND", "العميل أو الجهة غير موجود في المشروع الحالي");
  const updates: Record<string, unknown> = {};
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (!name)
      throw new InventoryError("BAD_REQUEST", "اسم العميل أو الجهة مطلوب");
    updates.name = name;
  }
  if (input.phone !== undefined) updates.phone = input.phone?.trim() || null;
  if (input.email !== undefined) updates.email = input.email?.trim() || null;
  if (input.address !== undefined)
    updates.address = input.address?.trim() || null;
  if (input.notes !== undefined) updates.notes = input.notes?.trim() || null;
  try {
    await db.update(customers).set(updates).where(eq(customers.id, input.id));
  } catch (error: any) {
    if (error?.code === "ER_DUP_ENTRY")
      throw new InventoryError("CONFLICT", "اسم العميل أو الجهة مستخدم بالفعل");
    throw error;
  }
  const rows = await db
    .select()
    .from(customers)
    .where(eq(customers.id, input.id))
    .limit(1);
  if (!rows[0])
    throw new InventoryError("NOT_FOUND", "العميل أو الجهة غير موجود");
  return rows[0];
}

export async function listSuppliers() {
  const db = await requireDb();
  return db.select().from(suppliers).orderBy(desc(suppliers.updatedAt));
}

export async function listSuppliersWithProjectActivity(
  allowedWarehouseIds: number[] = [],
  projectId?: number | null,
) {
  const db = await requireDb();
  if (projectId == null) return [];
  const linkedRows = await db.select({ supplier: suppliers }).from(supplierProjects).innerJoin(suppliers, eq(supplierProjects.supplierId, suppliers.id)).where(eq(supplierProjects.projectId, projectId)).orderBy(desc(suppliers.updatedAt)).catch(error => {
    console.warn("[ProjectScope] supplier_projects is unavailable; using legacy supplier directory fallback:", error instanceof Error ? error.message : error);
    return [];
  });
  const [activityRows] = await Promise.all([
    db.select({ supplierId: additions.supplierId, count: count() })
      .from(additions)
      .where(and(
        projectId != null ? eq(additions.projectId, projectId) : undefined,
        allowedWarehouseIds.length ? inArray(additions.warehouseId, allowedWarehouseIds) : undefined,
        sql`${additions.supplierId} is not null`,
      ))
      .groupBy(additions.supplierId),
  ]);
  const activity = new Map<number, number>();
  for (const row of activityRows) if (row.supplierId != null) activity.set(row.supplierId, Number(row.count));
  const activityIds = Array.from(activity.keys());
  // لا تعرض سجلات الدليل العام كبديل؛ كل مورد يجب أن يكون مربوطًا بالمشروع
  // أو مستخدمًا في حركة إضافة تخص المشروع نفسه.
  const movementRows = activityIds.length ? await db.select().from(suppliers).where(inArray(suppliers.id, activityIds)) : [];
  const rowsById = new Map<number, typeof suppliers.$inferSelect>();
  for (const { supplier } of linkedRows) rowsById.set(supplier.id, supplier);
  for (const row of movementRows) rowsById.set(row.id, row);
  return Array.from(rowsById.values())
    .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime())
    .map(row => ({ ...row, activeProjectMovementCount: activity.get(row.id) ?? 0, hasActivityInActiveProject: (activity.get(row.id) ?? 0) > 0 }));
}

export async function deleteSupplier(id: number, projectId: number | null | undefined) {
  const db = await requireDb();
  if (projectId == null) throw new InventoryError("BAD_REQUEST", "يجب اختيار مشروع قبل حذف المورد");
  const row = (await db.select().from(suppliers).where(eq(suppliers.id, id)).limit(1))[0];
  if (!row) throw new InventoryError("NOT_FOUND", "المورد غير موجود");
  const [projectAddition, projectLink] = await Promise.all([
    db.select({ id: additions.id }).from(additions).where(and(eq(additions.supplierId, id), eq(additions.projectId, projectId))).limit(1),
    db.select({ projectId: supplierProjects.projectId }).from(supplierProjects).where(and(eq(supplierProjects.supplierId, id), eq(supplierProjects.projectId, projectId))).limit(1).catch(error => {
      if (isMissingPartyProjectLinksTable(error, "supplier_projects")) return [];
      throw error;
    }),
  ]);
  if (projectAddition[0]) throw new InventoryError("CONFLICT", "لا يمكن حذف المورد لأنه مرتبط بأذونات إضافة في هذا المشروع");
  if (!projectLink[0]) {
    const allAdditions = await db.select({ id: additions.id }).from(additions).where(eq(additions.supplierId, id)).limit(1);
    if (allAdditions[0]) throw new InventoryError("CONFLICT", "لا يمكن حذف المورد لأنه مرتبط بإضافات محفوظة");
    const missingLinksTable = await db.select({ projectId: supplierProjects.projectId }).from(supplierProjects).where(eq(supplierProjects.supplierId, id)).limit(1).then(() => false).catch(error => {
      if (isMissingPartyProjectLinksTable(error, "supplier_projects")) return true;
      throw error;
    });
    if (missingLinksTable) {
      await db.delete(suppliers).where(eq(suppliers.id, id));
      return row;
    }
  }
  if (!projectLink[0]) throw new InventoryError("NOT_FOUND", "المورد غير موجود في المشروع الحالي");
  await db.delete(supplierProjects).where(and(eq(supplierProjects.supplierId, id), eq(supplierProjects.projectId, projectId)));
  const [otherProjects, allAdditions] = await Promise.all([
    db.select({ projectId: supplierProjects.projectId }).from(supplierProjects).where(eq(supplierProjects.supplierId, id)).limit(1),
    db.select({ id: additions.id }).from(additions).where(eq(additions.supplierId, id)).limit(1),
  ]);
  if (!otherProjects[0] && !allAdditions[0]) await db.delete(suppliers).where(eq(suppliers.id, id));
  return row;
}

export async function createSupplier(input: {
  name: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  notes?: string | null;
  projectId?: number | null;
}) {
  const db = await requireDb();
  const name = input.name.trim();
  if (!name) throw new InventoryError("BAD_REQUEST", "اسم المورد مطلوب");
  try {
    const result = await db.insert(suppliers).values({
      name,
      phone: input.phone?.trim() || null,
      email: input.email?.trim() || null,
      address: input.address?.trim() || null,
      notes: input.notes?.trim() || null,
    });
    const id = resultInsertId(result);
    if (input.projectId != null) {
      try {
        await db.insert(supplierProjects).values({ supplierId: id, projectId: input.projectId });
      } catch (error) {
        console.warn("[ProjectScope] supplier_projects link deferred:", error instanceof Error ? error.message : error);
      }
    }
    const rows = await db
      .select()
      .from(suppliers)
      .where(eq(suppliers.id, id))
      .limit(1);
    return rows[0];
  } catch (error: any) {
    if (error?.code === "ER_DUP_ENTRY")
      throw new InventoryError("CONFLICT", `المورد ${name} موجود بالفعل`);
    throw error;
  }
}

export async function updateSupplier(input: {
  id: number;
  projectId: number | null | undefined;
  name?: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  notes?: string | null;
}) {
  const db = await requireDb();
  if (input.projectId == null) throw new InventoryError("BAD_REQUEST", "يجب اختيار مشروع قبل تعديل المورد");
  const [projectLink, projectAddition] = await Promise.all([
    db.select({ projectId: supplierProjects.projectId }).from(supplierProjects).where(and(eq(supplierProjects.supplierId, input.id), eq(supplierProjects.projectId, input.projectId))).limit(1).catch(error => {
      if (isMissingPartyProjectLinksTable(error, "supplier_projects")) return [];
      throw error;
    }),
    db.select({ id: additions.id }).from(additions).where(and(eq(additions.supplierId, input.id), eq(additions.projectId, input.projectId))).limit(1),
  ]);
  if (!projectLink[0] && !projectAddition[0]) throw new InventoryError("NOT_FOUND", "المورد غير موجود في المشروع الحالي");
  const updates: Record<string, unknown> = {};
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (!name) throw new InventoryError("BAD_REQUEST", "اسم المورد مطلوب");
    updates.name = name;
  }
  if (input.phone !== undefined) updates.phone = input.phone?.trim() || null;
  if (input.email !== undefined) updates.email = input.email?.trim() || null;
  if (input.address !== undefined)
    updates.address = input.address?.trim() || null;
  if (input.notes !== undefined) updates.notes = input.notes?.trim() || null;
  try {
    await db.update(suppliers).set(updates).where(eq(suppliers.id, input.id));
  } catch (error: any) {
    if (error?.code === "ER_DUP_ENTRY")
      throw new InventoryError("CONFLICT", "اسم المورد مستخدم بالفعل");
    throw error;
  }
  const rows = await db
    .select()
    .from(suppliers)
    .where(eq(suppliers.id, input.id))
    .limit(1);
  if (!rows[0]) throw new InventoryError("NOT_FOUND", "المورد غير موجود");
  return rows[0];
}

export const MAIN_WAREHOUSE_SLOT = 1;
export const MAIN_WAREHOUSE_CODE_KEY = "item_code_sequence_warehouse_1";
export function formatAutoItemCode(sequence: number) {
  return `SI-${String(Math.max(1, Math.floor(sequence))).padStart(6, "0")}`;
}
export function formatWarehouseItemCode(slot: number, sequence: number) {
  const safeSlot = Math.max(1, Math.floor(slot));
  const safeSequence = Math.max(1, Math.floor(sequence));
  return `${safeSlot}${String(safeSequence).padStart(4, "0")}`;
}
export function selectNextAutoItemCode(
  sequence: number,
  existingCodes: Iterable<string>,
  formatter: (value: number) => string = formatAutoItemCode
) {
  const existing = new Set(existingCodes);
  let current = Math.max(1, Math.floor(sequence));
  let code = formatter(current);
  while (existing.has(code)) {
    current += 1;
    code = formatter(current);
  }
  return { code, nextSequence: current + 1 };
}

/**
 * يولد كودًا من نطاق المخزن نفسه: مخزن 1 يبدأ بـ 10001، مخزن 2 بـ 20001...
 * لا يعتمد على كود مخزن أو مشروع آخر، ويسمح بتكرار نفس التسلسل داخل مشروع مختلف.
 */
function nextWarehouseItemCode(slot: number, existingCodes: Iterable<string>) {
  const prefix = String(Math.max(1, Math.floor(slot)));
  let highest = 0;
  for (const rawCode of Array.from(existingCodes)) {
    const code = String(rawCode ?? "").trim();
    if (!code.startsWith(prefix)) continue;
    const suffix = code.slice(prefix.length);
    if (!/^\d{4}$/.test(suffix)) continue;
    highest = Math.max(highest, Number(suffix));
  }
  return formatWarehouseItemCode(slot, highest + 1);
}

export async function suggestNextItemCode(warehouseId?: number | null) {
  const db = await requireDb();
  let warehouse: { id: number; slot: number; codePrefix?: number | null } | undefined;
  try {
    warehouse = warehouseId
      ? (await db.select({ id: warehouses.id, slot: warehouses.slot, codePrefix: warehouses.codePrefix }).from(warehouses).where(eq(warehouses.id, warehouseId)).limit(1))[0]
      : (await db.select({ id: warehouses.id, slot: warehouses.slot, codePrefix: warehouses.codePrefix }).from(warehouses).where(eq(warehouses.slot, MAIN_WAREHOUSE_SLOT)).limit(1))[0];
  } catch (error: any) {
    if (!/code_prefix|unknown column|doesn't exist/i.test(String(error?.message ?? error))) throw error;
    warehouse = warehouseId
      ? (await db.select({ id: warehouses.id, slot: warehouses.slot }).from(warehouses).where(eq(warehouses.id, warehouseId)).limit(1))[0]
      : (await db.select({ id: warehouses.id, slot: warehouses.slot }).from(warehouses).where(eq(warehouses.slot, MAIN_WAREHOUSE_SLOT)).limit(1))[0];
  }
  if (!warehouse) throw new InventoryError("NOT_FOUND", "المخزن المحدد غير موجود");
  const existingRows = await db.select({ code: items.code }).from(items).where(eq(items.warehouseId, warehouse.id));
  return nextWarehouseItemCode(warehouse.codePrefix ?? warehouse.slot, existingRows.map(row => row.code));
}

async function nextItemCode(tx: any, warehouseId?: number | null, projectId?: number | null) {
  const warehouseWhere = projectId != null ? and(eq(warehouses.id, warehouseId as number), eq(warehouses.projectId, projectId)) : eq(warehouses.id, warehouseId as number);
  let warehouseRows: Array<{ id: number; slot: number; codePrefix?: number | null }>;
  try {
    warehouseRows = await tx
      .select({ id: warehouses.id, slot: warehouses.slot, codePrefix: warehouses.codePrefix })
      .from(warehouses)
      .where(warehouseWhere)
      .limit(1)
      .for("update");
  } catch (error: any) {
    if (!/code_prefix|unknown column|doesn't exist/i.test(String(error?.message ?? error))) throw error;
    warehouseRows = await tx
      .select({ id: warehouses.id, slot: warehouses.slot })
      .from(warehouses)
      .where(warehouseWhere)
      .limit(1)
      .for("update");
  }
  const warehouse = warehouseRows[0];
  if (!warehouse) throw new InventoryError("NOT_FOUND", "المخزن المحدد غير موجود");
  const existingRows = await tx
    .select({ code: items.code })
    .from(items)
    .where(and(eq(items.warehouseId, warehouse.id), projectId != null ? eq(items.projectId, projectId) : undefined));
  return nextWarehouseItemCode(warehouse.codePrefix ?? warehouse.slot, existingRows.map((row: { code: string }) => row.code));
}
export async function listItems(
  search?: string,
  warehouseId?: number,
  projectId?: number | null,
  allowedWarehouseIds: number[] = []
) {
  const db = await requireDb();
  const normalizedSearch = search?.trim();
  const conditions = [];
  if (normalizedSearch) {
    const pattern = `%${normalizedSearch}%`;
    conditions.push(
      or(
        like(items.code, pattern),
        like(items.name, pattern),
        like(items.tone, pattern),
        like(items.specGroupKey, pattern)
      )
    );
  }
  if (warehouseId) conditions.push(eq(items.warehouseId, warehouseId));
  if (allowedWarehouseIds.length) conditions.push(inArray(items.warehouseId, allowedWarehouseIds));
  if (projectId != null) conditions.push(eq(items.projectId, projectId));

  const itemRows = await db
    .select()
    .from(items)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(items.updatedAt));
  if (!itemRows.length) return itemRows;

  const balanceWarehouseIds = warehouseId ? [warehouseId] : allowedWarehouseIds;
  const balanceConditions = [
    inArray(itemWarehouseBalances.itemId, itemRows.map(item => item.id)),
    balanceWarehouseIds.length ? inArray(itemWarehouseBalances.warehouseId, balanceWarehouseIds) : undefined,
  ].filter(Boolean);
  const warehouseBalanceRows = await db
    .select({
      itemId: itemWarehouseBalances.itemId,
      warehouseId: itemWarehouseBalances.warehouseId,
      currentStock: itemWarehouseBalances.currentStock,
    })
    .from(itemWarehouseBalances)
    .where(and(...balanceConditions));

  const itemWarehouseById = new Map(itemRows.map(item => [item.id, item.warehouseId]));
  const activeWarehouseBalanceRows = warehouseBalanceRows.filter(row => {
    const itemWarehouseId = itemWarehouseById.get(row.itemId);
    return warehouseId != null || allowedWarehouseIds.length > 0
      ? row.warehouseId === (warehouseId ?? row.warehouseId)
      : itemWarehouseId != null && row.warehouseId === itemWarehouseId;
  });
  return resolveItemListCurrentStocks(itemRows, activeWarehouseBalanceRows, balanceWarehouseIds);
}

export async function getInventoryReportStockRows(
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  const itemConditions = [
    allowedWarehouseIds.length ? inArray(items.warehouseId, allowedWarehouseIds) : undefined,
    projectId != null ? eq(items.projectId, projectId) : undefined,
  ].filter(Boolean);
  const itemRows = await db
    .select({
      id: items.id,
      currentStock: items.currentStock,
    })
    .from(items)
    .where(itemConditions.length ? and(...itemConditions) : undefined);
  if (!itemRows.length) return [];

  const balanceConditions = [
    inArray(itemWarehouseBalances.itemId, itemRows.map(item => item.id)),
    allowedWarehouseIds.length
      ? inArray(itemWarehouseBalances.warehouseId, allowedWarehouseIds)
      : undefined,
  ].filter(Boolean);
  const warehouseBalanceRows = await db
    .select({
      itemId: itemWarehouseBalances.itemId,
      warehouseId: itemWarehouseBalances.warehouseId,
      currentStock: itemWarehouseBalances.currentStock,
    })
    .from(itemWarehouseBalances)
    .where(and(...balanceConditions));

  return resolveItemListCurrentStocks(itemRows, warehouseBalanceRows, allowedWarehouseIds)
    .map(({ id, currentStock }) => ({ id, currentStock }));
}

export async function renameWarehouseItemCategory(input: {
  warehouseId: number;
  fromCategory: string;
  toCategory: string;
}) {
  const db = await requireDb();
  const fromCategory = input.fromCategory.trim();
  const toCategory = input.toCategory.trim();
  if (!fromCategory || !toCategory) throw new InventoryError("BAD_REQUEST", "اسم التصنيف مطلوب");
  if (fromCategory === toCategory) return { updatedCount: 0, category: toCategory };

  const sourceCondition = fromCategory === "بدون تصنيف"
    ? or(isNull(items.category), eq(items.category, ""))
    : eq(items.category, fromCategory);
  const result = await db
    .update(items)
    .set({ category: toCategory })
    .where(and(eq(items.warehouseId, input.warehouseId), sourceCondition));
  const updatedCount = Number((Array.isArray(result) ? result[0] : result as any)?.affectedRows ?? 0);
  return { updatedCount, category: toCategory };
}

export async function listWarehouseStockRows(warehouseId: number, projectId?: number | null) {
  const db = await requireDb();
  const rows = await db
    .select({ item: items, warehouseStock: itemWarehouseBalances.currentStock })
    .from(itemWarehouseBalances)
    .innerJoin(items, eq(items.id, itemWarehouseBalances.itemId))
    .where(
      and(
        eq(itemWarehouseBalances.warehouseId, warehouseId),
        projectId != null ? eq(items.projectId, projectId) : undefined
      )
    )
    .orderBy(desc(items.updatedAt));
  return rows.filter(row => Number(row.warehouseStock ?? 0) > 0).map(row => ({ ...row.item, currentStock: row.warehouseStock }));
}

export async function listWarehouseLowStockItems(projectId?: number | null) {
  const db = await requireDb();
  const rows = await db
    .select({
      warehouseId: warehouses.id,
      itemId: items.id,
      code: items.code,
      name: items.name,
      unit: items.unit,
      currentStock: itemWarehouseBalances.currentStock,
      reorderLevel: items.reorderLevel,
    })
    .from(itemWarehouseBalances)
    .innerJoin(items, eq(items.id, itemWarehouseBalances.itemId))
    .innerJoin(warehouses, eq(warehouses.id, itemWarehouseBalances.warehouseId))
    .where(
      and(projectId != null ? eq(items.projectId, projectId) : undefined, or(
        lte(itemWarehouseBalances.currentStock, "0"),
        and(
          gt(items.reorderLevel, "0"),
          lte(itemWarehouseBalances.currentStock, items.reorderLevel)
        )
      ))
    )
    .orderBy(asc(warehouses.slot), asc(items.name));

  const grouped = new Map<
    number,
    Array<{
      id: number;
      code: string;
      name: string;
      unit: string | null;
      currentStock: string;
      reorderLevel: string;
    }>
  >();
  for (const row of rows) {
    const bucket = grouped.get(row.warehouseId) ?? [];
    bucket.push({
      id: row.itemId,
      code: row.code,
      name: row.name,
      unit: row.unit,
      currentStock: row.currentStock,
      reorderLevel: row.reorderLevel,
    });
    grouped.set(row.warehouseId, bucket);
  }
  return Array.from(grouped, ([warehouseId, lowItems]) => ({
    warehouseId,
    lowItems,
  }));
}

type CompanyInventoryAuditWarehouse = {
  id: number;
  slot: number;
  name: string;
};
type CompanyInventoryAuditSourceRow = {
  itemId: number;
  code: string;
  name: string;
  category: string | null;
  unit: string | null;
  reorderLevel: string;
  warehouseId: number | null;
  currentStock: string | null;
  itemWarehouseId?: number | null;
  itemCurrentStock?: string | null;
  itemInitialStock?: string | null;
  itemIncomingStock?: string | null;
  itemOutgoingStock?: string | null;
};

export function resolveItemCardCurrentStock(
  storedCurrentStock: string | number | null | undefined,
  warehouseBalances: Array<{
    warehouseId: number;
    currentStock: string | number | null | undefined;
  }>,
  allowedWarehouseIds: number[] = []
): string | number {
  if (!warehouseBalances.length) return storedCurrentStock ?? "0.000";
  const allowedIds = allowedWarehouseIds.length
    ? new Set(allowedWarehouseIds)
    : null;
  const totalScaledStock = warehouseBalances.reduce((total, balance) => {
    if (allowedIds && !allowedIds.has(balance.warehouseId)) return total;
    const stock = Number(balance.currentStock ?? 0);
    return total + (Number.isFinite(stock) ? Math.round(stock * 1000) : 0);
  }, 0);
  return (totalScaledStock / 1000).toFixed(3);
}

export function buildCompanyInventoryAuditReport(
  warehouseRows: CompanyInventoryAuditWarehouse[],
  sourceRows: CompanyInventoryAuditSourceRow[]
) {
  const normalizedWarehouses = [...warehouseRows].sort(
    (left, right) => left.slot - right.slot
  );
  const defaultWarehouseId = normalizedWarehouses.find(warehouse => warehouse.slot === 1)?.id ?? null;
  const reportRows = new Map<
    number,
    {
      id: number;
      code: string;
      name: string;
      category: string | null;
      unit: string | null;
      reorderLevel: number;
      warehouseBalances: Array<{
        warehouseId: number;
        slot: number;
        name: string;
        currentStock: number;
      }>;
      totalCurrentStock: number;
    }
  >();
  const rowsByItem = new Map<number, CompanyInventoryAuditSourceRow[]>();
  for (const row of sourceRows) {
    const itemRows = rowsByItem.get(row.itemId) ?? [];
    itemRows.push(row);
    rowsByItem.set(row.itemId, itemRows);
  }
  for (const itemRows of Array.from(rowsByItem.values())) {
    const row = itemRows[0]!;
    const current = reportRows.get(row.itemId) ?? {
      id: row.itemId,
      code: row.code,
      name: row.name,
      category: row.category,
      unit: row.unit,
      reorderLevel: Number(row.reorderLevel ?? 0),
      warehouseBalances: normalizedWarehouses.map(warehouse => ({
        warehouseId: warehouse.id,
        slot: warehouse.slot,
        name: warehouse.name,
        currentStock: 0,
      })),
      totalCurrentStock: 0,
    };
    const hasDetailedBalanceRecords = itemRows.some(
      (source: CompanyInventoryAuditSourceRow) => source.warehouseId !== null
    );
    const hasNonZeroDetailedBalance = itemRows.some(
      (source: CompanyInventoryAuditSourceRow) =>
        source.warehouseId !== null && Number(source.currentStock ?? 0) !== 0
    );
    const hasRecordedStockMovement = itemRows.some(
      (source: CompanyInventoryAuditSourceRow) =>
        Number(source.itemIncomingStock ?? 0) !== 0 ||
        Number(source.itemOutgoingStock ?? 0) !== 0
    );
    const useDetailedBalances =
      hasDetailedBalanceRecords &&
      (hasNonZeroDetailedBalance || hasRecordedStockMovement);
    const balancesToApply = useDetailedBalances
      ? itemRows.filter((source: CompanyInventoryAuditSourceRow) => source.warehouseId !== null)
      : [row];
    for (const source of balancesToApply) {
      const effectiveWarehouseId = useDetailedBalances
        ? source.warehouseId ?? source.itemWarehouseId ?? null
        : source.itemWarehouseId ?? source.warehouseId ?? defaultWarehouseId;
      const initialOnlyStock =
        Number(source.itemCurrentStock ?? 0) === 0 &&
        Number(source.itemInitialStock ?? 0) > 0 &&
        Number(source.itemIncomingStock ?? 0) === 0 &&
        Number(source.itemOutgoingStock ?? 0) === 0
          ? source.itemInitialStock
          : source.itemCurrentStock;
      const effectiveCurrentStock = useDetailedBalances
        ? source.currentStock ?? "0"
        : initialOnlyStock ?? source.currentStock ?? "0";
      if (effectiveWarehouseId === null) continue;
      const balance = current.warehouseBalances.find(item => item.warehouseId === effectiveWarehouseId);
      if (balance) balance.currentStock = Number(effectiveCurrentStock);
    }
    current.totalCurrentStock = current.warehouseBalances.reduce(
      (total, item) => total + item.currentStock,
      0
    );
    reportRows.set(row.itemId, current);
  }
  const rows = Array.from(reportRows.values()).sort((left, right) =>
    left.code.localeCompare(right.code, "en")
  );
  return {
    warehouses: normalizedWarehouses,
    rows,
    summary: {
      totalItems: rows.length,
      totalCompanyBalance: rows.reduce(
        (total, item) => total + item.totalCurrentStock,
        0
      ),
    },
  };
}

export async function getCompanyInventoryAuditReport(
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  const balanceWhere = allowedWarehouseIds.length
    ? or(
        inArray(itemWarehouseBalances.warehouseId, allowedWarehouseIds),
        and(
          isNull(itemWarehouseBalances.id),
          inArray(items.warehouseId, allowedWarehouseIds),
        ),
      )
    : undefined;
  const itemWhere = projectId != null ? eq(items.projectId, projectId) : undefined;
  const sourceRows = await db
    .select({
      itemId: items.id,
      code: items.code,
      name: items.name,
      category: items.category,
      unit: items.unit,
      reorderLevel: items.reorderLevel,
      warehouseId: itemWarehouseBalances.warehouseId,
      currentStock: itemWarehouseBalances.currentStock,
      itemWarehouseId: items.warehouseId,
      itemCurrentStock: items.currentStock,
      itemInitialStock: items.initialStock,
      itemIncomingStock: items.incomingStock,
      itemOutgoingStock: items.outgoingStock,
    })
    .from(items)
    .leftJoin(
      itemWarehouseBalances,
      eq(itemWarehouseBalances.itemId, items.id)
    )
    .where(and(balanceWhere, itemWhere))
    .orderBy(asc(items.code));
  const itemWarehouseIds = Array.from(
    new Set(
      sourceRows
        .map(row => row.warehouseId ?? row.itemWarehouseId)
        .filter((id): id is number => id != null)
    )
  );
  const warehouseScope = projectId != null
    ? or(
        eq(warehouses.projectId, projectId),
        itemWarehouseIds.length ? inArray(warehouses.id, itemWarehouseIds) : undefined,
      )
    : undefined;
  const warehouseWhere = allowedWarehouseIds.length
    ? inArray(warehouses.id, allowedWarehouseIds)
    : warehouseScope;
  const warehouseRows = await db
    .select({
      id: warehouses.id,
      slot: warehouses.slot,
      name: warehouses.name,
    })
    .from(warehouses)
    .where(warehouseWhere)
    .orderBy(asc(warehouses.slot));
  return buildCompanyInventoryAuditReport(warehouseRows, sourceRows);
}

export async function listItemsPaged(
  input: {
    search?: string;
    warehouseId?: number;
    category?: string;
    conditionFilter?: "all" | "used_return" | "new";
    stockFilter?: "all" | "low" | "healthy";
    sortBy?: "name" | "code" | "stock";
    page?: number;
    pageSize?: number;
  },
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  const page = Math.max(1, Math.floor(input.page ?? 1));
  const pageSize = Math.min(
    100,
    Math.max(10, Math.floor(input.pageSize ?? 24))
  );
  const normalizedSearch = input.search?.trim();
  const conditions = [];
  if (normalizedSearch) {
    const pattern = `%${normalizedSearch}%`;
    conditions.push(
      or(
        like(items.code, pattern),
        like(items.name, pattern),
        like(items.tone, pattern),
        like(items.specGroupKey, pattern)
      )
    );
  }
 if (input.warehouseId) { const positiveInSelected = await db.select({ itemId: itemWarehouseBalances.itemId }).from(itemWarehouseBalances).where(and(eq(itemWarehouseBalances.warehouseId, input.warehouseId), gt(itemWarehouseBalances.currentStock, "0"))); const positiveElsewhere = await db.select({ itemId: itemWarehouseBalances.itemId }).from(itemWarehouseBalances).where(and(ne(itemWarehouseBalances.warehouseId, input.warehouseId), gt(itemWarehouseBalances.currentStock, "0"))); const selectedIds = positiveInSelected.map(r => Number(r.itemId)); const selectedSet = new Set(selectedIds); const movedOutIds = Array.from(new Set(positiveElsewhere.map(r => Number(r.itemId)).filter(id => !selectedSet.has(id)))); const primaryMatch = movedOutIds.length ? and(eq(items.warehouseId, input.warehouseId), notInArray(items.id, movedOutIds)) : eq(items.warehouseId, input.warehouseId); const warehouseCondition = selectedIds.length ? or(inArray(items.id, selectedIds), primaryMatch) : primaryMatch; conditions.push(warehouseCondition); } else if (allowedWarehouseIds.length) { conditions.push(inArray(items.warehouseId, allowedWarehouseIds)); }
  if (projectId != null) conditions.push(eq(items.projectId, projectId));
  if (input.category)
    conditions.push(
      input.category === "بدون تصنيف"
        ? isNull(items.category)
        : eq(items.category, input.category)
    );
  const usedReturnCondition = sql`(${items.projectId} IN (SELECT ${projects.id} FROM ${projects} WHERE ${projects.name} LIKE '%Lotus%' OR ${projects.name} LIKE '%Louts%' OR ${projects.name} LIKE '%لوتس%') AND ${items.warehouseId} IN (SELECT ${warehouses.id} FROM ${warehouses} WHERE ${warehouses.name} LIKE '%مرتجع%' OR ${warehouses.name} LIKE '%مرتجعات%' OR ${warehouses.name} LIKE '%return%'))`;
  if (input.conditionFilter === "used_return") conditions.push(usedReturnCondition);
  if (input.conditionFilter === "new") conditions.push(not(usedReturnCondition));
  const lowCondition = or(
    and(
      gt(items.reorderLevel, "0"),
      lte(items.currentStock, items.reorderLevel)
    ),
    and(lte(items.reorderLevel, "0"), lte(items.currentStock, "0"))
  )!;
  if (input.stockFilter === "low") conditions.push(lowCondition);
  if (input.stockFilter === "healthy") conditions.push(not(lowCondition));
  const whereClause = conditions.length ? and(...conditions) : undefined;
  const orderBy =
    input.sortBy === "code"
      ? asc(items.code)
      : input.sortBy === "stock"
        ? desc(items.currentStock)
        : asc(items.name);
  const [rows, totalRows] = await Promise.all([
    db
      .select()
      .from(items)
      .where(whereClause)
      .orderBy(orderBy, desc(items.updatedAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ total: count() }).from(items).where(whereClause),
  ]);
  const total = Number(totalRows[0]?.total ?? 0);
  const projectMetaRows = rows.length
    ? await db.select({ id: projects.id, name: projects.name }).from(projects).where(inArray(projects.id, rows.map(item => item.projectId).filter((id): id is number => id != null)))
    : [];
  const projectNames = new Map(projectMetaRows.map(row => [row.id, row.name]));
  for (const item of rows) {
    const projectName = projectNames.get(item.projectId ?? -1) ?? "";
    (item as any).projectName = projectName;
    (item as any).condition = null;
  }
  const itemCodes = rows.map(item => item.code);
  const [warehouseBalanceRows, additionRows, disbursementRows] = await Promise.all([
    rows.length
      ? db
          .select({
            itemId: itemWarehouseBalances.itemId,
            warehouseId: itemWarehouseBalances.warehouseId,
            currentStock: itemWarehouseBalances.currentStock,
          })
          .from(itemWarehouseBalances)
          .where(inArray(itemWarehouseBalances.itemId, rows.map(item => item.id)))
      : Promise.resolve([]),
    rows.length
      ? db
          .select({
            projectId: additions.projectId,
            warehouseId: additions.warehouseId,
            itemCode: additions.itemCode,
            quantity: additions.quantity,
            intakeType: additions.intakeType,
            itemCondition: additions.itemCondition,
          })
          .from(additions)
          .where(
            and(
              inArray(additions.itemCode, itemCodes),
              allowedWarehouseIds.length
                ? inArray(additions.warehouseId, allowedWarehouseIds)
                : undefined,
              projectId != null ? eq(additions.projectId, projectId) : undefined
            )
          )
      : Promise.resolve([]),
    rows.length
      ? db
          .select({
            projectId: disbursements.projectId,
            itemCode: disbursements.itemCode,
            quantity: disbursements.quantity,
            eznNum: disbursements.eznNum,
            disburseType: disbursements.disburseType,
            notes: disbursements.notes,
          })
          .from(disbursements)
          .where(
            and(
              inArray(disbursements.itemCode, itemCodes),
              allowedWarehouseIds.length
                ? inArray(disbursements.warehouseId, allowedWarehouseIds)
                : undefined,
              projectId != null ? eq(disbursements.projectId, projectId) : undefined
            )
          )
      : Promise.resolve([]),
  ]);
  const normalDisbursements = disbursementRows.filter(
    row =>
      !isAccountOnlyDisbursement(row) &&
      !isReturnDisbursement(row)
  );
  const itemsWithMovementTotals = resolveItemListMovementTotals(
    rows,
    additionRows,
    normalDisbursements
  );
  const resolvedItems = resolveItemListCurrentStocks(
    itemsWithMovementTotals,
    warehouseBalanceRows,
    allowedWarehouseIds
  );
  const usedAssetItemKeys = new Set(
    additionRows
      .filter(row => row.intakeType === "used_asset" || Boolean(row.itemCondition?.trim()))
      .map(row => `${row.projectId ?? "null"}:${row.warehouseId ?? "null"}:${row.itemCode}`)
  );
  for (const item of resolvedItems) {
    (item as any).condition = usedAssetItemKeys.has(`${item.projectId ?? "null"}:${item.warehouseId ?? "null"}:${item.code}`)
      ? "used_return"
      : null;
  }
  return {
    items: resolvedItems,
    total,
    page,
    pageSize,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function listItemCategories(
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  const projectCondition = projectId != null ? eq(items.projectId, projectId) : undefined;
  const rows = allowedWarehouseIds.length
    ? await db
        .selectDistinct({ category: items.category })
        .from(items)
        .innerJoin(
          itemWarehouseBalances,
          eq(itemWarehouseBalances.itemId, items.id)
        )
        .where(
          and(
            inArray(itemWarehouseBalances.warehouseId, allowedWarehouseIds),
            projectCondition
          )
        )
        .orderBy(asc(items.category))
    : await db
        .selectDistinct({ category: items.category })
        .from(items)
        .where(projectCondition)
        .orderBy(asc(items.category));
  return rows.map(row => row.category || "بدون تصنيف");
}

export async function getItemById(id: number) {
  const db = await requireDb();
  const rows = await db.select().from(items).where(eq(items.id, id)).limit(1);
  return rows[0];
}

type ItemCardReturnRow = {
  itemCode?: string | null;
  eznNum?: string | number | null;
  date?: string | null;
  quantity?: string | number | null;
  customerId?: number | null;
  fromCustomerId?: number | null;
};

function isSameItemCardReturn(left: ItemCardReturnRow, right: ItemCardReturnRow) {
  const leftPermit = String(left.eznNum ?? "").trim();
  const rightPermit = String(right.eznNum ?? "").trim();
  const leftItemCode = String(left.itemCode ?? "").trim().toUpperCase();
  const rightItemCode = String(right.itemCode ?? "").trim().toUpperCase();
  const leftDate = String(left.date ?? "").trim().slice(0, 10);
  const rightDate = String(right.date ?? "").trim().slice(0, 10);
  const leftQuantity = Math.round(Math.abs(Number(left.quantity ?? 0)) * 1000);
  const rightQuantity = Math.round(Math.abs(Number(right.quantity ?? 0)) * 1000);
  const leftCustomer = left.customerId ?? left.fromCustomerId ?? null;
  const rightCustomer = right.customerId ?? right.fromCustomerId ?? null;

  return Boolean(
    leftPermit &&
      leftItemCode &&
      leftDate &&
      leftPermit === rightPermit &&
      leftItemCode === rightItemCode &&
      leftDate === rightDate &&
      Number.isFinite(leftQuantity) &&
      leftQuantity > 0 &&
      leftQuantity === rightQuantity &&
      (leftCustomer === null || rightCustomer === null || leftCustomer === rightCustomer)
  );
}

/** Keep a return shown once when the same permit was stored in both legacy disbursements and transfers. */
export function dedupeItemCardReturns<T extends ItemCardReturnRow>(rows: T[]): T[] {
  return rows.filter((row, index) =>
    rows.findIndex(candidate => isSameItemCardReturn(candidate, row)) === index
  );
}
/** إذن 18 التاريخي تسوية حسابية ولا يمثل حركة مخزون فعلية. */
export function isAccountOnlyDisbursement(row: { eznNum?: string | number | null } | null | undefined) {
  return String(row?.eznNum ?? "").trim() === "18";
}
export function resolveItemCardMovementProjectId(
  projectId: number | null | undefined,
  itemProjectId: number | null | undefined
) {
  return projectId ?? itemProjectId ?? null;
}
export async function getItemCard(
  itemId: number,
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  const itemConditions = [
    eq(items.id, itemId),
    allowedWarehouseIds.length ? inArray(items.warehouseId, allowedWarehouseIds) : undefined,
    projectId != null ? eq(items.projectId, projectId) : undefined,
  ].filter(Boolean);
  const itemRows = await db
    .select()
    .from(items)
    .where(and(...(itemConditions as any[])))
    .limit(1);
  const item = itemRows[0];
  if (!item) return undefined;
  const movementProjectId = resolveItemCardMovementProjectId(projectId, item.projectId);
  const additionWhere = and(
    eq(additions.itemCode, item.code),
    allowedWarehouseIds.length ? inArray(additions.warehouseId, allowedWarehouseIds) : undefined,
    movementProjectId != null ? eq(additions.projectId, movementProjectId) : undefined
  );
  const disbursementWhere = and(
    eq(disbursements.itemCode, item.code),
    allowedWarehouseIds.length ? inArray(disbursements.warehouseId, allowedWarehouseIds) : undefined,
    movementProjectId != null ? eq(disbursements.projectId, movementProjectId) : undefined
  );
  const transferWhere = and(
    eq(transfers.itemCode, item.code),
    allowedWarehouseIds.length
      ? or(
          inArray(transfers.fromWarehouseId, allowedWarehouseIds),
          inArray(transfers.toWarehouseId, allowedWarehouseIds)
        )
      : undefined,
    movementProjectId != null ? eq(transfers.projectId, movementProjectId) : undefined
  );
  const [additionRows, disbursementRows, transferRows, balanceRows] = await Promise.all([
    db
      .select()
      .from(additions)
      .where(additionWhere)
      .orderBy(desc(additions.id)),
    db
      .select()
      .from(disbursements)
      .where(disbursementWhere)
      .orderBy(desc(disbursements.id)),
    db
      .select()
      .from(transfers)
      .where(transferWhere)
      .orderBy(desc(transfers.id)),
    db
      .select({
        warehouseId: itemWarehouseBalances.warehouseId,
        currentStock: itemWarehouseBalances.currentStock,
      })
      .from(itemWarehouseBalances)
      .where(eq(itemWarehouseBalances.itemId, item.id)),
  ]);
  const legacyReturnDisbursements = disbursementRows.filter(row => !isAccountOnlyDisbursement(row) && isReturnDisbursement(row));
  const normalDisbursements = disbursementRows.filter(row => !isAccountOnlyDisbursement(row) && !isReturnDisbursement(row));
  const buildingIds = Array.from(new Set(normalDisbursements.map(row => Number(row.buildingId)).filter(id => Number.isInteger(id) && id > 0)));
  const customerIds = Array.from(new Set([
    ...normalDisbursements.map(row => Number(row.customerId)),
    ...transferRows.flatMap(row => [Number(row.fromCustomerId), Number(row.toCustomerId)]),
  ].filter(id => Number.isInteger(id) && id > 0)));
  const supplierIds = Array.from(new Set(additionRows.map(row => Number(row.supplierId)).filter(id => Number.isInteger(id) && id > 0)));
  const [buildingRows, customerRows, supplierRows] = await Promise.all([
    buildingIds.length ? db.select({ id: buildings.id, name: buildings.name, code: buildings.code }).from(buildings).where(inArray(buildings.id, buildingIds)) : Promise.resolve([]),
    customerIds.length ? db.select({ id: customers.id, name: customers.name }).from(customers).where(inArray(customers.id, customerIds)) : Promise.resolve([]),
    supplierIds.length ? db.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).where(inArray(suppliers.id, supplierIds)) : Promise.resolve([]),
  ]);
  const buildingById = new Map(buildingRows.map(row => [row.id, row]));
  const customerById = new Map(customerRows.map(row => [row.id, row.name]));
  const supplierById = new Map(supplierRows.map(row => [row.id, row.name]));
  const enrichedAdditions = additionRows.map(row => ({ ...row, supplier: row.supplier || (row.supplierId ? supplierById.get(row.supplierId) : null) || null }));
  const enrichedDisbursements = normalDisbursements.map(row => {
    const building = row.buildingId ? buildingById.get(row.buildingId) : undefined;
    const customerName = row.customerId ? customerById.get(row.customerId) : undefined;
    return {
      ...row,
      destination: row.destination || customerName || row.store || null,
      customer: customerName || null,
      buildingName: building?.name || building?.code || null,
      buildingCode: building?.code || null,
    };
  });
  const enrichedTransfers = transferRows.map(row => ({
    ...row,
    fromCustomer: row.fromCustomerId ? customerById.get(row.fromCustomerId) || null : null,
    toCustomer: row.toCustomerId ? customerById.get(row.toCustomerId) || null : null,
  }));
  const returnTransfers = enrichedTransfers.filter(row => isReturnTransfer(row.transferType));
  const returns = [
    ...returnTransfers,
    ...legacyReturnDisbursements.map(row => ({
      ...row,
      transferType: "مرتجع من عميل",
      quantity: String(Math.abs(Number(row.quantity ?? 0))),
      totalValue: String(Math.abs(Number(row.totalValue ?? 0))),
      fromStore: row.destination || row.store || null,
      toStore: "المخزن",
    })),
  ];
  return {
    item: {
      ...item,
      currentStock: resolveItemCardCurrentStock(
        item.currentStock,
        balanceRows,
        allowedWarehouseIds
      ),
    },
    additions: enrichedAdditions,
    // لا نعرض إذن المرتجع القديم مرة ثانية كصرف.
    disbursements: enrichedDisbursements,
    returns: dedupeItemCardReturns(returns),
    transfers: enrichedTransfers,
  };
}

export async function getMainWarehouseItemCards(
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  // «المخزن الرئيسي» مفهوم داخل المشروع: هو المخزن صاحب الرقم 1 في نفس المشروع،
  // وليس المعرّف 1 عالميًا (فالمعرّف 1 يخص المشروع الافتراضي فقط).
  const mainWarehouseId =
    projectId == null
      ? 1
      : (
          await db
            .select({ id: warehouses.id })
            .from(warehouses)
            .where(and(eq(warehouses.projectId, projectId), eq(warehouses.slot, 1)))
            .limit(1)
        )[0]?.id;
  if (mainWarehouseId == null) return [];
  const warehouseItems = await db
    .select()
    .from(items)
    .where(
      and(
        eq(items.warehouseId, mainWarehouseId),
        projectId != null ? eq(items.projectId, projectId) : undefined
      )
    )
    .orderBy(desc(items.updatedAt));
  return Promise.all(
    warehouseItems.map(item => getItemCard(item.id, allowedWarehouseIds, projectId))
  );
}

export async function getWarehouseItemCards(
  warehouseId: number,
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  const warehouseItems = await db
    .select({ item: items, warehouseStock: itemWarehouseBalances.currentStock })
    .from(itemWarehouseBalances)
    .innerJoin(items, eq(items.id, itemWarehouseBalances.itemId))
    .where(
      and(
        eq(itemWarehouseBalances.warehouseId, warehouseId),
        projectId != null ? eq(items.projectId, projectId) : undefined
      )
    )
    .orderBy(desc(items.updatedAt));
  return Promise.all(
    warehouseItems.map(async row => {
      const card = await getItemCard(row.item.id, allowedWarehouseIds, projectId);
      return card
        ? { ...card, item: { ...card.item, currentStock: row.warehouseStock } }
        : undefined;
    })
  );
}

export async function getItemByCode(
  code: string,
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  const rows = await db
    .select()
    .from(items)
    .where(
      and(
        eq(items.code, normalizeItemCode(code)),
        projectId != null ? eq(items.projectId, projectId) : undefined
      )
    )
    .limit(1);
  const item = rows[0];
  if (!item) return undefined;

  const balanceConditions = [
    eq(itemWarehouseBalances.itemId, item.id),
    allowedWarehouseIds.length
      ? inArray(itemWarehouseBalances.warehouseId, allowedWarehouseIds)
      : undefined,
  ].filter(Boolean);
  const warehouseBalanceRows = await db
    .select({
      itemId: itemWarehouseBalances.itemId,
      warehouseId: itemWarehouseBalances.warehouseId,
      currentStock: itemWarehouseBalances.currentStock,
    })
    .from(itemWarehouseBalances)
    .where(and(...balanceConditions));

  return resolveItemListCurrentStocks(
    [item],
    warehouseBalanceRows,
    allowedWarehouseIds
  )[0];
}

function normalizeItemSpecOrThrow(input: ItemSpecInput) {
  try {
    return normalizeItemSpec(input);
  } catch (error) {
    if (error instanceof ItemSpecError) {
      throw new InventoryError("BAD_REQUEST", error.message);
    }
    throw error;
  }
}

export async function createItem(input: {
  code?: string;
  warehouseId?: number | null;
  name: string;
  itemStatus?: string;
  initialStock?: number;
  reorderLevel?: number;
  category?: string | null;
  unit?: string | null;
  palletAreaM2?: number | string | null;
  quantityPerCarton?: number | string | null;
  unitPrice?: number;
  imageKey?: string | null;
  imageUrl?: string | null;
  projectId?: number | null;
  itemType?: ItemType | null;
  sizeLengthCm?: number | string | null;
  sizeWidthCm?: number | string | null;
  tone?: string | null;
  thicknessCm?: number | string | null;
  specGroupKey?: string | null;
  tilesPerCarton?: number | string | null;
  areaPerCarton?: number | string | null;
  cartonsPerPallet?: number | string | null;
}) {
  const db = await requireDb();
  const name = normalizeItemName(input.name);
  const initial = toScaled(input.initialStock);
  const reorder = toScaled(input.reorderLevel);
  const unitPrice = toMoneyScaled(input.unitPrice);
  const spec = normalizeItemSpecOrThrow(input);
  if (initial < 0 || reorder < 0 || unitPrice < 0) {
    throw new InventoryError("BAD_REQUEST", "لا يمكن أن تكون الكميات سالبة");
  }

  try {
    return await db.transaction(async (tx: any) => {
      const projectId = await resolveWriteProjectId(tx, input.projectId);
      const warehouse = await resolveWarehouseId(
        tx,
        input.warehouseId,
        null,
        projectId
      );
      const code =
        input.code?.trim() || (await nextItemCode(tx, warehouse.id, projectId));
      normalizeItemCode(code);
      const result = await tx.insert(items).values({
        code,
        warehouseId: warehouse.id,
        projectId,
        name,
        itemStatus: input.itemStatus?.trim() || "جديد",
        initialStock: fromScaled(initial),
        incomingStock: "0.000",
        outgoingStock: "0.000",
        currentStock: fromScaled(initial),
        reorderLevel: fromScaled(reorder),
        category: input.category?.trim() || null,
        unit: input.unit?.trim() || null,
        palletAreaM2: input.palletAreaM2 == null ? null : fromScaled(toScaled(input.palletAreaM2)),
        quantityPerCarton: input.quantityPerCarton == null ? null : fromScaled(toScaled(input.quantityPerCarton)),
        unitPrice: fromMoneyScaled(unitPrice),
        imageKey: input.imageKey?.trim() || null,
        imageUrl: input.imageUrl?.trim() || null,
        itemType: spec.itemType,
        sizeLengthCm: spec.sizeLengthCm,
        sizeWidthCm: spec.sizeWidthCm,
        tone: spec.tone,
        thicknessCm: spec.thicknessCm,
        specGroupKey: spec.specGroupKey,
        tilesPerCarton: input.tilesPerCarton == null ? null : fromScaled(toScaled(input.tilesPerCarton)),
        areaPerCarton: input.areaPerCarton == null ? null : fromScaled(toScaled(input.areaPerCarton)),
        cartonsPerPallet: input.cartonsPerPallet == null ? null : toPositiveInteger(input.cartonsPerPallet),
      });
      const itemId = resultInsertId(result);
      if (initial)
        await applyWarehouseBalanceDelta(tx, itemId, warehouse.id, initial);
      else
        await tx
          .insert(itemWarehouseBalances)
          .values({ itemId, warehouseId: warehouse.id, currentStock: "0.000" });
      const rows = await tx
        .select()
        .from(items)
        .where(eq(items.id, itemId))
        .limit(1);
      return rows[0];
    });
  } catch (error: any) {
    if (error?.code === "ER_DUP_ENTRY") {
      throw new InventoryError("CONFLICT", `كود الصنف مستخدم بالفعل`);
    }
    throw error;
  }
}

export async function importItems(
  input: Array<{
    code: string;
    name: string;
    initialStock?: number;
    reorderLevel?: number;
    category?: string | null;
    unit?: string | null;
    unitPrice?: number;
    itemType?: ItemType | null;
    sizeLengthCm?: number | string | null;
    sizeWidthCm?: number | string | null;
    tone?: string | null;
    thicknessCm?: number | string | null;
    specGroupKey?: string | null;
    tilesPerCarton?: number | string | null;
    areaPerCarton?: number | string | null;
    cartonsPerPallet?: number | string | null;
  }>,
  projectId?: number | null
) {
  const db = await requireDb();
  const seen = new Set<string>();
  const normalizedRows = input.map((row, index) => {
    const code = normalizeItemCode(row.code);
    const name = normalizeItemName(row.name);
    if (seen.has(code)) {
      throw new InventoryError(
        "CONFLICT",
        `الكود ${code} مكرر داخل ملف الاستيراد في الصف ${index + 1}`
      );
    }
    seen.add(code);
    const initial = toScaled(row.initialStock);
    const reorder = toScaled(row.reorderLevel);
    const unitPrice = toMoneyScaled(row.unitPrice);
    if (initial < 0 || reorder < 0 || unitPrice < 0) {
      throw new InventoryError(
        "BAD_REQUEST",
        `كميات سالبة في صف الاستيراد ${index + 1}`
      );
    }
    let spec;
    try {
      spec = normalizeItemSpec(row);
    } catch (error) {
      if (error instanceof ItemSpecError) {
        throw new InventoryError(
          "BAD_REQUEST",
          `${error.message} (صف الاستيراد ${index + 1})`
        );
      }
      throw error;
    }
    const hasSpecInput =
      row.itemType != null ||
      row.sizeLengthCm != null ||
      row.sizeWidthCm != null ||
      row.tone != null ||
      row.thicknessCm != null ||
      row.specGroupKey != null;
    return {
      code,
      name,
      initial,
      reorder,
      unitPrice,
      category: row.category?.trim() || null,
      unit: row.unit?.trim() || null,
      spec,
      tilesPerCarton: row.tilesPerCarton == null ? null : fromScaled(toScaled(row.tilesPerCarton)),
      areaPerCarton: row.areaPerCarton == null ? null : fromScaled(toScaled(row.areaPerCarton)),
      cartonsPerPallet: row.cartonsPerPallet == null ? null : toPositiveInteger(row.cartonsPerPallet),
      hasSpecInput,
    };
  });

  return db.transaction(async (tx: any) => {
    const writeProjectId = await resolveWriteProjectId(tx, projectId);
    const defaultWarehouse = await resolveWarehouseId(tx, undefined, null, writeProjectId);
    let created = 0;
    let updated = 0;
    for (const row of normalizedRows) {
      const existingRows = await tx
        .select()
        .from(items)
        .where(
          writeProjectId == null
            ? eq(items.code, row.code)
            : and(eq(items.code, row.code), eq(items.projectId, writeProjectId))
        )
        .limit(1)
        .for("update");
      const existing = existingRows[0];
      if (!existing) {
        const result = await tx.insert(items).values({
          code: row.code,
          warehouseId: defaultWarehouse.id,
          name: row.name,
          initialStock: fromScaled(row.initial),
          incomingStock: "0.000",
          outgoingStock: "0.000",
          currentStock: fromScaled(row.initial),
          reorderLevel: fromScaled(row.reorder),
          category: row.category,
          unit: row.unit,
          unitPrice: fromMoneyScaled(row.unitPrice),
          projectId: writeProjectId,
          itemType: row.spec.itemType,
          sizeLengthCm: row.spec.sizeLengthCm,
          sizeWidthCm: row.spec.sizeWidthCm,
          tone: row.spec.tone,
          thicknessCm: row.spec.thicknessCm,
          specGroupKey: row.spec.specGroupKey,
          tilesPerCarton: row.tilesPerCarton,
          areaPerCarton: row.areaPerCarton,
          cartonsPerPallet: row.cartonsPerPallet,
        });
        const itemId = resultInsertId(result);
        await tx.insert(itemWarehouseBalances).values({
          itemId,
          warehouseId: defaultWarehouse.id,
          currentStock: fromScaled(row.initial),
        });
        created += 1;
        continue;
      }

      // لا نغيّر أرصدة صنف لديه حركات؛ الاستيراد يحدّث الدليل فقط حتى لا تتكرر الحركات.
      // حقول المواصفات تُحدَّث فقط عند تمريرها صراحةً حتى لا تُمسح مواصفات صنف قائم.
      await tx
        .update(items)
        .set({
          name: row.name,
          reorderLevel: fromScaled(row.reorder),
          category: row.category,
          unit: row.unit,
          unitPrice: fromMoneyScaled(row.unitPrice),
          ...(row.hasSpecInput
            ? {
                itemType: row.spec.itemType,
                sizeLengthCm: row.spec.sizeLengthCm,
                sizeWidthCm: row.spec.sizeWidthCm,
                tone: row.spec.tone,
                thicknessCm: row.spec.thicknessCm,
                specGroupKey: row.spec.specGroupKey,
              }
            : {}),
          ...(row.tilesPerCarton !== null || row.areaPerCarton !== null || row.cartonsPerPallet !== null
            ? { tilesPerCarton: row.tilesPerCarton, areaPerCarton: row.areaPerCarton, cartonsPerPallet: row.cartonsPerPallet }
            : {}),
        })
        .where(eq(items.id, existing.id));
      updated += 1;
    }
    return { created, updated, total: normalizedRows.length };
  });
}

export async function updateItem(input: {
  id: number;
  code?: string;
  warehouseId?: number | null;
  name?: string;
  itemStatus?: string;
  initialStock?: number;
  reorderLevel?: number;
  category?: string | null;
  unit?: string | null;
  palletAreaM2?: number | string | null;
  quantityPerCarton?: number | string | null;
  unitPrice?: number;
  imageKey?: string | null;
  imageUrl?: string | null;
  itemType?: ItemType | null;
  sizeLengthCm?: number | string | null;
  sizeWidthCm?: number | string | null;
  tone?: string | null;
  thicknessCm?: number | string | null;
  specGroupKey?: string | null;
  tilesPerCarton?: number | string | null;
  areaPerCarton?: number | string | null;
  cartonsPerPallet?: number | string | null;
}) {
  const db = await requireDb();
  return db.transaction(async (tx: any) => {
    const current = await getItemByIdForUpdate(tx, input.id);
    const updates: Record<string, unknown> = {};
    const currentWarehouse = await resolveWarehouseId(
      tx,
      current.warehouseId,
      null,
      current.projectId
    );
    let stockWarehouse = currentWarehouse;

    // ندمج الحقول المُرسلة مع القيم الحالية ثم نتحقق من التوافق على الخادم.
    const spec = normalizeItemSpecOrThrow({
      itemType:
        input.itemType !== undefined
          ? input.itemType
          : ((current.itemType ?? "general") as ItemType),
      sizeLengthCm:
        input.sizeLengthCm !== undefined
          ? input.sizeLengthCm
          : current.sizeLengthCm,
      sizeWidthCm:
        input.sizeWidthCm !== undefined ? input.sizeWidthCm : current.sizeWidthCm,
      tone: input.tone !== undefined ? input.tone : current.tone,
      thicknessCm:
        input.thicknessCm !== undefined
          ? input.thicknessCm
          : current.thicknessCm,
      specGroupKey:
        input.specGroupKey !== undefined
          ? input.specGroupKey
          : current.specGroupKey,
    });
    updates.itemType = spec.itemType;
    updates.sizeLengthCm = spec.sizeLengthCm;
    updates.sizeWidthCm = spec.sizeWidthCm;
    updates.tone = spec.tone;
    updates.thicknessCm = spec.thicknessCm;
    updates.specGroupKey = spec.specGroupKey;
    if (input.tilesPerCarton !== undefined) updates.tilesPerCarton = input.tilesPerCarton == null ? null : fromScaled(toScaled(input.tilesPerCarton));
    if (input.areaPerCarton !== undefined) updates.areaPerCarton = input.areaPerCarton == null ? null : fromScaled(toScaled(input.areaPerCarton));
    if (input.cartonsPerPallet !== undefined) updates.cartonsPerPallet = input.cartonsPerPallet == null ? null : toPositiveInteger(input.cartonsPerPallet);
    if (input.quantityPerCarton !== undefined) updates.quantityPerCarton = input.quantityPerCarton == null ? null : fromScaled(toScaled(input.quantityPerCarton));
    if (input.palletAreaM2 !== undefined) updates.palletAreaM2 = input.palletAreaM2 == null ? null : fromScaled(toScaled(input.palletAreaM2));

    if (input.code !== undefined) updates.code = normalizeItemCode(input.code);
    if (input.name !== undefined) updates.name = normalizeItemName(input.name);
    if (input.itemStatus !== undefined) updates.itemStatus = input.itemStatus.trim() || "جديد";
    if (input.warehouseId !== undefined) {
      const nextWarehouse = await resolveWarehouseId(
        tx,
        input.warehouseId,
        null,
        current.projectId
      );
      if (
        nextWarehouse.id !== currentWarehouse.id &&
        toScaled(current.currentStock) > 0
      ) {
        throw new InventoryError(
          "CONFLICT",
          "لا يمكن تغيير مخزن صنف له رصيد. استخدم تحويل المخزون لنقل الكمية بين المخازن."
        );
      }
      updates.warehouseId = nextWarehouse.id;
      stockWarehouse = nextWarehouse;
    }
    if (input.reorderLevel !== undefined) {
      const reorder = toScaled(input.reorderLevel);
      if (reorder < 0)
        throw new InventoryError(
          "BAD_REQUEST",
          "حد الطلب لا يمكن أن يكون سالباً"
        );
      updates.reorderLevel = fromScaled(reorder);
    }
    if (input.category !== undefined)
      updates.category = input.category?.trim() || null;
    if (input.unit !== undefined) updates.unit = input.unit?.trim() || null;
    if (input.unitPrice !== undefined) {
      const unitPrice = toMoneyScaled(input.unitPrice);
      if (unitPrice < 0)
        throw new InventoryError(
          "BAD_REQUEST",
          "سعر الوحدة لا يمكن أن يكون سالباً"
        );
      updates.unitPrice = fromMoneyScaled(unitPrice);
    }
    if (input.imageKey !== undefined)
      updates.imageKey = input.imageKey?.trim() || null;
    if (input.imageUrl !== undefined)
      updates.imageUrl = input.imageUrl?.trim() || null;

    if (input.initialStock !== undefined) {
      const nextInitial = toScaled(input.initialStock);
      const delta = nextInitial - toScaled(current.initialStock);
      const nextCurrent = toScaled(current.currentStock) + delta;
      if (nextInitial < 0 || nextCurrent < 0) {
        throw new InventoryError(
          "CONFLICT",
          "تعديل الرصيد الأولي سينتج عنه رصيد سالب"
        );
      }
      updates.initialStock = fromScaled(nextInitial);
      updates.currentStock = fromScaled(nextCurrent);
      await applyWarehouseBalanceDelta(
        tx,
        current.id,
        stockWarehouse.id,
        delta
      );
    }

    if (
      stockWarehouse.id !== currentWarehouse.id &&
      input.initialStock === undefined
    ) {
      const balanceRows = await tx
        .select()
        .from(itemWarehouseBalances)
        .where(
          and(
            eq(itemWarehouseBalances.itemId, current.id),
            eq(itemWarehouseBalances.warehouseId, stockWarehouse.id)
          )
        )
        .limit(1)
        .for("update");
      if (!balanceRows[0])
        await tx.insert(itemWarehouseBalances).values({
          itemId: current.id,
          warehouseId: stockWarehouse.id,
          currentStock: "0.000",
        });
    }

    if (Object.keys(updates).length > 0) {
      try {
        await tx.update(items).set(updates).where(eq(items.id, input.id));
      } catch (error: any) {
        if (error?.code === "ER_DUP_ENTRY") {
          throw new InventoryError("CONFLICT", "كود الصنف مستخدم بالفعل");
        }
        throw error;
      }
    }
    const rows = await tx
      .select()
      .from(items)
      .where(eq(items.id, input.id))
      .limit(1);
    return rows[0];
  });
}

export async function updateItemImage(
  id: number,
  imageKey: string | null,
  imageUrl: string | null
) {
  const db = await requireDb();
  await db.update(items).set({ imageKey, imageUrl }).where(eq(items.id, id));
  return getItemById(id);
}

export async function updateAdditionDocumentImage(
  id: number,
  imageKey: string,
  imageUrl: string
) {
  const db = await requireDb();
  const rows = await db
    .select({ id: additions.id })
    .from(additions)
    .where(eq(additions.id, id))
    .limit(1);
  if (!rows[0]) throw new InventoryError("NOT_FOUND", "سجل الإضافة غير موجود");
  await db
    .update(additions)
    .set({ documentImageKey: imageKey, documentImageUrl: imageUrl })
    .where(eq(additions.id, id));
  return { id, documentImageKey: imageKey, documentImageUrl: imageUrl };
}

export async function updateDisbursementDocumentImage(
  id: number,
  imageKey: string,
  imageUrl: string
) {
  const db = await requireDb();
  const rows = await db
    .select({ id: disbursements.id })
    .from(disbursements)
    .where(eq(disbursements.id, id))
    .limit(1);
  if (!rows[0]) throw new InventoryError("NOT_FOUND", "سجل الصرف غير موجود");
  await db
    .update(disbursements)
    .set({ documentImageKey: imageKey, documentImageUrl: imageUrl })
    .where(eq(disbursements.id, id));
  return { id, documentImageKey: imageKey, documentImageUrl: imageUrl };
}

export async function updateTransferDocumentImage(
  id: number,
  imageKey: string,
  imageUrl: string
) {
  const db = await requireDb();
  const rows = await db
    .select({ id: transfers.id })
    .from(transfers)
    .where(eq(transfers.id, id))
    .limit(1);
  if (!rows[0]) throw new InventoryError("NOT_FOUND", "سجل المرتجع غير موجود");
  await db
    .update(transfers)
    .set({ documentImageKey: imageKey, documentImageUrl: imageUrl })
    .where(eq(transfers.id, id));
  return { id, documentImageKey: imageKey, documentImageUrl: imageUrl };
}
export type MovementDocumentType = "addition" | "disbursement" | "transfer";
export async function clearMovementDocumentImage(
  type: MovementDocumentType,
  id: number
) {
  const db = await requireDb();
  const table =
    type === "addition"
      ? additions
      : type === "disbursement"
        ? disbursements
        : transfers;
  const rows = await db
    .select({ id: table.id, imageKey: table.documentImageKey })
    .from(table)
    .where(eq(table.id, id))
    .limit(1);
  if (!rows[0])
    throw new InventoryError(
      "NOT_FOUND",
      type === "addition"
        ? "سجل الإضافة غير موجود"
        : type === "disbursement"
          ? "سجل الصرف غير موجود"
          : "سجل التحويل غير موجود"
    );
  await db
    .update(table)
    .set({ documentImageKey: null, documentImageUrl: null })
    .where(eq(table.id, id));
  return { id, imageKey: rows[0].imageKey ?? null, cleared: true };
}
export async function deleteItem(id: number) {
  const db = await requireDb();
  return db.transaction(async (tx: any) => {
    const current = await getItemByIdForUpdate(tx, id);
    if (
      toScaled(current.incomingStock) !== 0 ||
      toScaled(current.outgoingStock) !== 0 ||
      toScaled(current.currentStock) !== toScaled(current.initialStock)
    ) {
      throw new InventoryError(
        "CONFLICT",
        "لا يمكن حذف صنف لديه حركات مخزون مسجلة"
      );
    }
    await tx.delete(items).where(eq(items.id, id));
    return { id };
  });
}

export async function listAdditions(
  limit = 100,
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  const conditions = [visibleMovementCondition(additions, "addition")];
  if (allowedWarehouseIds.length)
    conditions.push(inArray(additions.warehouseId, allowedWarehouseIds));
  if (projectId != null) conditions.push(eq(additions.projectId, projectId));
  return db
    .select()
    .from(additions)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(additions.id))
    .limit(limit);
}

export async function listAdditionsByPermit(
  permitNumber: string,
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  const normalizedPermit = permitNumber.trim();
  if (!normalizedPermit) return [];
  const conditions: any[] = [eq(additions.eznNum, normalizedPermit), visibleMovementCondition(additions, "addition")];
  if (allowedWarehouseIds.length) conditions.push(inArray(additions.warehouseId, allowedWarehouseIds));
  conditions.push(projectId == null ? isNull(additions.projectId) : eq(additions.projectId, projectId));
  return db.select().from(additions).where(and(...conditions)).orderBy(asc(additions.id));
}
export async function getMovementWarehouseIds(
  type: "addition" | "disbursement" | "transfer",
  id: number
) {
  const db = await requireDb();
  if (type === "addition") {
    const rows = await db
      .select({ warehouseId: additions.warehouseId })
      .from(additions)
      .where(eq(additions.id, id))
      .limit(1);
    return rows[0] ? [rows[0].warehouseId] : [];
  }
  if (type === "disbursement") {
    const rows = await db
      .select({ warehouseId: disbursements.warehouseId })
      .from(disbursements)
      .where(eq(disbursements.id, id))
      .limit(1);
    return rows[0] ? [rows[0].warehouseId] : [];
  }
  const rows = await db
    .select({
      fromWarehouseId: transfers.fromWarehouseId,
      toWarehouseId: transfers.toWarehouseId,
    })
    .from(transfers)
    .where(eq(transfers.id, id))
    .limit(1);
  return rows[0] ? [rows[0].fromWarehouseId, rows[0].toWarehouseId] : [];
}

/**
 * يعيد معرف المشروع لكل مخزن مطلوب. تُستخدم للتحقق من أن المخازن الممرّرة
 * في أي عملية كتابة تنتمي فعلًا إلى المشروع النشط.
 */
export async function getWarehouseProjectIds(warehouseIds: number[]) {
  const uniqueIds = Array.from(new Set(warehouseIds.filter(id => Number.isInteger(id) && id > 0)));
  if (!uniqueIds.length) return [] as Array<{ id: number; projectId: number | null }>;
  const db = await requireDb();
  return db
    .select({ id: warehouses.id, projectId: warehouses.projectId })
    .from(warehouses)
    .where(inArray(warehouses.id, uniqueIds));
}

/** يعيد معرف المشروع المسجّل على حركة مخزنية، أو undefined إذا لم توجد. */
export async function getMovementProjectId(
  type: "addition" | "disbursement" | "transfer",
  id: number
): Promise<number | null | undefined> {
  const db = await requireDb();
  if (type === "addition") {
    const rows = await db.select({ projectId: additions.projectId }).from(additions).where(eq(additions.id, id)).limit(1);
    return rows[0] ? rows[0].projectId : undefined;
  }
  if (type === "disbursement") {
    const rows = await db.select({ projectId: disbursements.projectId }).from(disbursements).where(eq(disbursements.id, id)).limit(1);
    return rows[0] ? rows[0].projectId : undefined;
  }
  const rows = await db.select({ projectId: transfers.projectId }).from(transfers).where(eq(transfers.id, id)).limit(1);
  return rows[0] ? rows[0].projectId : undefined;
}

export async function getBuildingProjectId(id: number): Promise<number | null | undefined> {
  const db = await requireDb();
  const rows = await db.select({ projectId: buildings.projectId }).from(buildings).where(eq(buildings.id, id)).limit(1);
  return rows[0] ? rows[0].projectId : undefined;
}

export type MovementPageInput = {
  /** Client-side cache identity only; server routers still derive scope from the session. */
  projectId?: number;
  page?: number;
  pageSize?: number;
  itemSearch?: string;
  permitSearch?: string;
  purposeSearch?: string;
  transferTypeSearch?: string;
  fromDate?: string;
  toDate?: string;
  supplierId?: number;
};

export function normalizeMovementPageInput(input: MovementPageInput) {
  return {
    page: Math.max(1, Math.floor(input.page ?? 1)),
    pageSize: Math.min(100, Math.max(10, Math.floor(input.pageSize ?? 50))),
  };
}

export function normalizeMovementPageTotals(
  row:
    | { total?: unknown; totalQuantity?: unknown; totalValue?: unknown }
    | undefined
) {
  return {
    total: Number(row?.total ?? 0),
    totalQuantity: Number(row?.totalQuantity ?? 0),
    totalValue: Number(row?.totalValue ?? 0),
  };
}

export async function listAdditionsPaged(
  input: MovementPageInput,
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  const { page, pageSize } = normalizeMovementPageInput(input);
  const conditions: any[] = [visibleMovementCondition(additions, "addition")];
  const itemSearch = input.itemSearch?.trim();
  const permitSearch = input.permitSearch?.trim();
  const purposeSearch = input.purposeSearch?.trim();
  if (itemSearch) {
    const pattern = `%${itemSearch}%`;
    conditions.push(
      or(like(additions.itemCode, pattern), like(additions.itemName, pattern))
    );
  }
  if (permitSearch)
    conditions.push(like(additions.eznNum, `%${permitSearch}%`));
  if (purposeSearch)
    conditions.push(like(additions.purpose, `%${purposeSearch}%`));
  if (input.supplierId)
    conditions.push(eq(additions.supplierId, input.supplierId));
  if (input.fromDate) conditions.push(gte(additions.date, input.fromDate));
  if (input.toDate) conditions.push(lte(additions.date, input.toDate));
  if (projectId != null) conditions.push(eq(additions.projectId, projectId));
  if (allowedWarehouseIds.length)
    conditions.push(inArray(additions.warehouseId, allowedWarehouseIds));
  const whereClause = conditions.length ? and(...conditions) : undefined;
  const [rows, totalRows] = await Promise.all([
    db
      .select()
      .from(additions)
      .where(whereClause)
      .orderBy(desc(additions.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db
      .select({
        total: count(),
        totalQuantity: sum(additions.quantity),
        totalValue: sum(additions.totalValue),
      })
      .from(additions)
      .where(whereClause),
  ]);
  const totals = normalizeMovementPageTotals(totalRows[0]);
  return {
    rows,
    ...totals,
    page,
    pageSize,
    pageCount: Math.max(1, Math.ceil(totals.total / pageSize)),
  };
}

export async function listSupplierAccount(
  supplierId: number,
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  const where = and(
    eq(additions.supplierId, supplierId),
    visibleMovementCondition(additions, "addition"),
    allowedWarehouseIds.length ? inArray(additions.warehouseId, allowedWarehouseIds) : undefined,
    projectId != null ? eq(additions.projectId, projectId) : undefined
  );
  return db.select().from(additions).where(where).orderBy(desc(additions.id));
}
export function buildCustomerTransferAccountRows(transferRows: Array<any>, customerId: number) {
  return transferRows.map(row => {
    const isSource = row.fromCustomerId === customerId;
    const isCustomerToCustomer = isCustomerTransfer(row.transferType);
    const isReturn = isReturnTransfer(row.transferType) || isCustomerToCustomer;
    return {
      ...row,
      customerId,
      transferType: isCustomerToCustomer ? "customer_transfer" : row.transferType,
      destination: isCustomerToCustomer
        ? (isSource ? `تحويل إلى جهة ${row.toCustomerId}` : `تحويل من جهة ${row.fromCustomerId}`)
        : isReturn
          ? "مرتجع إلى المخزن"
          : isSource
            ? `تحويل إلى جهة ${row.toCustomerId}`
            : `تحويل من جهة ${row.fromCustomerId}`,
      quantity: isSource ? String(-Number(row.quantity)) : String(row.quantity),
      totalValue: isSource ? String(-Number(row.totalValue ?? 0)) : String(row.totalValue ?? 0),
      warehouseId: null,
      disburseType: isCustomerToCustomer ? "تحويل من عميل إلى عميل" : isReturn ? "مرتجع من العميل" : "تحويل بين جهات الصرف",
    };
  });
}
export function normalizeCustomerAccountDisbursement<T extends { eznNum?: string | number | null; quantity?: unknown; totalValue?: unknown; disburseType?: string | null; notes?: string | null }>(row: T) {
  if (!isReturnDisbursement(row)) {
    if (Number(row.quantity ?? 0) < 0)
      return {
        ...row,
        quantity: String(-Math.abs(Number(row.quantity ?? 0))),
        totalValue: String(-Math.abs(Number(row.totalValue ?? 0))),
        disburseType: row.disburseType || "صرف تصحيح",
      };
    return row;
  }
  return {
    ...row,
    transferType: "مرتجع من عميل",
    quantity: String(-Math.abs(Number(row.quantity ?? 0))),
    totalValue: String(-Math.abs(Number(row.totalValue ?? 0))),
    disburseType: row.disburseType || "مرتجع من العميل",
  };
}
export async function listCustomerAccount(
  customerId: number,
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  const where = and(
    eq(disbursements.customerId, customerId),
    visibleMovementCondition(disbursements, "disbursement"),
    allowedWarehouseIds.length ? inArray(disbursements.warehouseId, allowedWarehouseIds) : undefined,
    projectId != null ? eq(disbursements.projectId, projectId) : undefined
  );
  const disbursementRows = await db.select().from(disbursements).where(where);
  const normalizedDisbursementRows = disbursementRows.map(normalizeCustomerAccountDisbursement);
  const transferWhere = and(
    or(eq(transfers.fromCustomerId, customerId), eq(transfers.toCustomerId, customerId)),
    visibleMovementCondition(transfers, "transfer"),
    projectId != null ? eq(transfers.projectId, projectId) : undefined
  );
  const transferRows = await db.select().from(transfers).where(transferWhere);
  const syntheticRows = buildCustomerTransferAccountRows(transferRows, customerId);
  return [...normalizedDisbursementRows, ...syntheticRows].sort((a, b) => Number(b.id) - Number(a.id));
}

export async function getPermitDetails(
  permitNumber: string,
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  const normalizedPermit = permitNumber.trim();
  if (!normalizedPermit) return { permitNumber: normalizedPermit, additions: [], disbursements: [], transfers: [] };

  const additionWhere = allowedWarehouseIds.length
    ? and(eq(additions.eznNum, normalizedPermit), visibleMovementCondition(additions, "addition"), inArray(additions.warehouseId, allowedWarehouseIds), projectId != null ? eq(additions.projectId, projectId) : undefined)
    : projectId != null
      ? and(eq(additions.eznNum, normalizedPermit), visibleMovementCondition(additions, "addition"), eq(additions.projectId, projectId))
      : and(eq(additions.eznNum, normalizedPermit), visibleMovementCondition(additions, "addition"));
  const disbursementWhere = allowedWarehouseIds.length
    ? and(eq(disbursements.eznNum, normalizedPermit), visibleMovementCondition(disbursements, "disbursement"), inArray(disbursements.warehouseId, allowedWarehouseIds), projectId != null ? eq(disbursements.projectId, projectId) : undefined)
    : projectId != null
      ? and(eq(disbursements.eznNum, normalizedPermit), visibleMovementCondition(disbursements, "disbursement"), eq(disbursements.projectId, projectId))
      : and(eq(disbursements.eznNum, normalizedPermit), visibleMovementCondition(disbursements, "disbursement"));
  const transferWhere = allowedWarehouseIds.length
    ? and(eq(transfers.eznNum, normalizedPermit), visibleMovementCondition(transfers, "transfer"), or(inArray(transfers.fromWarehouseId, allowedWarehouseIds), inArray(transfers.toWarehouseId, allowedWarehouseIds)), projectId != null ? eq(transfers.projectId, projectId) : undefined)
    : projectId != null
      ? and(eq(transfers.eznNum, normalizedPermit), visibleMovementCondition(transfers, "transfer"), eq(transfers.projectId, projectId))
      : and(eq(transfers.eznNum, normalizedPermit), visibleMovementCondition(transfers, "transfer"));

  const [additionRows, disbursementRows, transferRows] = await Promise.all([
    db.select().from(additions).where(additionWhere).orderBy(asc(additions.id)),
    db.select().from(disbursements).where(disbursementWhere).orderBy(asc(disbursements.id)),
    db.select().from(transfers).where(transferWhere).orderBy(asc(transfers.id)),
  ]);
  return { permitNumber: normalizedPermit, additions: additionRows, disbursements: disbursementRows, transfers: transferRows };
}

async function additionPermitExists(tx: any, eznNum: string, projectId: number | null, excludeId?: number) {
  const rows = await tx
    .select({ id: additions.id })
    .from(additions)
    .where(
      and(
        eq(additions.eznNum, eznNum.trim()),
        projectId == null ? isNull(additions.projectId) : eq(additions.projectId, projectId),
        excludeId ? not(eq(additions.id, excludeId)) : undefined
      )
    )
    .limit(1);
  return Boolean(rows[0]);
}

export async function hasAdditionPermitNumber(eznNum: string, projectId?: number | null, excludeId?: number) {
  const db = await requireDb();
  const writeProjectId = await resolveWriteProjectId(db, projectId);
  return additionPermitExists(db, eznNum, writeProjectId, excludeId);
}

export async function createAddition(input: {
  date: string;
  eznNum: string;
  itemCode?: string;
  itemName?: string;
  unit?: string | null;
  store?: string | null;
  warehouseId?: number | null;
  quantity: number;
  purpose?: string | null;
  supplier?: string | null;
  supplierId?: number | null;
  category?: string | null;
  unitPrice?: number;
  intakeType?: "purchase" | "used_asset";
  sourceLocation?: string | null;
  itemCondition?: string | null;
  notes?: string | null;
  clientRequestId?: string | null;
  projectId?: number | null;
}) {
  const db = await requireDb();
  const quantity = toScaled(input.quantity);
  if (quantity <= 0)
    throw new InventoryError(
      "BAD_REQUEST",
      "كمية الإضافة يجب أن تكون أكبر من صفر"
    );
  const clientRequestId = input.clientRequestId?.trim() || null;

  return db.transaction(async (tx: any) => {
    if (clientRequestId) {
      const existing = await tx
        .select()
        .from(additions)
        .where(eq(additions.clientRequestId, clientRequestId))
        .limit(1)
        .for("update");
      if (existing[0]) return existing[0];
    }
    const writeProjectId = await resolveWriteProjectId(tx, input.projectId);
    const warehouse = await resolveWarehouseId(
      tx,
      input.warehouseId,
      input.store,
      writeProjectId
    );
    let item = input.itemCode?.trim()
      ? await getItemForUpdate(tx, normalizeItemCode(input.itemCode), writeProjectId)
      : undefined;
    if (!item) {
      const name = normalizeItemName(input.itemName ?? "");
      if (!name) throw new InventoryError("BAD_REQUEST", "اكتب اسم الصنف الجديد ليتم توليد الكود تلقائياً");
      const code = await nextItemCode(tx, warehouse.id, writeProjectId);
      const initialUnitPrice = toMoneyScaled(input.unitPrice ?? 0);
      const created = await tx.insert(items).values({
        code,
        warehouseId: warehouse.id,
        projectId: writeProjectId,
        name,
        initialStock: "0.000",
        incomingStock: "0.000",
        outgoingStock: "0.000",
        currentStock: "0.000",
        reorderLevel: "0.000",
        category: input.category?.trim() || null,
        unit: input.unit?.trim() || null,
        unitPrice: fromMoneyScaled(initialUnitPrice),
        imageKey: null,
        imageUrl: null,
      });
      const itemId = resultInsertId(created);
      await tx.insert(itemWarehouseBalances).values({ itemId, warehouseId: warehouse.id, currentStock: "0.000" });
      const createdRows = await tx.select().from(items).where(eq(items.id, itemId)).limit(1);
      item = createdRows[0];
      if (!item) throw new InventoryError("UNAVAILABLE", "تعذر إنشاء الصنف الجديد");
    }
    const unitPrice = toMoneyScaled(input.unitPrice ?? item.unitPrice);
    const totalValue = calculateTotalValue(unitPrice, quantity);
    await applyStockDelta(tx, item, {
      incoming: quantity,
      outgoing: 0,
      current: quantity,
    });
    await applyWarehouseBalanceDelta(tx, item.id, warehouse.id, quantity);
    const result = await tx.insert(additions).values({
      date: input.date.trim(),
      eznNum: input.eznNum.trim(),
      itemCode: item.code,
      itemName: item.name,
      store: input.store?.trim() || null,
      warehouseId: warehouse.id,
      quantity: fromScaled(quantity),
      unitPrice: fromMoneyScaled(unitPrice),
      totalValue: fromMoneyScaled(totalValue),
      intakeType: input.intakeType ?? "purchase",
      sourceLocation: input.sourceLocation?.trim() || null,
      itemCondition: input.itemCondition?.trim() || null,
      purpose: input.purpose?.trim() || null,
      notes: input.notes?.trim() || null,
      supplier: input.supplier?.trim() || null,
      supplierId: input.supplierId ?? null,
      category: input.category?.trim() || item.category || null,
      clientRequestId,
      projectId: writeProjectId,
    });
    const id = resultInsertId(result);
    const rows = await tx
      .select()
      .from(additions)
      .where(eq(additions.id, id))
      .limit(1);
    return rows[0];
  });
}

export async function createAdditionBatch(input: {
  date: string;
  eznNum: string;
  store?: string | null;
  warehouseId?: number | null;
  purpose?: string | null;
  supplier?: string | null;
  supplierId?: number | null;
  category?: string | null;
  intakeType?: "purchase" | "used_asset";
  sourceLocation?: string | null;
  itemCondition?: string | null;
  notes?: string | null;
  clientRequestId: string;
  projectId?: number | null;
  userId: number;
  userName?: string | null;
  lines: Array<{ itemCode: string; quantity: number; unitPrice?: number; warehouseId?: number }>;
}) {
  const db = await requireDb();
  const batchKey = input.clientRequestId.trim();
  if (!batchKey) throw new InventoryError("BAD_REQUEST", "مفتاح الإذن مطلوب");
  if (batchKey.length > 48) throw new InventoryError("BAD_REQUEST", "مفتاح الإذن أطول من المسموح");
  if (input.lines.length < 2 || input.lines.length > 50)
    throw new InventoryError("BAD_REQUEST", "يجب أن يحتوي الإذن على بندين إلى 50 بنداً");

  const normalizedLines = input.lines.map(line => ({
    ...line,
    itemCode: normalizeItemCode(line.itemCode),
    quantity: toScaled(line.quantity),
    warehouseId: line.warehouseId ?? input.warehouseId ?? null,
  }));
  if (normalizedLines.some(line => !line.itemCode || line.quantity <= 0))
    throw new InventoryError("BAD_REQUEST", "أدخل كود صنف وكمية موجبة لكل بند");
  if (new Set(normalizedLines.map(line => line.itemCode)).size !== normalizedLines.length)
    throw new InventoryError("BAD_REQUEST", "الصنف مكرر في الإذن؛ اجمع كمياته في بند واحد");

  const requestIds = normalizedLines.map((_, index) => `${batchKey}-line-${index + 1}`);
  return db.transaction(async (tx: any) => {
    const writeProjectId = await resolveWriteProjectId(tx, input.projectId);
    const warehouses = await Promise.all(normalizedLines.map(line => resolveWarehouseId(tx, line.warehouseId, input.store, writeProjectId)));
    const existing = await tx
      .select()
      .from(additions)
      .where(inArray(additions.clientRequestId, requestIds))
      .for("update");
    if (existing.length) {
      const existingByRequestId = new Map(existing.map((row: any) => [row.clientRequestId, row]));
      const ordered = requestIds.map(requestId => existingByRequestId.get(requestId));
      const sameRequest = ordered.length === normalizedLines.length && ordered.every((row: any, index) => {
        const line = normalizedLines[index];
        return row && Number(row.projectId ?? 0) === Number(writeProjectId ?? 0) &&
          row.date === input.date.trim() && row.eznNum === input.eznNum.trim() &&
          row.itemCode === line.itemCode && toScaled(row.quantity) === line.quantity &&
          Number(row.warehouseId) === Number(warehouses[index].id) &&
          row.store === warehouses[index].name && row.purpose === (input.purpose?.trim() || null) &&
          row.supplier === (input.supplier?.trim() || null) &&
          row.intakeType === (input.intakeType ?? "purchase") &&
          row.sourceLocation === (input.sourceLocation?.trim() || null) &&
          row.itemCondition === (input.itemCondition?.trim() || null) &&
          row.notes === (input.notes?.trim() || null) &&
          (line.unitPrice === undefined || toMoneyScaled(row.unitPrice) === toMoneyScaled(line.unitPrice));
      });
      if (sameRequest) return { items: ordered, count: ordered.length, idempotent: true };
      throw new InventoryError("CONFLICT", "مفتاح إذن الإضافة مستخدم لطلب آخر أو حُفظ جزء غير متوقع منه");
    }

    const lockedItems = new Map<string, any>();
    for (const code of Array.from(new Set(normalizedLines.map(line => line.itemCode))).sort())
      lockedItems.set(code, await getItemForUpdate(tx, code, writeProjectId));

    const created: any[] = [];
    for (let index = 0; index < normalizedLines.length; index += 1) {
      const line = normalizedLines[index];
      const item = lockedItems.get(line.itemCode);
      const unitPrice = toMoneyScaled(line.unitPrice ?? item.unitPrice);
      const totalValue = calculateTotalValue(unitPrice, line.quantity);
      const updatedItem = await applyStockDelta(tx, item, { incoming: line.quantity, outgoing: 0, current: line.quantity }); lockedItems.set(line.itemCode, updatedItem);
      const warehouse = warehouses[index];
      await applyWarehouseBalanceDelta(tx, item.id, warehouse.id, line.quantity);
      const insertResult = await tx.insert(additions).values({
        date: input.date.trim(),
        eznNum: input.eznNum.trim(),
        itemCode: item.code,
        itemName: item.name,
        store: warehouse.name,
        warehouseId: warehouse.id,
        quantity: fromScaled(line.quantity),
        unitPrice: fromMoneyScaled(unitPrice),
        totalValue: fromMoneyScaled(totalValue),
        intakeType: input.intakeType ?? "purchase",
        sourceLocation: input.sourceLocation?.trim() || null,
        itemCondition: input.itemCondition?.trim() || null,
        purpose: input.purpose?.trim() || null,
        notes: input.notes?.trim() || null,
        supplier: input.supplier?.trim() || null,
        supplierId: input.supplierId ?? null,
        category: input.category?.trim() || item.category || null,
        clientRequestId: requestIds[index],
        projectId: writeProjectId,
      });
      const id = resultInsertId(insertResult);
      const row = (await tx.select().from(additions).where(eq(additions.id, id)).limit(1))[0];
      await tx.insert(auditLogs).values({
        userId: input.userId,
        userName: input.userName ?? null,
        action: "create_batch",
        entity: "addition",
        entityId: String(id),
        details: JSON.stringify({ snapshot: row, batchPermit: input.eznNum.trim(), batchKey, lineNumber: index + 1, lineCount: normalizedLines.length, warehouseId: warehouse.id }),
      });
      created.push(row);
    }
    return { items: created, count: created.length, idempotent: false };
  });
}

export async function updateAddition(input: {
  id: number;
  date?: string;
  eznNum?: string;
  itemCode?: string;
  store?: string | null;
  warehouseId?: number | null;
  quantity?: number;
  purpose?: string | null;
  supplier?: string | null;
  supplierId?: number | null;
  category?: string | null;
  unitPrice?: number;
  intakeType?: "purchase" | "used_asset";
  sourceLocation?: string | null;
  itemCondition?: string | null;
  notes?: string | null;
}) {
  const db = await requireDb();
  return db.transaction(async (tx: any) => {
    const oldRows = await tx
      .select()
      .from(additions)
      .where(eq(additions.id, input.id))
      .limit(1)
      .for("update");
    const old = oldRows[0];
    if (!old) throw new InventoryError("NOT_FOUND", "سجل الإضافة غير موجود");
    await assertMovementNotCanceled(tx, "addition", input.id);
    const oldCode = old.itemCode;
    const nextCode = normalizeItemCode(input.itemCode ?? oldCode);
    const oldQuantity = toScaled(old.quantity);
    const nextQuantity =
      input.quantity === undefined ? oldQuantity : toScaled(input.quantity);
    if (nextQuantity <= 0)
      throw new InventoryError(
        "BAD_REQUEST",
        "كمية الإضافة يجب أن تكون أكبر من صفر"
      );

    // تعديل التاريخ/البيانات فقط على إذن قديم: لا نلمس الرصيد ولا نرفض
    // بسبب مخزن قديم بلا warehouseId أو صنف اتغير كوده بعد التسجيل.
    const warehouseUnchanged = (input.warehouseId ?? old.warehouseId) === old.warehouseId;
    const oldWarehouseSafe = await resolveWarehouseForUpdate(tx, old.warehouseId, old.store, old.projectId);
    const nextWarehouseSafe = warehouseUnchanged
      ? oldWarehouseSafe
      : await resolveWarehouseId(tx, input.warehouseId ?? old.warehouseId, input.store === undefined ? old.store : input.store, old.projectId);
    const stockAffectingChangeSafe =
      oldCode !== nextCode ||
      oldQuantity !== nextQuantity ||
      (oldWarehouseSafe != null && nextWarehouseSafe != null && oldWarehouseSafe.id !== nextWarehouseSafe.id) ||
      (oldWarehouseSafe == null && nextWarehouseSafe != null && !warehouseUnchanged);
    if (!stockAffectingChangeSafe) {
      const item = await getItemForMovementUpdate(tx, nextCode, old.projectId, old.itemName);
      const unitPriceSafe = toMoneyScaled(input.unitPrice ?? old.unitPrice);
      const totalValueSafe = calculateTotalValue(unitPriceSafe, nextQuantity);
      const updatesSafe: Partial<InsertAddition> = {
        date: input.date?.trim() ?? old.date,
        eznNum: input.eznNum?.trim() ?? old.eznNum,
        itemCode: nextCode,
        itemName: item.name,
        store: input.store === undefined ? old.store : input.store?.trim() || null,
        warehouseId: nextWarehouseSafe?.id ?? old.warehouseId ?? null,
        quantity: fromScaled(nextQuantity),
        unitPrice: fromMoneyScaled(unitPriceSafe),
        totalValue: fromMoneyScaled(totalValueSafe),
        intakeType: input.intakeType === undefined ? old.intakeType ?? "purchase" : input.intakeType,
        sourceLocation: input.sourceLocation === undefined ? old.sourceLocation : input.sourceLocation?.trim() || null,
        itemCondition: input.itemCondition === undefined ? old.itemCondition : input.itemCondition?.trim() || null,
        purpose: input.purpose === undefined ? old.purpose : input.purpose?.trim() || null,
        supplier: input.supplier === undefined ? old.supplier : input.supplier?.trim() || null,
        supplierId: input.supplierId === undefined ? old.supplierId : (input.supplierId ?? null),
        category: input.category === undefined ? old.category : input.category?.trim() || null,
        notes: input.notes === undefined ? old.notes : input.notes?.trim() || null,
      };
      await tx.update(additions).set(updatesSafe).where(eq(additions.id, input.id));
      const rowsSafe = await tx.select().from(additions).where(eq(additions.id, input.id)).limit(1);
      return rowsSafe[0];
    }

    const codes = Array.from(new Set([oldCode, nextCode])).sort();
    const lockedItems = new Map<string, any>();
    for (const code of codes)
      lockedItems.set(code, await getItemForUpdate(tx, code, old.projectId));
    const oldWarehouse = await resolveWarehouseId(
      tx,
      old.warehouseId,
      old.store,
      old.projectId
    );
    const nextWarehouse = await resolveWarehouseId(
      tx,
      input.warehouseId ?? old.warehouseId,
      input.store === undefined ? old.store : input.store,
      old.projectId
    );
    const stockAffectingChange =
      oldCode !== nextCode ||
      oldQuantity !== nextQuantity ||
      oldWarehouse.id !== nextWarehouse.id;

    if (stockAffectingChange && oldCode === nextCode) {
      await applyStockDelta(tx, lockedItems.get(oldCode), {
        incoming: nextQuantity - oldQuantity,
        outgoing: 0,
        current: nextQuantity - oldQuantity,
      });
    } else if (stockAffectingChange) {
      await applyStockDelta(tx, lockedItems.get(oldCode), {
        incoming: -oldQuantity,
        outgoing: 0,
        current: -oldQuantity,
      });
      await applyStockDelta(tx, lockedItems.get(nextCode), {
        incoming: nextQuantity,
        outgoing: 0,
        current: nextQuantity,
      });
    }

    if (stockAffectingChange) {
      await applyWarehouseBalanceDelta(
        tx,
        lockedItems.get(oldCode).id,
        oldWarehouse.id,
        -oldQuantity
      );
      await applyWarehouseBalanceDelta(
        tx,
        lockedItems.get(nextCode).id,
        nextWarehouse.id,
        nextQuantity
      );
    }

    const nextItem = lockedItems.get(nextCode);
    const unitPrice = toMoneyScaled(input.unitPrice ?? old.unitPrice);
    const totalValue = calculateTotalValue(unitPrice, nextQuantity);
    const updates: Partial<InsertAddition> = {
      date: input.date?.trim() ?? old.date,
      eznNum: input.eznNum?.trim() ?? old.eznNum,
      itemCode: nextCode,
      itemName: nextItem.name,
      store:
        input.store === undefined ? old.store : input.store?.trim() || null,
      warehouseId: nextWarehouse.id,
      quantity: fromScaled(nextQuantity),
      unitPrice: fromMoneyScaled(unitPrice),
      totalValue: fromMoneyScaled(totalValue),
      intakeType:
        input.intakeType === undefined
          ? old.intakeType ?? "purchase"
          : input.intakeType,
      sourceLocation:
        input.sourceLocation === undefined
          ? old.sourceLocation
          : input.sourceLocation?.trim() || null,
      itemCondition:
        input.itemCondition === undefined
          ? old.itemCondition
          : input.itemCondition?.trim() || null,
      purpose:
        input.purpose === undefined
          ? old.purpose
          : input.purpose?.trim() || null,
      supplier:
        input.supplier === undefined
          ? old.supplier
          : input.supplier?.trim() || null,
      supplierId:
        input.supplierId === undefined
          ? old.supplierId
          : (input.supplierId ?? null),
      category:
        input.category === undefined
          ? old.category
          : input.category?.trim() || null,
      notes:
        input.notes === undefined ? old.notes : input.notes?.trim() || null,
    };
    await tx.update(additions).set(updates).where(eq(additions.id, input.id));
    const rows = await tx
      .select()
      .from(additions)
      .where(eq(additions.id, input.id))
      .limit(1);
    return rows[0];
  });
}

export async function updateAdditionPermit(input: {
  id: number; date: string; eznNum: string; store?: string | null; warehouseId?: number | null;
  purpose?: string | null; supplier?: string | null; supplierId?: number | null; category?: string | null;
  intakeType?: "purchase" | "used_asset"; sourceLocation?: string | null; itemCondition?: string | null; notes?: string | null;
  projectId?: number | null; lines: Array<{ itemCode: string; quantity: number; unitPrice?: number }>;
}) {
  const db = await requireDb();
  if (!input.lines.length) throw new InventoryError("BAD_REQUEST", "يجب أن يحتوي إذن الإضافة على بند واحد على الأقل");
  return db.transaction(async (tx: any) => {
    const projectCondition = input.projectId == null ? isNull(additions.projectId) : eq(additions.projectId, input.projectId);
    const primary = (await tx.select().from(additions).where(and(eq(additions.id, input.id), projectCondition)).limit(1).for("update"))[0];
    if (!primary) throw new InventoryError("NOT_FOUND", "سجل الإضافة غير موجود في المشروع الحالي");
    const oldRows = await tx.select().from(additions).where(and(eq(additions.eznNum, primary.eznNum), projectCondition)).orderBy(asc(additions.id)).for("update");
    for (const row of oldRows) await assertMovementNotCanceled(tx, "addition", row.id);
    const lines = input.lines.map(line => ({ itemCode: normalizeItemCode(line.itemCode), quantity: toScaled(line.quantity), unitPrice: line.unitPrice }));
    if (lines.some(line => line.quantity <= 0)) throw new InventoryError("BAD_REQUEST", "كمية كل بند يجب أن تكون أكبر من صفر");
    if (new Set(lines.map(line => line.itemCode)).size !== lines.length) throw new InventoryError("BAD_REQUEST", "لا يمكن تكرار الصنف داخل الإذن");
    // تعديل التاريخ أو البيانات الوصفية فقط: إذا بقيت البنود والكميات
    // والمخزن كما هي، لا نلمس الأرصدة إطلاقًا. المسار القديم كان يسحب
    // الكمية ثم يعيدها، فكان يُرفض على الأذونات القديمة عندما يكون
    // الرصيد الحالي أقل من كمية الإذن بسبب صرف لاحق.
    const warehouseUnchangedEarly = (input.warehouseId ?? primary.warehouseId) === primary.warehouseId;
    const targetWarehouseEarly = warehouseUnchangedEarly
      ? await resolveWarehouseForUpdate(tx, primary.warehouseId, input.store === undefined ? primary.store : input.store, input.projectId)
      : await resolveWarehouseId(tx, input.warehouseId ?? primary.warehouseId, input.store === undefined ? primary.store : input.store, input.projectId);
    const oldByCode = new Map(oldRows.map((row: any) => [row.itemCode, row]));
    const oldByCodeTyped = oldByCode as Map<string, any>;
    const codesEarlyTyped = Array.from(new Set<string>(oldRows.map((row: any) => String(row.itemCode ?? "")))).sort();
    const stockUnchanged =
      oldRows.length === lines.length &&
      lines.every(line => {
        const oldRow = oldByCodeTyped.get(line.itemCode);
        if (!oldRow) return false;
        if (toScaled(oldRow.quantity) !== line.quantity) return false;
        return true;
      }) &&
      oldRows.every((row: any) => {
        if (targetWarehouseEarly == null) return warehouseUnchangedEarly;
        if (row.warehouseId != null) return row.warehouseId === targetWarehouseEarly.id;
        // حركات قديمة بلا warehouseId: المخزن محسوب من الاسم أو الافتراضي،
        // فالمقارنة الصحيحة تكون عبر الحل نفسه لا عبر اسم النص وحده.
        return row.store?.trim() === (input.store === undefined ? primary.store?.trim() : input.store?.trim() || null);
      });
    if (stockUnchanged) {
      const codesEarly = codesEarlyTyped;
      const itemsEarly = new Map<string, any>();
      for (const code of codesEarly) {
        const oldRowForCode = oldByCodeTyped.get(code);
        itemsEarly.set(code, await getItemForMovementUpdate(tx, code, input.projectId, oldRowForCode?.itemName));
      }
      const sharedEarly = { date: input.date.trim(), eznNum: input.eznNum.trim(), store: input.store?.trim() || null, warehouseId: targetWarehouseEarly?.id ?? primary.warehouseId ?? null, purpose: input.purpose?.trim() ?? primary.purpose ?? null, supplier: input.supplier?.trim() ?? primary.supplier ?? null, supplierId: input.supplierId ?? primary.supplierId ?? null, category: input.category?.trim() ?? primary.category ?? null, intakeType: input.intakeType ?? primary.intakeType ?? "purchase", sourceLocation: input.sourceLocation?.trim() ?? primary.sourceLocation ?? null, itemCondition: input.itemCondition?.trim() ?? primary.itemCondition ?? null, notes: input.notes?.trim() ?? primary.notes ?? null, projectId: primary.projectId };
      for (const row of oldRows) {
        const item = itemsEarly.get(row.itemCode);
        const line = lines.find(entry => entry.itemCode === row.itemCode)!;
        const unitPrice = toMoneyScaled(line.unitPrice ?? row.unitPrice);
        await tx.update(additions).set({ ...sharedEarly, itemCode: item.code, itemName: item.name, quantity: fromScaled(line.quantity), unitPrice: fromMoneyScaled(unitPrice), totalValue: fromMoneyScaled(calculateTotalValue(unitPrice, line.quantity)) }).where(eq(additions.id, row.id));
      }
      return tx.select().from(additions).where(and(eq(additions.eznNum, input.eznNum.trim()), projectCondition)).orderBy(asc(additions.id));
    }
    const codes = Array.from(new Set([...oldRows.map((row: any) => row.itemCode), ...lines.map(line => line.itemCode)])).sort();
    const lockedItems = new Map<string, any>();
    for (const code of codes) lockedItems.set(code, await getItemForUpdate(tx, code, input.projectId));
    for (const row of oldRows) {
      const item = lockedItems.get(row.itemCode);
      const warehouse = await resolveWarehouseId(tx, row.warehouseId, row.store, input.projectId);
      const quantity = toScaled(row.quantity);
      await applyStockDelta(tx, item, { incoming: -quantity, outgoing: 0, current: -quantity });
      await applyWarehouseBalanceDelta(tx, item.id, warehouse.id, -quantity);
    }
    const targetWarehouse = await resolveWarehouseId(tx, input.warehouseId ?? primary.warehouseId, input.store === undefined ? primary.store : input.store, input.projectId);
    for (const line of lines) {
      const item = lockedItems.get(line.itemCode);
      await applyStockDelta(tx, item, { incoming: line.quantity, outgoing: 0, current: line.quantity });
      await applyWarehouseBalanceDelta(tx, item.id, targetWarehouse.id, line.quantity);
    }
    const first = lines[0];
    const shared = { date: input.date.trim(), eznNum: input.eznNum.trim(), store: input.store?.trim() || null, warehouseId: targetWarehouse.id, purpose: input.purpose?.trim() ?? primary.purpose ?? null, supplier: input.supplier?.trim() ?? primary.supplier ?? null, supplierId: input.supplierId ?? primary.supplierId ?? null, category: input.category?.trim() ?? primary.category ?? null, intakeType: input.intakeType ?? primary.intakeType ?? "purchase", sourceLocation: input.sourceLocation?.trim() ?? primary.sourceLocation ?? null, itemCondition: input.itemCondition?.trim() ?? primary.itemCondition ?? null, notes: input.notes?.trim() ?? primary.notes ?? null, projectId: primary.projectId };
    const secondaryIds = oldRows.filter((row: any) => row.id !== input.id).map((row: any) => row.id);
    if (secondaryIds.length) await tx.delete(additions).where(inArray(additions.id, secondaryIds));
    const firstItem = lockedItems.get(first.itemCode);
    const firstPrice = toMoneyScaled(first.unitPrice ?? primary.unitPrice);
    await tx.update(additions).set({ ...shared, itemCode: firstItem.code, itemName: firstItem.name, quantity: fromScaled(first.quantity), unitPrice: fromMoneyScaled(firstPrice), totalValue: fromMoneyScaled(calculateTotalValue(firstPrice, first.quantity)) }).where(eq(additions.id, input.id));
    for (const line of lines.slice(1)) {
      const item = lockedItems.get(line.itemCode);
      const unitPrice = toMoneyScaled(line.unitPrice ?? item.unitPrice);
      await tx.insert(additions).values({ ...shared, itemCode: item.code, itemName: item.name, quantity: fromScaled(line.quantity), unitPrice: fromMoneyScaled(unitPrice), totalValue: fromMoneyScaled(calculateTotalValue(unitPrice, line.quantity)), clientRequestId: null });
    }
    return tx.select().from(additions).where(and(eq(additions.eznNum, input.eznNum.trim()), projectCondition)).orderBy(asc(additions.id));
  });
}
type MovementCancellationActor = { userId: number; userName?: string | null };

function validateMovementCancellationReason(reason: string) {
  const value = reason.trim();
  if (value.length < 5) throw new InventoryError("BAD_REQUEST", "سبب الإلغاء مطلوب (5 أحرف على الأقل)");
  if (value.length > 1000) throw new InventoryError("BAD_REQUEST", "سبب الإلغاء أطول من الحد المسموح");
  return value;
}

function reversalPermitNumber(originalPermit: string, id: number) {
  const suffix = `-REV-${id}`;
  return `${String(originalPermit || "MOV").slice(0, 64 - suffix.length)}${suffix}`;
}

function movementCancellationNote(type: string, id: number, permit: string, reason: string) {
  return `إلغاء موثق للحركة ${type} #${id} (الإذن ${permit}). السبب: ${reason}`;
}

// الإلغاء الموثق لا يحذف الحركة من قاعدة البيانات؛ لذلك لا يجوز أن تظهر
// الحركة الأصلية أو قيدها العكسي في القوائم والتقارير والأرصدة.
function visibleMovementCondition(
  table: typeof additions | typeof disbursements | typeof transfers,
  type: "addition" | "disbursement" | "transfer"
) {
  // بطلب المستخدم تظهر كل الحركات، بما فيها الأذونات الملغاة والقيود
  // العكسية، كما هي محفوظة في قاعدة البيانات. لا نحذف السجلات ولا نغير
  // الأرصدة؛ هذا الشرط المحايد يحافظ على بنية الاستعلامات الحالية فقط.
  return sql`1 = 1`;
}

async function assertMovementNotCanceled(tx: any, type: "addition" | "disbursement" | "transfer", id: number) {
  const rows = await tx
    .select({ id: auditLogs.id })
    .from(auditLogs)
    .where(and(eq(auditLogs.action, "cancel_movement"), eq(auditLogs.entity, type), eq(auditLogs.entityId, String(id))))
    .limit(1);
  if (rows[0]) throw new InventoryError("CONFLICT", "تم إلغاء هذه الحركة بالفعل بقيد عكسي موثق");
}

async function writeMovementCancellationAudit(tx: any, input: {
  actor: MovementCancellationActor;
  type: "addition" | "disbursement" | "transfer";
  id: number;
  reason: string;
  original: unknown;
  reversal: unknown;
  balanceBefore?: string;
  balanceAfter?: string;
  warehouseId?: number | null;
  warehouseBefore?: string;
  warehouseAfter?: string;
}) {
  await tx.insert(auditLogs).values({
    userId: input.actor.userId,
    userName: input.actor.userName ?? null,
    action: "cancel_movement",
    entity: input.type,
    entityId: String(input.id),
    details: JSON.stringify({ reason: input.reason, originalSnapshot: input.original, reversalSnapshot: input.reversal, balanceBefore: input.balanceBefore, balanceAfter: input.balanceAfter, warehouseId: input.warehouseId, warehouseBefore: input.warehouseBefore, warehouseAfter: input.warehouseAfter }),
  });
}

export async function cancelAddition(input: { id: number; reason: string } & MovementCancellationActor) {
  const db = await requireDb();
  const reason = validateMovementCancellationReason(input.reason);
  return db.transaction(async (tx: any) => {
    const rows = await tx.select().from(additions).where(eq(additions.id, input.id)).limit(1).for("update");
    const addition = rows[0];
    if (!addition) throw new InventoryError("NOT_FOUND", "سجل الإضافة غير موجود");
    await assertMovementNotCanceled(tx, "addition", input.id);
    const item = await getItemForCancellation(tx, addition.itemCode, addition.projectId, addition.itemName);
    const warehouse = await resolveWarehouseId(
      tx,
      addition.warehouseId,
      addition.store,
      addition.projectId
    );
    const quantity = toScaled(addition.quantity);
    const stockBefore = toScaled(item.currentStock);
    const warehouseRows = await tx.select({ currentStock: itemWarehouseBalances.currentStock }).from(itemWarehouseBalances).where(and(eq(itemWarehouseBalances.itemId, item.id), eq(itemWarehouseBalances.warehouseId, warehouse.id))).limit(1).for("update");
    const warehouseBefore = toScaled(warehouseRows[0]?.currentStock ?? 0);
    await applyStockDelta(tx, item, { incoming: -quantity, outgoing: 0, current: -quantity });
    await applyWarehouseBalanceDelta(tx, item.id, warehouse.id, -quantity);
    const permit = reversalPermitNumber(addition.eznNum, input.id);
    const note = movementCancellationNote("الإضافة", input.id, addition.eznNum, reason);
    const insertResult = await tx.insert(additions).values({
      date: new Date().toISOString().slice(0, 10),
      eznNum: permit,
      itemCode: addition.itemCode,
      itemName: addition.itemName,
      store: addition.store,
      warehouseId: warehouse.id,
      quantity: fromScaled(-quantity),
      unitPrice: addition.unitPrice,
      totalValue: fromMoneyScaled(-toMoneyScaled(addition.totalValue)),
      purpose: note.slice(0, 500),
      supplier: addition.supplier,
      supplierId: addition.supplierId,
      category: addition.category,
      clientRequestId: `cancel-addition-${input.id}`,
      projectId: addition.projectId,
    });
    const reversalId = resultInsertId(insertResult);
    const reversalRows = await tx.select().from(additions).where(eq(additions.id, reversalId)).limit(1);
    const stockAfter = stockBefore - quantity;
    const warehouseAfter = warehouseBefore - quantity;
    await writeMovementCancellationAudit(tx, { actor: input, type: "addition", id: input.id, reason, original: addition, reversal: reversalRows[0], balanceBefore: fromScaled(stockBefore), balanceAfter: fromScaled(stockAfter), warehouseId: warehouse.id, warehouseBefore: fromScaled(warehouseBefore), warehouseAfter: fromScaled(warehouseAfter) });
    return { id: input.id, reversalId, permitNumber: permit, stockBefore: fromScaled(stockBefore), stockAfter: fromScaled(stockAfter), warehouseBefore: fromScaled(warehouseBefore), warehouseAfter: fromScaled(warehouseAfter) };
  });
}

export async function deleteAddition(_id: number): Promise<never> {
  throw new InventoryError("BAD_REQUEST", "الحذف المباشر للحركات متوقف؛ استخدم الإلغاء الموثق مع السبب");
}

/**
 * حذف نهائي لحركة أُلغيت مسبقًا.
 *
 * الإلغاء الموثق أنشأ قيدًا عكسيًا، لذلك حذف السجلين معًا لا يغير الرصيد
 * الصافي. نتحقق أولًا من وجود سجل الإلغاء والقيد العكسي، ثم نحذفهما داخل
 * transaction واحدة مع سجلات التدقيق المرتبطة بهما.
 */
export async function permanentlyDeleteCanceledMovement(
  type: "addition" | "disbursement" | "transfer",
  id: number,
) {
  const db = await requireDb();
  const table = type === "addition" ? additions : type === "disbursement" ? disbursements : transfers;
  const reversalPrefix = `cancel-${type}-${id}`;
  return db.transaction(async (tx: any) => {
    const originalRows = await tx.select().from(table).where(eq(table.id, id)).limit(1).for("update");
    const original = originalRows[0];
    if (!original) throw new InventoryError("NOT_FOUND", "الحركة الأصلية غير موجودة");

    const cancellationRows = await tx
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(and(eq(auditLogs.action, "cancel_movement"), eq(auditLogs.entity, type), eq(auditLogs.entityId, String(id))))
      .limit(1);
    if (!cancellationRows[0]) throw new InventoryError("CONFLICT", "لا يمكن الحذف النهائي إلا لحركة ملغاة موثقًا");

    const reversalRows = await tx
      .select()
      .from(table)
      .where(eq(table.clientRequestId, reversalPrefix))
      .for("update");
    if (!reversalRows.length) throw new InventoryError("CONFLICT", "القيد العكسي المرتبط بالحركة غير موجود؛ أوقفنا الحذف لحماية الرصيد");

    const ids = [id, ...reversalRows.map((row: any) => Number(row.id))];
    const imageKeys = [original.documentImageKey, ...reversalRows.map((row: any) => row.documentImageKey)].filter(Boolean);
    await tx.delete(auditLogs).where(and(eq(auditLogs.entity, type), inArray(auditLogs.entityId, ids.map(String))));
    await tx.delete(table).where(inArray(table.id, ids));
    return { type, originalId: id, deletedIds: ids, imageKeys };
  });
}

export async function listDisbursements(
  limit = 500,
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  const conditions = [visibleMovementCondition(disbursements, "disbursement")];
  if (allowedWarehouseIds.length)
    conditions.push(inArray(disbursements.warehouseId, allowedWarehouseIds));
  if (projectId != null)
    conditions.push(eq(disbursements.projectId, projectId));
  return db
    .select()
    .from(disbursements)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(disbursements.id))
    .limit(limit);
}

export async function listDisbursementsPaged(
  input: Omit<MovementPageInput, "supplierId"> & { customerId?: number },
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  const { page, pageSize } = normalizeMovementPageInput(input);
  const conditions: any[] = [visibleMovementCondition(disbursements, "disbursement")];
  const itemSearch = input.itemSearch?.trim();
  const permitSearch = input.permitSearch?.trim();
  const purposeSearch = input.purposeSearch
    ?.trim()
    ?.replace(/^مبنى\s+/, "")
    .trim();
  if (itemSearch) {
    const pattern = `%${itemSearch}%`;
    conditions.push(
      or(
        like(disbursements.itemCode, pattern),
        like(disbursements.itemName, pattern)
      )
    );
  }
  if (permitSearch)
    conditions.push(like(disbursements.eznNum, `%${permitSearch}%`));
  if (purposeSearch)
    conditions.push(like(disbursements.disburseType, `%${purposeSearch}%`));
  if (input.customerId)
    conditions.push(eq(disbursements.customerId, input.customerId));
  if (input.fromDate) conditions.push(gte(disbursements.date, input.fromDate));
  if (input.toDate) conditions.push(lte(disbursements.date, input.toDate));
  if (allowedWarehouseIds.length)
    conditions.push(inArray(disbursements.warehouseId, allowedWarehouseIds));
  if (projectId != null) conditions.push(eq(disbursements.projectId, projectId));
  const whereClause = conditions.length ? and(...conditions) : undefined;
  const [rows, totalRows] = await Promise.all([
    db
      .select()
      .from(disbursements)
      .where(whereClause)
      .orderBy(desc(disbursements.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db
      .select({
        total: count(),
        totalQuantity: sum(disbursements.quantity),
        totalValue: sum(disbursements.totalValue),
      })
      .from(disbursements)
      .where(whereClause),
  ]);
  const totals = normalizeMovementPageTotals(totalRows[0]);
  return {
    rows,
    ...totals,
    page,
    pageSize,
    pageCount: Math.max(1, Math.ceil(totals.total / pageSize)),
  };
}

export async function createDisbursement(input: {
  date: string;
  eznNum: string;
  itemCode: string;
  destination?: string | null;
  customerId?: number | null;
  buildingId?: number | null;
  quantity: number;
  notes?: string | null;
  store?: string | null;
  warehouseId?: number | null;
  disburseType?: string | null;
  unitPrice?: number;
  clientRequestId?: string | null;
  projectId?: number | null;
}) {
  const db = await requireDb();
  const enteredQuantity = toScaled(input.quantity);
  if (enteredQuantity === 0)
    throw new InventoryError(
      "BAD_REQUEST",
      "كمية الصرف لا يمكن أن تساوي صفراً"
    );
  const quantity = enteredQuantity;
  const clientRequestId = input.clientRequestId?.trim() || null;
  const buildingId = input.buildingId ?? null;

  return db.transaction(async (tx: any) => {
    if (clientRequestId) {
      const existing = await tx
        .select()
        .from(disbursements)
        .where(eq(disbursements.clientRequestId, clientRequestId))
        .limit(1)
        .for("update");
      if (existing[0]) return existing[0];
    }
    const writeProjectId = await resolveWriteProjectId(tx, input.projectId);
    const item = await getItemForUpdate(tx, normalizeItemCode(input.itemCode), writeProjectId);
    const buildingRows = buildingId == null ? [] : await tx
      .select({ id: buildings.id })
      .from(buildings)
      .where(
        and(
          eq(buildings.id, buildingId),
          eq(buildings.status, "active"),
          writeProjectId != null ? eq(buildings.projectId, writeProjectId) : undefined
        )
      )
      .limit(1);
    if (buildingId != null && !buildingRows[0]) {
      throw new InventoryError("BAD_REQUEST", "المبنى المختار غير موجود أو غير نشط");
    }
    const unitPrice = toMoneyScaled(input.unitPrice ?? item.unitPrice);
    const totalValue = Math.sign(quantity) * calculateTotalValue(unitPrice, Math.abs(quantity));
    const historicalRows = buildingId == null ? [] : await tx
      .select({
        buildingId: disbursements.buildingId,
        itemCode: disbursements.itemCode,
        quantity: disbursements.quantity,
        date: disbursements.date,
      })
      .from(disbursements)
      .where(
        and(
          eq(disbursements.buildingId, buildingId),
          eq(disbursements.itemCode, item.code),
          lt(disbursements.date, input.date),
        ),
      );
    const baseline = calculateConsumptionBaseline(
      historicalRows,
      buildingId,
      item.code,
      input.date,
    );
    const anomalyWarning = isConsumptionAnomaly(quantity, baseline.dailyAverage);
    const warehouse = await resolveWarehouseId(
      tx,
      input.warehouseId,
      input.store,
      writeProjectId
    );
    if (!isAccountOnlyDisbursement({ eznNum: input.eznNum })) {
      await applyStockDelta(tx, item, {
        incoming: 0,
        outgoing: quantity,
        current: -quantity,
      });
      await applyWarehouseBalanceDelta(tx, item.id, warehouse.id, -quantity);
    }
    const result = await tx.insert(disbursements).values({
      date: input.date.trim(),
      eznNum: input.eznNum.trim(),
      itemCode: item.code,
      itemName: item.name,
      destination: input.destination?.trim() || null,
      customerId: input.customerId ?? null,
      buildingId,
      quantity: fromScaled(quantity),
      unitPrice: fromMoneyScaled(unitPrice),
      totalValue: fromMoneyScaled(totalValue),
      notes: input.notes?.trim() || null,
      store: input.store?.trim() || null,
      warehouseId: warehouse.id,
      disburseType: quantity < 0 ? "صرف تصحيح" : input.disburseType?.trim() || null,
      clientRequestId,
      projectId: await resolveWriteProjectId(tx, input.projectId),
    });
    const id = resultInsertId(result);
    const rows = await tx
      .select()
      .from(disbursements)
      .where(eq(disbursements.id, id))
      .limit(1);
    return {
      ...rows[0],
      warningFlag: anomalyWarning,
      warningType: anomalyWarning ? "historical_consumption_spike" : null,
      historicalDailyAverage: baseline.dailyAverage,
      historicalWeeklyAverage: baseline.weeklyAverage,
      warningRatio:
        anomalyWarning && baseline.dailyAverage > 0
          ? quantity / baseline.dailyAverage
          : null,
    };
  });
}

export async function createDisbursementBatch(input: {
  date: string;
  eznNum: string;
  warehouseId: number;
  buildingId?: number | null;
  destination?: string | null;
  customerId?: number | null;
  notes?: string | null;
  disburseType?: string | null;
  clientRequestId: string;
  userId: number;
  userName?: string | null;
  projectId?: number | null;
  lines: Array<{ itemCode: string; quantity: number; unitPrice?: number }>;
}) {
  const db = await requireDb();
  const batchKey = input.clientRequestId.trim();
  if (!batchKey) throw new InventoryError("BAD_REQUEST", "مفتاح الإذن مطلوب");
  if (input.lines.length < 1 || input.lines.length > 50)
    throw new InventoryError("BAD_REQUEST", "يجب أن يحتوي الإذن على بند واحد إلى 50 بنداً");

  const normalizedLines = input.lines.map(line => ({
    ...line,
    itemCode: normalizeItemCode(line.itemCode),
    quantity: toScaled(line.quantity),
  }));
  if (normalizedLines.some(line => !line.itemCode || line.quantity <= 0))
    throw new InventoryError("BAD_REQUEST", "أدخل كود صنف وكمية موجبة لكل بند");
  if (new Set(normalizedLines.map(line => line.itemCode)).size !== normalizedLines.length)
    throw new InventoryError("BAD_REQUEST", "الصنف مكرر في الإذن؛ اجمع كمياته في بند واحد");

  const requestIds = normalizedLines.map((_, index) => `${batchKey}-line-${index + 1}`);
  return db.transaction(async (tx: any) => {
    const existing = await tx
      .select()
      .from(disbursements)
      .where(inArray(disbursements.clientRequestId, requestIds))
      .for("update");
    if (existing.length) {
      const existingByRequestId = new Map(existing.map((row: any) => [row.clientRequestId, row]));
      const ordered = requestIds.map(requestId => existingByRequestId.get(requestId));
      const sameRequest = ordered.length === normalizedLines.length && ordered.every((row: any, index) => {
        const line = normalizedLines[index];
        return row && row.date === input.date.trim() && row.eznNum === input.eznNum.trim() &&
          row.itemCode === line.itemCode && toScaled(row.quantity) === line.quantity &&
          row.warehouseId === input.warehouseId && row.buildingId === (input.buildingId ?? null) &&
          (line.unitPrice === undefined || toMoneyScaled(row.unitPrice) === toMoneyScaled(line.unitPrice));
      });
      if (sameRequest) return { items: ordered, count: ordered.length, idempotent: true };
      throw new InventoryError("CONFLICT", "مفتاح الإذن مستخدم لطلب آخر أو حُفظ جزء غير متوقع منه");
    }

    const writeProjectId = await resolveWriteProjectId(tx, input.projectId);
    const buildingRows = input.buildingId == null ? [] : await tx
      .select({ id: buildings.id })
      .from(buildings)
      .where(
        and(
          eq(buildings.id, input.buildingId),
          eq(buildings.status, "active"),
          writeProjectId != null ? eq(buildings.projectId, writeProjectId) : undefined
        )
      )
      .limit(1);
    if (input.buildingId != null && !buildingRows[0]) throw new InventoryError("BAD_REQUEST", "المبنى المختار غير موجود أو غير نشط");
    const warehouse = await resolveWarehouseId(
      tx,
      input.warehouseId,
      null,
      writeProjectId
    );
    const lockedItems = new Map<string, any>();
    for (const code of Array.from(new Set(normalizedLines.map(line => line.itemCode))).sort())
      lockedItems.set(code, await getItemForUpdate(tx, code, writeProjectId));

    const created: any[] = [];
    for (let index = 0; index < normalizedLines.length; index += 1) {
      const line = normalizedLines[index];
      const item = lockedItems.get(line.itemCode);
      const warehouseBalanceRows = await tx.select({ currentStock: itemWarehouseBalances.currentStock }).from(itemWarehouseBalances).where(and(eq(itemWarehouseBalances.itemId, item.id), eq(itemWarehouseBalances.warehouseId, warehouse.id))).limit(1).for("update");
      const stockBefore = toScaled(warehouseBalanceRows[0]?.currentStock ?? 0);
      const unitPrice = toMoneyScaled(line.unitPrice ?? item.unitPrice);
      const totalValue = calculateTotalValue(unitPrice, line.quantity);
      await applyStockDelta(tx, item, { incoming: 0, outgoing: line.quantity, current: -line.quantity });
      await applyWarehouseBalanceDelta(tx, item.id, warehouse.id, -line.quantity);
      const insertResult = await tx.insert(disbursements).values({
        date: input.date.trim(),
        eznNum: input.eznNum.trim(),
        itemCode: item.code,
        itemName: item.name,
        destination: input.destination?.trim() || null,
        customerId: input.customerId ?? null,
        buildingId: input.buildingId ?? null,
        quantity: fromScaled(line.quantity),
        unitPrice: fromMoneyScaled(unitPrice),
        totalValue: fromMoneyScaled(totalValue),
        notes: input.notes?.trim() || null,
        store: warehouse.name,
        warehouseId: warehouse.id,
        disburseType: input.disburseType?.trim() || "صرف",
        clientRequestId: requestIds[index],
        projectId: writeProjectId,
      });
      const id = resultInsertId(insertResult);
      const rowResult = await tx.select().from(disbursements).where(eq(disbursements.id, id)).limit(1);
      const row = rowResult[0];
      const stockAfter = stockBefore - line.quantity;
      await tx.insert(auditLogs).values({
        userId: input.userId,
        userName: input.userName ?? null,
        action: "create_batch",
        entity: "disbursement",
        entityId: String(id),
        details: JSON.stringify({ snapshot: row, batchPermit: input.eznNum.trim(), batchKey, lineNumber: index + 1, lineCount: normalizedLines.length, warehouseId: warehouse.id, stockBefore: fromScaled(stockBefore), stockAfter: fromScaled(stockAfter) }),
      });
      created.push({ ...row, stockBefore: fromScaled(stockBefore), stockAfter: fromScaled(stockAfter) });
    }
    return { items: created, count: created.length, idempotent: false };
  });
}

export async function updateDisbursement(input: {
  id: number;
  date?: string;
  eznNum?: string;
  itemCode?: string;
  destination?: string | null;
  customerId?: number | null;
  buildingId?: number | null;
  quantity?: number;
  notes?: string | null;
  store?: string | null;
  warehouseId?: number | null;
  disburseType?: string | null;
  unitPrice?: number;
}) {
  const db = await requireDb();
  return db.transaction(async (tx: any) => {
    const oldRows = await tx
      .select()
      .from(disbursements)
      .where(eq(disbursements.id, input.id))
      .limit(1)
      .for("update");
    const old = oldRows[0];
    if (!old) throw new InventoryError("NOT_FOUND", "سجل الصرف غير موجود");
    await assertMovementNotCanceled(tx, "disbursement", input.id);

    const oldCode = old.itemCode;
    const nextCode = normalizeItemCode(input.itemCode ?? oldCode);
    const oldSignedQuantity = toScaled(old.quantity);
    const enteredNextQuantity =
      input.quantity === undefined ? oldSignedQuantity : toScaled(input.quantity);
    if (enteredNextQuantity === 0)
      throw new InventoryError(
        "BAD_REQUEST",
        "كمية الصرف لا يمكن أن تساوي صفراً"
      );
    const nextQuantity = enteredNextQuantity;

    // تعديل التاريخ/البيانات فقط على إذن صرف قديم: لو الكود والكمية
    // والمخزن ثابتين لا نلمس الرصيد، ولا نرفض بسبب مبنى قديم اتغير
    // حالته أو اتنقل مشروع، ولا بسبب مخزن قديم بلا warehouseId.
    const oldIsAccountOnlySafe = isAccountOnlyDisbursement(old);
    const nextIsAccountOnlySafe = isAccountOnlyDisbursement({ eznNum: input.eznNum ?? old.eznNum });
    const warehouseUnchangedSafe = (input.warehouseId ?? old.warehouseId) === old.warehouseId;
    const oldWarehouseSafe = await resolveWarehouseForUpdate(tx, old.warehouseId, old.store, old.projectId);
    const nextWarehouseSafe = warehouseUnchangedSafe
      ? oldWarehouseSafe
      : await resolveWarehouseId(tx, input.warehouseId ?? old.warehouseId, input.store === undefined ? old.store : input.store, old.projectId);
    const stockAffectingChangeSafe =
      oldIsAccountOnlySafe !== nextIsAccountOnlySafe ||
      (!oldIsAccountOnlySafe && !nextIsAccountOnlySafe && (
        oldCode !== nextCode ||
        oldSignedQuantity !== nextQuantity ||
        (oldWarehouseSafe != null && nextWarehouseSafe != null && oldWarehouseSafe.id !== nextWarehouseSafe.id) ||
        (oldWarehouseSafe == null && nextWarehouseSafe != null && !warehouseUnchangedSafe)
      ));
    if (!stockAffectingChangeSafe) {
      const itemSafe = await getItemForMovementUpdate(tx, nextCode, old.projectId, old.itemName);
      const nextBuildingIdSafe = input.buildingId === undefined ? (old.buildingId ?? null) : input.buildingId;
      // المبنى نفسه لو ثابت من غير تغيير: لا نعيد فحص نشاطه/مشروعه
      // حتى لا يُرفض تعديل تاريخ إذن قديم بسبب حالة مبنى اتغيرت لاحقًا.
      if (input.buildingId != null && input.buildingId !== old.buildingId) {
        const buildingRowsSafe = await tx.select({ id: buildings.id }).from(buildings).where(and(eq(buildings.id, input.buildingId), eq(buildings.status, "active"), old.projectId != null ? eq(buildings.projectId, old.projectId) : undefined)).limit(1);
        if (!buildingRowsSafe[0]) throw new InventoryError("BAD_REQUEST", "المبنى المختار غير موجود أو غير نشط");
      }
      const unitPriceSafe = toMoneyScaled(input.unitPrice ?? old.unitPrice);
      const totalValueSafe = Math.sign(nextQuantity) * calculateTotalValue(unitPriceSafe, Math.abs(nextQuantity));
      const updatesSafe: Partial<InsertDisbursement> = {
        date: input.date?.trim() ?? old.date,
        eznNum: input.eznNum?.trim() ?? old.eznNum,
        itemCode: nextCode,
        itemName: itemSafe.name,
        destination: input.destination === undefined ? old.destination : input.destination?.trim() || null,
        customerId: input.customerId === undefined ? old.customerId : (input.customerId ?? null),
        buildingId: nextBuildingIdSafe,
        quantity: fromScaled(nextQuantity),
        unitPrice: fromMoneyScaled(unitPriceSafe),
        totalValue: fromMoneyScaled(totalValueSafe),
        notes: input.notes === undefined ? old.notes : input.notes?.trim() || null,
        store: input.store === undefined ? old.store : input.store?.trim() || null,
        warehouseId: nextWarehouseSafe?.id ?? old.warehouseId ?? null,
        disburseType: nextQuantity < 0 ? "صرف تصحيح" : input.disburseType === undefined ? old.disburseType : input.disburseType?.trim() || null,
      };
      await tx.update(disbursements).set(updatesSafe).where(eq(disbursements.id, input.id));
      const rowsSafe = await tx.select().from(disbursements).where(eq(disbursements.id, input.id)).limit(1);
      return rowsSafe[0];
    }

    const codes = Array.from(new Set([oldCode, nextCode])).sort();
    const lockedItems = new Map<string, any>();
    for (const code of codes)
      lockedItems.set(code, await getItemForUpdate(tx, code, old.projectId));
    const oldWarehouse = await resolveWarehouseId(
      tx,
      old.warehouseId,
      old.store,
      old.projectId
    );
    const nextWarehouse = await resolveWarehouseId(
      tx,
      input.warehouseId ?? old.warehouseId,
      input.store === undefined ? old.store : input.store,
      old.projectId
    );
    const oldIsAccountOnly = isAccountOnlyDisbursement(old);
    const nextIsAccountOnly = isAccountOnlyDisbursement({ eznNum: input.eznNum ?? old.eznNum });
    const stockAffectingChange =
      oldIsAccountOnly !== nextIsAccountOnly ||
      (!oldIsAccountOnly && !nextIsAccountOnly && (
        oldCode !== nextCode ||
        oldSignedQuantity !== nextQuantity ||
        oldWarehouse.id !== nextWarehouse.id
      ));
    const oldStockQuantity = oldIsAccountOnly ? 0 : oldSignedQuantity;
    const nextStockQuantity = nextIsAccountOnly ? 0 : nextQuantity;

    if (stockAffectingChange && oldCode === nextCode) {
      await applyStockDelta(tx, lockedItems.get(oldCode), {
        incoming: 0,
        outgoing: nextStockQuantity - oldStockQuantity,
        current: oldStockQuantity - nextStockQuantity,
      });
    } else if (stockAffectingChange) {
      await applyStockDelta(tx, lockedItems.get(oldCode), {
        incoming: 0,
        outgoing: -oldStockQuantity,
        current: oldStockQuantity,
      });
      await applyStockDelta(tx, lockedItems.get(nextCode), {
        incoming: 0,
        outgoing: nextStockQuantity,
        current: -nextStockQuantity,
      });
    }

    if (stockAffectingChange) {
      await applyWarehouseBalanceDelta(
        tx,
        lockedItems.get(oldCode).id,
        oldWarehouse.id,
        oldStockQuantity
      );
      await applyWarehouseBalanceDelta(
        tx,
        lockedItems.get(nextCode).id,
        nextWarehouse.id,
        -nextStockQuantity
      );
    }

    const nextItem = lockedItems.get(nextCode);
    const nextBuildingId = input.buildingId === undefined ? (old.buildingId ?? null) : input.buildingId;
    if (input.buildingId != null) {
      const buildingRows = await tx
        .select({ id: buildings.id })
        .from(buildings)
        .where(
          and(
            eq(buildings.id, input.buildingId),
            eq(buildings.status, "active"),
            old.projectId != null ? eq(buildings.projectId, old.projectId) : undefined
          )
        )
        .limit(1);
      if (!buildingRows[0]) throw new InventoryError("BAD_REQUEST", "المبنى المختار غير موجود أو غير نشط");
    }
    const unitPrice = toMoneyScaled(input.unitPrice ?? old.unitPrice);
    const totalValue = Math.sign(nextQuantity) * calculateTotalValue(unitPrice, Math.abs(nextQuantity));
    const updates: Partial<InsertDisbursement> = {
      date: input.date?.trim() ?? old.date,
      eznNum: input.eznNum?.trim() ?? old.eznNum,
      itemCode: nextCode,
      itemName: nextItem.name,
      destination:
        input.destination === undefined
          ? old.destination
          : input.destination?.trim() || null,
      customerId:
        input.customerId === undefined
          ? old.customerId
          : (input.customerId ?? null),
      buildingId: nextBuildingId,
      quantity: fromScaled(nextQuantity),
      unitPrice: fromMoneyScaled(unitPrice),
      totalValue: fromMoneyScaled(totalValue),
      notes:
        input.notes === undefined ? old.notes : input.notes?.trim() || null,
      store:
        input.store === undefined ? old.store : input.store?.trim() || null,
      warehouseId: nextWarehouse.id,
      disburseType: nextQuantity < 0
        ? "صرف تصحيح"
        : input.disburseType === undefined
          ? old.disburseType
          : input.disburseType?.trim() || null,
    };
    await tx
      .update(disbursements)
      .set(updates)
      .where(eq(disbursements.id, input.id));
    const rows = await tx
      .select()
      .from(disbursements)
      .where(eq(disbursements.id, input.id))
      .limit(1);
    return rows[0];
  });
}

export async function cancelDisbursement(input: { id: number; reason: string } & MovementCancellationActor) {
  const db = await requireDb();
  const reason = validateMovementCancellationReason(input.reason);
  return db.transaction(async (tx: any) => {
    const rows = await tx.select().from(disbursements).where(eq(disbursements.id, input.id)).limit(1).for("update");
    const disbursement = rows[0];
    if (!disbursement) throw new InventoryError("NOT_FOUND", "سجل الصرف غير موجود");
    await assertMovementNotCanceled(tx, "disbursement", input.id);
    const item = await getItemForCancellation(tx, disbursement.itemCode, disbursement.projectId, disbursement.itemName);
    const quantity = toScaled(disbursement.quantity);
    const stockBefore = toScaled(item.currentStock);
    const warehouse = await resolveWarehouseId(
      tx,
      disbursement.warehouseId,
      disbursement.store,
      disbursement.projectId
    );
    const warehouseRows = await tx.select({ currentStock: itemWarehouseBalances.currentStock }).from(itemWarehouseBalances).where(and(eq(itemWarehouseBalances.itemId, item.id), eq(itemWarehouseBalances.warehouseId, warehouse.id))).limit(1).for("update");
    const warehouseBefore = toScaled(warehouseRows[0]?.currentStock ?? 0);
    if (!isAccountOnlyDisbursement(disbursement)) {
      await applyStockDelta(tx, item, { incoming: 0, outgoing: -quantity, current: quantity });
      await applyWarehouseBalanceDelta(tx, item.id, warehouse.id, quantity);
    }
    const normalizedOriginal = normalizeCustomerAccountDisbursement(disbursement);
    const reversalValue = -toMoneyScaled(normalizedOriginal.totalValue);
    const permit = reversalPermitNumber(disbursement.eznNum, input.id);
    const note = movementCancellationNote("الصرف", input.id, disbursement.eznNum, reason);
    const insertResult = await tx.insert(disbursements).values({
      date: new Date().toISOString().slice(0, 10),
      eznNum: permit,
      itemCode: disbursement.itemCode,
      itemName: disbursement.itemName,
      destination: disbursement.destination,
      customerId: disbursement.customerId,
      buildingId: disbursement.buildingId,
      quantity: fromScaled(-quantity),
      unitPrice: disbursement.unitPrice,
      totalValue: fromMoneyScaled(reversalValue),
      notes: note,
      store: disbursement.store,
      warehouseId: warehouse.id,
      disburseType: "إلغاء موثق",
      clientRequestId: `cancel-disbursement-${input.id}`,
      projectId: disbursement.projectId,
    });
    const reversalId = resultInsertId(insertResult);
    const reversalRows = await tx.select().from(disbursements).where(eq(disbursements.id, reversalId)).limit(1);
    const stockAfter = stockBefore + quantity;
    const warehouseAfter = warehouseBefore + quantity;
    await writeMovementCancellationAudit(tx, { actor: input, type: "disbursement", id: input.id, reason, original: disbursement, reversal: reversalRows[0], balanceBefore: fromScaled(stockBefore), balanceAfter: fromScaled(stockAfter), warehouseId: warehouse.id, warehouseBefore: fromScaled(warehouseBefore), warehouseAfter: fromScaled(warehouseAfter) });
    return { id: input.id, reversalId, permitNumber: permit, stockBefore: fromScaled(stockBefore), stockAfter: fromScaled(stockAfter), warehouseBefore: fromScaled(warehouseBefore), warehouseAfter: fromScaled(warehouseAfter) };
  });
}

export async function deleteDisbursement(_id: number): Promise<never> {
  throw new InventoryError("BAD_REQUEST", "الحذف المباشر للحركات متوقف؛ استخدم الإلغاء الموثق مع السبب");
}

export async function listTransfers(
  limit = 100,
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  const conditions: any[] = [visibleMovementCondition(transfers, "transfer")];
  if (allowedWarehouseIds.length)
    conditions.push(
      or(
        inArray(transfers.fromWarehouseId, allowedWarehouseIds),
        inArray(transfers.toWarehouseId, allowedWarehouseIds)
      )
    );
  if (projectId != null) conditions.push(eq(transfers.projectId, projectId));
  if (projectId != null) conditions.push(eq(transfers.projectId, projectId));
  return db
    .select()
    .from(transfers)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(transfers.id))
    .limit(limit);
}

export async function listTransfersPaged(
  input: Omit<MovementPageInput, "supplierId">,
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  const { page, pageSize } = normalizeMovementPageInput(input);
  const conditions: any[] = [visibleMovementCondition(transfers, "transfer")];
  const itemSearch = input.itemSearch?.trim();
  const permitSearch = input.permitSearch?.trim();
  const purposeSearch = input.purposeSearch?.trim();
  const transferTypeSearch = input.transferTypeSearch?.trim();
  if (itemSearch) {
    const pattern = `%${itemSearch}%`;
    conditions.push(
      or(like(transfers.itemCode, pattern), like(transfers.itemName, pattern))
    );
  }
  if (permitSearch)
    conditions.push(like(transfers.eznNum, `%${permitSearch}%`));
  if (purposeSearch)
    conditions.push(like(transfers.notes, `%${purposeSearch}%`));
  if (transferTypeSearch)
    conditions.push(like(transfers.transferType, `%${transferTypeSearch}%`));
  if (input.fromDate) conditions.push(gte(transfers.date, input.fromDate));
  if (input.toDate) conditions.push(lte(transfers.date, input.toDate));
  if (allowedWarehouseIds.length)
    conditions.push(
      or(
        inArray(transfers.fromWarehouseId, allowedWarehouseIds),
        inArray(transfers.toWarehouseId, allowedWarehouseIds)
      )
    );
  if (projectId != null) conditions.push(eq(transfers.projectId, projectId));
  const whereClause = conditions.length ? and(...conditions) : undefined;
  const [rows, totalRows] = await Promise.all([
    db
      .select()
      .from(transfers)
      .where(whereClause)
      .orderBy(desc(transfers.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db
      .select({
        total: count(),
        totalQuantity: sum(transfers.quantity),
        totalValue: sum(transfers.totalValue),
      })
      .from(transfers)
      .where(whereClause),
  ]);
  const totals = normalizeMovementPageTotals(totalRows[0]);
  return {
    rows,
    ...totals,
    page,
    pageSize,
    pageCount: Math.max(1, Math.ceil(totals.total / pageSize)),
  };
}

export type ReportDatasetInput = {
  includeRows?: boolean;
  fromDate?: string;
  toDate?: string;
  permitSearch?: string;
  incomingFromSearch?: string;
  outgoingToSearch?: string;
  additionPurposeSearch?: string;
  disbursementPurposeSearch?: string;
  returnPurposeSearch?: string;
};

type ReportAggregate = { count: number; quantity: number; value: number };
const reportReturnTypes = [
  "return",
  "مرتجع",
  "استلام مرتجع",
  "مرتجع من عميل",
  "مرتجع للمخزن",
];
const customerTransferTypes = [
  "customer_transfer",
  "تحويل بين جهات الصرف",
  "تحويل من جهة صرف لجهة صرف",
  "مرتجع من عميل إلى عميل",
];

function normalizeReportAggregate(
  row: { count?: unknown; quantity?: unknown; value?: unknown } | undefined
): ReportAggregate {
  return {
    count: Number(row?.count ?? 0),
    quantity: Number(row?.quantity ?? 0),
    value: Number(row?.value ?? 0),
  };
}

function reportWhereConditions(
  input: ReportDatasetInput,
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const permit = input.permitSearch?.trim();
  const incoming = input.incomingFromSearch?.trim();
  const outgoing = input.outgoingToSearch?.trim();
  const additionPurpose = input.additionPurposeSearch?.trim();
  const disbursementPurpose = input.disbursementPurposeSearch?.trim();
  const returnPurpose = input.returnPurposeSearch?.trim();
  const purposeFilters = [
    additionPurpose,
    disbursementPurpose,
    returnPurpose,
  ].filter(Boolean).length;
  const additionsConditions: any[] = [visibleMovementCondition(additions, "addition")];
  const disbursementsConditions: any[] = [visibleMovementCondition(disbursements, "disbursement")];
  const transfersConditions: any[] = [visibleMovementCondition(transfers, "transfer")];
  if (allowedWarehouseIds.length) {
    additionsConditions.push(
      inArray(additions.warehouseId, allowedWarehouseIds)
    );
    disbursementsConditions.push(
      inArray(disbursements.warehouseId, allowedWarehouseIds)
    );
    transfersConditions.push(
      or(
        inArray(transfers.fromWarehouseId, allowedWarehouseIds),
        inArray(transfers.toWarehouseId, allowedWarehouseIds)
      )
    );
  }
  if (projectId != null) {
    additionsConditions.push(eq(additions.projectId, projectId));
    disbursementsConditions.push(eq(disbursements.projectId, projectId));
    transfersConditions.push(eq(transfers.projectId, projectId));
  }
  if (permit) {
    additionsConditions.push(like(additions.eznNum, `%${permit}%`));
    disbursementsConditions.push(like(disbursements.eznNum, `%${permit}%`));
    transfersConditions.push(like(transfers.eznNum, `%${permit}%`));
  }
  if (input.fromDate) {
    additionsConditions.push(gte(additions.date, input.fromDate));
    disbursementsConditions.push(gte(disbursements.date, input.fromDate));
    transfersConditions.push(gte(transfers.date, input.fromDate));
  }
  if (input.toDate) {
    additionsConditions.push(lte(additions.date, input.toDate));
    disbursementsConditions.push(lte(disbursements.date, input.toDate));
    transfersConditions.push(lte(transfers.date, input.toDate));
  }
  if (incoming)
    additionsConditions.push(
      or(
        like(additions.supplier, `%${incoming}%`),
        like(additions.store, `%${incoming}%`),
        sql`EXISTS (SELECT 1 FROM suppliers WHERE suppliers.id = ${additions.supplierId} AND suppliers.name LIKE ${`%${incoming}%`})`
      )
    );
  if (outgoing) {
    disbursementsConditions.push(
      or(
        like(disbursements.destination, `%${outgoing}%`),
        like(disbursements.store, `%${outgoing}%`),
        like(disbursements.disburseType, `%${outgoing}%`),
        like(disbursements.notes, `%${outgoing}%`),
        sql`EXISTS (SELECT 1 FROM customers WHERE customers.id = ${disbursements.customerId} AND customers.name LIKE ${`%${outgoing}%`})`,
        sql`EXISTS (SELECT 1 FROM buildings WHERE buildings.id = ${disbursements.buildingId} AND (buildings.name LIKE ${`%${outgoing}%`} OR buildings.code LIKE ${`%${outgoing}%`}))`
      )
    );
    transfersConditions.push(
      or(
        like(transfers.fromStore, `%${outgoing}%`),
        like(transfers.toStore, `%${outgoing}%`),
        like(transfers.notes, `%${outgoing}%`),
        sql`EXISTS (SELECT 1 FROM customers WHERE customers.id = ${transfers.fromCustomerId} AND customers.name LIKE ${`%${outgoing}%`})`,
        sql`EXISTS (SELECT 1 FROM customers WHERE customers.id = ${transfers.toCustomerId} AND customers.name LIKE ${`%${outgoing}%`})`
      )
    );
  }
  if (incoming && !outgoing) {
    disbursementsConditions.push(eq(disbursements.id, -1));
    transfersConditions.push(eq(transfers.id, -1));
  }
  if (outgoing && !incoming) additionsConditions.push(eq(additions.id, -1));
  if (purposeFilters > 1) {
    additionsConditions.push(eq(additions.id, -1));
    disbursementsConditions.push(eq(disbursements.id, -1));
    transfersConditions.push(eq(transfers.id, -1));
  } else if (additionPurpose) {
    additionsConditions.push(like(additions.purpose, `%${additionPurpose}%`));
    disbursementsConditions.push(eq(disbursements.id, -1));
    transfersConditions.push(eq(transfers.id, -1));
  } else if (disbursementPurpose) {
    additionsConditions.push(eq(additions.id, -1));
    disbursementsConditions.push(
      like(
        disbursements.disburseType,
        `%${disbursementPurpose.replace(/^مبنى\s+/, "").trim()}%`
      )
    );
    transfersConditions.push(eq(transfers.id, -1));
  } else if (returnPurpose) {
    additionsConditions.push(eq(additions.id, -1));
    disbursementsConditions.push(
      and(
        or(
          like(disbursements.disburseType, `%${returnPurpose}%`),
          like(disbursements.notes, `%${returnPurpose}%`),
          inArray(disbursements.eznNum, ["18", "19"])
        ),
        not(like(disbursements.disburseType, "%تصحيح%")),
        not(like(disbursements.disburseType, "%عكس موثق%")),
        not(like(disbursements.disburseType, "%إلغاء موثق%")),
        not(eq(disbursements.eznNum, "5207"))
      )
    );
    transfersConditions.push(
      and(
        inArray(transfers.transferType, reportReturnTypes),
        like(transfers.notes, `%${returnPurpose}%`)
      )
    );
  }
  return {
    additionsWhere: additionsConditions.length
      ? and(...additionsConditions)
      : undefined,
    disbursementsWhere: disbursementsConditions.length
      ? and(...disbursementsConditions)
      : undefined,
    transfersWhere: transfersConditions.length
      ? and(...transfersConditions)
      : undefined,
  };
}

export async function getReportDataset(
  input: ReportDatasetInput,
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  const { additionsWhere, disbursementsWhere, transfersWhere } =
    reportWhereConditions(input, allowedWarehouseIds, projectId);
  const returnWhere = transfersWhere
    ? and(transfersWhere, inArray(transfers.transferType, reportReturnTypes))
    : inArray(transfers.transferType, reportReturnTypes);
  const customerTransferWhere = transfersWhere
    ? and(transfersWhere, inArray(transfers.transferType, customerTransferTypes))
    : inArray(transfers.transferType, customerTransferTypes);
  const additionRowsPromise = input.includeRows
    ? db
        .select()
        .from(additions)
        .where(additionsWhere)
        .orderBy(desc(additions.id))
    : Promise.resolve([] as any[]);
  const disbursementRowsPromise = input.includeRows
    ? db
        .select()
        .from(disbursements)
        .where(disbursementsWhere)
        .orderBy(desc(disbursements.id))
    : Promise.resolve([] as any[]);
  const transferRowsPromise = input.includeRows
    ? db
        .select()
        .from(transfers)
        .where(transfersWhere)
        .orderBy(desc(transfers.id))
    : Promise.resolve([] as any[]);
  const [
    additionRows,
    disbursementRows,
    transferRows,
    additionTotals,
    disbursementTotals,
    transferTotals,
    returnTotals,
    supplierGroups,
    customerGroups,
    customerReturnGroups,
    customerTransfersOutGroups,
    customerTransfersInGroups,
    supplierRows,
    customerRows,
    allItems,
    allAdditionGroups,
    allDisbursementGroups,
    allReturnGroups,
  ] = await Promise.all([
    additionRowsPromise,
    disbursementRowsPromise,
    transferRowsPromise,
    db
      .select({
        count: count(),
        quantity: sum(additions.quantity),
        value: sum(additions.totalValue),
      })
      .from(additions)
      .where(additionsWhere),
    db
      .select({
        count: count(),
        quantity: sum(disbursements.quantity),
        value: sum(disbursements.totalValue),
      })
      .from(disbursements)
      .where(disbursementsWhere),
    db
      .select({
        count: count(),
        quantity: sum(transfers.quantity),
        value: sum(transfers.totalValue),
      })
      .from(transfers)
      .where(transfersWhere),
    db
      .select({
        count: count(),
        quantity: sum(transfers.quantity),
        value: sum(transfers.totalValue),
      })
      .from(transfers)
      .where(returnWhere),
    db
      .select({
        partyId: additions.supplierId,
        fallbackName: additions.supplier,
        count: count(),
        quantity: sum(additions.quantity),
        value: sum(additions.totalValue),
      })
      .from(additions)
      .where(additionsWhere)
      .groupBy(additions.supplierId, additions.supplier),
    db
      .select({
        partyId: disbursements.customerId,
        fallbackName: disbursements.destination,
        count: count(),
        quantity: sum(disbursements.quantity),
        value: sum(disbursements.totalValue),
        negativeReturnQuantity: sql<number>`SUM(CASE WHEN ${disbursements.quantity} < 0 AND ${disbursements.disburseType} LIKE '%مرتجع%' THEN ABS(${disbursements.quantity}) ELSE 0 END)`,
        negativeReturnValue: sql<number>`SUM(CASE WHEN ${disbursements.quantity} < 0 AND ${disbursements.disburseType} LIKE '%مرتجع%' THEN ABS(${disbursements.totalValue}) ELSE 0 END)`,
        negativeReturnMovements: sql<number>`SUM(CASE WHEN ${disbursements.quantity} < 0 AND ${disbursements.disburseType} LIKE '%مرتجع%' THEN 1 ELSE 0 END)`,
      })
      .from(disbursements)
      .where(disbursementsWhere)
      .groupBy(disbursements.customerId, disbursements.destination),
    db
      .select({
        partyId: transfers.fromCustomerId,
        count: count(),
        quantity: sum(transfers.quantity),
      })
      .from(transfers)
      .where(
        and(returnWhere, not(isNull(transfers.fromCustomerId)))
      )
      .groupBy(transfers.fromCustomerId),
    db
      .select({
        partyId: transfers.fromCustomerId,
        quantity: sum(transfers.quantity),
        value: sum(transfers.totalValue),
      })
      .from(transfers)
      .where(and(customerTransferWhere, not(isNull(transfers.fromCustomerId))))
      .groupBy(transfers.fromCustomerId),
    db
      .select({
        partyId: transfers.toCustomerId,
        quantity: sum(transfers.quantity),
        value: sum(transfers.totalValue),
      })
      .from(transfers)
      .where(and(customerTransferWhere, not(isNull(transfers.toCustomerId))))
      .groupBy(transfers.toCustomerId),
    db.select({ id: suppliers.id, name: suppliers.name }).from(suppliers),
    db.select({ id: customers.id, name: customers.name }).from(customers),
    allowedWarehouseIds.length
      ? db
          .selectDistinct({
            code: items.code,
            name: items.name,
            itemStatus: items.itemStatus,
            initialStock: items.initialStock,
            currentStock: items.currentStock,
            unitPrice: items.unitPrice,
          })
          .from(items)
          .innerJoin(
            itemWarehouseBalances,
            eq(itemWarehouseBalances.itemId, items.id)
          )
          .where(
            and(
              inArray(itemWarehouseBalances.warehouseId, allowedWarehouseIds),
              projectId != null ? eq(items.projectId, projectId) : undefined
            )
          )
      : db
          .select({
            code: items.code,
            name: items.name,
            itemStatus: items.itemStatus,
            initialStock: items.initialStock,
            currentStock: items.currentStock,
            unitPrice: items.unitPrice,
          })
          .from(items)
          .where(projectId != null ? eq(items.projectId, projectId) : undefined),
    db
      .select({
        itemCode: additions.itemCode,
        quantity: sum(additions.quantity),
      })
      .from(additions)
      .where(
        and(
          allowedWarehouseIds.length
            ? inArray(additions.warehouseId, allowedWarehouseIds)
            : undefined,
          projectId != null ? eq(additions.projectId, projectId) : undefined,
          visibleMovementCondition(additions, "addition")
        )
      )
      .groupBy(additions.itemCode),
    db
      .select({
        itemCode: disbursements.itemCode,
        quantity: sum(disbursements.quantity),
      })
      .from(disbursements)
      .where(
        and(
          allowedWarehouseIds.length
            ? inArray(disbursements.warehouseId, allowedWarehouseIds)
            : undefined,
          projectId != null ? eq(disbursements.projectId, projectId) : undefined,
          visibleMovementCondition(disbursements, "disbursement")
        )
      )
      .groupBy(disbursements.itemCode),
    db
      .select({
        itemCode: transfers.itemCode,
        quantity: sum(transfers.quantity),
      })
      .from(transfers)
      .where(
        and(
          allowedWarehouseIds.length
            ? and(
                inArray(transfers.transferType, reportReturnTypes),
                or(
                  inArray(transfers.fromWarehouseId, allowedWarehouseIds),
                  inArray(transfers.toWarehouseId, allowedWarehouseIds)
                )
              )
            : inArray(transfers.transferType, reportReturnTypes),
          projectId != null ? eq(transfers.projectId, projectId) : undefined,
          visibleMovementCondition(transfers, "transfer")
        )
      )
      .groupBy(transfers.itemCode),
  ]);
  const optionInput = {
    ...input,
    additionPurposeSearch: undefined,
    disbursementPurposeSearch: undefined,
    returnPurposeSearch: undefined,
  };
  const optionWhere = reportWhereConditions(optionInput, allowedWarehouseIds, projectId);
  const optionReturnWhere = optionWhere.transfersWhere
    ? and(
        optionWhere.transfersWhere,
        inArray(transfers.transferType, reportReturnTypes)
      )
    : inArray(transfers.transferType, reportReturnTypes);
  const [
    additionPurposeGroups,
    disbursementPurposeGroups,
    returnPurposeGroups,
  ] = await Promise.all([
    db
      .select({ value: additions.purpose, count: count() })
      .from(additions)
      .where(optionWhere.additionsWhere)
      .groupBy(additions.purpose),
    db
      .select({ value: disbursements.disburseType, count: count() })
      .from(disbursements)
      .where(optionWhere.disbursementsWhere)
      .groupBy(disbursements.disburseType),
    db
      .select({ value: transfers.notes, count: count() })
      .from(transfers)
      .where(optionReturnWhere)
      .groupBy(transfers.notes),
  ]);
  const additionsSummary = normalizeReportAggregate(additionTotals[0]);
  const disbursementsSummary = normalizeReportAggregate(disbursementTotals[0]);
  const transfersSummary = normalizeReportAggregate(transferTotals[0]);
  const returnsSummary = normalizeReportAggregate(returnTotals[0]);
  const suppliersById = new Map(supplierRows.map(row => [row.id, row.name]));
  const customersById = new Map(customerRows.map(row => [row.id, row.name]));
  const toAccountRow = (
    row: {
      partyId: number | null;
      fallbackName: string | null;
      count: unknown;
      quantity: unknown;
      value: unknown;
      negativeReturnQuantity?: unknown;
      negativeReturnValue?: unknown;
      negativeReturnMovements?: unknown;
    },
    names: Map<number, string>
  ) => ({
    name: names.get(row.partyId ?? 0) ?? row.fallbackName ?? "—",
    movements: Number(row.count ?? 0),
    quantity: Number(row.quantity ?? 0),
    value: Number(row.value ?? 0),
    negativeReturnQuantity: Number(row.negativeReturnQuantity ?? 0),
    negativeReturnValue: Number(row.negativeReturnValue ?? 0),
    negativeReturnMovements: Number(row.negativeReturnMovements ?? 0),
  });
  const additionsByCode = new Map(
    allAdditionGroups.map(row => [row.itemCode, Number(row.quantity ?? 0)])
  );
  const disbursementsByCode = new Map(
    allDisbursementGroups.map(row => [row.itemCode, Number(row.quantity ?? 0)])
  );
  const returnsByCode = new Map(
    allReturnGroups.map(row => [row.itemCode, Number(row.quantity ?? 0)])
  );
  const customerAccountTotals = Array.from(
    customerGroups
      .map(row => toAccountRow(row, customersById))
      .map(row => ({
        ...row,
        returns: row.negativeReturnQuantity,
        returnMovements: row.negativeReturnMovements,
      }))
      .concat(
        customerReturnGroups.map(row => ({
          name: customersById.get(row.partyId ?? 0) ?? "—",
          movements: 0,
          quantity: 0,
          value: 0,
          negativeReturnQuantity: 0,
          negativeReturnValue: 0,
          negativeReturnMovements: 0,
          returns: Number(row.quantity ?? 0),
          returnMovements: Number(row.count ?? 0),
        }))
      )
      .reduce((groups, row) => {
        const current = groups.get(row.name) ?? {
          name: row.name,
          movements: 0,
          quantity: 0,
          value: 0,
          negativeReturnQuantity: 0,
          negativeReturnValue: 0,
          negativeReturnMovements: 0,
          returns: 0,
          returnMovements: 0,
        };
        current.movements += row.movements;
        current.quantity += row.quantity;
        current.value += row.value;
        current.negativeReturnQuantity += row.negativeReturnQuantity ?? 0;
        current.negativeReturnValue += row.negativeReturnValue ?? 0;
        current.negativeReturnMovements += row.negativeReturnMovements ?? 0;
        current.returns += row.returns;
        current.returnMovements += row.returnMovements ?? 0;
        groups.set(row.name, current);
        return groups;
      }, new Map<string, { name: string; movements: number; quantity: number; value: number; negativeReturnQuantity: number; negativeReturnValue: number; negativeReturnMovements: number; returns: number; returnMovements: number }>())
      .values()
  );
  const netCustomerAccountTotals = applyCustomerAccountTransferNetting(
    customerAccountTotals,
    customerTransfersOutGroups,
    customerTransfersInGroups,
    customersById
  );
  const varianceRows = allItems.map(item => {
    const initialStock = Number(item.initialStock ?? 0);
    const additionsTotal = additionsByCode.get(item.code) ?? 0;
    const disbursementsTotal = disbursementsByCode.get(item.code) ?? 0;
    const returnsTotal = returnsByCode.get(item.code) ?? 0;
    const expectedStock =
      initialStock + additionsTotal + returnsTotal - disbursementsTotal;
    const recordedStock = Number(item.currentStock ?? 0);
    const variance = expectedStock - recordedStock;
    return {
      code: item.code,
      name: item.name,
      itemStatus: item.itemStatus ?? "جديد",
      initialStock,
      additions: additionsTotal,
      disbursements: disbursementsTotal,
      returns: returnsTotal,
      net: expectedStock,
      recordedStock,
      expectedStock,
      variance,
      unitPrice: Number(item.unitPrice ?? 0),
      status:
        Math.abs(variance) <= 0.001
          ? ("متطابق" as const)
          : variance > 0
            ? ("فرق موجب" as const)
            : ("فرق سالب" as const),
    };
  });
  const varianceSummary = {
    total: varianceRows.length,
    matched: varianceRows.filter(row => row.status === "متطابق").length,
    positive: varianceRows.filter(row => row.status === "فرق موجب").length,
    negative: varianceRows.filter(row => row.status === "فرق سالب").length,
    totalVariance: varianceRows.reduce((total, row) => total + row.variance, 0),
  };
  return {
    additions: additionRows,
    disbursements: disbursementRows,
    transfers: transferRows,
    summary: {
      additions: additionsSummary,
      disbursements: disbursementsSummary,
      transfers: transfersSummary,
      returns: returnsSummary,
      all: {
        count:
          additionsSummary.count +
          disbursementsSummary.count +
          transfersSummary.count,
        quantity:
          additionsSummary.quantity +
          disbursementsSummary.quantity +
          transfersSummary.quantity,
        value:
          additionsSummary.value +
          disbursementsSummary.value +
          transfersSummary.value,
      },
    },
    accounts: {
      suppliers: supplierGroups
        .map(row => toAccountRow(row, suppliersById))
        .sort((left, right) => right.value - left.value),
      customers: netCustomerAccountTotals,
    },
    purposeOptions: {
      additions: additionPurposeGroups
        .filter(row => Boolean(row.value?.trim()))
        .map(row => ({ value: row.value!, count: Number(row.count ?? 0) }))
        .sort((left, right) => left.value.localeCompare(right.value, "ar-EG")),
      disbursements: disbursementPurposeGroups
        .filter(row => Boolean(row.value?.trim()))
        .map(row => ({ value: row.value!, count: Number(row.count ?? 0) }))
        .sort((left, right) => left.value.localeCompare(right.value, "ar-EG")),
      returns: returnPurposeGroups
        .filter(row => Boolean(row.value?.trim()))
        .map(row => ({ value: row.value!, count: Number(row.count ?? 0) }))
        .sort((left, right) => left.value.localeCompare(right.value, "ar-EG")),
    },
    varianceRows,
    varianceSummary,
  };
}

export function isReturnTransfer(type: string | null | undefined) {
  const normalized = (type ?? "").trim().toLowerCase();
  return [
    "return",
    "مرتجع",
    "استلام مرتجع",
    "مرتجع من عميل",
    "مرتجع للمخزن",
  ].includes(normalized);
}

/** Keep historical permits 18 and 19 classified as customer returns in account and item statements. */
export function isReturnDisbursement(row: { eznNum?: string | number | null; quantity?: unknown; disburseType?: string | null; notes?: string | null } | null | undefined) {
  const permitNumber = String(row?.eznNum ?? "").trim();
  const movementType = `${row?.disburseType ?? ""}`.trim().toLowerCase();
  if (/تصحيح|عكس موثق|إلغاء موثق/.test(movementType)) return false;
  // Permit 5207 is a normal positive disbursement for Tahami, not a return.
  if (permitNumber === "5207") return false;
  if (["18", "19"].includes(permitNumber)) return true;
  const text = `${row?.disburseType ?? ""} ${row?.notes ?? ""}`.trim().toLowerCase();
  return /مرتجع|ارتجاع|return/.test(text);
}

export function isInternalTransfer(type: string | null | undefined) {
  return ["transfer", "تحويل", "تحويل داخلي"].includes(
    (type ?? "").trim().toLowerCase()
  );
}
export function isCustomerTransfer(type: string | null | undefined) {
  return ["customer_transfer", "تحويل بين جهات الصرف", "تحويل من جهة صرف لجهة صرف", "مرتجع من عميل إلى عميل"].includes((type ?? "").trim().toLowerCase());
}

/** Returns replenish available stock but are not new procurement/incoming supply. */
export function getCustomerReturnStockDelta(quantity: number) {
  return { incoming: 0, outgoing: 0, current: quantity };
}

async function applyTransferWarehouseEffect(
  tx: any,
  item: any,
  input: {
    transferType?: string | null;
    fromWarehouseId?: number | null;
    toWarehouseId?: number | null;
    fromCustomerId?: number | null;
    toCustomerId?: number | null;
    fromStore?: string | null;
    toStore?: string | null;
    quantity: number;
    projectId?: number | null;
  }
) {
  if (isCustomerTransfer(input.transferType)) {
    if (!input.fromCustomerId || !input.toCustomerId || input.fromCustomerId === input.toCustomerId)
      throw new InventoryError("BAD_REQUEST", "اختر جهتي صرف مختلفتين للتحويل");
    const parties = await tx.select({ id: customers.id }).from(customers).where(or(eq(customers.id, input.fromCustomerId), eq(customers.id, input.toCustomerId)));
    if (parties.length !== 2) throw new InventoryError("BAD_REQUEST", "جهة الصرف غير موجودة");
    return { fromWarehouseId: null, toWarehouseId: null };
  }
  if (isInternalTransfer(input.transferType)) {
    const source = await resolveWarehouseId(
      tx,
      input.fromWarehouseId,
      input.fromStore,
      input.projectId
    );
    const destination = await resolveWarehouseId(
      tx,
      input.toWarehouseId,
      input.toStore,
      input.projectId
    );
    if (source.id === destination.id)
      throw new InventoryError(
        "BAD_REQUEST",
        "يجب أن يختلف مخزن المصدر عن مخزن الوجهة"
      );
    await applyWarehouseBalanceDelta(tx, item.id, source.id, -input.quantity);
    await applyWarehouseBalanceDelta(
      tx,
      item.id,
      destination.id,
      input.quantity
    );
    const [sourceBalance] = await tx.select({ currentStock: itemWarehouseBalances.currentStock }).from(itemWarehouseBalances).where(and(eq(itemWarehouseBalances.itemId, item.id), eq(itemWarehouseBalances.warehouseId, source.id))).limit(1); if (Number(sourceBalance?.currentStock ?? 0) <= 0 && Number(item.warehouseId) === Number(source.id)) { await tx.update(items).set({ warehouseId: destination.id }).where(eq(items.id, item.id)); } return { fromWarehouseId: source.id, toWarehouseId: destination.id };
  }
  if (isReturnTransfer(input.transferType)) {
    const destination = await resolveWarehouseId(
      tx,
      input.toWarehouseId,
      input.toStore,
      input.projectId
    );
    const updatedItem = await applyStockDelta(
      tx,
      item,
      getCustomerReturnStockDelta(input.quantity)
    );
    await applyWarehouseBalanceDelta(
      tx,
      item.id,
      destination.id,
      input.quantity
    );
    return {
      fromWarehouseId: input.fromWarehouseId ?? null,
      toWarehouseId: destination.id, updatedItem,
    };
  }
  return {
    fromWarehouseId: input.fromWarehouseId ?? null,
    toWarehouseId: input.toWarehouseId ?? null,
  };
}

export async function createTransfer(input: {
  date: string;
  eznNum: string;
  itemCode: string;
  fromStore?: string | null;
  toStore?: string | null;
  fromWarehouseId?: number | null;
  toWarehouseId?: number | null;
  fromCustomerId?: number | null;
  toCustomerId?: number | null;
  quantity: number;
  notes?: string | null;
  transferType?: string | null;
  unitPrice?: number;
  clientRequestId?: string | null;
  projectId?: number | null;
}) {
  const db = await requireDb();
  const quantity = toScaled(input.quantity);
  if (quantity <= 0)
    throw new InventoryError(
      "BAD_REQUEST",
      "كمية التحويل يجب أن تكون أكبر من صفر"
    );
  const clientRequestId = input.clientRequestId?.trim() || null;

  return db.transaction(async (tx: any) => {
    if (clientRequestId) {
      const existing = await tx
        .select()
        .from(transfers)
        .where(eq(transfers.clientRequestId, clientRequestId))
        .limit(1)
        .for("update");
      if (existing[0]) return existing[0];
    }
    const writeProjectId = await resolveWriteProjectId(tx, input.projectId);
    const item = await getItemForUpdate(tx, normalizeItemCode(input.itemCode), writeProjectId);
    const unitPrice = toMoneyScaled(input.unitPrice ?? item.unitPrice);
    const totalValue = calculateTotalValue(unitPrice, quantity);
    const warehouseLinks = await applyTransferWarehouseEffect(tx, item, {
      transferType: input.transferType,
      fromWarehouseId: input.fromWarehouseId,
      toWarehouseId: input.toWarehouseId,
      fromCustomerId: input.fromCustomerId,
      toCustomerId: input.toCustomerId,
      fromStore: input.fromStore,
      toStore: input.toStore,
      quantity,
      projectId: writeProjectId,
    });
    const result = await tx.insert(transfers).values({
      date: input.date.trim(),
      eznNum: input.eznNum.trim(),
      itemCode: item.code,
      itemName: item.name,
      fromStore: input.fromStore?.trim() || null,
      toStore: input.toStore?.trim() || null,
      fromWarehouseId: warehouseLinks.fromWarehouseId,
      toWarehouseId: warehouseLinks.toWarehouseId,
      fromCustomerId: isCustomerTransfer(input.transferType) || isReturnTransfer(input.transferType) ? input.fromCustomerId ?? null : null,
      toCustomerId: isCustomerTransfer(input.transferType) ? input.toCustomerId ?? null : null,
      quantity: fromScaled(quantity),
      unitPrice: fromMoneyScaled(unitPrice),
      totalValue: fromMoneyScaled(totalValue),
      notes: input.notes?.trim() || null,
      transferType: input.transferType?.trim() || "transfer",
      clientRequestId,
      projectId: await resolveWriteProjectId(tx, input.projectId),
    });
    const id = resultInsertId(result);
    const rows = await tx
      .select()
      .from(transfers)
      .where(eq(transfers.id, id))
      .limit(1);
    return rows[0];
  });
}

export async function updateTransfer(input: {
  id: number;
  date?: string;
  eznNum?: string;
  itemCode?: string;
  fromStore?: string | null;
  toStore?: string | null;
  fromWarehouseId?: number | null;
  toWarehouseId?: number | null;
  fromCustomerId?: number | null;
  toCustomerId?: number | null;
  quantity?: number;
  notes?: string | null;
  transferType?: string | null;
  unitPrice?: number;
}) {
  const db = await requireDb();
  return db.transaction(async (tx: any) => {
    const oldRows = await tx
      .select()
      .from(transfers)
      .where(eq(transfers.id, input.id))
      .limit(1)
      .for("update");
    const old = oldRows[0];
    if (!old) throw new InventoryError("NOT_FOUND", "سجل التحويل غير موجود");
    await assertMovementNotCanceled(tx, "transfer", input.id);

    const oldCode = old.itemCode;
    const nextCode = normalizeItemCode(input.itemCode ?? oldCode);
    const oldQuantity = toScaled(old.quantity);
    const nextQuantity =
      input.quantity === undefined ? oldQuantity : toScaled(input.quantity);
    if (nextQuantity <= 0)
      throw new InventoryError(
        "BAD_REQUEST",
        "كمية التحويل يجب أن تكون أكبر من صفر"
      );

    const nextTransferType =
      input.transferType === undefined ? old.transferType : input.transferType;
    const nextFromWarehouseId =
      input.fromWarehouseId === undefined
        ? old.fromWarehouseId
        : input.fromWarehouseId;
    const nextToWarehouseId =
      input.toWarehouseId === undefined
        ? old.toWarehouseId
        : input.toWarehouseId;
    const nextFromCustomerId = input.fromCustomerId === undefined ? old.fromCustomerId : input.fromCustomerId;
    const nextToCustomerId = input.toCustomerId === undefined ? old.toCustomerId : input.toCustomerId;
    const stockAffectingChange =
      oldCode !== nextCode ||
      oldQuantity !== nextQuantity ||
      old.fromWarehouseId !== nextFromWarehouseId ||
      old.toWarehouseId !== nextToWarehouseId ||
      old.transferType !== nextTransferType ||
      old.fromCustomerId !== nextFromCustomerId ||
      old.toCustomerId !== nextToCustomerId;
    // تعديل التاريخ/البيانات فقط: لو الكود والكمية والمخازن والجهات
    // ثابتة لا نلمس الرصيد ولا نعيد فحص الصنف بالكود القديم فقط.
    if (!stockAffectingChange) {
      const itemSafe = await getItemForMovementUpdate(tx, nextCode, old.projectId, old.itemName);
      const unitPriceSafe = toMoneyScaled(input.unitPrice ?? old.unitPrice);
      const totalValueSafe = calculateTotalValue(unitPriceSafe, nextQuantity);
      await tx.update(transfers).set({
        date: input.date?.trim() ?? old.date,
        eznNum: input.eznNum?.trim() ?? old.eznNum,
        itemCode: nextCode,
        itemName: itemSafe.name,
        fromStore: input.fromStore === undefined ? old.fromStore : input.fromStore?.trim() || null,
        toStore: input.toStore === undefined ? old.toStore : input.toStore?.trim() || null,
        fromWarehouseId: nextFromWarehouseId ?? null,
        toWarehouseId: nextToWarehouseId ?? null,
        fromCustomerId: isCustomerTransfer(nextTransferType) || isReturnTransfer(nextTransferType) ? nextFromCustomerId ?? null : null,
        toCustomerId: isCustomerTransfer(nextTransferType) ? nextToCustomerId ?? null : null,
        quantity: fromScaled(nextQuantity),
        unitPrice: fromMoneyScaled(unitPriceSafe),
        totalValue: fromMoneyScaled(totalValueSafe),
        notes: input.notes === undefined ? old.notes : input.notes?.trim() || null,
        transferType: nextTransferType?.trim() || "transfer",
      }).where(eq(transfers.id, input.id));
      const rowsSafe = await tx.select().from(transfers).where(eq(transfers.id, input.id)).limit(1);
      return rowsSafe[0];
    }
    const codes = Array.from(new Set([oldCode, nextCode])).sort();
    const lockedItems = new Map<string, any>();
    for (const code of codes)
      lockedItems.set(code, await getItemForUpdate(tx, code, old.projectId));

    if (stockAffectingChange && (old.fromWarehouseId || old.toWarehouseId)) {
      const reversedEffect = await applyTransferWarehouseEffect(tx, lockedItems.get(oldCode), {
        transferType: old.transferType,
        fromWarehouseId: old.fromWarehouseId,
        toWarehouseId: old.toWarehouseId,
        fromCustomerId: old.fromCustomerId,
        toCustomerId: old.toCustomerId,
        quantity: -oldQuantity,
        projectId: old.projectId,
      }); if ("updatedItem" in reversedEffect && reversedEffect.updatedItem) lockedItems.set(oldCode, reversedEffect.updatedItem);
    }
    if (stockAffectingChange && (nextFromWarehouseId || nextToWarehouseId)) {
      await applyTransferWarehouseEffect(tx, lockedItems.get(nextCode), {
        transferType: nextTransferType,
        fromWarehouseId: nextFromWarehouseId,
        toWarehouseId: nextToWarehouseId,
        fromCustomerId: nextFromCustomerId,
        toCustomerId: nextToCustomerId,
        quantity: nextQuantity,
        projectId: old.projectId,
      });
    }

    const nextItem = lockedItems.get(nextCode);
    const unitPrice = toMoneyScaled(input.unitPrice ?? old.unitPrice);
    const totalValue = calculateTotalValue(unitPrice, nextQuantity);
    await tx
      .update(transfers)
      .set({
        date: input.date?.trim() ?? old.date,
        eznNum: input.eznNum?.trim() ?? old.eznNum,
        itemCode: nextCode,
        itemName: nextItem.name,
        fromStore:
          input.fromStore === undefined
            ? old.fromStore
            : input.fromStore?.trim() || null,
        toStore:
          input.toStore === undefined
            ? old.toStore
            : input.toStore?.trim() || null,
        fromWarehouseId: nextFromWarehouseId ?? null,
        toWarehouseId: nextToWarehouseId ?? null,
        fromCustomerId: isCustomerTransfer(nextTransferType) || isReturnTransfer(nextTransferType) ? nextFromCustomerId ?? null : null,
        toCustomerId: isCustomerTransfer(nextTransferType) ? nextToCustomerId ?? null : null,
        quantity: fromScaled(nextQuantity),
        unitPrice: fromMoneyScaled(unitPrice),
        totalValue: fromMoneyScaled(totalValue),
        notes:
          input.notes === undefined ? old.notes : input.notes?.trim() || null,
        transferType: nextTransferType?.trim() || "transfer",
      })
      .where(eq(transfers.id, input.id));

    const rows = await tx
      .select()
      .from(transfers)
      .where(eq(transfers.id, input.id))
      .limit(1);
    return rows[0];
  });
}

export async function cancelTransfer(input: { id: number; reason: string } & MovementCancellationActor) {
  const db = await requireDb();
  const reason = validateMovementCancellationReason(input.reason);
  return db.transaction(async (tx: any) => {
    const rows = await tx.select().from(transfers).where(eq(transfers.id, input.id)).limit(1).for("update");
    const transfer = rows[0];
    if (!transfer) throw new InventoryError("NOT_FOUND", "سجل التحويل غير موجود");
    await assertMovementNotCanceled(tx, "transfer", input.id);
    const item = await getItemForCancellation(tx, transfer.itemCode, transfer.projectId, transfer.itemName);
    const quantity = toScaled(transfer.quantity);
    const stockBefore = toScaled(item.currentStock);
    if (transfer.fromWarehouseId || transfer.toWarehouseId || isInternalTransfer(transfer.transferType) || isReturnTransfer(transfer.transferType)) {
      await applyTransferWarehouseEffect(tx, item, {
        transferType: transfer.transferType,
        fromWarehouseId: transfer.fromWarehouseId,
        toWarehouseId: transfer.toWarehouseId,
        fromCustomerId: transfer.fromCustomerId,
        toCustomerId: transfer.toCustomerId,
        fromStore: transfer.fromStore,
        toStore: transfer.toStore,
        projectId: transfer.projectId,
        quantity: -quantity,
      });
    }
    const permit = reversalPermitNumber(transfer.eznNum, input.id);
    const note = movementCancellationNote("التحويل", input.id, transfer.eznNum, reason);
    const insertResult = await tx.insert(transfers).values({
      date: new Date().toISOString().slice(0, 10),
      eznNum: permit,
      itemCode: transfer.itemCode,
      itemName: transfer.itemName,
      fromStore: transfer.fromStore,
      toStore: transfer.toStore,
      fromWarehouseId: transfer.fromWarehouseId,
      toWarehouseId: transfer.toWarehouseId,
      fromCustomerId: transfer.fromCustomerId,
      toCustomerId: transfer.toCustomerId,
      quantity: fromScaled(-quantity),
      unitPrice: transfer.unitPrice,
      totalValue: fromMoneyScaled(-toMoneyScaled(transfer.totalValue)),
      notes: note,
      transferType: transfer.transferType,
      clientRequestId: `cancel-transfer-${input.id}`,
      projectId: transfer.projectId,
    });
    const reversalId = resultInsertId(insertResult);
    const reversalRows = await tx.select().from(transfers).where(eq(transfers.id, reversalId)).limit(1);
    const stockAfter = isReturnTransfer(transfer.transferType) ? stockBefore - quantity : stockBefore;
    await writeMovementCancellationAudit(tx, { actor: input, type: "transfer", id: input.id, reason, original: transfer, reversal: reversalRows[0], balanceBefore: fromScaled(stockBefore), balanceAfter: fromScaled(stockAfter) });
    return { id: input.id, reversalId, permitNumber: permit, stockBefore: fromScaled(stockBefore), stockAfter: fromScaled(stockAfter) };
  });
}

export async function deleteTransfer(_id: number): Promise<never> {
  throw new InventoryError("BAD_REQUEST", "الحذف المباشر للحركات متوقف؛ استخدم الإلغاء الموثق مع السبب");
}

export async function getMovementSnapshot(type: "addition" | "disbursement" | "transfer", id: number) {
  const db = await requireDb();
  const table = type === "addition" ? additions : type === "disbursement" ? disbursements : transfers;
  const rows = await db.select().from(table).where(eq(table.id, id)).limit(1);
  if (!rows[0]) throw new InventoryError("NOT_FOUND", "سجل الحركة غير موجود");
  return rows[0];
}

export async function undoDeletedMovement(auditLogId: number) {
  const db = await requireDb();
  return db.transaction(async (tx: any) => {
    const logs = await tx.select().from(auditLogs).where(eq(auditLogs.id, auditLogId)).limit(1).for("update");
    const log = logs[0];
    if (!log || log.action !== "delete" || !["addition", "disbursement", "transfer"].includes(log.entity)) throw new InventoryError("BAD_REQUEST", "هذا السجل لا يمثل حذف إذن قابل للتراجع");
    const createdAt = new Date(log.createdAt).getTime();
    if (!Number.isFinite(createdAt) || Date.now() - createdAt > 24 * 60 * 60 * 1000) throw new InventoryError("CONFLICT", "انتهت مدة التراجع المسموح بها لهذا الحذف");
    const undone = await tx.select({ id: auditLogs.id }).from(auditLogs).where(and(eq(auditLogs.action, "undo_delete"), like(auditLogs.details, `%\"originalAuditLogId\":${auditLogId}%`))).limit(1);
    if (undone[0]) throw new InventoryError("CONFLICT", "تم التراجع عن هذا الحذف من قبل");
    let snapshot: any;
    try { snapshot = JSON.parse(log.details || "{}").deletedSnapshot; } catch { snapshot = null; }
    if (!snapshot || !snapshot.itemCode || snapshot.quantity == null) throw new InventoryError("CONFLICT", "لا توجد نسخة كاملة من الإذن لاستعادتها");
    const { id: _id, createdAt: _createdAt, ...values } = snapshot;
    if (log.entity === "addition") {
      const item = await getItemForUpdate(tx, snapshot.itemCode, snapshot.projectId);
      const warehouse = await resolveWarehouseId(
        tx,
        snapshot.warehouseId,
        snapshot.store,
        snapshot.projectId
      );
      const quantity = toScaled(snapshot.quantity);
      await applyStockDelta(tx, item, { incoming: quantity, outgoing: 0, current: quantity });
      await applyWarehouseBalanceDelta(tx, item.id, warehouse.id, quantity);
      await tx.insert(additions).values(values);
    } else if (log.entity === "disbursement") {
      const item = await getItemForUpdate(tx, snapshot.itemCode, snapshot.projectId);
      const warehouse = await resolveWarehouseId(
        tx,
        snapshot.warehouseId,
        snapshot.store,
        snapshot.projectId
      );
      const quantity = toScaled(snapshot.quantity);
      await applyStockDelta(tx, item, { incoming: 0, outgoing: quantity, current: -quantity });
      await applyWarehouseBalanceDelta(tx, item.id, warehouse.id, -quantity);
      await tx.insert(disbursements).values(values);
    } else {
      const item = await getItemForUpdate(tx, snapshot.itemCode, snapshot.projectId);
      const quantity = toScaled(snapshot.quantity);
      if (snapshot.fromWarehouseId || snapshot.toWarehouseId) await applyTransferWarehouseEffect(tx, item, { transferType: snapshot.transferType, fromWarehouseId: snapshot.fromWarehouseId, toWarehouseId: snapshot.toWarehouseId, quantity, projectId: snapshot.projectId });
      await tx.insert(transfers).values(values);
    }
    return { auditLogId, entity: log.entity, originalId: Number(log.entityId) };
  });
}

export async function undoUpdatedMovement(auditLogId: number) {
  const db = await requireDb();
  const rows = await db.select().from(auditLogs).where(eq(auditLogs.id, auditLogId)).limit(1);
  const log = rows[0];
  if (!log || log.action !== "update" || !["addition", "disbursement", "transfer"].includes(log.entity)) throw new InventoryError("BAD_REQUEST", "هذا السجل لا يمثل تعديلًا قابلًا للتراجع");
  const createdAt = new Date(log.createdAt).getTime();
  if (!Number.isFinite(createdAt) || Date.now() - createdAt > 24 * 60 * 60 * 1000) throw new InventoryError("CONFLICT", "انتهت مدة التراجع المسموح بها لهذا التعديل");
  const undone = await db.select({ id: auditLogs.id }).from(auditLogs).where(and(eq(auditLogs.action, "undo_update"), like(auditLogs.details, `%\"originalAuditLogId\":${auditLogId}%`))).limit(1);
  if (undone[0]) throw new InventoryError("CONFLICT", "تم التراجع عن هذا التعديل من قبل");
  let previousSnapshot: any;
  try { previousSnapshot = JSON.parse(log.details || "{}").previousSnapshot; } catch { previousSnapshot = null; }
  if (!previousSnapshot?.id) throw new InventoryError("CONFLICT", "لا توجد نسخة سابقة كاملة لهذا التعديل");
  if (log.entity === "addition") await updateAddition(previousSnapshot);
  else if (log.entity === "disbursement") await updateDisbursement(previousSnapshot);
  else await updateTransfer(previousSnapshot);
  return { auditLogId, entity: log.entity, originalId: Number(log.entityId) };
}

export function isPersistentMovementAuditEntity(entity: string) {
  return ["addition", "disbursement", "transfer"].includes(entity);
}

export async function clearAuditLogs(options?: { includeMovements?: boolean }) {
  const db = await requireDb(); if (options?.includeMovements === true) { const result = await db.delete(auditLogs); return { deleted: Number(result[0]?.affectedRows ?? 0), preservedMovementRecords: false }; }
  const result = await db.delete(auditLogs).where(not(inArray(auditLogs.entity, ["addition", "disbursement", "transfer"])));
  return { deleted: Number(result[0]?.affectedRows ?? 0), preservedMovementRecords: true };
}

export type MovementImportRow = {
  type: "addition" | "disbursement" | "transfer";
  date: string;
  eznNum: string;
  itemCode: string;
  quantity: number;
  store?: string | null;
  purpose?: string | null;
  supplier?: string | null;
  category?: string | null;
  destination?: string | null;
  notes?: string | null;
  disburseType?: string | null;
  fromStore?: string | null;
  toStore?: string | null;
  transferType?: string | null;
  unitPrice?: number;
};

export function buildMovementDuplicateKey(row: MovementImportRow) {
  return [
    row.type,
    row.date.trim(),
    row.eznNum.trim(),
    row.itemCode.trim(),
    row.quantity,
    row.store ?? "",
    row.supplier ?? "",
    row.destination ?? "",
    row.notes ?? "",
    row.disburseType ?? "",
    row.fromStore ?? "",
    row.toStore ?? "",
    row.transferType ?? "",
  ]
    .map(value => String(value).trim())
    .join("|");
}

export async function importMovements(rows: MovementImportRow[], projectId?: number | null) {
  const seen = new Set<string>();
  const errors: Array<{ row: number; message: string }> = [];
  let imported = 0;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const rowNumber = index + 2;
    const duplicateKey = buildMovementDuplicateKey(row);
    if (seen.has(duplicateKey)) {
      errors.push({ row: rowNumber, message: "صف مكرر داخل الملف" });
      continue;
    }
    seen.add(duplicateKey);
    try {
      if (!row.date.trim() || !row.eznNum.trim() || !row.itemCode.trim())
        throw new InventoryError(
          "BAD_REQUEST",
          "التاريخ ورقم الإذن وكود الصنف حقول مطلوبة"
        );
      if (row.type === "addition") await createAddition({ ...row, projectId });
      else if (row.type === "disbursement") await createDisbursement({ ...row, projectId });
      else await createTransfer({ ...row, projectId });
      imported += 1;
    } catch (error) {
      errors.push({
        row: rowNumber,
        message: error instanceof Error ? error.message : "تعذر استيراد الصف",
      });
    }
  }
  return { imported, failed: errors.length, errors };
}

export async function createAuditLog(input: {
  userId?: number | null;
  userName?: string | null;
  action: string;
  entity: string;
  entityId?: string | number | null;
  details?: Record<string, unknown> | string | null;
}) {
  const db = await requireDb();
  const result = await db.insert(auditLogs).values({
    userId: input.userId ?? null,
    userName: input.userName ?? null,
    action: input.action,
    entity: input.entity,
    entityId: input.entityId == null ? null : String(input.entityId),
    details:
      input.details == null
        ? null
        : typeof input.details === "string"
          ? input.details
          : JSON.stringify(input.details),
  });
  return resultInsertId(result);
}

export async function listAuditLogs(limit = 200) {
  const db = await requireDb();
  return db
    .select()
    .from(auditLogs)
    .orderBy(desc(auditLogs.createdAt))
    .limit(Math.min(500, Math.max(1, limit)));
}

export async function listMovementCancellationAudits(limit = 5000) {
  const db = await requireDb();
  return db
    .select()
    .from(auditLogs)
    .where(eq(auditLogs.action, "cancel_movement"))
    .orderBy(desc(auditLogs.createdAt))
    .limit(Math.min(5000, Math.max(1, limit)));
}

export async function listShareActivity(limit = 200) {
  const db = await requireDb();
  return db
    .select()
    .from(auditLogs)
    .where(eq(auditLogs.action, "share_report"))
    .orderBy(desc(auditLogs.createdAt))
    .limit(Math.min(500, Math.max(1, limit)));
}

export async function clearShareActivity() {
  const db = await requireDb();
  const result = await db
    .delete(auditLogs)
    .where(eq(auditLogs.action, "share_report"));
  return { deleted: Number(result[0]?.affectedRows ?? 0) };
}

export async function clearLoginActivity() {
  const db = await requireDb();
  const result = await db.delete(loginAuditLogs);
  return { deleted: Number(result[0]?.affectedRows ?? 0) };
}

export async function hasLoginFingerprint(input: {
  userId: number;
  userAgent: string;
  deviceType: string;
}) {
  const db = await requireDb();
  const rows = await db
    .select({ id: loginAuditLogs.id })
    .from(loginAuditLogs)
    .where(
      and(
        eq(loginAuditLogs.userId, input.userId),
        eq(loginAuditLogs.userAgent, input.userAgent),
        eq(loginAuditLogs.deviceType, input.deviceType)
      )
    )
    .limit(1);
  return Boolean(rows[0]);
}

export async function createLoginAuditLog(input: {
  userId: number;
  sessionId?: string | null;
  userName?: string | null;
  email?: string | null;
  loginMethod?: string | null;
  userAgent?: string | null;
  deviceType?: string | null;
  ipAddress?: string | null;
}) {
  const db = await requireDb();
  const result = await db.insert(loginAuditLogs).values({
    userId: input.userId,
    sessionId: input.sessionId ?? null,
    userName: input.userName ?? null,
    email: input.email ?? null,
    loginMethod: input.loginMethod ?? null,
    userAgent: input.userAgent ?? null,
    deviceType: input.deviceType ?? null,
    ipAddress: input.ipAddress ?? null,
  });
  return resultInsertId(result);
}

export async function isSessionRevoked(sessionId: string) {
  const db = await requireDb();
  const rows = await db
    .select({ sessionId: revokedSessions.sessionId })
    .from(revokedSessions)
    .where(eq(revokedSessions.sessionId, sessionId))
    .limit(1);
  return Boolean(rows[0]);
}

export async function revokeSession(input: {
  sessionId: string;
  userId: number;
  revokedBy: number;
}) {
  const db = await requireDb();
  await db
    .insert(revokedSessions)
    .values(input)
    .onDuplicateKeyUpdate({
      set: { revokedAt: new Date(), revokedBy: input.revokedBy },
    });
  return { revoked: true };
}

export async function revokeLoginSession(input: {
  loginLogId: number;
  revokedBy: number;
}) {
  const db = await requireDb();
  const rows = await db
    .select({
      sessionId: loginAuditLogs.sessionId,
      userId: loginAuditLogs.userId,
    })
    .from(loginAuditLogs)
    .where(eq(loginAuditLogs.id, input.loginLogId))
    .limit(1);
  const login = rows[0];
  if (!login) throw new InventoryError("NOT_FOUND", "سجل الدخول غير موجود");
  if (!login.sessionId)
    throw new InventoryError(
      "BAD_REQUEST",
      "هذا السجل قديم ولا يحتوي على جلسة قابلة للإلغاء"
    );
  await revokeSession({
    sessionId: login.sessionId,
    userId: login.userId,
    revokedBy: input.revokedBy,
  });
  return { revoked: true, loginLogId: input.loginLogId };
}

export async function createSecurityNotification(input: {
  notificationType: string;
  title: string;
  message: string;
  loginLogId?: number | null;
}) {
  const db = await requireDb();
  await db.insert(securityNotifications).values({
    notificationType: input.notificationType,
    title: input.title,
    message: input.message,
    loginLogId: input.loginLogId ?? null,
  });
}

export async function createNotification(input: {
  recipientUserId?: number | null;
  createdBy?: number | null;
  notificationType: string;
  title: string;
  message: string;
  priority?: "low" | "normal" | "high" | "critical";
  link?: string | null;
}) {
  const db = await requireDb();
  const result = await db.insert(notifications).values({
    recipientUserId: input.recipientUserId ?? null,
    createdBy: input.createdBy ?? null,
    notificationType: input.notificationType,
    title: input.title,
    message: input.message,
    priority: input.priority ?? "normal",
    link: input.link ?? null,
  });
  return { id: resultInsertId(result) };
}

export async function listNotificationsForUser(userId: number, limit = 100) {
  const db = await requireDb();
  return db
    .select()
    .from(notifications)
    .where(
      or(
        eq(notifications.recipientUserId, userId),
        eq(notifications.recipientUserId, 0)
      )
    )
    .orderBy(desc(notifications.createdAt))
    .limit(Math.min(300, Math.max(1, limit)));
}

export async function markNotificationRead(input: {
  id: number;
  userId: number;
}) {
  const db = await requireDb();
  await db
    .update(notifications)
    .set({ isRead: true, readAt: new Date() })
    .where(
      and(
        eq(notifications.id, input.id),
        eq(notifications.recipientUserId, input.userId)
      )
    );
  return { updated: true };
}

export async function markAllNotificationsRead(userId: number) {
  const db = await requireDb();
  await db
    .update(notifications)
    .set({ isRead: true, readAt: new Date() })
    .where(eq(notifications.recipientUserId, userId));
  return { updated: true };
}
export async function clearReadNotifications(userId: number) {
  const db = await requireDb();
  const result = await db
    .delete(notifications)
    .where(
      and(
        eq(notifications.isRead, true),
        or(
          eq(notifications.recipientUserId, userId),
          eq(notifications.recipientUserId, 0)
        )
      )
    );
  return { deleted: Number(result[0]?.affectedRows ?? 0) };
}
export async function listNotificationsCreatedBy(userId: number, limit = 300) {
  const db = await requireDb();
  return db
    .select({
      notification: notifications,
      recipientName: users.name,
      recipientEmail: users.email,
    })
    .from(notifications)
    .leftJoin(users, eq(notifications.recipientUserId, users.id))
    .where(eq(notifications.createdBy, userId))
    .orderBy(desc(notifications.createdAt))
    .limit(Math.min(500, Math.max(1, limit)));
}
export function selectHelpRequestOwner(
  configuredOwner: { id: number } | undefined,
  administrators: Array<{ id: number }>
) {
  return configuredOwner ?? administrators[0];
}

export async function createHelpRequest(input: {
  senderUserId: number;
  title: string;
  message: string;
  priority?: "low" | "normal" | "high" | "critical";
}) {
  const db = await requireDb();
  const configuredOwner = ENV.ownerOpenId
    ? (
        await db
          .select({ id: users.id })
          .from(users)
          .where(
            and(eq(users.openId, ENV.ownerOpenId), eq(users.role, "admin"))
          )
          .limit(1)
      )[0]
    : undefined;
  const administrators = configuredOwner
    ? []
    : await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.role, "admin"))
        .orderBy(asc(users.id))
        .limit(1);
  const owner = selectHelpRequestOwner(configuredOwner, administrators);
  if (!owner)
    throw new InventoryError(
      "UNAVAILABLE",
      "لم يتم العثور على حساب المدير العام"
    );
  const title = input.title.trim();
  const message = input.message.trim();
  if (title.length < 3)
    throw new InventoryError("BAD_REQUEST", "عنوان طلب المساعدة قصير جداً");
  if (message.length < 5)
    throw new InventoryError("BAD_REQUEST", "تفاصيل طلب المساعدة قصيرة جداً");
  return createNotification({
    recipientUserId: owner.id,
    createdBy: input.senderUserId,
    notificationType: "help_request",
    title: `طلب مساعدة: ${title}`,
    message,
    priority: input.priority ?? "normal",
  });
}
export async function listHelpRequests(limit = 300) {
  const db = await requireDb();
  return db
    .select({
      notification: notifications,
      senderName: users.name,
      senderEmail: users.email,
    })
    .from(notifications)
    .leftJoin(users, eq(notifications.createdBy, users.id))
    .where(eq(notifications.notificationType, "help_request"))
    .orderBy(desc(notifications.createdAt))
    .limit(Math.min(500, Math.max(1, limit)));
}
export async function listHelpRequestsForUser(userId: number, limit = 100) {
  const db = await requireDb();
  return db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.notificationType, "help_request"),
        eq(notifications.createdBy, userId)
      )
    )
    .orderBy(desc(notifications.createdAt))
    .limit(Math.min(200, Math.max(1, limit)));
}
export async function updateHelpRequestStatus(input: {
  id: number;
  ownerUserId: number;
  status: "new" | "in_progress" | "completed";
}) {
  const db = await requireDb();
  await db
    .update(notifications)
    .set({ helpStatus: input.status })
    .where(
      and(
        eq(notifications.id, input.id),
        eq(notifications.notificationType, "help_request"),
        eq(notifications.recipientUserId, input.ownerUserId)
      )
    );
  return { updated: true, status: input.status };
}
export async function markHelpRequestRead(input: {
  id: number;
  ownerUserId: number;
}) {
  const db = await requireDb();
  await db
    .update(notifications)
    .set({ isRead: true, readAt: new Date() })
    .where(
      and(
        eq(notifications.id, input.id),
        eq(notifications.notificationType, "help_request"),
        eq(notifications.recipientUserId, input.ownerUserId)
      )
    );
  return { updated: true };
}

export async function listSecurityNotifications(limit = 100) {
  const db = await requireDb();
  return db
    .select()
    .from(securityNotifications)
    .orderBy(desc(securityNotifications.createdAt))
    .limit(Math.min(300, Math.max(1, limit)));
}

export async function markSecurityNotificationsRead() {
  const db = await requireDb();
  await db
    .update(securityNotifications)
    .set({ isRead: true })
    .where(eq(securityNotifications.isRead, false));
  return { updated: true };
}

export async function listLoginAuditLogs(limit = 200) {
  const db = await requireDb();
  return db
    .select()
    .from(loginAuditLogs)
    .orderBy(desc(loginAuditLogs.loggedInAt))
    .limit(Math.min(500, Math.max(1, limit)));
}

export async function listUsersForManagement() {
  const db = await requireDb();
  return db
    .select({
      id: users.id,
      openId: users.openId,
      name: users.name,
      email: users.email,
      role: users.role,
      lastSignedIn: users.lastSignedIn,
      createdAt: users.createdAt,
    })
    .from(users)
    .orderBy(desc(users.lastSignedIn));
}

export async function updateManagedUserRole(input: {
  id: number;
  role:
    | "user"
    | "admin"
    | "manager"
    | "operator"
    | "reviewer"
    | "reports"
    | "viewer";
}) {
  const db = await requireDb();
  await db
    .update(users)
    .set({ role: input.role })
    .where(eq(users.id, input.id));
  const rows = await db
    .select({
      id: users.id,
      openId: users.openId,
      name: users.name,
      email: users.email,
      role: users.role,
      lastSignedIn: users.lastSignedIn,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.id, input.id))
    .limit(1);
  if (!rows[0]) throw new InventoryError("NOT_FOUND", "المستخدم غير موجود");
  return rows[0];
}

type BackupAssetReference = {
  type:
    | "item_image"
    | "addition_document"
    | "disbursement_document"
    | "transfer_document"
    | "chat_attachment";
  table: string;
  rowId: number | null;
  key: string | null;
  url: string | null;
};

export function collectBackupAssetReferences(
  tables: Record<string, unknown>
): BackupAssetReference[] {
  const sources = [
    {
      table: "items",
      type: "item_image" as const,
      key: "imageKey",
      url: "imageUrl",
    },
    {
      table: "additions",
      type: "addition_document" as const,
      key: "documentImageKey",
      url: "documentImageUrl",
    },
    {
      table: "disbursements",
      type: "disbursement_document" as const,
      key: "documentImageKey",
      url: "documentImageUrl",
    },
    {
      table: "transfers",
      type: "transfer_document" as const,
      key: "documentImageKey",
      url: "documentImageUrl",
    },
    {
      table: "chatMessages",
      type: "chat_attachment" as const,
      key: "attachmentKey",
      url: "attachmentUrl",
    },
  ];
  const references = new Map<string, BackupAssetReference>();

  for (const source of sources) {
    const rows = tables[source.table];
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      const value = row as Record<string, unknown>;
      const keyValue = value[source.key];
      const urlValue = value[source.url];
      const key = typeof keyValue === "string" && keyValue ? keyValue : null;
      const url = typeof urlValue === "string" && urlValue ? urlValue : null;
      if (!key && !url) continue;
      const rowId = typeof value.id === "number" ? value.id : null;
      const reference: BackupAssetReference = {
        type: source.type,
        table: source.table,
        rowId,
        key,
        url,
      };
      references.set(
        `${reference.table}:${reference.rowId ?? "unknown"}:${reference.key ?? reference.url}`,
        reference
      );
    }
  }

  return Array.from(references.values());
}

export async function exportBackupSnapshot(projectId?: number | null) {
  const db = await requireDb();
  const scoped = projectId != null;
  const projectWhere = scoped ? eq(projects.id, projectId!) : undefined;
  const warehouseWhere = scoped ? eq(warehouses.projectId, projectId!) : undefined;
  const buildingWhere = scoped ? eq(buildings.projectId, projectId!) : undefined;
  const reportRunWhere = scoped
    ? eq(reportSchedulerRuns.projectId, projectId!)
    : undefined;
  const itemWhere = scoped ? eq(items.projectId, projectId!) : undefined;
  const additionWhere = scoped ? eq(additions.projectId, projectId!) : undefined;
  const disbursementWhere = scoped ? eq(disbursements.projectId, projectId!) : undefined;
  const transferWhere = scoped ? eq(transfers.projectId, projectId!) : undefined;
  const projectWarehouseIds = scoped
    ? (await db.select({ id: warehouses.id }).from(warehouses).where(eq(warehouses.projectId, projectId!))).map(r => r.id)
    : [];
  const balanceWhere = scoped
    ? projectWarehouseIds.length
      ? inArray(itemWarehouseBalances.warehouseId, projectWarehouseIds)
      : eq(itemWarehouseBalances.id, -1)
    : undefined;
  const [
    projectRows,
    usersRows,
    warehouseRows,
    buildingRows,
    supplierRows,
    customerRows,
    itemRows,
    itemWarehouseBalanceRows,
    additionRows,
    disbursementRows,
    transferRows,
    settingsRows,
    reportRunRows,
    preferenceRows,
    permissionRows,
    auditRows,
    loginRows,
    securityNotificationRows,
    notificationRows,
    chatConversationRows,
    chatMemberRows,
    chatMessageRows,
    chatReceiptRows,
    revokedSessionRows,
  ] = await Promise.all([
    db.select().from(projects).where(projectWhere),
    db.select().from(users),
    db.select().from(warehouses).where(warehouseWhere),
    db.select().from(buildings).where(buildingWhere),
    db.select().from(suppliers),
    db.select().from(customers),
    db.select().from(items).where(itemWhere),
    db.select().from(itemWarehouseBalances).where(balanceWhere),
    db.select().from(additions).where(additionWhere),
    db.select().from(disbursements).where(disbursementWhere),
    db.select().from(transfers).where(transferWhere),
    db.select().from(settings),
    db.select().from(reportSchedulerRuns).where(reportRunWhere),
    db.select().from(userPreferences),
    db.select().from(userPermissions),
    db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(5000),
    db
      .select()
      .from(loginAuditLogs)
      .orderBy(desc(loginAuditLogs.loggedInAt))
      .limit(5000),
    db
      .select()
      .from(securityNotifications)
      .orderBy(desc(securityNotifications.createdAt))
      .limit(5000),
    db
      .select()
      .from(notifications)
      .orderBy(desc(notifications.createdAt))
      .limit(5000),
    db.select().from(chatConversations),
    db.select().from(chatMembers),
    db.select().from(chatMessages),
    db.select().from(chatMessageReceipts),
    db
      .select()
      .from(revokedSessions)
      .orderBy(desc(revokedSessions.revokedAt))
      .limit(5000),
  ]);
  const tables = {
    projects: projectRows,
    users: usersRows,
    warehouses: warehouseRows,
    buildings: buildingRows,
    suppliers: supplierRows,
    customers: customerRows,
    items: itemRows,
    itemWarehouseBalances: itemWarehouseBalanceRows,
    additions: additionRows,
    disbursements: disbursementRows,
    transfers: transferRows,
    settings: settingsRows,
    reportSchedulerRuns: reportRunRows,
    userPreferences: preferenceRows,
    userPermissions: permissionRows,
    auditLogs: auditRows,
    loginAuditLogs: loginRows,
    securityNotifications: securityNotificationRows,
    notifications: notificationRows,
    chatConversations: chatConversationRows,
    chatMembers: chatMemberRows,
    chatMessages: chatMessageRows,
    chatMessageReceipts: chatReceiptRows,
    revokedSessions: revokedSessionRows,
  };
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    tables,
    assets: collectBackupAssetReferences(tables),
  };
}

export async function createBackupRecord(input: {
  userId?: number;
  userName?: string | null;
  backupType?: string;
}) {
  const snapshot = await exportBackupSnapshot();
  const payload = JSON.stringify(snapshot);
  const payloadSha256 = createHash("sha256")
    .update(payload, "utf8")
    .digest("hex");
  const fileName = `smart-inventory-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  const uploaded = await storagePut(
    `smart-inventory/backups/${fileName}`,
    Buffer.from(payload, "utf8"),
    "application/json"
  );
  const db = await requireDb();
  const summary = {
    items: snapshot.tables.items.length,
    additions: snapshot.tables.additions.length,
    disbursements: snapshot.tables.disbursements.length,
    transfers: snapshot.tables.transfers.length,
    suppliers: snapshot.tables.suppliers.length,
    customers: snapshot.tables.customers.length,
    assets: snapshot.assets.length,
    payloadSha256,
  };
  const result = await db.insert(backupRecords).values({
    fileKey: uploaded.key,
    fileUrl: uploaded.url,
    fileName,
    fileSize: Buffer.byteLength(payload),
    backupType: input.backupType ?? "manual",
    summary: JSON.stringify(summary),
    createdBy: input.userId ?? null,
    createdByName: input.userName ?? null,
  });
  const id = resultInsertId(result);
  await cleanupExpiredBackupRecords({ retentionDays: 30 });
  return {
    record: {
      id,
      fileKey: uploaded.key,
      fileUrl: uploaded.url,
      fileName,
      fileSize: Buffer.byteLength(payload),
      backupType: input.backupType ?? "manual",
      summary: JSON.stringify(summary),
      createdBy: input.userId ?? null,
      createdByName: input.userName ?? null,
    },
    snapshot,
  };
}

type CompressedBackupManifestFile = { key: string; localPath: string; bytes: number; sha256: string };

/** Creates a portable ZIP backup for scheduled/off-site retention. */
export async function createCompressedBackupRecord(input: { userId?: number; userName?: string | null; backupType?: string }) {
  const snapshot = await exportBackupSnapshot();
  const zip = new AdmZip();
  const manifestFiles: CompressedBackupManifestFile[] = [];
  const failures: Array<{ key: string | null; error: string }> = [];
  zip.addFile("snapshot.json", Buffer.from(JSON.stringify(snapshot), "utf8"));
  for (const asset of snapshot.assets) {
    if (!asset.key) { failures.push({ key: null, error: "asset has no storage key" }); continue; }
    const localPath = asset.key.replace(/^\/+/, "").replace(/\\/g, "/");
    if (!localPath || localPath.split("/").some(part => part === "." || part === "..")) { failures.push({ key: asset.key, error: "invalid asset path" }); continue; }
    try {
      const response = await fetch(await storageGetSignedUrl(asset.key));
      if (!response.ok) throw new Error(`storage returned ${response.status}`);
      const data = Buffer.from(await response.arrayBuffer());
      zip.addFile(`assets/files/${localPath}`, data);
      manifestFiles.push({ key: asset.key, localPath, bytes: data.length, sha256: createHash("sha256").update(data).digest("hex") });
    } catch (error: any) { failures.push({ key: asset.key, error: error?.message || "download failed" }); }
  }
  const manifest = { expectedAssets: snapshot.assets.filter(asset => Boolean(asset.key)).length, downloadedAssets: manifestFiles.length, failures, files: manifestFiles };
  zip.addFile("assets/manifest.json", Buffer.from(JSON.stringify(manifest), "utf8"));
  if (failures.length > 0) throw new InventoryError("UNAVAILABLE", "تعذر تضمين كل ملفات النسخة الاحتياطية");
  const payload = zip.toBuffer();
  const payloadSha256 = createHash("sha256").update(payload).digest("hex");
  const fileName = `smart-inventory-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.zip`;
  const uploaded = await storagePut(`smart-inventory/backups/${fileName}`, payload, "application/zip");
  const summary = { items: snapshot.tables.items.length, additions: snapshot.tables.additions.length, disbursements: snapshot.tables.disbursements.length, transfers: snapshot.tables.transfers.length, suppliers: snapshot.tables.suppliers.length, customers: snapshot.tables.customers.length, assets: snapshot.assets.length, downloadedAssets: manifestFiles.length, payloadSha256, archive: "zip" };
  const id = resultInsertId(await (await requireDb()).insert(backupRecords).values({ fileKey: uploaded.key, fileUrl: uploaded.url, fileName, fileSize: payload.length, backupType: input.backupType ?? "scheduled_monthly", summary: JSON.stringify(summary), createdBy: input.userId ?? null, createdByName: input.userName ?? null }));
  return { record: { id, fileKey: uploaded.key, fileUrl: uploaded.url, fileName, fileSize: payload.length, backupType: input.backupType ?? "scheduled_monthly", summary: JSON.stringify(summary), createdBy: input.userId ?? null, createdByName: input.userName ?? null }, snapshot, zipBuffer: payload };
}

export async function listBackupRecords(limit = 100) {
  const db = await requireDb();
  return db
    .select()
    .from(backupRecords)
    .orderBy(desc(backupRecords.createdAt))
    .limit(Math.min(100, Math.max(1, limit)));
}

export function getExpiredBackupRecordIds(
  records: Array<{ id: number; createdAt: Date }>,
  retentionDays = 30,
  now = new Date()
) {
  if (
    !Number.isInteger(retentionDays) ||
    retentionDays < 1 ||
    retentionDays > 3650
  )
    throw new InventoryError("BAD_REQUEST", "مدة الاحتفاظ بالنسخ غير صالحة");
  if (records.length < 2) return [];
  const latest = records.reduce((newest, record) =>
    record.createdAt > newest.createdAt ? record : newest
  );
  const cutoff = new Date(now);
  cutoff.setUTCDate(cutoff.getUTCDate() - retentionDays);
  return records
    .filter(record => record.id !== latest.id && record.createdAt < cutoff)
    .map(record => record.id);
}

export async function cleanupExpiredBackupRecords(
  input: { retentionDays?: number; dryRun?: boolean } = {}
) {
  const db = await requireDb();
  const retentionDays = input.retentionDays ?? 30;
  const records = await db
    .select({ id: backupRecords.id, createdAt: backupRecords.createdAt })
    .from(backupRecords)
    .orderBy(desc(backupRecords.createdAt));
  const expiredIds = getExpiredBackupRecordIds(records, retentionDays);
  if (!input.dryRun && expiredIds.length > 0)
    await db.delete(backupRecords).where(inArray(backupRecords.id, expiredIds));
  return {
    retentionDays,
    expiredIds,
    deleted: input.dryRun ? 0 : expiredIds.length,
    keptLatest: records.length ? records[0].id : null,
  };
}

type BackupVerificationRunType = "manual" | "scheduled";

function backupVerificationSucceeded(result: any) {
  return (
    result?.dryRun === true &&
    result?.validation?.isValid === true &&
    Array.isArray(result?.coverage?.skippedBackupTables) &&
    result.coverage.skippedBackupTables.length === 0
  );
}

async function updateBackupVerificationStatus(input: {
  runId: number;
  status: "passed" | "failed" | "skipped";
  completedAt: Date;
  backupRecordId?: number | null;
  attemptedRows?: unknown;
  coverage?: unknown;
  validation?: unknown;
  errorMessage?: string | null;
}) {
  const db = await requireDb();
  await db
    .update(backupVerificationRuns)
    .set({
      status: input.status,
      completedAt: input.completedAt,
      attemptedRows: input.attemptedRows
        ? JSON.stringify(input.attemptedRows)
        : null,
      coverage: input.coverage ? JSON.stringify(input.coverage) : null,
      validation: input.validation ? JSON.stringify(input.validation) : null,
      errorMessage: input.errorMessage ?? null,
    })
    .where(eq(backupVerificationRuns.id, input.runId));
  const config = (
    await db.select().from(backupVerificationConfigs).limit(1)
  )[0];
  if (config) {
    await db
      .update(backupVerificationConfigs)
      .set({
        lastRunId: input.runId,
        lastRunAt: input.completedAt,
        lastStatus: input.status,
      })
      .where(eq(backupVerificationConfigs.id, config.id));
  }
}

export function buildBackupVerificationFailureNotification(input: {
  backupRecordId: number;
  message: string;
}) {
  return {
    notificationType: "backup_verification_failed" as const,
    title: "فشل اختبار استعادة النسخة الاحتياطية",
    message:
      `فشل الاختبار الآمن للنسخة #${input.backupRecordId}. ${input.message}`.slice(
        0,
        5000
      ),
    priority: "critical" as const,
    link: "/governance?tab=backup-center",
  };
}

export function buildScheduledBackupFailureEmail(input: {
  backupRecordId: number;
  failedAt: Date;
  message: string;
}) {
  const failedAt = input.failedAt.toLocaleString("ar-EG", {
    timeZone: "Africa/Cairo",
    dateStyle: "medium",
    timeStyle: "medium",
  });
  const message = input.message.replace(
    /[<>&"']/g,
    character =>
      ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" })[
        character
      ] ?? character
  );
  return {
    subject: "تنبيه حرج: فشل اختبار الاستعادة الدوري — Smart Inventory",
    html: `<!doctype html><html lang="ar" dir="rtl"><body style="margin:0;background:#f4f7fb;font-family:Arial,sans-serif;color:#102a43"><div style="max-width:680px;margin:0 auto;padding:24px"><div style="background:#b91c1c;color:#fff;padding:24px;border-radius:16px"><div style="font-size:11px;letter-spacing:2px;color:#fee2e2">SMART INVENTORY</div><h1 style="margin:10px 0 0;font-size:22px">فشل اختبار الاستعادة الدوري</h1></div><div style="background:#fff;margin-top:16px;padding:22px;border-radius:16px"><p style="margin-top:0">لم يكتمل اختبار الاستعادة المجدول، ولم تُسجّل أي تغييرات دائمة على بيانات الإنتاج.</p><table style="width:100%;border-collapse:collapse"><tr><td style="padding:10px;background:#f8fafc;font-weight:700">وقت الفشل</td><td style="padding:10px">${failedAt}</td></tr><tr><td style="padding:10px;background:#f8fafc;font-weight:700">رقم النسخة</td><td style="padding:10px">#${input.backupRecordId}</td></tr><tr><td style="padding:10px;background:#f8fafc;font-weight:700">السبب</td><td style="padding:10px">${message}</td></tr></table><p style="margin:18px 0 0;color:#475569">يرجى مراجعة مركز النسخ الاحتياطي في Smart Inventory للتفاصيل وسجل الاختبارات.</p></div></div></body></html>`,
  };
}

async function notifyBackupVerificationFailure(input: {
  backupRecordId: number;
  message: string;
  failedAt: Date;
  scheduled?: boolean;
}) {
  try {
    const db = await requireDb();
    const administrators = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.role, "admin"));
    if (administrators.length === 0) return { notified: 0 };
    const notification = buildBackupVerificationFailureNotification(input);
    await Promise.all(
      administrators.map(administrator =>
        db.insert(notifications).values({
          recipientUserId: administrator.id,
          createdBy: null,
          ...notification,
        })
      )
    );
    if (input.scheduled) {
      const configuredOwner = ENV.ownerOpenId
        ? (
            await db
              .select({ email: users.email })
              .from(users)
              .where(
                and(eq(users.openId, ENV.ownerOpenId), eq(users.role, "admin"))
              )
              .limit(1)
          )[0]
        : undefined;
      const fallbackAdministrator = configuredOwner?.email
        ? undefined
        : (
            await db
              .select({ email: users.email })
              .from(users)
              .where(and(eq(users.role, "admin"), not(isNull(users.email))))
              .limit(1)
          )[0];
      const recipient = configuredOwner?.email || fallbackAdministrator?.email;
      if (recipient) {
        const email = buildScheduledBackupFailureEmail(input);
        const sent = await sendConfiguredEmail({
          ...email,
          recipients: [recipient],
        });
        if (!sent)
          console.warn(
            "[BackupVerification] SMTP is not configured; scheduled failure email was not sent"
          );
      } else {
        console.warn(
          "[BackupVerification] No administrator email is available for scheduled failure email"
        );
      }
    }
    return { notified: administrators.length };
  } catch (error) {
    console.error(
      "[BackupVerification] Failed to notify administrators",
      error
    );
    return { notified: 0 };
  }
}

export function buildBackupEmailTestMessage(sentAt: Date, recipient?: string) {
  const time = sentAt.toLocaleString("ar-EG", {
    timeZone: "Africa/Cairo",
    dateStyle: "medium",
    timeStyle: "medium",
  });
  const safeRecipient = (recipient ?? "المسؤول").replace(
    /[<>&"']/g,
    character =>
      ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" })[
        character
      ] ?? character
  );
  return {
    subject: "تم إرسال رسالة اختبار البريد — Smart Inventory",
    html: `<!doctype html><html lang="ar" dir="rtl"><body style="margin:0;background:#f1f5f9;font-family:Arial,Tahoma,sans-serif;color:#102a43"><div style="max-width:680px;margin:0 auto;padding:28px 18px"><div style="background:#0d7180;color:#fff;padding:28px;border-radius:18px 18px 0 0"><div style="font-size:12px;letter-spacing:2px;color:#c9f0f2">SMART INVENTORY</div><h1 style="margin:12px 0 0;font-size:25px">تم إرسال رسالة الاختبار بنجاح</h1></div><div style="background:#fff;padding:26px;border-radius:0 0 18px 18px;box-shadow:0 8px 24px rgba(15,23,42,.08)"><p style="margin:0 0 18px;font-size:17px;line-height:1.8">هذه رسالة آلية للتأكد من أن النظام يستطيع إرسال التنبيهات البريدية إلى مدير النظام.</p><div style="background:#ecfeff;border:1px solid #a5f3fc;border-radius:12px;padding:16px;line-height:2"><div><b>حالة الإرسال:</b> <span style="color:#047857;font-weight:700">ناجح</span></div><div><b>المستلم:</b> ${safeRecipient}</div><div><b>وقت الإرسال:</b> ${time}</div></div><p style="margin:22px 0 0;color:#475569;line-height:1.8">ستصل تنبيهات البريد تلقائيًا عند فشل اختبار استعادة نسخة احتياطية مجدول، إذا كانت إعدادات SMTP مفعّلة.</p><p style="margin:22px 0 0;color:#64748b;font-size:13px">هذه رسالة اختبار فقط — لا تحتاج إلى الرد عليها.</p></div></div></body></html>`,
  };
}

export async function sendBackupEmailTest() {
  const db = await requireDb();
  const configuredOwner = ENV.ownerOpenId
    ? (
        await db
          .select({ email: users.email })
          .from(users)
          .where(
            and(eq(users.openId, ENV.ownerOpenId), eq(users.role, "admin"))
          )
          .limit(1)
      )[0]
    : undefined;
  const fallbackAdministrator = configuredOwner?.email
    ? undefined
    : (
        await db
          .select({ email: users.email })
          .from(users)
          .where(and(eq(users.role, "admin"), not(isNull(users.email))))
          .limit(1)
      )[0];
  const recipient = configuredOwner?.email || fallbackAdministrator?.email;
  if (!recipient)
    throw new InventoryError(
      "UNAVAILABLE",
      "لم يتم العثور على بريد إلكتروني للمسؤول"
    );
  const message = buildBackupEmailTestMessage(new Date(), recipient);
  let sent = false;
  try {
    sent = await sendConfiguredEmail({
      ...message,
      recipients: [recipient],
    });
  } catch (error: any) {
    const code = error?.code;
    if (code === "ETIMEDOUT" || code === "ESOCKET" || code === "ECONNREFUSED")
      throw new InventoryError(
        "UNAVAILABLE",
        "انتهت مهلة الاتصال بخادم البريد. راجع SMTP_HOST وSMTP_PORT، واستخدم المنفذ 587 مع TLS أو 465 مع SSL."
      );
    throw new InventoryError(
      "UNAVAILABLE",
      "تعذر إرسال رسالة الاختبار عبر SMTP. راجع إعدادات خادم البريد وبيانات الدخول."
    );
  }
  if (!sent)
    throw new InventoryError(
      "UNAVAILABLE",
      "إعدادات SMTP غير مكتملة ولا يمكن إرسال بريد الاختبار"
    );
  return { sent: true, recipient };
}

export async function runLatestBackupVerification(
  runType: BackupVerificationRunType
) {
  const db = await requireDb();
  const latestBackup = (
    await db
      .select()
      .from(backupRecords)
      .orderBy(desc(backupRecords.createdAt))
      .limit(1)
  )[0];
  const startedAt = new Date();
  const runId = resultInsertId(
    await db.insert(backupVerificationRuns).values({
      backupRecordId: latestBackup?.id ?? null,
      runType,
      status: "running",
      sampleRowsPerTable: 3,
      startedAt,
    })
  );

  if (!latestBackup) {
    const completedAt = new Date();
    await updateBackupVerificationStatus({
      runId,
      status: "skipped",
      completedAt,
      errorMessage: "لا توجد نسخة احتياطية متاحة لاختبارها",
    });
    return {
      runId,
      status: "skipped" as const,
      message: "لا توجد نسخة احتياطية متاحة لاختبارها",
    };
  }

  try {
    const { snapshot } = await getBackupSnapshotFromRecord(latestBackup.id);
    const result = await restoreBackupSnapshot(snapshot, {
      dryRun: true,
      maxRowsPerTable: 3,
    });
    const status = backupVerificationSucceeded(result)
      ? ("passed" as const)
      : ("failed" as const);
    const completedAt = new Date();
    await updateBackupVerificationStatus({
      runId,
      status,
      completedAt,
      backupRecordId: latestBackup.id,
      attemptedRows: result.attemptedRows,
      coverage: result.coverage,
      validation: result.validation,
      errorMessage:
        status === "failed" ? "لم يكتمل التحقق الآمن للنسخة الاحتياطية" : null,
    });
    if (status === "failed")
      await notifyBackupVerificationFailure({
        backupRecordId: latestBackup.id,
        message: "لم يكتمل التحقق الآمن للنسخة الاحتياطية",
        failedAt: completedAt,
        scheduled: runType === "scheduled",
      });
    return { runId, status, backupRecordId: latestBackup.id, result };
  } catch (error: any) {
    const completedAt = new Date();
    const errorMessage = error?.message || "تعذر تنفيذ اختبار الاستعادة الآمن";
    await updateBackupVerificationStatus({
      runId,
      status: "failed",
      completedAt,
      backupRecordId: latestBackup.id,
      errorMessage,
    });
    await notifyBackupVerificationFailure({
      backupRecordId: latestBackup.id,
      message: errorMessage,
      failedAt: completedAt,
      scheduled: runType === "scheduled",
    });
    throw new InventoryError("UNAVAILABLE", errorMessage);
  }
}

export async function listBackupVerificationRuns(limit = 30) {
  const db = await requireDb();
  return db
    .select()
    .from(backupVerificationRuns)
    .orderBy(desc(backupVerificationRuns.startedAt))
    .limit(Math.min(100, Math.max(1, limit)));
}

export async function getBackupVerificationConfig() {
  const db = await requireDb();
  return (
    (await db.select().from(backupVerificationConfigs).limit(1))[0] ?? null
  );
}

export async function isBackupVerificationScheduleTask(taskUid: string) {
  const db = await requireDb();
  const config = (
    await db
      .select()
      .from(backupVerificationConfigs)
      .where(eq(backupVerificationConfigs.scheduleCronTaskUid, taskUid))
      .limit(1)
  )[0];
  return Boolean(config?.isEnabled);
}

export async function saveBackupVerificationSchedule(input: {
  taskUid: string;
  cronExpression: string;
  nextExecutionAt?: Date | null;
  enabled: boolean;
}) {
  const db = await requireDb();
  const existing = (
    await db.select().from(backupVerificationConfigs).limit(1)
  )[0];
  if (existing) {
    await db
      .update(backupVerificationConfigs)
      .set({
        scheduleCronTaskUid: input.taskUid,
        cronExpression: input.cronExpression,
        nextExecutionAt: input.nextExecutionAt ?? null,
        isEnabled: input.enabled,
      })
      .where(eq(backupVerificationConfigs.id, existing.id));
    return {
      ...existing,
      scheduleCronTaskUid: input.taskUid,
      cronExpression: input.cronExpression,
      nextExecutionAt: input.nextExecutionAt ?? null,
      isEnabled: input.enabled,
    };
  }
  const id = resultInsertId(
    await db.insert(backupVerificationConfigs).values({
      scheduleCronTaskUid: input.taskUid,
      cronExpression: input.cronExpression,
      nextExecutionAt: input.nextExecutionAt ?? null,
      isEnabled: input.enabled,
    })
  );
  return (
    await db
      .select()
      .from(backupVerificationConfigs)
      .where(eq(backupVerificationConfigs.id, id))
      .limit(1)
  )[0];
}

export function getNextWeeklyBackupExecution(from = new Date()) {
  const next = new Date(from);
  next.setUTCHours(2, 0, 0, 0);
  const daysUntilSunday = (7 - next.getUTCDay()) % 7;
  next.setUTCDate(next.getUTCDate() + daysUntilSunday);
  if (next.getTime() <= from.getTime()) next.setUTCDate(next.getUTCDate() + 7);
  return next;
}

const MONTHLY_BACKUP_TASK_KEY = "monthly_backup_schedule_task_uid";
const MONTHLY_BACKUP_ENABLED_KEY = "monthly_backup_schedule_enabled";
const MONTHLY_BACKUP_NEXT_KEY = "monthly_backup_schedule_next_execution";
const MONTHLY_BACKUP_RETENTION_KEY = "monthly_backup_retention_count";

export async function getMonthlyBackupScheduleConfig() {
  const [taskUid, enabled, nextExecutionAt, retention] = await Promise.all([
    getSettingValue(MONTHLY_BACKUP_TASK_KEY, ""),
    getSettingValue(MONTHLY_BACKUP_ENABLED_KEY, "false"),
    getSettingValue(MONTHLY_BACKUP_NEXT_KEY, ""),
    getSettingValue(MONTHLY_BACKUP_RETENTION_KEY, "12"),
  ]);
  const retentionCount = Math.min(120, Math.max(1, Number.parseInt(retention, 10) || 12));
  return { taskUid: taskUid || null, enabled: enabled === "true", nextExecutionAt: nextExecutionAt ? new Date(nextExecutionAt) : null, retentionCount, cronExpression: "0 0 2 1 *" };
}

export async function isMonthlyBackupScheduleTask(taskUid: string) {
  const config = await getMonthlyBackupScheduleConfig();
  return config.enabled && config.taskUid === taskUid;
}

export function getNextMonthlyBackupExecution(from = new Date()) {
  const next = new Date(from);
  next.setUTCHours(2, 0, 0, 0);
  next.setUTCDate(1);
  if (next.getTime() <= from.getTime()) next.setUTCMonth(next.getUTCMonth() + 1);
  return next;
}

export async function saveMonthlyBackupSchedule(input: { taskUid: string | null; enabled: boolean; nextExecutionAt?: Date | null; retentionCount?: number }) {
  const retentionCount = Math.min(120, Math.max(1, Math.floor(input.retentionCount ?? 12)));
  await Promise.all([
    upsertSetting({ key: MONTHLY_BACKUP_TASK_KEY, value: input.taskUid ?? "", allowEmpty: true }),
    upsertSetting({ key: MONTHLY_BACKUP_ENABLED_KEY, value: String(input.enabled) }),
    upsertSetting({ key: MONTHLY_BACKUP_NEXT_KEY, value: input.nextExecutionAt?.toISOString() ?? "", allowEmpty: true }),
    upsertSetting({ key: MONTHLY_BACKUP_RETENTION_KEY, value: String(retentionCount) }),
  ]);
  return getMonthlyBackupScheduleConfig();
}

const MAX_BACKUP_EMAIL_BYTES = 20 * 1024 * 1024; async function getAdminBackupEmailRecipients() { const db = await requireDb(); const configuredOwner = ENV.ownerOpenId ? (await db.select({ email: users.email }).from(users).where(and(eq(users.openId, ENV.ownerOpenId), eq(users.role, "admin"))).limit(1))[0] : undefined; const fallbackAdministrator = configuredOwner?.email ? undefined : (await db.select({ email: users.email }).from(users).where(and(eq(users.role, "admin"), not(isNull(users.email)))).limit(1))[0]; const recipient = configuredOwner?.email || fallbackAdministrator?.email; return recipient ? [recipient] : []; } async function emailCompressedBackupZip(input: { fileName: string; fileSize: number; zipBuffer: Buffer; createdByName?: string | null }) { const recipients = await getAdminBackupEmailRecipients(); if (!recipients.length) return { fileName: input.fileName, fileSize: input.fileSize, emailed: false, recipientsCount: 0 }; const sizeMb = (input.fileSize / (1024 * 1024)).toFixed(2); const withinLimit = input.fileSize <= MAX_BACKUP_EMAIL_BYTES; const subject = "النسخة الاحتياطية الشهرية المضغوطة - Smart Inventory"; const html = withinLimit ? `<div dir="rtl" style="font-family:Arial,Tahoma,sans-serif;line-height:1.8"><h2>تم إنشاء النسخة الاحتياطية الشهرية المضغوطة (ZIP)</h2><p><b>اسم الملف:</b> ${input.fileName}</p><p><b>الحجم:</b> ${sizeMb} MB</p><p><b>بواسطة:</b> ${input.createdByName || "نظام الجدولة"}</p><p>النسخة الاحتياطية مرفقة بهذا البريد الإلكتروني.</p></div>` : `<div dir="rtl" style="font-family:Arial,Tahoma,sans-serif;line-height:1.8"><h2>تنبيه: تعذر إرفاق النسخة الاحتياطية الشهرية المضغوطة</h2><p><b>اسم الملف:</b> ${input.fileName}</p><p><b>الحجم:</b> ${sizeMb} MB</p><p>حجم الملف يتجاوز الحد الأقصى المسموح به للمرفقات (20 MB). تم حفظ النسخة بنجاح في التخزين الداخلي.</p></div>`; const sent = await sendConfiguredEmail({ subject, html, recipients, ...(withinLimit ? { attachments: [{ filename: input.fileName, content: input.zipBuffer, contentType: "application/zip" }] } : {}) }); return { fileName: input.fileName, fileSize: input.fileSize, emailed: Boolean(sent), recipientsCount: recipients.length }; } export async function sendCompressedBackupEmail(createdBy?: { id?: number; name?: string }) { const backup = await createCompressedBackupRecord({ userId: createdBy?.id, userName: createdBy?.name ?? "manual-backup-email", backupType: "manual_zip_email" }); return emailCompressedBackupZip({ fileName: backup.record.fileName, fileSize: backup.record.fileSize, zipBuffer: backup.zipBuffer, createdByName: createdBy?.name ?? "manual-backup-email" }); } export async function runScheduledMonthlyBackup() {
  const pool = await getPool();
  const [rows] = (await pool.query("SELECT GET_LOCK('smart_inventory_monthly_backup', 0) AS acquired")) as any;
  if (Number(rows?.[0]?.acquired ?? 0) !== 1) return { status: "skipped" as const, reason: "another-run-in-progress" };
  try {
    const backup = await createCompressedBackupRecord({ backupType: "scheduled_monthly", userName: "monthly-backup-scheduler" }); try { await emailCompressedBackupZip({ fileName: backup.record.fileName, fileSize: backup.record.fileSize, zipBuffer: backup.zipBuffer, createdByName: "monthly-backup-scheduler" }); } catch (error) { console.error("[MonthlyBackup] Failed to email compressed ZIP backup", error); }
    const config = await getMonthlyBackupScheduleConfig();
    const db = await requireDb();
    await db.update(settings).set({ value: getNextMonthlyBackupExecution().toISOString() }).where(eq(settings.key, MONTHLY_BACKUP_NEXT_KEY));
    return { status: "created" as const, backupRecordId: backup.record.id, fileName: backup.record.fileName, nextExecutionAt: getNextMonthlyBackupExecution(), retentionCount: config.retentionCount };
  } finally {
    await pool.query("SELECT RELEASE_LOCK('smart_inventory_monthly_backup')");
  }
}

export async function runDueLocalMonthlyBackup() {
  const config = await getMonthlyBackupScheduleConfig();
  if (!config.enabled || !config.nextExecutionAt || config.nextExecutionAt.getTime() > Date.now()) return { ran: false as const };
  const result = await runScheduledMonthlyBackup();
  return { ran: true as const, result };
}

export async function runScheduledBackupVerification() {
  const pool = await getPool();
  const [rows] = (await pool.query(
    "SELECT GET_LOCK('smart_inventory_backup_verification', 0) AS acquired"
  )) as any;
  if (Number(rows?.[0]?.acquired ?? 0) !== 1)
    return {
      status: "skipped" as const,
      message: "يوجد اختبار نسخ احتياطي قيد التنفيذ بالفعل",
    };
  try {
    const backup = await createBackupRecord({ backupType: "scheduled" });
    const result = await runIsolatedFullBackupRestore();
    return { ...result, backupRecordId: backup.record.id };
  } finally {
    await pool.query(
      "SELECT RELEASE_LOCK('smart_inventory_backup_verification')"
    );
  }
}

export async function runDueLocalBackupVerification() {
  const config = await getBackupVerificationConfig();
  if (
    !config?.isEnabled ||
    !config.nextExecutionAt ||
    config.nextExecutionAt.getTime() > Date.now()
  )
    return { ran: false };
  const db = await requireDb();
  try {
    const result = await runScheduledBackupVerification();
    return { ran: true, result };
  } finally {
    await db
      .update(backupVerificationConfigs)
      .set({ nextExecutionAt: getNextWeeklyBackupExecution() })
      .where(eq(backupVerificationConfigs.id, config.id));
  }
}

export async function getBackupSnapshotFromRecord(id: number) {
  const db = await requireDb();
  const rows = await db
    .select()
    .from(backupRecords)
    .where(eq(backupRecords.id, id))
    .limit(1);
  const record = rows[0];
  if (!record)
    throw new InventoryError("NOT_FOUND", "النسخة الاحتياطية غير موجودة");
  const signedUrl = await storageGetSignedUrl(record.fileKey);
  const response = await fetch(signedUrl);
  if (!response.ok)
    throw new InventoryError("UNAVAILABLE", "تعذر قراءة ملف النسخة الاحتياطية");
  let snapshot: any;
  if (record.fileName.toLowerCase().endsWith(".zip")) {
    const zip = new AdmZip(Buffer.from(await response.arrayBuffer()));
    const entry = zip.getEntry("snapshot.json");
    if (!entry) throw new InventoryError("CONFLICT", "ملف ZIP لا يحتوي على snapshot.json");
    snapshot = JSON.parse(entry.getData().toString("utf8"));
  } else {
    snapshot = await response.json();
  }
  let expectedSha256: unknown = null;
  try {
    expectedSha256 = record.summary
      ? JSON.parse(record.summary).payloadSha256
      : null;
  } catch {
    expectedSha256 = null;
  }
  if (typeof expectedSha256 === "string") {
    const actualSha256 = createHash("sha256")
      .update(JSON.stringify(snapshot), "utf8")
      .digest("hex");
    if (actualSha256 !== expectedSha256)
      throw new InventoryError(
        "CONFLICT",
        "فشل التحقق من سلامة ملف النسخة الاحتياطية"
      );
  }
  return { record, snapshot };
}

export async function getBackupDownloadUrl(id: number) {
  const db = await requireDb();
  const record = (await db.select().from(backupRecords).where(eq(backupRecords.id, id)).limit(1))[0];
  if (!record) throw new InventoryError("NOT_FOUND", "النسخة الاحتياطية غير موجودة");
  return { fileName: record.fileName, url: await storageGetSignedUrl(record.fileKey, 600) };
}

export async function resetOperationalData(
  input: { userId?: number; userName?: string | null } = {}
) {
  const db = await requireDb();
  const saved = await createBackupRecord({
    userId: input.userId,
    userName: input.userName,
    backupType: "pre_reset",
  });
  const snapshot = saved.snapshot;
  const counts = {
    additions: (snapshot.tables.additions ?? []).length,
    disbursements: (snapshot.tables.disbursements ?? []).length,
    transfers: (snapshot.tables.transfers ?? []).length,
    items: (snapshot.tables.items ?? []).length,
    suppliers: (snapshot.tables.suppliers ?? []).length,
    customers: (snapshot.tables.customers ?? []).length,
  };

  await db.transaction(async (tx: any) => {
    await tx.delete(additions);
    await tx.delete(disbursements);
    await tx.delete(transfers);
    await tx.delete(items);
    await tx.delete(suppliers);
    await tx.delete(customers);
  });

  return { snapshot, counts };
}

const RESTORABLE_BACKUP_TABLES = [
  "projects",
  "users",
  "warehouses",
  "buildings",
  "suppliers",
  "customers",
  "items",
  "itemWarehouseBalances",
  "additions",
  "disbursements",
  "transfers",
  "settings",
  "reportSchedulerRuns",
  "userPreferences",
  "userPermissions",
  "auditLogs",
  "loginAuditLogs",
  "securityNotifications",
  "notifications",
  "chatConversations",
  "chatMembers",
  "chatMessages",
  "chatMessageReceipts",
  "revokedSessions",
] as const;

const BACKUP_TIMESTAMP_FIELDS: Record<
  (typeof RESTORABLE_BACKUP_TABLES)[number],
  readonly string[]
> = {
  projects: ["createdAt", "updatedAt"],
  users: ["createdAt", "updatedAt", "lastSignedIn"],
  warehouses: ["createdAt", "updatedAt"],
  buildings: ["createdAt", "updatedAt"],
  suppliers: ["createdAt", "updatedAt"],
  customers: ["createdAt", "updatedAt"],
  items: ["createdAt", "updatedAt"],
  itemWarehouseBalances: ["createdAt", "updatedAt"],
  additions: ["createdAt"],
  disbursements: ["createdAt"],
  transfers: ["createdAt"],
  settings: ["updatedAt"],
  reportSchedulerRuns: ["startedAt", "completedAt"],
  userPreferences: ["updatedAt"],
  userPermissions: ["updatedAt"],
  auditLogs: ["createdAt"],
  loginAuditLogs: ["loggedInAt"],
  securityNotifications: ["createdAt"],
  notifications: ["readAt", "createdAt"],
  chatConversations: ["createdAt", "updatedAt"],
  chatMembers: ["lastReadAt", "joinedAt"],
  chatMessages: ["createdAt", "updatedAt"],
  chatMessageReceipts: ["deliveredAt", "readAt"],
  revokedSessions: ["revokedAt"],
};

const ISO_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

export function normalizeBackupRow(
  tableName: (typeof RESTORABLE_BACKUP_TABLES)[number],
  row: Record<string, unknown>
) {
  const normalized = { ...row };
  for (const field of BACKUP_TIMESTAMP_FIELDS[tableName]) {
    const value = normalized[field];
    if (typeof value !== "string" || !ISO_TIMESTAMP_PATTERN.test(value))
      continue;
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) normalized[field] = parsed;
  }
  return normalized;
}

export function validateBackupSnapshot(snapshot: any) {
  const tables = snapshot?.tables ?? {};
  const malformedTables: string[] = [];
  const missingRestorableTables: string[] = [];
  const invalidTimestampFields: Array<{
    table: string;
    field: string;
    count: number;
  }> = [];
  const rowCounts: Record<string, number> = {};

  for (const tableName of RESTORABLE_BACKUP_TABLES) {
    const rows = tables[tableName];
    if (rows === undefined) {
      missingRestorableTables.push(tableName);
      continue;
    }
    if (!Array.isArray(rows)) {
      malformedTables.push(tableName);
      continue;
    }
    rowCounts[tableName] = rows.length;
    for (const field of BACKUP_TIMESTAMP_FIELDS[tableName]) {
      const invalidCount = rows.filter((row: unknown) => {
        if (!row || typeof row !== "object") return false;
        const value = (row as Record<string, unknown>)[field];
        return (
          value !== null &&
          value !== undefined &&
          !(value instanceof Date) &&
          (typeof value !== "string" ||
            !ISO_TIMESTAMP_PATTERN.test(value) ||
            Number.isNaN(new Date(value).getTime()))
        );
      }).length;
      if (invalidCount > 0)
        invalidTimestampFields.push({
          table: tableName,
          field,
          count: invalidCount,
        });
    }
  }

  return {
    isValid:
      malformedTables.length === 0 && invalidTimestampFields.length === 0,
    malformedTables,
    missingRestorableTables,
    invalidTimestampFields,
    rowCounts,
  };
}

export function getBackupRestoreCoverage(snapshot: any) {
  const backupTables = Object.keys(snapshot?.tables ?? {});
  const restoredTables = RESTORABLE_BACKUP_TABLES.filter(table =>
    Object.prototype.hasOwnProperty.call(snapshot?.tables ?? {}, table)
  );
  return {
    backupTables,
    restoredTables,
    skippedBackupTables: backupTables.filter(
      table =>
        !RESTORABLE_BACKUP_TABLES.includes(
          table as (typeof RESTORABLE_BACKUP_TABLES)[number]
        )
    ),
  };
}

class BackupDryRunRollback extends Error {
  constructor(readonly report: Record<string, unknown>) {
    super("backup-dry-run-rollback");
  }
}

async function restoreBackupSnapshotIntoDatabase(
  db: any,
  snapshot: any,
  options: {
    dryRun?: boolean;
    maxRowsPerTable?: number;
    insertOnly?: boolean;
    batchSize?: number;
  } = {}
) {
  if (!snapshot || snapshot.schemaVersion !== 1 || !snapshot.tables)
    throw new InventoryError(
      "BAD_REQUEST",
      "ملف النسخة الاحتياطية غير صالح أو غير مدعوم"
    );
  if (
    options.maxRowsPerTable !== undefined &&
    (!Number.isInteger(options.maxRowsPerTable) || options.maxRowsPerTable < 1)
  )
    throw new InventoryError(
      "BAD_REQUEST",
      "حجم عينة الاستعادة يجب أن يكون عددًا صحيحًا موجبًا"
    );
  const tables = snapshot.tables;
  const coverage = getBackupRestoreCoverage(snapshot);
  const validation = validateBackupSnapshot(snapshot);
  if (!validation.isValid)
    throw new InventoryError(
      "BAD_REQUEST",
      "ملف النسخة الاحتياطية يحتوي على بنية جداول أو حقول توقيت غير صالحة"
    );
  const attemptedRows: Record<string, number> = {};
  try {
    await db.transaction(async (tx: any) => {
      const merge = async (
        name: (typeof RESTORABLE_BACKUP_TABLES)[number],
        table: any,
        rows: unknown[]
      ) => {
        const validRows = (rows ?? []).filter(
          (row): row is Record<string, unknown> =>
            Boolean(row) && typeof row === "object"
        );
        const sampleRows =
          options.maxRowsPerTable === undefined
            ? validRows
            : validRows.slice(0, options.maxRowsPerTable);
        attemptedRows[name] = sampleRows.length;
        if (options.insertOnly) {
          const batchSize = Math.max(1, options.batchSize ?? 100);
          for (let index = 0; index < sampleRows.length; index += batchSize) {
            const batch = sampleRows
              .slice(index, index + batchSize)
              .map(row => normalizeBackupRow(name, row));
            await tx.insert(table).values(batch as any);
          }
          return;
        }
        const batchSize = Math.max(1, options.batchSize ?? 100);
        for (let index = 0; index < sampleRows.length; index += batchSize) {
          const batch = sampleRows
            .slice(index, index + batchSize)
            .map(row => {
              const normalizedRow = normalizeBackupRow(name, row);
              return name === "userPermissions"
                ? Object.fromEntries(
                    Object.entries(normalizedRow).filter(([key]) => key !== "id")
                  )
                : normalizedRow;
            });
          const updateColumns = Object.keys(batch[0] ?? {}).filter(
            key => key !== "id"
          );
          if (updateColumns.length === 0) {
            await tx.insert(table).values(batch as any);
            continue;
          }
          const updateSet = Object.fromEntries(
            updateColumns.map(key => [key, sql`VALUES(${table[key]})`])
          );
          await tx
            .insert(table)
            .values(batch as any)
            .onDuplicateKeyUpdate({ set: updateSet as any });
        }
      };
      await merge("projects", projects, tables.projects);
      await merge("users", users, tables.users);
      await merge("warehouses", warehouses, tables.warehouses);
      await merge("buildings", buildings, tables.buildings);
      await merge("suppliers", suppliers, tables.suppliers);
      await merge("customers", customers, tables.customers);
      await merge("items", items, tables.items);
      await merge(
        "itemWarehouseBalances",
        itemWarehouseBalances,
        tables.itemWarehouseBalances
      );
      await merge("additions", additions, tables.additions);
      await merge("disbursements", disbursements, tables.disbursements);
      await merge("transfers", transfers, tables.transfers);
      await merge("settings", settings, tables.settings);
      await merge(
        "reportSchedulerRuns",
        reportSchedulerRuns,
        tables.reportSchedulerRuns
      );
      await merge("userPreferences", userPreferences, tables.userPreferences);
      await merge("userPermissions", userPermissions, tables.userPermissions);
      await merge("auditLogs", auditLogs, tables.auditLogs);
      await merge("loginAuditLogs", loginAuditLogs, tables.loginAuditLogs);
      await merge(
        "securityNotifications",
        securityNotifications,
        tables.securityNotifications
      );
      await merge("notifications", notifications, tables.notifications);
      await merge(
        "chatConversations",
        chatConversations,
        tables.chatConversations
      );
      await merge("chatMembers", chatMembers, tables.chatMembers);
      await merge("chatMessages", chatMessages, tables.chatMessages);
      await merge(
        "chatMessageReceipts",
        chatMessageReceipts,
        tables.chatMessageReceipts
      );
      await merge("revokedSessions", revokedSessions, tables.revokedSessions);
      if (options.dryRun)
        throw new BackupDryRunRollback({
          coverage,
          validation,
          attemptedRows,
          maxRowsPerTable: options.maxRowsPerTable ?? null,
        });
    });
  } catch (error) {
    if (error instanceof BackupDryRunRollback)
      return { restored: false, dryRun: true, ...error.report };
    throw error;
  }
  return {
    restored: true,
    dryRun: false,
    coverage,
    validation,
    attemptedRows,
    maxRowsPerTable: options.maxRowsPerTable ?? null,
  };
}

export async function restoreBackupSnapshot(
  snapshot: any,
  options: { dryRun?: boolean; maxRowsPerTable?: number } = {}
) {
  return restoreBackupSnapshotIntoDatabase(
    await requireDb(),
    snapshot,
    options
  );
}

const RESTORE_TEST_DATABASE_SUFFIX = "_restore_test";
const BACKUP_SQL_TABLE_NAMES: Record<
  (typeof RESTORABLE_BACKUP_TABLES)[number],
  string
> = {
  projects: "projects",
  users: "users",
  warehouses: "warehouses",
  buildings: "buildings",
  suppliers: "suppliers",
  customers: "customers",
  items: "items",
  itemWarehouseBalances: "item_warehouse_balances",
  additions: "additions",
  disbursements: "disbursements",
  transfers: "transfers",
  settings: "settings",
  reportSchedulerRuns: "report_scheduler_runs",
  userPreferences: "user_preferences",
  userPermissions: "user_permissions",
  auditLogs: "audit_logs",
  loginAuditLogs: "login_audit_logs",
  securityNotifications: "security_notifications",
  notifications: "notifications",
  chatConversations: "chat_conversations",
  chatMembers: "chat_members",
  chatMessages: "chat_messages",
  chatMessageReceipts: "chat_message_receipts",
  revokedSessions: "revoked_sessions",
};

export function getRestoreTestDatabaseName(sourceDatabase: string) {
  const source = sourceDatabase.trim();
  if (!/^[A-Za-z0-9_]+$/.test(source))
    throw new InventoryError(
      "BAD_REQUEST",
      "اسم قاعدة بيانات الإنتاج غير صالح لإنشاء قاعدة اختبار"
    );
  return `${source}${RESTORE_TEST_DATABASE_SUFFIX}`;
}

function safeDatabaseIdentifier(name: string) {
  if (!/^[A-Za-z0-9_]+$/.test(name))
    throw new InventoryError(
      "BAD_REQUEST",
      "اسم قاعدة بيانات الاختبار غير صالح"
    );
  return `\`${name}\``;
}

function getDatabaseConnectionOptions(database?: string) {
  if (!ENV.databaseUrl)
    throw new InventoryError("UNAVAILABLE", "رابط قاعدة البيانات غير مهيأ");
  const url = new URL(ENV.databaseUrl);
  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 3306,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database,
    ssl: ENV.databaseSsl
      ? { ...ENV.databaseSsl, servername: url.hostname }
      : undefined,
    multipleStatements: true,
  };
}

async function createIsolatedRestoreDatabase(databaseName: string) {
  const sourceUrl = new URL(ENV.databaseUrl!);
  const ipv4 = await dns.lookup(sourceUrl.hostname, { family: 4 });
  if (ENV.backupRestoreTestDatabase) {
    const configuredName = ENV.backupRestoreTestDatabase;
    const sourceDatabase = decodeURIComponent(
      sourceUrl.pathname.replace(/^\//, "")
    );
    if (
      !/^[A-Za-z0-9_]+$/.test(configuredName) ||
      configuredName === sourceDatabase
    ) {
      throw new InventoryError(
        "BAD_REQUEST",
        "قاعدة اختبار الاستعادة غير صالحة أو تطابق قاعدة الإنتاج"
      );
    }
    const admin = await mysql.createConnection({
      ...getDatabaseConnectionOptions(),
      host: ipv4.address,
    });
    try {
      const configuredIdentifier = safeDatabaseIdentifier(configuredName);
      await admin.query(`DROP DATABASE IF EXISTS ${configuredIdentifier}`);
      await admin.query(`CREATE DATABASE IF NOT EXISTS ${configuredIdentifier}`);
    } finally {
      await admin.end();
    }
    const pool = mysql.createPool({
      ...getDatabaseConnectionOptions(configuredName),
      host: ipv4.address,
      connectionLimit: 2,
    });
    try {
      await applyRestoreMigrations(pool);
      await clearIsolatedRestoreTables(pool);
    } catch (error: any) {
      await pool.end();
      throw new InventoryError(
        "UNAVAILABLE",
        `تعذر تهيئة قاعدة اختبار الاستعادة تلقائياً: ${error?.message || "خطأ غير معروف"}`
      );
    }
    return { db: drizzle(pool) as any, pool, managedDatabase: false };
  }
  const admin = await mysql.createConnection({
    ...getDatabaseConnectionOptions(),
    host: ipv4.address,
  });
  const identifier = safeDatabaseIdentifier(databaseName);
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${identifier}`);
    await admin.query(`CREATE DATABASE ${identifier}`);
  } finally {
    await admin.end();
  }
  const pool = mysql.createPool({
    ...getDatabaseConnectionOptions(databaseName),
    host: ipv4.address,
    connectionLimit: 2,
  });
  try {
    await applyRestoreMigrations(pool);
    await clearIsolatedRestoreTables(pool);
  } catch (error) {
    await pool.end();
    const cleanup = await mysql.createConnection({
      ...getDatabaseConnectionOptions(),
      host: ipv4.address,
    });
    try {
      await cleanup.query(`DROP DATABASE IF EXISTS ${identifier}`);
    } finally {
      await cleanup.end();
    }
    throw error;
  }
  return { db: drizzle(pool) as any, pool, managedDatabase: true };
}

/**
 * Some migrations seed the default project/building (and historical rows).
 * The isolated restore uses insertOnly, so remove those migration fixtures
 * before loading the snapshot. This function is only called on the freshly
 * recreated isolated database, never on the production connection.
 */
async function clearIsolatedRestoreTables(pool: mysql.Pool) {
  for (const tableName of [...RESTORABLE_BACKUP_TABLES].reverse()) {
    await pool.query(
      `DELETE FROM ${safeDatabaseIdentifier(BACKUP_SQL_TABLE_NAMES[tableName])}`
    );
  }
}

async function applyRestoreMigrations(pool: mysql.Pool) {
  const migrationDirectory = path.resolve(process.cwd(), "drizzle");
  const migrationFiles = (await fs.readdir(migrationDirectory))
    .filter(file => /^\d+_.*\.sql$/.test(file))
    .sort();
  if (!migrationFiles.length) {
    throw new InventoryError(
      "UNAVAILABLE",
      "لم يتم العثور على migrations لإنشاء قاعدة الاستعادة"
    );
  }
  for (const file of migrationFiles) {
    const sqlText = await fs.readFile(path.join(migrationDirectory, file), "utf8");
    for (const statement of sqlText
      .split(/--> statement-breakpoint\s*/)
      .map(part => part.trim())
      .filter(Boolean)) {
      await pool.query(statement);
    }
  }
}

export async function runIsolatedFullBackupRestore() {
  const db = await requireDb();
  const latestBackup = (
    await db
      .select()
      .from(backupRecords)
      .orderBy(desc(backupRecords.createdAt))
      .limit(1)
  )[0];
  const startedAt = new Date();
  const runId = resultInsertId(
    await db.insert(backupVerificationRuns).values({
      backupRecordId: latestBackup?.id ?? null,
      runType: "isolated_full",
      status: "running",
      sampleRowsPerTable: 0,
      startedAt,
    })
  );
  if (!latestBackup) {
    const completedAt = new Date();
    await updateBackupVerificationStatus({
      runId,
      status: "skipped",
      completedAt,
      errorMessage: "لا توجد نسخة احتياطية متاحة لاختبارها",
    });
    return {
      runId,
      status: "skipped" as const,
      message: "لا توجد نسخة احتياطية متاحة لاختبارها",
    };
  }

  try {
    const { snapshot } = await getBackupSnapshotFromRecord(latestBackup.id);
    if (!ENV.databaseUrl)
      throw new InventoryError(
        "UNAVAILABLE",
        "رابط قاعدة البيانات غير مهيأ لاختبار الاستعادة"
      );
    const sourceDatabase = decodeURIComponent(
      new URL(ENV.databaseUrl).pathname.replace(/^\//, "")
    );
    const testDatabase = getRestoreTestDatabaseName(sourceDatabase);
    const isolated = await createIsolatedRestoreDatabase(testDatabase);
    let result: any;
    let restoredTableCounts: Record<string, number> = {};
    try {
      // The isolated database is recreated empty for every run, so upserts are
      // unnecessary. Batched inserts reduce hundreds/thousands of round trips
      // and keep the operation within Vercel's serverless execution window.
      result = await restoreBackupSnapshotIntoDatabase(isolated.db, snapshot, {
        insertOnly: true,
        batchSize: 200,
      });
      const restoreTables: Record<string, any> = {
        projects,
        users,
        warehouses,
        buildings,
        suppliers,
        customers,
        items,
        itemWarehouseBalances,
        additions,
        disbursements,
        transfers,
        settings,
        reportSchedulerRuns,
        userPreferences,
        userPermissions,
        auditLogs,
        loginAuditLogs,
        securityNotifications,
        notifications,
        chatConversations,
        chatMembers,
        chatMessages,
        chatMessageReceipts,
        revokedSessions,
      };
      for (const tableName of RESTORABLE_BACKUP_TABLES) {
        const rows = await isolated.db
          .select({ total: count() })
          .from(restoreTables[tableName]);
        restoredTableCounts[tableName] = Number(rows[0]?.total ?? 0);
      }
    } finally {
      await isolated.pool.end();
      const sourceUrl = new URL(ENV.databaseUrl);
      const ipv4 = await dns.lookup(sourceUrl.hostname, { family: 4 });
      if (isolated.managedDatabase) {
        const admin = await mysql.createConnection({
          ...getDatabaseConnectionOptions(),
          host: ipv4.address,
        });
        try {
          await admin.query(
            `DROP DATABASE IF EXISTS ${safeDatabaseIdentifier(testDatabase)}`
          );
        } finally {
          await admin.end();
        }
      }
    }
    const expectedTableCounts =
      result.validation?.rowCounts ??
      validateBackupSnapshot(snapshot).rowCounts;
    const mismatches = Object.entries(expectedTableCounts)
      .filter(
        ([tableName, expected]) => restoredTableCounts[tableName] !== expected
      )
      .map(([tableName, expected]) => ({
        tableName,
        expected,
        actual: restoredTableCounts[tableName] ?? 0,
      }));
    const status =
      mismatches.length === 0 && result.validation?.isValid === true
        ? ("passed" as const)
        : ("failed" as const);
    const completedAt = new Date();
    const errorMessage =
      status === "failed"
        ? "فشلت مطابقة صفوف النسخة أثناء الاستعادة الكاملة الآمنة"
        : null;
    await updateBackupVerificationStatus({
      runId,
      status,
      completedAt,
      backupRecordId: latestBackup.id,
      attemptedRows: restoredTableCounts,
      coverage: {
        ...result.coverage,
        restoredTableCounts,
        mismatches,
        restoreMode: "isolated_database",
      },
      validation: result.validation,
      errorMessage,
    });
    if (status === "failed")
      await notifyBackupVerificationFailure({
        backupRecordId: latestBackup.id,
        message: errorMessage!,
        failedAt: completedAt,
      });
    return {
      runId,
      status,
      backupRecordId: latestBackup.id,
      restoredTableCounts,
      expectedTableCounts,
      mismatches,
      testDatabase,
    };
  } catch (error: any) {
    const completedAt = new Date();
    const errorMessage =
      error?.message || "تعذرت الاستعادة الكاملة في قاعدة الاختبار المعزولة";
    await updateBackupVerificationStatus({
      runId,
      status: "failed",
      completedAt,
      backupRecordId: latestBackup.id,
      errorMessage,
    });
    await notifyBackupVerificationFailure({
      backupRecordId: latestBackup.id,
      message: errorMessage,
      failedAt: completedAt,
    });
    throw new InventoryError("UNAVAILABLE", errorMessage);
  }
}

export const PERMISSION_SCREENS = [
  "dashboard",
  "inventory",
  "additions",
  "disbursements",
  "transfers",
  "suppliers",
  "customers",
  "reports",
  "alerts",
  "chat",
  "stock-adjustments",
  "settings",
  "drafts",
] as const;
export const PERMISSION_REPORTS = [
  "inventory-summary",
  "movement-reports",
  "item-card",
  "supplier-account",
  "customer-account",
  "adjustments",
  "warehouse-financial-details",
  "item-create",
  "item-create-disabled",
] as const;
const OPERATIONAL_REPORTS = PERMISSION_REPORTS.filter(
  report => report !== "warehouse-financial-details"
);
const READ_ONLY_DEFAULT_SCREENS = [
  "dashboard",
  "inventory",
  "reports",
  "alerts",
  "chat",
];
const READ_ONLY_DEFAULT_REPORTS = [
  "inventory-summary",
  "movement-reports",
  "item-card",
  "supplier-account",
  "customer-account",
];

function parsePermissionList(
  value: string | null | undefined,
  fallback: readonly string[]
) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed)
      ? parsed.filter(item => typeof item === "string")
      : [...fallback];
  } catch {
    return [...fallback];
  }
}
function parseWarehouseIds(value: string | null | undefined) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed)
      ? (parsed.filter(item => Number.isInteger(item) && item > 0) as number[])
      : [];
  } catch {
    return [];
  }
}

export async function listProjects(includeArchived = false) {
  const db = await requireDb();
  return db.select().from(projects).where(includeArchived ? undefined : eq(projects.status, "active")).orderBy(asc(projects.name));
}

export async function getProjectById(id: number) {
  const db = await requireDb();
  return (await db.select().from(projects).where(eq(projects.id, id)).limit(1))[0] ?? null;
}

export async function createProject(input: { name: string; code: string; description?: string | null }) {
  const db = await requireDb();
  const code = assertProjectCode(input.code);
  const name = input.name.trim();
  if (!name) throw new InventoryError("BAD_REQUEST", "اسم المشروع مطلوب");
  const duplicateName = await db
    .select({ id: projects.id })
    .from(projects)
    .where(sql`lower(trim(${projects.name})) = ${name.toLowerCase()}`)
    .limit(1);
  if (duplicateName[0]) throw new InventoryError("CONFLICT", "اسم المشروع مستخدم بالفعل");
  try {
    const result = await db.insert(projects).values({ name, code, description: input.description?.trim() || null, status: "active" });
    return getProjectById(resultInsertId(result));
  } catch (error) {
    if (String(error).toLowerCase().includes("duplicate")) throw new InventoryError("CONFLICT", "كود المشروع مستخدم بالفعل");
    throw error;
  }
}

export async function updateProject(input: { id: number; name?: string; code?: string; description?: string | null }) {
  const db = await requireDb();
  const current = await getProjectById(input.id);
  if (!current) throw new InventoryError("NOT_FOUND", "المشروع غير موجود");
  const values = {
    name: input.name?.trim() || current.name,
    code: input.code == null ? current.code : assertProjectCode(input.code),
    description: input.description === undefined ? current.description : input.description?.trim() || null,
  };
  if (values.name.toLowerCase() !== current.name.toLowerCase()) {
    const duplicateName = await db
      .select({ id: projects.id })
      .from(projects)
      .where(and(sql`lower(trim(${projects.name})) = ${values.name.toLowerCase()}`, sql`${projects.id} <> ${input.id}`))
      .limit(1);
    if (duplicateName[0]) throw new InventoryError("CONFLICT", "اسم المشروع مستخدم بالفعل");
  }
  try {
    await db.update(projects).set(values).where(eq(projects.id, input.id));
    return getProjectById(input.id);
  } catch (error) {
    if (String(error).toLowerCase().includes("duplicate")) throw new InventoryError("CONFLICT", "كود المشروع مستخدم بالفعل");
    throw error;
  }
}

export async function archiveProject(id: number) {
  const db = await requireDb();
  const current = await getProjectById(id);
  if (!current) throw new InventoryError("NOT_FOUND", "المشروع غير موجود");
  if (current.code === "MAIN") throw new InventoryError("BAD_REQUEST", "لا يمكن أرشفة المشروع الافتراضي MAIN");
  await db.update(projects).set({ status: "archived" }).where(eq(projects.id, id));
  return getProjectById(id);
}

export async function getUserProjectPermissions(userId: number, role: string) {
  if (role === "admin") return { userId, allowedProjectIds: (await listProjects(false)).map(project => project.id) };
  const db = await requireDb();
  const row = (await db.select({ allowedProjects: userPermissions.allowedProjects }).from(userPermissions).where(eq(userPermissions.userId, userId)).limit(1))[0];
  return { userId, allowedProjectIds: parseAllowedProjectIds(row?.allowedProjects) };
}

export async function listActiveProjectsForUser(userId: number, role: string) {
  const all = await listProjects(false);
  if (role === "admin") return all;
  const access = await getUserProjectPermissions(userId, role);
  return all.filter(project => access.allowedProjectIds.includes(project.id));
}

export async function getActiveProjectForUser(userId: number, role: string) {
  const available = await listActiveProjectsForUser(userId, role);
  const preferences = await getUserPreferences(userId);
  const selected = chooseFallbackProject(available, preferences.activeProjectId);
  return selected ?? null;
}

export async function setActiveProjectForUser(input: { userId: number; role: string; projectId: number }) {
  const project = await getProjectById(input.projectId);
  const access = await getUserProjectPermissions(input.userId, input.role);
  if (!canAccessProject({ role: input.role, allowedProjectIds: access.allowedProjectIds, project })) throw new InventoryError("BAD_REQUEST", "لا تملك صلاحية اختيار هذا المشروع");
  const preferences = await getUserPreferences(input.userId);
  await upsertUserPreferences({ userId: input.userId, quickActions: preferences.quickActions, hapticEnabled: preferences.hapticEnabled, reportColumnOrder: preferences.reportColumnOrder, activeProjectId: input.projectId });
  return getActiveProjectForUser(input.userId, input.role);
}

export async function getUserPermissionSettings(userId: number, role: string) {
  const db = await requireDb();
  const rows = await db
    .select()
    .from(userPermissions)
    .where(eq(userPermissions.userId, userId))
    .limit(1);
  if (rows[0])
    return {
      userId,
      allowedScreens: parsePermissionList(
        rows[0].allowedScreens,
        READ_ONLY_DEFAULT_SCREENS
      ),
      allowedReports: parsePermissionList(
        rows[0].allowedReports,
        READ_ONLY_DEFAULT_REPORTS
      ),
      allowedWarehouseIds: parseWarehouseIds(rows[0].allowedWarehouses),
      allowedProjectIds: parseAllowedProjectIds(rows[0].allowedProjects),
      readOnly: rows[0].readOnly,
    };
  const isReadOnly = ["viewer", "reviewer", "reports"].includes(role);
  return {
    userId,
    allowedScreens: isReadOnly
      ? READ_ONLY_DEFAULT_SCREENS
      : [...PERMISSION_SCREENS],
    allowedReports: isReadOnly
      ? READ_ONLY_DEFAULT_REPORTS
      : role === "admin"
        ? [...PERMISSION_REPORTS]
        : [...OPERATIONAL_REPORTS],
    allowedWarehouseIds: [],
    allowedProjectIds: [],
    readOnly: isReadOnly,
  };
}

export async function listManagedUserPermissions() {
  const db = await requireDb();
  return db
    .select({
      userId: userPermissions.userId,
      allowedScreens: userPermissions.allowedScreens,
      allowedReports: userPermissions.allowedReports,
      allowedWarehouseIds: userPermissions.allowedWarehouses,
      allowedProjectIds: userPermissions.allowedProjects,
      readOnly: userPermissions.readOnly,
    })
    .from(userPermissions);
}

export async function upsertUserPermissionSettings(input: {
  userId: number;
  allowedScreens: string[];
  allowedReports: string[];
  allowedWarehouseIds: number[];
  allowedProjectIds?: number[];
  readOnly: boolean;
}) {
  const db = await requireDb();
  const projectIds = Array.from(new Set(input.allowedProjectIds ?? []));
  if (projectIds.length > 0) {
    const available = await db
      .select({ id: projects.id, status: projects.status })
      .from(projects)
      .where(inArray(projects.id, projectIds));
    const activeIds = new Set(available.filter(project => project.status === "active").map(project => project.id));
    if (projectIds.some(id => !activeIds.has(id))) {
      throw new InventoryError("BAD_REQUEST", "لا يمكن إسناد المستخدم إلى مشروع مؤرشف أو غير موجود");
    }
  }
  await db
    .insert(userPermissions)
    .values({
      userId: input.userId,
      allowedScreens: JSON.stringify(input.allowedScreens),
      allowedReports: JSON.stringify(input.allowedReports),
      allowedWarehouses: JSON.stringify(input.allowedWarehouseIds),
      allowedProjects: JSON.stringify(projectIds),
      readOnly: input.readOnly,
    })
    .onDuplicateKeyUpdate({
      set: {
        allowedScreens: JSON.stringify(input.allowedScreens),
        allowedReports: JSON.stringify(input.allowedReports),
        allowedWarehouses: JSON.stringify(input.allowedWarehouseIds),
        ...(input.allowedProjectIds === undefined ? {} : { allowedProjects: JSON.stringify(projectIds) }),
        readOnly: input.readOnly,
      },
    });
  return getUserPermissionSettings(
    input.userId,
    input.readOnly ? "viewer" : "user"
  );
}

export async function listUserDrafts(userId: number) {
  const db = await requireDb();
  return db.select().from(drafts).where(eq(drafts.userId, userId)).orderBy(desc(drafts.updatedAt));
}
export async function createUserDraft(input: { userId: number; kind: string; title: string; body: string; payload?: string | null }) {
  const db = await requireDb();
  const result = await db.insert(drafts).values({ userId: input.userId, kind: input.kind, title: input.title, body: input.body, payload: input.payload ?? null });
  const id = resultInsertId(result);
  return (await db.select().from(drafts).where(and(eq(drafts.id, id), eq(drafts.userId, input.userId))).limit(1))[0];
}
export async function updateUserDraft(input: { id: number; userId: number; kind?: string; title?: string; body?: string; payload?: string | null }) {
  const db = await requireDb();
  await db.update(drafts).set({ kind: input.kind, title: input.title, body: input.body, payload: input.payload }).where(and(eq(drafts.id, input.id), eq(drafts.userId, input.userId)));
  return (await db.select().from(drafts).where(and(eq(drafts.id, input.id), eq(drafts.userId, input.userId))).limit(1))[0];
}
export async function deleteUserDraft(id: number, userId: number) {
  const db = await requireDb();
  await db.delete(drafts).where(and(eq(drafts.id, id), eq(drafts.userId, userId)));
  return { id };
}

export async function getUserPreferences(userId: number) {
  const db = await requireDb();
  const rows = await db
    .select()
    .from(userPreferences)
    .where(eq(userPreferences.userId, userId))
    .limit(1);
  const row = rows[0];
  if (!row)
    return {
      quickActions: [...DEFAULT_QUICK_ACTIONS],
      hapticEnabled: true,
      reportColumnOrder: {} as Record<string, string[]>,
      onboardingCompleted: false,
      activeProjectId: null,
    };
  let reportColumnOrder: ReportColumnOrder = {};
  try {
    reportColumnOrder = normalizeReportColumnOrder(
      JSON.parse(row.reportColumnOrder ?? "{}")
    );
  } catch {
    reportColumnOrder = {};
  }
  try {
    return {
      quickActions: parseQuickActions(row.quickActions),
      hapticEnabled: row.hapticEnabled,
      reportColumnOrder,
      onboardingCompleted: row.onboardingCompleted,
      activeProjectId: row.activeProjectId,
    };
  } catch {
    return {
      quickActions: [...DEFAULT_QUICK_ACTIONS],
      hapticEnabled: row.hapticEnabled,
      reportColumnOrder,
      onboardingCompleted: row.onboardingCompleted,
      activeProjectId: row.activeProjectId,
    };
  }
}

export async function upsertUserPreferences(input: {
  userId: number;
  quickActions: string[];
  hapticEnabled: boolean;
  reportColumnOrder?: ReportColumnOrder;
  activeProjectId?: number | null;
}) {
  const db = await requireDb();
  const quickActions = JSON.stringify(
    normalizeQuickActions(input.quickActions)
  );
  const reportColumnOrder = JSON.stringify(
    normalizeReportColumnOrder(input.reportColumnOrder)
  );
  await db
    .insert(userPreferences)
    .values({
      userId: input.userId,
      quickActions,
      hapticEnabled: input.hapticEnabled,
      reportColumnOrder,
      activeProjectId: input.activeProjectId ?? null,
    })
    .onDuplicateKeyUpdate({
      set: {
        quickActions,
        hapticEnabled: input.hapticEnabled,
        reportColumnOrder,
        ...(input.activeProjectId === undefined ? {} : { activeProjectId: input.activeProjectId }),
      },
    });
  return getUserPreferences(input.userId);
}

export async function setUserOnboardingCompleted(
  userId: number,
  onboardingCompleted: boolean
) {
  const db = await requireDb();
  const existing = (
    await db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, userId))
      .limit(1)
  )[0];
  if (existing) {
    await db
      .update(userPreferences)
      .set({ onboardingCompleted })
      .where(eq(userPreferences.userId, userId));
  } else {
    await db.insert(userPreferences).values({
      userId,
      quickActions: JSON.stringify(DEFAULT_QUICK_ACTIONS),
      hapticEnabled: true,
      reportColumnOrder: "{}",
      onboardingCompleted,
    });
  }
  return getUserPreferences(userId);
}

export async function listSettings() {
  const db = await requireDb();
  return db.select().from(settings);
}

export async function getSettingValue(key: string, fallback: string) {
  const db = await requireDb();
  const rows = await db
    .select()
    .from(settings)
    .where(eq(settings.key, key))
    .limit(1);
  return rows[0]?.value ?? fallback;
}

export async function upsertSetting(input: {
  key: string;
  value: string;
  description?: string | null;
  allowEmpty?: boolean;
}) {
  const db = await requireDb();
  const key = input.key.trim();
  const value = input.value.trim();
  if (!key || (!value && !input.allowEmpty))
    throw new InventoryError("BAD_REQUEST", "مفتاح وقيمة الإعداد مطلوبان");
  const values: InsertSetting = {
    key,
    value,
    description: input.description?.trim() || null,
  };
  await db
    .insert(settings)
    .values(values)
    .onDuplicateKeyUpdate({
      set: { value, description: values.description },
    });
  const rows = await db
    .select()
    .from(settings)
    .where(eq(settings.key, key))
    .limit(1);
  return rows[0];
}

export async function getVoiceMovementQueryData(
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  const movementWhere = and(
    allowedWarehouseIds.length ? inArray(additions.warehouseId, allowedWarehouseIds) : undefined,
    projectId != null ? eq(additions.projectId, projectId) : undefined
  );
  const disbursementWhere = and(
    allowedWarehouseIds.length ? inArray(disbursements.warehouseId, allowedWarehouseIds) : undefined,
    projectId != null ? eq(disbursements.projectId, projectId) : undefined
  );
  const transferWhere = and(
    allowedWarehouseIds.length ? or(inArray(transfers.fromWarehouseId, allowedWarehouseIds), inArray(transfers.toWarehouseId, allowedWarehouseIds)) : undefined,
    projectId != null ? eq(transfers.projectId, projectId) : undefined
  );
  const warehouseWhere = projectId != null ? eq(warehouses.projectId, projectId) : undefined;
  const [additionRows, disbursementRows, transferRows, warehouseRows] = await Promise.all([
    db.select({ id: additions.id, date: additions.date, itemCode: additions.itemCode, itemName: additions.itemName, quantity: additions.quantity, unitPrice: additions.unitPrice, totalValue: additions.totalValue, warehouseId: additions.warehouseId, supplier: additions.supplier, store: additions.store }).from(additions).where(movementWhere),
    db.select({ id: disbursements.id, date: disbursements.date, itemCode: disbursements.itemCode, itemName: disbursements.itemName, quantity: disbursements.quantity, unitPrice: disbursements.unitPrice, totalValue: disbursements.totalValue, warehouseId: disbursements.warehouseId, customer: disbursements.destination, store: disbursements.store }).from(disbursements).where(disbursementWhere),
    db.select({ id: transfers.id, date: transfers.date, itemCode: transfers.itemCode, itemName: transfers.itemName, quantity: transfers.quantity, unitPrice: transfers.unitPrice, totalValue: transfers.totalValue, fromWarehouseId: transfers.fromWarehouseId, toWarehouseId: transfers.toWarehouseId, fromStore: transfers.fromStore, toStore: transfers.toStore }).from(transfers).where(transferWhere),
    db.select({ id: warehouses.id, name: warehouses.name }).from(warehouses).where(warehouseWhere),
  ]);
  return { rows: [...additionRows.map(row => ({ ...row, movementType: "addition" as const })), ...disbursementRows.map(row => ({ ...row, movementType: "disbursement" as const })), ...transferRows.map(row => ({ ...row, warehouseId: row.fromWarehouseId ?? row.toWarehouseId, movementType: "transfer" as const }))], warehouses: warehouseRows };
}

export async function getVoiceStockQueryData(
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  const warehouseWhere = and(
    allowedWarehouseIds.length ? inArray(warehouses.id, allowedWarehouseIds) : undefined,
    projectId != null ? eq(warehouses.projectId, projectId) : undefined
  );
  const balanceWhere = allowedWarehouseIds.length ? inArray(itemWarehouseBalances.warehouseId, allowedWarehouseIds) : undefined;
  const itemWhere = projectId != null ? eq(items.projectId, projectId) : undefined;
  const [itemRows, balanceRows, warehouseRows] = await Promise.all([
    db.select({ id: items.id, code: items.code, name: items.name, unit: items.unit, warehouseId: items.warehouseId, currentStock: items.currentStock }).from(items).where(itemWhere),
    db.select({ itemId: itemWarehouseBalances.itemId, warehouseId: itemWarehouseBalances.warehouseId, currentStock: itemWarehouseBalances.currentStock }).from(itemWarehouseBalances).where(balanceWhere),
    db.select({ id: warehouses.id, name: warehouses.name, slot: warehouses.slot }).from(warehouses).where(warehouseWhere).orderBy(asc(warehouses.slot)),
  ]);
  return { items: itemRows, balances: balanceRows, warehouses: warehouseRows };
}

export async function getInventoryRows(allowedWarehouseIds: number[] = [], projectId?: number | null) {
  const db = await requireDb();
  const conditions = [
    allowedWarehouseIds.length ? inArray(items.warehouseId, allowedWarehouseIds) : undefined,
    projectId != null ? eq(items.projectId, projectId) : undefined,
  ].filter(Boolean);
  if (!conditions.length)
    return db.select().from(items).orderBy(desc(items.updatedAt));
  return db
    .select()
    .from(items)
    .where(and(...conditions as any))
    .orderBy(desc(items.updatedAt));
}

/**
 * صرف يوم واحد — محصور بالمشروع والمخازن المسموح بها.
 *
 * مهم للعزل: ربط الصنف لا يجوز أن يكون على `item_code` وحده لأن نفس الكود قد
 * يتكرر بين المشاريع، فيجب أن يكون الربط على (project_id, code) حتى لا تُسحب
 * وحدة قياس مشروع آخر أو تُدمج الكميات.
 */
export async function getDailyDisbursementRows(
  reportDate: string,
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  const itemJoin = projectId != null
    ? and(eq(disbursements.itemCode, items.code), eq(items.projectId, projectId))
    : eq(disbursements.itemCode, items.code);
  const conditions = [
    eq(disbursements.date, reportDate),
    allowedWarehouseIds.length ? inArray(disbursements.warehouseId, allowedWarehouseIds) : undefined,
    projectId != null ? eq(disbursements.projectId, projectId) : undefined,
  ].filter(Boolean);
  return db
    .select({
      date: disbursements.date,
      eznNum: disbursements.eznNum,
      itemCode: disbursements.itemCode,
      itemName: disbursements.itemName,
      quantity: disbursements.quantity,
      totalValue: disbursements.totalValue,
      unit: items.unit,
    })
    .from(disbursements)
    .leftJoin(items, itemJoin)
    .where(and(...(conditions as any[])))
    .orderBy(asc(disbursements.eznNum), asc(disbursements.itemCode));
}

export async function getRecentMovements(
  limit = 10,
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  const additionWhere = and(
    allowedWarehouseIds.length ? inArray(additions.warehouseId, allowedWarehouseIds) : undefined,
    projectId != null ? eq(additions.projectId, projectId) : undefined,
  );
  const disbursementWhere = and(
    allowedWarehouseIds.length ? inArray(disbursements.warehouseId, allowedWarehouseIds) : undefined,
    projectId != null ? eq(disbursements.projectId, projectId) : undefined,
  );
  const transferWhere = and(
    allowedWarehouseIds.length ? or(inArray(transfers.fromWarehouseId, allowedWarehouseIds), inArray(transfers.toWarehouseId, allowedWarehouseIds)) : undefined,
    projectId != null ? eq(transfers.projectId, projectId) : undefined,
  );
  const [additionRows, disbursementRows, transferRows] = await Promise.all([
    db
      .select()
      .from(additions)
      .where(additionWhere)
      .orderBy(desc(additions.id))
      .limit(limit),
    db
      .select()
      .from(disbursements)
      .where(disbursementWhere)
      .orderBy(desc(disbursements.id))
      .limit(limit),
    db
      .select()
      .from(transfers)
      .where(transferWhere)
      .orderBy(desc(transfers.id))
      .limit(limit),
  ]);
  return {
    additions: additionRows,
    disbursements: disbursementRows,
    transfers: transferRows,
  };
}

/** Returns the latest permit of each requested movement type by its business date.
 * The id provides a stable tie-breaker when multiple rows belong to the same permit date. */
export async function getLatestPermitSummaries(
  allowedWarehouseIds: number[] = [],
  projectId?: number | null
) {
  const db = await requireDb();
  const additionWhere = and(allowedWarehouseIds.length ? inArray(additions.warehouseId, allowedWarehouseIds) : undefined, projectId != null ? eq(additions.projectId, projectId) : undefined);
  const disbursementWhere = and(allowedWarehouseIds.length ? inArray(disbursements.warehouseId, allowedWarehouseIds) : undefined, projectId != null ? eq(disbursements.projectId, projectId) : undefined);
  const transferWhere = and(allowedWarehouseIds.length ? or(inArray(transfers.fromWarehouseId, allowedWarehouseIds), inArray(transfers.toWarehouseId, allowedWarehouseIds)) : undefined, projectId != null ? eq(transfers.projectId, projectId) : undefined);
  const [additionRows, disbursementRows, transferRows] = await Promise.all([
    db
      .select({
        id: additions.id,
        eznNum: additions.eznNum,
        date: additions.date,
      })
      .from(additions)
      .where(additionWhere)
      .orderBy(desc(additions.date), desc(additions.id))
      .limit(1),
    db
      .select({
        id: disbursements.id,
        eznNum: disbursements.eznNum,
        date: disbursements.date,
      })
      .from(disbursements)
      .where(disbursementWhere)
      .orderBy(desc(disbursements.date), desc(disbursements.id))
      .limit(1),
    db
      .select({
        id: transfers.id,
        eznNum: transfers.eznNum,
        date: transfers.date,
      })
      .from(transfers)
      .where(transferWhere)
      .orderBy(desc(transfers.date), desc(transfers.id))
      .limit(1),
  ]);
  return {
    addition: additionRows[0] ?? null,
    disbursement: disbursementRows[0] ?? null,
    transfer: transferRows[0] ?? null,
  };
}

function movementDateKey(value: string) {
  const raw = value.trim();
  const isoMatch = raw.match(/^(\\d{4})[-/](\\d{1,2})[-/](\\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, "0")}-${isoMatch[3].padStart(2, "0")}`;
  }
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime())
    ? raw
    : parsed.toISOString().slice(0, 10);
}

type MovementAnalyticsRow = { date: string; quantity: string | number | null };
type MovementAnalyticsInventoryRow = {
  currentStock: string | number | null;
  reorderLevel: string | number | null;
};

export function buildMovementAnalytics(
  movements: {
    additions: MovementAnalyticsRow[];
    disbursements: MovementAnalyticsRow[];
    transfers: MovementAnalyticsRow[];
  },
  inventoryRows: MovementAnalyticsInventoryRow[],
  thresholdPercentage: number
) {
  const buckets = new Map<
    string,
    {
      date: string;
      additions: number;
      disbursements: number;
      transfers: number;
    }
  >();
  const ensureBucket = (date: string) => {
    const key = movementDateKey(date);
    const existing = buckets.get(key);
    if (existing) return existing;
    const created = { date: key, additions: 0, disbursements: 0, transfers: 0 };
    buckets.set(key, created);
    return created;
  };

  movements.additions.forEach(row => {
    ensureBucket(row.date).additions += Number(row.quantity ?? 0);
  });
  movements.disbursements.forEach(row => {
    ensureBucket(row.date).disbursements += Math.abs(Number(row.quantity ?? 0));
  });
  movements.transfers.forEach(row => {
    ensureBucket(row.date).transfers += Number(row.quantity ?? 0);
  });

  const status = { safe: 0, watch: 0, low: 0, empty: 0 };
  inventoryRows.forEach(row => {
    const current = Number(row.currentStock ?? 0);
    const reorder = Number(row.reorderLevel ?? 0);
    if (current <= 0) status.empty += 1;
    else if (reorder > 0 && current <= reorder * (thresholdPercentage / 100))
      status.low += 1;
    else if (reorder > 0 && current <= reorder) status.watch += 1;
    else status.safe += 1;
  });

  return {
    series: Array.from(buckets.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-90),
    status,
    totals: {
      additions: movements.additions.reduce(
        (sum, row) => sum + Number(row.quantity ?? 0),
        0
      ),
      disbursements: movements.disbursements.reduce(
        (sum, row) => sum + Math.abs(Number(row.quantity ?? 0)),
        0
      ),
      transfers: movements.transfers.reduce(
        (sum, row) => sum + Number(row.quantity ?? 0),
        0
      ),
    },
  };
}

export async function getMovementAnalytics(
  inventoryRows: Array<{
    currentStock: string | number | null;
    reorderLevel: string | number | null;
  }>,
  thresholdPercentage: number,
  warehouseId: number | null = null,
  allowedWarehouseIds: number[] = [], projectId?: number | null
) {
  const db = await requireDb();
  const additionCondition =
    warehouseId === null && allowedWarehouseIds.length
      ? inArray(additions.warehouseId, allowedWarehouseIds)
      : warehouseId === null
        ? undefined
        : eq(additions.warehouseId, warehouseId);
  const disbursementCondition =
    warehouseId === null && allowedWarehouseIds.length
      ? inArray(disbursements.warehouseId, allowedWarehouseIds)
      : warehouseId === null
        ? undefined
        : eq(disbursements.warehouseId, warehouseId);
  const transferCondition =
    warehouseId === null && allowedWarehouseIds.length
      ? or(
          inArray(transfers.fromWarehouseId, allowedWarehouseIds),
          inArray(transfers.toWarehouseId, allowedWarehouseIds)
        )
      : warehouseId === null
        ? undefined
        : or(
            eq(transfers.fromWarehouseId, warehouseId),
            eq(transfers.toWarehouseId, warehouseId)
          );
  const [additionRows, disbursementRows, transferRows] = await Promise.all([
    db
      .select({ date: additions.date, quantity: additions.quantity })
      .from(additions)
      .where(and(additionCondition, projectId != null ? eq(additions.projectId, projectId) : undefined)),
    db
      .select({ date: disbursements.date, quantity: disbursements.quantity })
      .from(disbursements)
      .where(and(disbursementCondition, projectId != null ? eq(disbursements.projectId, projectId) : undefined)),
    db
      .select({ date: transfers.date, quantity: transfers.quantity })
      .from(transfers)
      .where(and(transferCondition, projectId != null ? eq(transfers.projectId, projectId) : undefined)),
  ]);

  return buildMovementAnalytics(
    {
      additions: additionRows,
      disbursements: disbursementRows,
      transfers: transferRows,
    },
    inventoryRows,
    thresholdPercentage
  );
}

// Kept exported for future CSV/Excel import services.
export type InventoryDbInput = {
  item: InsertItem;
  addition?: InsertAddition;
  disbursement?: InsertDisbursement;
  transfer?: InsertTransfer;
};

export async function ensureGeneralConversation(userId: number) {
  const db = await requireDb();
  let rows = await db
    .select()
    .from(chatConversations)
    .where(eq(chatConversations.type, "general"))
    .limit(1);
  let conversation = rows[0];
  if (!conversation) {
    const result = await db
      .insert(chatConversations)
      .values({ type: "general", title: "المحادثة العامة", createdBy: userId });
    const id = resultInsertId(result);
    rows = await db
      .select()
      .from(chatConversations)
      .where(eq(chatConversations.id, id))
      .limit(1);
    conversation = rows[0];
  }
  if (!conversation)
    throw new InventoryError("UNAVAILABLE", "تعذر إنشاء المحادثة العامة");
  const member = await db
    .select({ id: chatMembers.id })
    .from(chatMembers)
    .where(
      and(
        eq(chatMembers.conversationId, conversation.id),
        eq(chatMembers.userId, userId)
      )
    )
    .limit(1);
  if (!member[0])
    await db
      .insert(chatMembers)
      .values({ conversationId: conversation.id, userId });
  return conversation;
}

async function getChatConversationAccess(
  userId: number,
  conversationId: number
) {
  const db = await requireDb();
  const rows = await db
    .select({ conversation: chatConversations, member: chatMembers })
    .from(chatConversations)
    .leftJoin(
      chatMembers,
      and(
        eq(chatMembers.conversationId, chatConversations.id),
        eq(chatMembers.userId, userId)
      )
    )
    .where(eq(chatConversations.id, conversationId))
    .limit(1);
  const row = rows[0];
  if (
    !row ||
    row.conversation.isArchived ||
    (row.conversation.type === "private" && !row.member)
  )
    throw new InventoryError("NOT_FOUND", "المحادثة غير متاحة لهذا الحساب");
  return row.conversation;
}

export async function listChatConversations(userId: number) {
  const db = await requireDb();
  await ensureGeneralConversation(userId);
  const rows = await db
    .select({ conversation: chatConversations, member: chatMembers })
    .from(chatConversations)
    .leftJoin(
      chatMembers,
      and(
        eq(chatMembers.conversationId, chatConversations.id),
        eq(chatMembers.userId, userId)
      )
    )
    .where(
      and(
        eq(chatConversations.isArchived, false),
        or(
          eq(chatConversations.type, "general"),
          eq(chatMembers.userId, userId)
        )
      )
    )
    .orderBy(desc(chatConversations.updatedAt));
  return Promise.all(
    rows.map(async row => {
      const unreadRows = await db
        .select({ total: count(chatMessages.id) })
        .from(chatMessages)
        .where(
          and(
            eq(chatMessages.conversationId, row.conversation.id),
            eq(chatMessages.isDeleted, false),
            row.member?.lastReadAt
              ? gt(chatMessages.createdAt, row.member.lastReadAt)
              : undefined
          )
        );
      const latestRows = await db
        .select({ message: chatMessages, senderName: users.name })
        .from(chatMessages)
        .leftJoin(users, eq(chatMessages.senderId, users.id))
        .where(
          and(
            eq(chatMessages.conversationId, row.conversation.id),
            eq(chatMessages.isDeleted, false)
          )
        )
        .orderBy(desc(chatMessages.id))
        .limit(1);
      const latest = latestRows[0];
      return {
        ...row.conversation,
        lastReadAt: row.member?.lastReadAt ?? null,
        unreadCount: Number(unreadRows[0]?.total ?? 0),
        latestMessage: latest
          ? {
              id: latest.message.id,
              body: latest.message.body,
              senderName: latest.senderName,
              attachmentName: latest.message.attachmentName,
              attachmentMime: latest.message.attachmentMime,
            }
          : null,
      };
    })
  );
}

export async function listChatMessages(input: {
  userId: number;
  conversationId: number;
  limit?: number;
  beforeId?: number;
}) {
  const db = await requireDb();
  await getChatConversationAccess(input.userId, input.conversationId);
  const limit = Math.min(100, Math.max(1, input.limit ?? 40));
  const rows = await db
    .select({
      message: chatMessages,
      senderName: users.name,
      senderEmail: users.email,
    })
    .from(chatMessages)
    .leftJoin(users, eq(chatMessages.senderId, users.id))
    .where(
      and(
        eq(chatMessages.conversationId, input.conversationId),
        input.beforeId ? lt(chatMessages.id, input.beforeId) : undefined
      )
    )
    .orderBy(desc(chatMessages.id))
    .limit(limit);
  const messages = rows.reverse();
  const incomingIds = messages
    .filter(row => row.message.senderId !== input.userId)
    .map(row => row.message.id);
  if (incomingIds.length) {
    const existing = await db
      .select({ messageId: chatMessageReceipts.messageId })
      .from(chatMessageReceipts)
      .where(
        and(
          eq(chatMessageReceipts.userId, input.userId),
          or(...incomingIds.map(id => eq(chatMessageReceipts.messageId, id)))
        )
      );
    const known = new Set(existing.map(row => row.messageId));
    const missing = incomingIds.filter(id => !known.has(id));
    if (missing.length)
      await db
        .insert(chatMessageReceipts)
        .values(
          missing.map(messageId => ({ messageId, userId: input.userId }))
        );
  }
  return Promise.all(
    messages.map(async row => {
      if (row.message.senderId !== input.userId)
        return { ...row, receipt: null };
      const receiptRows = await db
        .select({
          deliveredAt: chatMessageReceipts.deliveredAt,
          readAt: chatMessageReceipts.readAt,
        })
        .from(chatMessageReceipts)
        .where(eq(chatMessageReceipts.messageId, row.message.id));
      return {
        ...row,
        receipt: {
          deliveredCount: receiptRows.filter(receipt => receipt.deliveredAt)
            .length,
          readCount: receiptRows.filter(receipt => receipt.readAt).length,
        },
      };
    })
  );
}

export async function createPrivateConversation(input: {
  userId: number;
  participantUserIds: number[];
  title?: string | null;
}) {
  const db = await requireDb();
  const participantIds = Array.from(
    new Set([input.userId, ...input.participantUserIds])
  ).slice(0, 50);
  if (participantIds.length < 2)
    throw new InventoryError(
      "BAD_REQUEST",
      "اختر مستخدماً آخر للمحادثة الخاصة"
    );
  const members = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(or(...participantIds.map(id => eq(users.id, id))));
  if (members.length !== participantIds.length)
    throw new InventoryError("BAD_REQUEST", "أحد المشاركين غير موجود");
  const title =
    input.title?.trim() ||
    members
      .filter(member => member.id !== input.userId)
      .map(member => member.name || member.email || `مستخدم ${member.id}`)
      .join("، ");
  const result = await db.insert(chatConversations).values({
    type: "private",
    title: title.slice(0, 255),
    createdBy: input.userId,
  });
  const conversationId = resultInsertId(result);
  await db
    .insert(chatMembers)
    .values(participantIds.map(userId => ({ conversationId, userId })));
  return { id: conversationId, type: "private" as const, title };
}

export async function sendChatMessage(input: {
  userId: number;
  conversationId: number;
  body: string;
  attachment?: { dataBase64: string; name: string; mime: string; size: number };
}) {
  const db = await requireDb();
  await getChatConversationAccess(input.userId, input.conversationId);
  const body = input.body.trim();
  const attachment = input.attachment;
  if (body.length > 5000)
    throw new InventoryError("BAD_REQUEST", "الرسالة يجب ألا تتجاوز 5000 حرف");
  if (!body && !attachment)
    throw new InventoryError("BAD_REQUEST", "اكتب رسالة أو أرفق ملفاً");
  let attachmentData:
    | { url: string; key: string; name: string; mime: string; size: number }
    | undefined;
  if (attachment) {
    const allowedMime = new Set([
      "image/jpeg",
      "image/png",
      "image/webp",
      "application/pdf",
      "audio/webm",
      "audio/ogg",
      "audio/mp4",
      "audio/mpeg",
    ]);
    if (!allowedMime.has(attachment.mime))
      throw new InventoryError(
        "BAD_REQUEST",
        "يسمح بإرفاق صور JPG أو PNG أو WEBP وملفات PDF أو تسجيلات صوتية فقط"
      );
    if (
      !Number.isFinite(attachment.size) ||
      attachment.size < 1 ||
      attachment.size > 8 * 1024 * 1024
    )
      throw new InventoryError(
        "BAD_REQUEST",
        "حجم المرفق يجب ألا يتجاوز 8 ميجابايت"
      );
    const buffer = Buffer.from(
      attachment.dataBase64.replace(/^data:[^;]+;base64,/, ""),
      "base64"
    );
    if (buffer.length < 1 || buffer.length > 8 * 1024 * 1024)
      throw new InventoryError(
        "BAD_REQUEST",
        "تعذر قراءة المرفق أو تجاوز الحجم المسموح"
      );
    const safeName =
      attachment.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120) ||
      "attachment";
    const uploaded = await storagePut(
      `smart-inventory/chat/${input.conversationId}/${input.userId}-${Date.now()}-${safeName}`,
      buffer,
      attachment.mime
    );
    attachmentData = {
      url: uploaded.url,
      key: uploaded.key,
      name: safeName,
      mime: attachment.mime,
      size: buffer.length,
    };
  }
  const result = await db.insert(chatMessages).values({
    conversationId: input.conversationId,
    senderId: input.userId,
    body: body || attachmentData?.name || "مرفق",
    attachmentUrl: attachmentData?.url ?? null,
    attachmentKey: attachmentData?.key ?? null,
    attachmentName: attachmentData?.name ?? null,
    attachmentMime: attachmentData?.mime ?? null,
    attachmentSize: attachmentData?.size ?? null,
  });
  const messageId = resultInsertId(result);
  const conversation = await db
    .select({ type: chatConversations.type })
    .from(chatConversations)
    .where(eq(chatConversations.id, input.conversationId))
    .limit(1);
  const recipientRows =
    conversation[0]?.type === "general"
      ? await db
          .select({ userId: users.id, email: users.email, name: users.name })
          .from(users)
          .where(not(eq(users.id, input.userId)))
      : await db
          .select({ userId: chatMembers.userId, email: users.email, name: users.name })
          .from(chatMembers)
          .innerJoin(users, eq(users.id, chatMembers.userId))
          .where(
            and(
              eq(chatMembers.conversationId, input.conversationId),
              not(eq(chatMembers.userId, input.userId))
            )
          );
  if (recipientRows.length)
    await db.insert(chatMessageReceipts).values(
      recipientRows.map(recipient => ({
        messageId,
        userId: recipient.userId,
      }))
    );
  const externalRecipients = recipientRows
    .map(recipient => recipient.email?.trim())
    .filter((email): email is string => Boolean(email && email.includes("@")));
  if (externalRecipients.length) {
    try {
      const sender = await db
        .select({ name: users.name, email: users.email })
        .from(users)
        .where(eq(users.id, input.userId))
        .limit(1);
      const senderName = sender[0]?.name || sender[0]?.email || "زميل";
      const escapeMail = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
      const subject = `Smart Inventory — رسالة جديدة${conversation[0]?.type === "general" ? " في محادثة الفريق" : " في محادثة خاصة"}`;
      const attachmentNotice = attachmentData ? `<p><b>مرفق:</b> <a href="${encodeURI(attachmentData.url)}">${escapeMail(attachmentData.name)}</a></p>` : "";
      await sendConfiguredEmail({
        subject,
        recipients: externalRecipients,
        html: `<div dir="rtl" style="font-family:Arial,sans-serif;color:#102a43"><h2>${escapeMail(senderName)} أرسل رسالة جديدة</h2><p style="white-space:pre-wrap">${escapeMail(body || "تم إرسال مرفق")}</p>${attachmentNotice}<p style="color:#6b7d86;font-size:12px">يمكنك فتح Smart Inventory لمتابعة المحادثة والرد.</p></div>`,
      });
    } catch (error) {
      console.warn("[Chat] external email notification failed; message was saved", error);
    }
  }
  await db
    .update(chatConversations)
    .set({ updatedAt: new Date() })
    .where(eq(chatConversations.id, input.conversationId));
  return {
    id: messageId,
    conversationId: input.conversationId,
    senderId: input.userId,
    body,
    attachment: attachmentData ?? null,
  };
}

export async function markChatConversationRead(input: {
  userId: number;
  conversationId: number;
}) {
  const db = await requireDb();
  await getChatConversationAccess(input.userId, input.conversationId);
  const now = new Date();
  const existing = await db
    .select({ id: chatMembers.id })
    .from(chatMembers)
    .where(
      and(
        eq(chatMembers.conversationId, input.conversationId),
        eq(chatMembers.userId, input.userId)
      )
    )
    .limit(1);
  if (existing[0])
    await db
      .update(chatMembers)
      .set({ lastReadAt: now })
      .where(eq(chatMembers.id, existing[0].id));
  else
    await db.insert(chatMembers).values({
      conversationId: input.conversationId,
      userId: input.userId,
      lastReadAt: now,
    });
  const unreadMessages = await db
    .select({ id: chatMessages.id })
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.conversationId, input.conversationId),
        not(eq(chatMessages.senderId, input.userId)),
        or(isNull(chatMessages.isDeleted), eq(chatMessages.isDeleted, false))
      )
    );
  for (const message of unreadMessages) {
    const receipt = await db
      .select({ id: chatMessageReceipts.id })
      .from(chatMessageReceipts)
      .where(
        and(
          eq(chatMessageReceipts.messageId, message.id),
          eq(chatMessageReceipts.userId, input.userId)
        )
      )
      .limit(1);
    if (receipt[0])
      await db
        .update(chatMessageReceipts)
        .set({ readAt: now })
        .where(eq(chatMessageReceipts.id, receipt[0].id));
    else
      await db.insert(chatMessageReceipts).values({
        messageId: message.id,
        userId: input.userId,
        deliveredAt: now,
        readAt: now,
      });
  }
  return { updated: true };
}

export async function deleteChatMessage(input: {
  messageId: number;
  adminUserId: number;
}) {
  const db = await requireDb();
  await db
    .update(chatMessages)
    .set({ isDeleted: true, body: "تم حذف هذه الرسالة بواسطة المدير" })
    .where(eq(chatMessages.id, input.messageId));
  return { deleted: true };
}

export async function deleteAllChatMessages(input: { adminUserId: number }) {
  const db = await requireDb();
  const messageRows = await db
    .select({ id: chatMessages.id })
    .from(chatMessages);
  if (!messageRows.length) return { deletedMessages: 0, deletedReceipts: 0 };
  const messageIds = messageRows.map(row => row.id);
  const receiptRows = await db
    .select({ id: chatMessageReceipts.id })
    .from(chatMessageReceipts)
    .where(inArray(chatMessageReceipts.messageId, messageIds));
  await db
    .delete(chatMessageReceipts)
    .where(inArray(chatMessageReceipts.messageId, messageIds));
  await db.delete(chatMessages).where(inArray(chatMessages.id, messageIds));
  return {
    deletedMessages: messageIds.length,
    deletedReceipts: receiptRows.length,
  };
}

export async function cleanupOldChatMessages(input: {
  adminUserId: number;
  olderThanDays?: number;
}) {
  const db = await requireDb();
  const olderThanDays = Math.max(30, Math.floor(input.olderThanDays ?? 30));
  const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000);
  const oldRows = await db
    .select({ id: chatMessages.id })
    .from(chatMessages)
    .where(lte(chatMessages.createdAt, cutoff));
  if (!oldRows.length)
    return { deletedMessages: 0, deletedReceipts: 0, cutoff };
  const messageIds = oldRows.map(row => row.id);
  const receiptRows = await db
    .select({ id: chatMessageReceipts.id })
    .from(chatMessageReceipts)
    .where(inArray(chatMessageReceipts.messageId, messageIds));
  await db
    .delete(chatMessageReceipts)
    .where(inArray(chatMessageReceipts.messageId, messageIds));
  await db.delete(chatMessages).where(inArray(chatMessages.id, messageIds));
  return {
    deletedMessages: messageIds.length,
    deletedReceipts: receiptRows.length,
    cutoff,
  };
}

export async function deleteUserNotifications(userId: number) {
  const db = await requireDb();
  const result = await db
    .delete(notifications)
    .where(eq(notifications.recipientUserId, userId));
  return { deleted: Number(result[0]?.affectedRows ?? 0) };
}

export async function listChatUsers(currentUserId: number) {
  const db = await requireDb();
  return db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
    })
    .from(users)
    .where(not(eq(users.id, currentUserId)))
    .orderBy(asc(users.name));
}

export async function listUserAbsences(userId?: number) {
  const db = await getDb();
  if (!db) return [];
  return userId
    ? db
        .select()
        .from(userAbsences)
        .where(eq(userAbsences.userId, userId))
        .orderBy(asc(userAbsences.startDate))
    : db.select().from(userAbsences).orderBy(asc(userAbsences.startDate));
}

export async function createUserAbsence(input: {
  userId: number;
  startDate: string;
  days: number;
}) {
  const db = await getDb();
  if (!db) throw new Error("ÙØ§Ø¹Ø¯Ø© Ø§ÙØ¨ÙØ§ÙØ§Øª ØºÙØ± ÙØªØ§Ø­Ø©");
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(input.startDate) ||
    Number.isNaN(new Date(input.startDate + "T00:00:00Z").getTime())
  )
    throw new Error("ØªØ§Ø±ÙØ® Ø¨Ø¯Ø§ÙØ© Ø§ÙØºÙØ§Ø¨ ØºÙØ± ØµØ§ÙØ­");
  if (!Number.isInteger(input.days) || input.days < 1 || input.days > 366)
    throw new Error("Ø¹Ø¯Ø¯ Ø£ÙØ§Ù Ø§ÙØºÙØ§Ø¨ ÙØ¬Ø¨ Ø£Ù ÙÙÙÙ Ø¨ÙÙ 1 Ù366");
  const existing = await listUserAbsences(input.userId);
  const start = new Date(input.startDate + "T00:00:00Z").getTime();
  const end = start + (input.days - 1) * 86400000;
  if (
    existing.some(row => {
      const otherStart = new Date(row.startDate + "T00:00:00Z").getTime();
      const otherEnd = otherStart + (row.days - 1) * 86400000;
      return start <= otherEnd && end >= otherStart;
    })
  )
    throw new Error(
      "ÙØªØ±Ø© Ø§ÙØºÙØ§Ø¨ ØªØªØ¯Ø§Ø®Ù ÙØ¹ ÙØªØ±Ø© ÙØ³Ø¬ÙØ© ÙØ³Ø¨ÙØ§Ù"
    );
  const result = await db.insert(userAbsences).values({
    userId: input.userId,
    startDate: input.startDate,
    days: input.days,
  });
  return {
    id: Number((result as any).insertId),
    userId: input.userId,
    startDate: input.startDate,
    days: input.days,
  };
}

export async function updateUserAbsence(input: {
  id: number;
  startDate: string;
  days: number;
}) {
  const db = await getDb();
  if (!db) throw new Error("ÙØ§Ø¹Ø¯Ø© Ø§ÙØ¨ÙØ§ÙØ§Øª ØºÙØ± ÙØªØ§Ø­Ø©");
  const current = (
    await db.select().from(userAbsences).where(eq(userAbsences.id, input.id))
  )[0];
  if (!current) throw new Error("ÙØªØ±Ø© Ø§ÙØºÙØ§Ø¨ ØºÙØ± ÙÙØ¬ÙØ¯Ø©");
  await db.delete(userAbsences).where(eq(userAbsences.id, input.id));
  try {
    const updated = await createUserAbsence({
      userId: current.userId,
      startDate: input.startDate,
      days: input.days,
    });
    return { ...updated, id: input.id };
  } catch (error) {
    await db.insert(userAbsences).values({
      userId: current.userId,
      startDate: current.startDate,
      days: current.days,
    });
    throw error;
  }
}

export async function deleteUserAbsence(id: number) {
  const db = await getDb();
  if (!db) throw new Error("ÙØ§Ø¹Ø¯Ø© Ø§ÙØ¨ÙØ§ÙØ§Øª ØºÙØ± ÙØªØ§Ø­Ø©");
  await db.delete(userAbsences).where(eq(userAbsences.id, id));
  return { id };
}

export async function getUserAbsenceTotals(userId?: number) {
  const rows = await listUserAbsences(userId);
  return rows.reduce(
    (total, row) => {
      total[row.userId] = (total[row.userId] || 0) + row.days;
      return total;
    },
    {} as Record<number, number>
  );
}

export function resolveItemListCurrentStocks<
  T extends { id: number; currentStock: string | number | null | undefined }
>(
  itemRows: T[],
  warehouseBalanceRows: Array<{
    itemId: number;
    warehouseId: number;
    currentStock: string | number | null | undefined;
  }>,
  allowedWarehouseIds: number[] = []
) {
  const balancesByItemId = new Map<number, typeof warehouseBalanceRows>();
  for (const balance of warehouseBalanceRows) {
    const balances = balancesByItemId.get(balance.itemId) ?? [];
    balances.push(balance);
    balancesByItemId.set(balance.itemId, balances);
  }

  return itemRows.map(item => ({
    ...item,
    currentStock: resolveItemCardCurrentStock(
      item.currentStock,
      balancesByItemId.get(item.id) ?? [],
      allowedWarehouseIds
    ),
  }));
}
export async function listPartialDeliveryOrders(
  projectId: number | null | undefined,
  includeAllProjects = false
) {
  const db = await requireDb();
  if (includeAllProjects) {
    return db
      .select()
      .from(partialDeliveryOrders)
      .orderBy(desc(partialDeliveryOrders.updatedAt));
  }
  const whereClause =
    projectId === null || projectId === undefined
      ? isNull(partialDeliveryOrders.projectId)
      : eq(partialDeliveryOrders.projectId, projectId);
  return db
    .select()
    .from(partialDeliveryOrders)
    .where(whereClause)
    .orderBy(desc(partialDeliveryOrders.updatedAt));
}

export async function upsertPartialDeliveryOrder(input: {
  id: string;
  projectId?: number | null;
  orderNumber: string;
  supplierName: string;
  orderDate: string;
  expectedDate?: string | null;
  notes: string;
  linesJson: string;
  userId: number;
}) {
  const db = await requireDb();
  const projectId = input.projectId ?? null;
  const expectedDate = input.expectedDate ?? null;
  await db
    .insert(partialDeliveryOrders)
    .values({
      id: input.id,
      projectId,
      orderNumber: input.orderNumber,
      supplierName: input.supplierName,
      orderDate: input.orderDate,
      expectedDate,
      notes: input.notes,
      linesJson: input.linesJson,
      createdByUserId: input.userId,
      updatedByUserId: input.userId,
    })
    .onDuplicateKeyUpdate({
      set: {
        projectId,
        orderNumber: input.orderNumber,
        supplierName: input.supplierName,
        orderDate: input.orderDate,
        expectedDate,
        notes: input.notes,
        linesJson: input.linesJson,
        updatedByUserId: input.userId,
      },
    });
  return (
    await db
      .select()
      .from(partialDeliveryOrders)
      .where(eq(partialDeliveryOrders.id, input.id))
      .limit(1)
  )[0];
}

export async function deletePartialDeliveryOrder(id: string) {
  const db = await requireDb();
  await db
    .delete(partialDeliveryOrders)
    .where(eq(partialDeliveryOrders.id, id));
  return { id };
}
