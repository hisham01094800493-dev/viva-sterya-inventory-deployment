import { index, int, mysqlEnum, mysqlTable, text, timestamp, varchar, decimal, boolean, uniqueIndex } from "drizzle-orm/mysql-core";

/**
 * Core user table backing auth flow.
 */
export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin", "manager", "operator", "reviewer", "reports", "viewer"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

export const userAbsences = mysqlTable("user_absences", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  startDate: varchar("start_date", { length: 10 }).notNull(),
  days: int("days").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
}, table => ({ userDateIdx: index("user_absences_user_date_idx").on(table.userId, table.startDate) }));

export type UserAbsence = typeof userAbsences.$inferSelect;
export type InsertUserAbsence = typeof userAbsences.$inferInsert;

export const auditLogs = mysqlTable("audit_logs", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id"),
  userName: varchar("user_name", { length: 255 }),
  action: varchar("action", { length: 64 }).notNull(),
  entity: varchar("entity", { length: 64 }).notNull(),
  entityId: varchar("entity_id", { length: 128 }),
  details: text("details"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type AuditLog = typeof auditLogs.$inferSelect;
export type InsertAuditLog = typeof auditLogs.$inferInsert;

export const loginAuditLogs = mysqlTable("login_audit_logs", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  sessionId: varchar("session_id", { length: 64 }),
  userName: varchar("user_name", { length: 255 }),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("login_method", { length: 64 }),
  userAgent: text("user_agent"),
  deviceType: varchar("device_type", { length: 32 }),
  ipAddress: varchar("ip_address", { length: 128 }),
  loggedInAt: timestamp("logged_in_at").defaultNow().notNull(),
});

export type LoginAuditLog = typeof loginAuditLogs.$inferSelect;
export type InsertLoginAuditLog = typeof loginAuditLogs.$inferInsert;

export const securityNotifications = mysqlTable("security_notifications", {
  id: int("id").autoincrement().primaryKey(),
  notificationType: varchar("notification_type", { length: 64 }).notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  message: text("message").notNull(),
  loginLogId: int("login_log_id"),
  isRead: boolean("is_read").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type SecurityNotification = typeof securityNotifications.$inferSelect;
export type InsertSecurityNotification = typeof securityNotifications.$inferInsert;

export const notifications = mysqlTable("notifications", {
  id: int("id").autoincrement().primaryKey(),
  recipientUserId: int("recipient_user_id"),
  createdBy: int("created_by"),
  notificationType: varchar("notification_type", { length: 64 }).notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  message: text("message").notNull(),
  priority: mysqlEnum("priority", ["low", "normal", "high", "critical"]).default("normal").notNull(),
  link: varchar("link", { length: 500 }),
  helpStatus: mysqlEnum("help_status", ["new", "in_progress", "completed"]).default("new").notNull(),
  isRead: boolean("is_read").default(false).notNull(),
  readAt: timestamp("read_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type Notification = typeof notifications.$inferSelect;
export type InsertNotification = typeof notifications.$inferInsert;

export const chatConversations = mysqlTable("chat_conversations", {
  id: int("id").autoincrement().primaryKey(),
  type: mysqlEnum("type", ["general", "private"]).default("general").notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  createdBy: int("created_by").notNull(),
  isArchived: boolean("is_archived").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
});

export type ChatConversation = typeof chatConversations.$inferSelect;
export type InsertChatConversation = typeof chatConversations.$inferInsert;

export const chatMembers = mysqlTable("chat_members", {
  id: int("id").autoincrement().primaryKey(),
  conversationId: int("conversation_id").notNull(),
  userId: int("user_id").notNull(),
  lastReadAt: timestamp("last_read_at"),
  joinedAt: timestamp("joined_at").defaultNow().notNull(),
});

export type ChatMember = typeof chatMembers.$inferSelect;
export type InsertChatMember = typeof chatMembers.$inferInsert;

export const chatMessages = mysqlTable("chat_messages", {
  id: int("id").autoincrement().primaryKey(),
  conversationId: int("conversation_id").notNull(),
  senderId: int("sender_id").notNull(),
  body: text("body").notNull(),
  attachmentUrl: varchar("attachment_url", { length: 700 }),
  attachmentKey: varchar("attachment_key", { length: 500 }),
  attachmentName: varchar("attachment_name", { length: 255 }),
  attachmentMime: varchar("attachment_mime", { length: 100 }),
  attachmentSize: int("attachment_size"),
  isDeleted: boolean("is_deleted").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
});

export type ChatMessage = typeof chatMessages.$inferSelect;
export type InsertChatMessage = typeof chatMessages.$inferInsert;

export const chatMessageReceipts = mysqlTable("chat_message_receipts", {
  id: int("id").autoincrement().primaryKey(),
  messageId: int("message_id").notNull(),
  userId: int("user_id").notNull(),
  deliveredAt: timestamp("delivered_at").defaultNow().notNull(),
  readAt: timestamp("read_at"),
});

export type ChatMessageReceipt = typeof chatMessageReceipts.$inferSelect;
export type InsertChatMessageReceipt = typeof chatMessageReceipts.$inferInsert;

export const revokedSessions = mysqlTable("revoked_sessions", {
  sessionId: varchar("session_id", { length: 64 }).primaryKey(),
  userId: int("user_id").notNull(),
  revokedBy: int("revoked_by").notNull(),
  revokedAt: timestamp("revoked_at").defaultNow().notNull(),
});

export type RevokedSession = typeof revokedSessions.$inferSelect;
export type InsertRevokedSession = typeof revokedSessions.$inferInsert;

export const backupRecords = mysqlTable("backup_records", {
  id: int("id").autoincrement().primaryKey(),
  fileKey: varchar("file_key", { length: 500 }).notNull().unique(),
  fileUrl: varchar("file_url", { length: 500 }).notNull(),
  fileName: varchar("file_name", { length: 255 }).notNull(),
  fileSize: int("file_size").default(0).notNull(),
  backupType: varchar("backup_type", { length: 64 }).default("manual").notNull(),
  summary: text("summary"),
  createdBy: int("created_by"),
  createdByName: varchar("created_by_name", { length: 255 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type BackupRecord = typeof backupRecords.$inferSelect;
export type InsertBackupRecord = typeof backupRecords.$inferInsert;

export const backupVerificationConfigs = mysqlTable("backup_verification_configs", {
  id: int("id").autoincrement().primaryKey(),
  scheduleCronTaskUid: varchar("schedule_cron_task_uid", { length: 65 }),
  cronExpression: varchar("cron_expression", { length: 64 }).notNull().default("0 0 2 * * 0"),
  isEnabled: boolean("is_enabled").default(false).notNull(),
  lastRunId: int("last_run_id"),
  lastRunAt: timestamp("last_run_at"),
  lastStatus: varchar("last_status", { length: 32 }),
  nextExecutionAt: timestamp("next_execution_at"),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
}, table => [index("backup_verification_configs_task_uid_idx").on(table.scheduleCronTaskUid)]);

export type BackupVerificationConfig = typeof backupVerificationConfigs.$inferSelect;

export const backupVerificationRuns = mysqlTable("backup_verification_runs", {
  id: int("id").autoincrement().primaryKey(),
  backupRecordId: int("backup_record_id"),
  runType: mysqlEnum("run_type", ["manual", "scheduled", "isolated_full"]).notNull(),
  status: mysqlEnum("status", ["running", "passed", "failed", "skipped"]).notNull(),
  sampleRowsPerTable: int("sample_rows_per_table").default(3).notNull(),
  attemptedRows: text("attempted_rows"),
  coverage: text("coverage"),
  validation: text("validation"),
  errorMessage: text("error_message"),
  startedAt: timestamp("started_at").defaultNow().notNull(),
  completedAt: timestamp("completed_at"),
}, table => [index("backup_verification_runs_backup_record_idx").on(table.backupRecordId), index("backup_verification_runs_started_at_idx").on(table.startedAt)]);

export type BackupVerificationRun = typeof backupVerificationRuns.$inferSelect;

/**
 * Items table (الأصناف)
 */
export const projects = mysqlTable("projects", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 180 }).notNull(),
  code: varchar("code", { length: 64 }).notNull().unique(),
  description: text("description"),
  status: mysqlEnum("status", ["active", "archived"]).notNull().default("active"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
});

export type Project = typeof projects.$inferSelect;
export type InsertProject = typeof projects.$inferInsert;

export const warehouses = mysqlTable("warehouses", {
  id: int("id").autoincrement().primaryKey(),
  projectId: int("project_id"),
  slot: int("slot").notNull(),
  codePrefix: int("code_prefix").notNull().default(1),
  name: varchar("name", { length: 128 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [
  uniqueIndex("warehouses_project_slot_uq").on(table.projectId, table.slot),
  index("warehouses_project_id_idx").on(table.projectId),
]);

export type Warehouse = typeof warehouses.$inferSelect;
export type InsertWarehouse = typeof warehouses.$inferInsert;

export const buildings = mysqlTable("buildings", {
  id: int("id").autoincrement().primaryKey(),
  projectId: int("project_id"),
  name: varchar("name", { length: 180 }).notNull(),
  code: varchar("code", { length: 64 }).notNull(),
  type: mysqlEnum("type", ["owned_building", "subcontractor"]).notNull().default("owned_building"),
  budget: decimal("budget", { precision: 14, scale: 2 }).default("0").notNull(),
  status: mysqlEnum("status", ["active", "archived"]).notNull().default("active"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
}, table => [
  uniqueIndex("buildings_project_name_uq").on(table.projectId, table.name),
  uniqueIndex("buildings_project_code_uq").on(table.projectId, table.code),
  index("buildings_project_id_idx").on(table.projectId),
]);

export type Building = typeof buildings.$inferSelect;
export type InsertBuilding = typeof buildings.$inferInsert;

export const suppliers = mysqlTable("suppliers", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 180 }).notNull().unique(),
  phone: varchar("phone", { length: 64 }),
  email: varchar("email", { length: 320 }),
  address: text("address"),
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Supplier = typeof suppliers.$inferSelect;
export type InsertSupplier = typeof suppliers.$inferInsert;

export const items = mysqlTable("items", {
  id: int("id").autoincrement().primaryKey(),
  code: varchar("code", { length: 64 }).notNull(), // كود الصنف داخل المشروع
  projectId: int("project_id"),
  warehouseId: int("warehouse_id"), // المخزن الأساسي للصنف
  name: text("name").notNull(), // بيان / اسم الصنف
  itemStatus: varchar("item_status", { length: 64 }).notNull().default("جديد"), // حالة الصنف
  initialStock: decimal("initial_stock", { precision: 12, scale: 3 }).default("0").notNull(), // الرصيد الأولي
  incomingStock: decimal("incoming_stock", { precision: 12, scale: 3 }).default("0").notNull(), // الوارد
  outgoingStock: decimal("outgoing_stock", { precision: 12, scale: 3 }).default("0").notNull(), // المنصرف
  currentStock: decimal("current_stock", { precision: 12, scale: 3 }).default("0").notNull(), // الرصيد الحالي
  reorderLevel: decimal("reorder_level", { precision: 12, scale: 3 }).default("0").notNull(), // حد الطلب
  category: varchar("category", { length: 128 }), // نوع الصنف
  unit: varchar("unit", { length: 64 }), // وحدة القياس
  palletAreaM2: decimal("pallet_area_m2", { precision: 10, scale: 3 }), // مساحة البالتة المرجعية بالمتر المربع
  cartonsPerPallet: int("cartons_per_pallet"), // عدد الكراتين في البالتة
  quantityPerCarton: decimal("quantity_per_carton", { precision: 12, scale: 3 }), // كمية الوحدة الأساسية داخل الكرتونة — مرجع للجرد فقط
  imageKey: varchar("image_key", { length: 255 }), // مفتاح الصورة في التخزين
  imageUrl: varchar("image_url", { length: 500 }), // رابط الصورة
  unitPrice: decimal("unit_price", { precision: 12, scale: 2 }).default("0").notNull(), // سعر الوحدة
  // مواصفات اختيارية للسيراميك والرخام. تبقى فارغة للأصناف العادية والقديمة.
  itemType: mysqlEnum("item_type", ["general", "ceramic", "marble"]).default("general"), // نوع الصنف
  sizeLengthCm: decimal("size_length_cm", { precision: 8, scale: 2 }), // الطول بالسنتيمتر
  sizeWidthCm: decimal("size_width_cm", { precision: 8, scale: 2 }), // العرض بالسنتيمتر
  tone: varchar("tone", { length: 64 }), // درجة اللون / التون للسيراميك
  thicknessCm: decimal("thickness_cm", { precision: 6, scale: 2 }), // السمك بالسنتيمتر للرخام
  specGroupKey: varchar("spec_group_key", { length: 128 }), // رابط اختياري لتجميع مواصفات الاسم الأساسي دون دمج الأرصدة
  tilesPerCarton: decimal("tiles_per_carton", { precision: 10, scale: 3 }), // عدد الوحدات/البلاطات في الكرتونة
  areaPerCarton: decimal("area_per_carton", { precision: 10, scale: 3 }), // مساحة الكرتونة بالمتر المربع
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => [
  uniqueIndex("items_project_code_uq").on(table.projectId, table.code),
  index("items_warehouse_id_idx").on(table.warehouseId),
  index("items_project_id_idx").on(table.projectId),
]);

export type Item = typeof items.$inferSelect;
export type InsertItem = typeof items.$inferInsert;

/**
 * Physical balance of an item inside a particular warehouse.
 * Existing aggregate item balances remain untouched and continue to represent
 * company-wide totals; this table supports future warehouse-level movements.
 */
export const itemWarehouseBalances = mysqlTable("item_warehouse_balances", {
  id: int("id").autoincrement().primaryKey(),
  itemId: int("item_id").notNull(),
  warehouseId: int("warehouse_id").notNull(),
  currentStock: decimal("current_stock", { precision: 12, scale: 3 }).default("0").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
}, table => [
  uniqueIndex("item_warehouse_balances_item_warehouse_uq").on(table.itemId, table.warehouseId),
  index("item_warehouse_balances_warehouse_idx").on(table.warehouseId),
]);

export type ItemWarehouseBalance = typeof itemWarehouseBalances.$inferSelect;
export type InsertItemWarehouseBalance = typeof itemWarehouseBalances.$inferInsert;

/**
 * Additions table (الإضافات - add)
 */
export const customers = mysqlTable("customers", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 180 }).notNull().unique(),
  phone: varchar("phone", { length: 64 }),
  email: varchar("email", { length: 320 }),
  address: text("address"),
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Customer = typeof customers.$inferSelect;
export type InsertCustomer = typeof customers.$inferInsert;

export const customerProjects = mysqlTable("customer_projects", {
  id: int("id").autoincrement().primaryKey(),
  customerId: int("customer_id").notNull(),
  projectId: int("project_id").notNull(),
}, table => [
  uniqueIndex("customer_projects_customer_project_uq").on(table.customerId, table.projectId),
  index("customer_projects_project_id_idx").on(table.projectId),
]);

export type CustomerProject = typeof customerProjects.$inferSelect;
export type InsertCustomerProject = typeof customerProjects.$inferInsert;

export const supplierProjects = mysqlTable("supplier_projects", {
  id: int("id").autoincrement().primaryKey(),
  supplierId: int("supplier_id").notNull(),
  projectId: int("project_id").notNull(),
}, table => [
  uniqueIndex("supplier_projects_supplier_project_uq").on(table.supplierId, table.projectId),
  index("supplier_projects_project_id_idx").on(table.projectId),
]);

export type SupplierProject = typeof supplierProjects.$inferSelect;
export type InsertSupplierProject = typeof supplierProjects.$inferInsert;

export const additions = mysqlTable("additions", {
  id: int("id").autoincrement().primaryKey(),
  projectId: int("project_id"),
  date: varchar("date", { length: 32 }).notNull(), // التاريخ
  eznNum: varchar("ezn_num", { length: 64 }).notNull(), // رقم الإذن
  itemCode: varchar("item_code", { length: 64 }).notNull(), // كود الصنف
  itemName: text("item_name"), // بيان الصنف
  store: varchar("store", { length: 128 }), // مخزن الإضافة
  warehouseId: int("warehouse_id"), // المخزن المستلم للحركات المستقبلية
  quantity: decimal("quantity", { precision: 12, scale: 3 }).notNull(), // الكمية
  unitPrice: decimal("unit_price", { precision: 12, scale: 2 }).default("0").notNull(), // سعر الوحدة وقت الإضافة
  totalValue: decimal("total_value", { precision: 14, scale: 2 }).default("0").notNull(), // إجمالي قيمة الإضافة
  intakeType: varchar("intake_type", { length: 32 }).default("purchase").notNull(), // شراء أو موجودات مستعملة
  sourceLocation: varchar("source_location", { length: 180 }), // الموقع أو الفندق المصدر
  itemCondition: varchar("item_condition", { length: 64 }), // حالة الموجودات المستعملة
  purpose: text("purpose"), // لزوم
  notes: text("notes"), // ملاحظات الجرد والاستلام
  supplier: varchar("supplier", { length: 128 }), // وارد من / المورد
  supplierId: int("supplier_id"), // مرجع المورد من الدليل
  category: varchar("category", { length: 128 }), // نوع الصنف
  documentImageKey: varchar("document_image_key", { length: 255 }), // صورة إذن الإضافة الورقي
  documentImageUrl: varchar("document_image_url", { length: 500 }),
  clientRequestId: varchar("client_request_id", { length: 64 }).unique(), // مفتاح idempotency للمزامنة Offline
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("additions_item_code_idx").on(table.itemCode), index("additions_ezn_num_idx").on(table.eznNum)]);

export type Addition = typeof additions.$inferSelect;
export type InsertAddition = typeof additions.$inferInsert;

/**
 * Disbursements table (الصرف - send)
 */
export const disbursements = mysqlTable("disbursements", {
  id: int("id").autoincrement().primaryKey(),
  projectId: int("project_id"),
  date: varchar("date", { length: 32 }).notNull(), // التاريخ
  eznNum: varchar("ezn_num", { length: 64 }).notNull(), // رقم إذن الصرف
  itemCode: varchar("item_code", { length: 64 }).notNull(), // كود الصنف
  itemName: text("item_name"), // بيان الصنف
  destination: varchar("destination", { length: 128 }), // الجهة / مخزن الصرف
  customerId: int("customer_id"), // العميل أو الجهة المستلمة
  buildingId: int("building_id"), // المبنى أو الجهة المستفيدة؛ nullable للبيانات القديمة
  quantity: decimal("quantity", { precision: 12, scale: 3 }).notNull(), // الكمية
  unitPrice: decimal("unit_price", { precision: 12, scale: 2 }).default("0").notNull(), // سعر الوحدة وقت الصرف
  totalValue: decimal("total_value", { precision: 14, scale: 2 }).default("0").notNull(), // إجمالي قيمة الصرف
  notes: text("notes"), // ملاحظات
  store: varchar("store", { length: 128 }), // المخزن
  warehouseId: int("warehouse_id"), // المخزن المصدر للحركات المستقبلية
  disburseType: varchar("disburse_type", { length: 128 }), // نوع الصرف
  documentImageKey: varchar("document_image_key", { length: 255 }), // صورة إذن الصرف الورقي
  documentImageUrl: varchar("document_image_url", { length: 500 }),
  clientRequestId: varchar("client_request_id", { length: 64 }).unique(), // مفتاح idempotency للمزامنة Offline
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("disbursements_item_code_idx").on(table.itemCode), index("disbursements_item_date_idx").on(table.itemCode, table.date), index("disbursements_ezn_num_idx").on(table.eznNum), index("disbursements_building_id_idx").on(table.buildingId)]);

export type Disbursement = typeof disbursements.$inferSelect;
export type InsertDisbursement = typeof disbursements.$inferInsert;

/**
 * Transfers table (التحويلات والمرتجعات - trans)
 */
export const transfers = mysqlTable("transfers", {
  id: int("id").autoincrement().primaryKey(),
  projectId: int("project_id"),
  date: varchar("date", { length: 32 }).notNull(),
  eznNum: varchar("ezn_num", { length: 64 }).notNull(),
  itemCode: varchar("item_code", { length: 64 }).notNull(),
  itemName: text("itemName"),
  fromStore: varchar("from_store", { length: 128 }), // من مخزن
  toStore: varchar("to_store", { length: 128 }), // إلى مخزن
  fromWarehouseId: int("from_warehouse_id"), // مخزن المصدر للتحويل الداخلي
  toWarehouseId: int("to_warehouse_id"), // مخزن الوجهة للتحويل أو المرتجع
  fromCustomerId: int("from_customer_id"), // جهة الصرف المصدر
  toCustomerId: int("to_customer_id"), // جهة الصرف المستلمة
  quantity: decimal("quantity", { precision: 12, scale: 3 }).notNull(),
  unitPrice: decimal("unit_price", { precision: 12, scale: 2 }).default("0").notNull(), // سعر الوحدة وقت التحويل أو المرتجع
  totalValue: decimal("total_value", { precision: 14, scale: 2 }).default("0").notNull(), // إجمالي القيمة
  notes: text("notes"),
  transferType: varchar("transfer_type", { length: 64 }), // تحويل أو مرتجع
  documentImageKey: varchar("document_image_key", { length: 255 }), // صورة إذن المرتجع الورقي
  documentImageUrl: varchar("document_image_url", { length: 500 }),
  clientRequestId: varchar("client_request_id", { length: 64 }).unique(), // مفتاح idempotency للمزامنة Offline
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => [index("transfers_item_code_idx").on(table.itemCode), index("transfers_ezn_num_idx").on(table.eznNum)]);

export type Transfer = typeof transfers.$inferSelect;
export type InsertTransfer = typeof transfers.$inferInsert;

/**
 * Settings table (الإعدادات - Setting!C14 etc)
 */
export const settings = mysqlTable("settings", {
  id: int("id").autoincrement().primaryKey(),
  key: varchar("key", { length: 128 }).notNull().unique(), // مثلاً threshold_percentage
  value: text("value").notNull(), // القيمة (مثلاً 20 للـ 20%)
  description: text("description"),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Setting = typeof settings.$inferSelect;
export type InsertSetting = typeof settings.$inferInsert;

export const reportSchedulerRuns = mysqlTable("report_scheduler_runs", {
  id: int("id").autoincrement().primaryKey(),
  // عزل المشاريع: لكل مشروع سجل تشغيل مستقل في نفس اليوم.
  // القيمة NULL تعني السجل القديم/العام قبل تفعيل العزل.
  projectId: int("project_id"),
  reportDate: varchar("report_date", { length: 10 }).notNull(),
  status: mysqlEnum("status", ["running", "success", "failed"]).notNull(),
  startedAt: timestamp("started_at").defaultNow().notNull(),
  completedAt: timestamp("completed_at"),
  resultSummary: text("result_summary"),
  errorMessage: text("error_message"),
}, table => [
  uniqueIndex("report_scheduler_runs_project_date_uq").on(table.projectId, table.reportDate),
  index("report_scheduler_runs_status_idx").on(table.status),
  index("report_scheduler_runs_completed_at_idx").on(table.completedAt),
  index("report_scheduler_runs_project_idx").on(table.projectId),
]);

export type ReportSchedulerRun = typeof reportSchedulerRuns.$inferSelect;
export type InsertReportSchedulerRun = typeof reportSchedulerRuns.$inferInsert;

export const userPreferences = mysqlTable("user_preferences", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull().unique(),
  activeProjectId: int("active_project_id"),
  quickActions: text("quick_actions").notNull(),
  hapticEnabled: boolean("haptic_enabled").default(true).notNull(),
  reportColumnOrder: text("report_column_order"),
  onboardingCompleted: boolean("onboarding_completed").default(false).notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type UserPreference = typeof userPreferences.$inferSelect;
export type InsertUserPreference = typeof userPreferences.$inferInsert;
export const drafts = mysqlTable("drafts", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull(),
  kind: varchar("kind", { length: 32 }).notNull().default("note"),
  title: varchar("title", { length: 255 }).notNull(),
  body: text("body").notNull(),
  payload: text("payload"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
}, table => [index("drafts_user_updated_idx").on(table.userId, table.updatedAt)]);
export type Draft = typeof drafts.$inferSelect;
export type InsertDraft = typeof drafts.$inferInsert;

export const userPermissions = mysqlTable("user_permissions", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("user_id").notNull().unique(),
  allowedProjects: varchar("allowed_projects", { length: 2000 }).notNull().default("[]"),
  allowedScreens: text("allowed_screens").notNull(),
  allowedReports: text("allowed_reports").notNull(),
  allowedWarehouses: varchar("allowed_warehouses", { length: 2000 }).notNull().default("[]"),
  readOnly: boolean("read_only").default(true).notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type UserPermission = typeof userPermissions.$inferSelect;
export type InsertUserPermission = typeof userPermissions.$inferInsert;
export const partialDeliveryOrders = mysqlTable("partial_delivery_orders", {
  id: varchar("id", { length: 100 }).primaryKey(),
  projectId: int("project_id"),
  orderNumber: varchar("order_number", { length: 120 }).notNull(),
  supplierName: varchar("supplier_name", { length: 255 }).notNull(),
  orderDate: varchar("order_date", { length: 32 }).notNull(),
  expectedDate: varchar("expected_date", { length: 32 }),
  notes: text("notes").notNull(),
  linesJson: text("lines_json").notNull(),
  createdByUserId: int("created_by_user_id").notNull(),
  updatedByUserId: int("updated_by_user_id").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
}, table => [
  index("pdo_project_updated_idx").on(table.projectId, table.updatedAt),
  index("pdo_creator_idx").on(table.createdByUserId),
]);
export type PartialDeliveryOrder = typeof partialDeliveryOrders.$inferSelect;
export type InsertPartialDeliveryOrder = typeof partialDeliveryOrders.$inferInsert;
