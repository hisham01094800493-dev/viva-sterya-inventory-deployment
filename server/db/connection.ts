import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import mysql from "mysql2/promise";
import dns from "node:dns/promises";
import path from "node:path";
import { ENV } from "../_core/env";
import { InventoryError } from "./errors";

let _db: ReturnType<typeof drizzle> | null = null;
let _pool: mysql.Pool | null = null;

export async function getDb() {
  if (!_db && ENV.databaseUrl) {
    try {
      // Railway's public hostname may return an IPv6 record first. Render's
      // network cannot always route IPv6, so resolve an IPv4 address before
      // opening the pool instead of allowing mysql2 to choose an unreachable
      // AAAA record and fail with ENETUNREACH.
      const databaseUrl = new URL(ENV.databaseUrl);
      const ipv4 = await dns.lookup(databaseUrl.hostname, { family: 4 });
      const ssl = ENV.databaseSsl
        ? { ...ENV.databaseSsl, servername: databaseUrl.hostname }
        : undefined;
      _pool = mysql.createPool({
        host: ipv4.address,
        port: databaseUrl.port ? Number(databaseUrl.port) : 3306,
        user: decodeURIComponent(databaseUrl.username),
        password: decodeURIComponent(databaseUrl.password),
        database: decodeURIComponent(databaseUrl.pathname.replace(/^\//, "")),
        ssl,
        connectionLimit: 3,
        enableKeepAlive: true,
      });
      _db = drizzle(_pool as any);
      // Never change an existing inventory schema or its records at app startup.
      // Schema work must be an explicit, separately reviewed maintenance action.
      if (process.env.ALLOW_STARTUP_SCHEMA_MIGRATIONS !== "I_ACKNOWLEDGE_SCHEMA_CHANGES") {
        return _db;
      }
      // بعض بيئات النشر لا تنفذ `drizzle-kit migrate` كخطوة مستقلة. شغّل
      // migrations الرسمية مرة واحدة عند الاتصال حتى لا تصل الواجهة إلى
      // شاشة تعمل بينما يفشل الحفظ بسبب عمود مفقود. Drizzle يسجل ما نُفذ
      // داخل __drizzle_migrations، لذلك العملية آمنة وقابلة لإعادة التشغيل.
      try {
        await migrate(_db as any, {
          migrationsFolder: path.resolve(process.cwd(), "drizzle"),
        });
      } catch (migrationError) {
        // لا نُسقط جلسة التطبيق بالكامل بسبب migration قديمة أو بيئة قراءة
        // فقط؛ نحتفظ بالترقيات اليدوية المتوافقة أدناه ونوضح السبب في السجل.
        console.warn("[Database] Drizzle migrations deferred:", migrationError);
      }
      // بعض بيئات الإنتاج قد تحتوي على سجل migrations غير مكتمل، بينما تحتاج
      // تقارير البالتات إلى هذا العمود فورًا. المحاولة idempotent؛ إذا كان
      // العمود موجودًا مسبقًا نتجاهل خطأ التكرار، ولا نمس أي أرصدة أو حركات.
      try {
        await _db.execute(
          sql.raw(
            "ALTER TABLE items ADD COLUMN pallet_area_m2 decimal(10,3) NULL AFTER unit"
          )
        );
        console.info("[Database] Added missing items.pallet_area_m2 column");
      } catch (palletAreaError: any) {
        if (palletAreaError?.code !== "ER_DUP_FIELDNAME") {
          console.warn(
            "[Database] pallet_area_m2 migration deferred:",
            palletAreaError?.message ?? palletAreaError
          );
        }
      }
      try {
        await _db.execute(
          sql.raw(
            "ALTER TABLE items ADD COLUMN cartons_per_pallet int NULL AFTER pallet_area_m2"
          )
        );
        console.info("[Database] Added missing items.cartons_per_pallet column");
      } catch (cartonsPerPalletError: any) {
        if (cartonsPerPalletError?.code !== "ER_DUP_FIELDNAME") {
          console.warn(
            "[Database] cartons_per_pallet migration deferred:",
            cartonsPerPalletError?.message ?? cartonsPerPalletError
          );
        }
      }
      try {
        await _db.execute(
          sql.raw(
            "ALTER TABLE items ADD COLUMN quantity_per_carton decimal(12,3) NULL AFTER cartons_per_pallet"
          )
        );
        console.info("[Database] Added missing items.quantity_per_carton column");
      } catch (quantityPerCartonError: any) {
        if (quantityPerCartonError?.code !== "ER_DUP_FIELDNAME") {
          console.warn(
            "[Database] quantity_per_carton migration deferred:",
            quantityPerCartonError?.message ?? quantityPerCartonError
          );
        }
      }
      // Ensure this feature works even when the host skips Drizzle migrations.
      await _db.execute(
        sql.raw(`CREATE TABLE IF NOT EXISTS user_absences (
        id int AUTO_INCREMENT NOT NULL, user_id int NOT NULL, start_date varchar(10) NOT NULL, days int NOT NULL,
        created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id), KEY user_absences_user_date_idx (user_id, start_date)
      )`)
      );
      await _db.execute(
        sql.raw(`CREATE TABLE IF NOT EXISTS notifications (
        id int AUTO_INCREMENT NOT NULL, recipient_user_id int NULL, created_by int NULL,
        notification_type varchar(64) NOT NULL, title varchar(255) NOT NULL, message text NOT NULL,
        priority enum('low','normal','high','critical') NOT NULL DEFAULT 'normal', link varchar(500) NULL,
        help_status enum('new','in_progress','completed') NOT NULL DEFAULT 'new', is_read boolean NOT NULL DEFAULT false,
        read_at timestamp NULL, created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id), KEY notifications_recipient_idx (recipient_user_id), KEY notifications_created_at_idx (created_at)
      )`)
      );
      await _db.execute(
        sql.raw(`CREATE TABLE IF NOT EXISTS drafts (
        id int AUTO_INCREMENT NOT NULL, user_id int NOT NULL, kind varchar(32) NOT NULL DEFAULT 'note',
        title varchar(255) NOT NULL, body text NOT NULL, payload text NULL,
        created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id), KEY drafts_user_updated_idx (user_id, updated_at)
      )`)
      );
      await _db.execute(
        sql.raw(`CREATE TABLE IF NOT EXISTS report_scheduler_runs (
        id int AUTO_INCREMENT NOT NULL, report_date varchar(10) NOT NULL,
        status enum('running','success','failed') NOT NULL,
        started_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, completed_at timestamp NULL,
        result_summary text NULL, error_message text NULL,
        PRIMARY KEY (id), UNIQUE KEY report_scheduler_runs_report_date_unique (report_date),
        KEY report_scheduler_runs_status_idx (status), KEY report_scheduler_runs_completed_at_idx (completed_at)
      )`)
      );
      try {
        await _db.execute(
          sql.raw(
            `ALTER TABLE user_permissions ADD COLUMN allowed_warehouses VARCHAR(2000) NOT NULL DEFAULT '[]'`
          )
        );
      } catch (migrationError: any) {
        // A duplicate-column error is expected after the first successful boot.
        // Do not make authentication unavailable if an older MySQL variant rejects
        // the additive migration syntax; the application can still serve sessions.
        if (migrationError?.code === "ER_DUP_FIELDNAME") {
          try {
            await _db.execute(
              sql.raw(
                `ALTER TABLE user_permissions MODIFY COLUMN allowed_warehouses VARCHAR(2000) NOT NULL DEFAULT '[]'`
              )
            );
          } catch (upgradeError) {
            console.warn(
              "[Database] Warehouse permission column upgrade deferred:",
              upgradeError
            );
          }
        } else {
          console.warn(
            "[Database] Warehouse permission migration deferred:",
            migrationError?.message ?? migrationError
          );
        }
      }
      try {
        await _db.execute(
          sql.raw(
            `ALTER TABLE warehouses ADD COLUMN code_prefix INT NOT NULL DEFAULT 1`
          )
        );
      } catch (migrationError: any) {
        // العمود قد يكون أُضيف مسبقًا بواسطة Drizzle migration.
        if (migrationError?.code !== "ER_DUP_FIELDNAME") {
          console.warn(
            "[Database] Warehouse code prefix migration deferred:",
            migrationError?.message ?? migrationError
          );
        }
      }
      // إصلاح أذونات الإضافة القديمة بعد تفعيل عزل المشاريع. المخزن هو
      // المرجع المعتمد لمشروع الإضافة؛ العملية تكرارية ولا تحذف أو تنقل سجلات.
      try {
        await _db.execute(
          sql.raw(
            `UPDATE additions a
             INNER JOIN warehouses w ON w.id = a.warehouse_id
             SET a.project_id = w.project_id
             WHERE w.project_id IS NOT NULL
               AND (a.project_id IS NULL OR a.project_id <> w.project_id)`
          )
        );
      } catch (migrationError: any) {
        console.warn(
          "[Database] Addition project backfill deferred:",
          migrationError?.message ?? migrationError,
        );
      }
      // ترقية قواعد البيانات التي لم تطبق بعد حقول استلام الأصل/الإضافة.
      // كل عبارة مستقلة وقابلة لإعادة التشغيل؛ وجود العمود مسبقًا ليس خطأ.
      const additionIntakeMigrations = [
        `ALTER TABLE additions ADD COLUMN intake_type VARCHAR(32) NOT NULL DEFAULT 'purchase'`,
        `ALTER TABLE additions ADD COLUMN source_location VARCHAR(180) NULL`,
        `ALTER TABLE additions ADD COLUMN item_condition VARCHAR(64) NULL`,
        `ALTER TABLE additions ADD COLUMN notes TEXT NULL`,
      ];
      for (const migrationSql of additionIntakeMigrations) {
        try {
          await _db.execute(sql.raw(migrationSql));
        } catch (migrationError: any) {
          if (migrationError?.code !== "ER_DUP_FIELDNAME") {
            console.warn(
              "[Database] Addition intake migration deferred:",
              migrationError?.message ?? migrationError,
            );
          }
        }
      }
      try {
        await _db.execute(
          sql.raw(`UPDATE warehouses SET code_prefix = slot WHERE code_prefix = 1`)
        );
      } catch (migrationError: any) {
        console.warn(
          "[Database] Warehouse code prefix values migration deferred:",
          migrationError?.message ?? migrationError
        );
      }
      // بعض البيئات القديمة لم تشغّل migration مواصفات الأصناف. طبّق الأعمدة
      // بشكل مستقل حتى لا يتوقف حفظ صنف جديد بالكامل عند غياب عمود واحد.
      const itemSpecificationMigrations = [
        `ALTER TABLE items ADD COLUMN item_type ENUM('general','ceramic','marble') NULL DEFAULT 'general'`,
        `ALTER TABLE items ADD COLUMN size_length_cm DECIMAL(8,2) NULL`,
        `ALTER TABLE items ADD COLUMN size_width_cm DECIMAL(8,2) NULL`,
        `ALTER TABLE items ADD COLUMN tone VARCHAR(64) NULL`,
        `ALTER TABLE items ADD COLUMN thickness_cm DECIMAL(6,2) NULL`,
        `ALTER TABLE items ADD COLUMN spec_group_key VARCHAR(128) NULL`,
        `ALTER TABLE items ADD COLUMN tiles_per_carton DECIMAL(10,3) NULL`,
        `ALTER TABLE items ADD COLUMN area_per_carton DECIMAL(10,3) NULL`,
        `ALTER TABLE items ADD COLUMN cartons_per_pallet INT NULL`,
        `ALTER TABLE items ADD COLUMN item_status VARCHAR(64) NOT NULL DEFAULT 'جديد'`,
      ];
      for (const migrationSql of itemSpecificationMigrations) {
        try {
          await _db.execute(sql.raw(migrationSql));
        } catch (migrationError: any) {
          if (migrationError?.code !== "ER_DUP_FIELDNAME") {
            console.warn(
              "[Database] Item specification migration deferred:",
              migrationError?.message ?? migrationError,
            );
          }
        }
      }
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

export async function checkDatabaseReadiness() {
  const db = await getDb();
  if (!db || !_pool) return false;
  await _pool.query("SELECT 1");
  return true;
}

export async function closeDatabasePool() {
  const pool = _pool;
  _pool = null;
  _db = null;
  if (pool) await pool.end();
}

export async function requireDb() {
  const db = await getDb();
  if (!db) {
    throw new InventoryError("UNAVAILABLE", "قاعدة البيانات غير متاحة حالياً");
  }
  return db;
}

export async function getPool() {
  await getDb();
  if (!_pool) {
    throw new InventoryError("UNAVAILABLE", "اتصال قاعدة البيانات غير متاح");
  }
  return _pool;
}
