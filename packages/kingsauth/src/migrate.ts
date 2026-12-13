// Versioned SQL migrations. Files live in migrations/ as NNNN_name.sql and
// are applied in order, each in its own transaction, under an advisory lock
// so two deploys cannot migrate at once. Every applied file is recorded with
// its checksum; an edited file is reported, never silently re-run.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { schema } from "./schema.ts";

export const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

export interface Migration {
  version: string;
  name: string;
  sql: string;
  checksum: string;
}

export function listMigrations(dir = migrationsDir): Migration[] {
  return readdirSync(dir)
    .filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f))
    .sort()
    .map((file) => {
      const sql = readFileSync(join(dir, file), "utf8");
      return {
        version: file.slice(0, 4),
        name: file.slice(5, -4),
        sql,
        checksum: createHash("sha256").update(sql).digest("hex"),
      };
    });
}

/** A single connection (pg Client or PoolClient). Migrations need one connection for transactions. */
export interface MigrationClient {
  query(text: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

const LOCK_KEY = 7_265_243_901; // fixed key for pg_advisory_lock, "kingsauth migrate"

const TRACKING = `CREATE TABLE IF NOT EXISTS "kingsauth_migrations" (
  "version"    text PRIMARY KEY,
  "name"       text NOT NULL,
  "checksum"   text NOT NULL,
  "applied_at" timestamptz NOT NULL DEFAULT now()
)`;

export interface MigrationStatus {
  applied: { version: string; name: string }[];
  pending: Migration[];
  /** Applied files whose content has since changed. */
  changed: string[];
}

export async function migrationStatus(client: MigrationClient, all = listMigrations()): Promise<MigrationStatus> {
  const exists = await client.query(`SELECT to_regclass('public.kingsauth_migrations') IS NOT NULL AS ok`);
  const rows: { version: string; name: string; checksum: string }[] = exists.rows[0]?.ok
    ? (await client.query(`SELECT "version", "name", "checksum" FROM "kingsauth_migrations" ORDER BY "version"`)).rows
    : [];
  const done = new Map(rows.map((r) => [r.version, r]));
  return {
    applied: rows.map((r) => ({ version: r.version, name: r.name })),
    pending: all.filter((m) => !done.has(m.version)),
    changed: all.filter((m) => done.has(m.version) && done.get(m.version)!.checksum !== m.checksum).map((m) => m.version),
  };
}

/** Applies every pending migration. Returns the ones applied. */
export async function migrate(client: MigrationClient, all = listMigrations()): Promise<Migration[]> {
  await client.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);
  try {
    await client.query(TRACKING);
    const status = await migrationStatus(client, all);
    if (status.changed.length) {
      throw new Error(
        `kingsauth: migration ${status.changed.join(", ")} was changed after it was applied. ` +
          "Restore the original file and add a new numbered migration instead.",
      );
    }
    for (const m of status.pending) {
      await client.query("BEGIN");
      try {
        await client.query(m.sql);
        await client.query(
          `INSERT INTO "kingsauth_migrations" ("version", "name", "checksum") VALUES ($1, $2, $3)`,
          [m.version, m.name, m.checksum],
        );
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`kingsauth: migration ${m.version}_${m.name} failed: ${(err as Error).message}`);
      }
    }
    return status.pending;
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]);
  }
}

export interface SchemaState extends MigrationStatus {
  /** Columns KingsAuth needs that the database does not have ("table.column"). */
  missing: string[];
  /** True when the database cannot serve this version of KingsAuth. */
  behind: boolean;
}

/**
 * Reads the schema and says whether it is behind. Reads only. A database
 * whose tables are in place but were made another way (your ORM's own
 * migrations) is not behind: only missing columns or a pending migration
 * with missing columns count, and an edited migration file.
 */
export async function schemaState(client: MigrationClient, all = listMigrations()): Promise<SchemaState> {
  const status = await migrationStatus(client, all);
  const missing: string[] = [];
  for (const m of Object.values(schema)) {
    const { rows } = await client.query(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`, [m.table]);
    const have = new Set(rows.map((r: any) => r.column_name));
    for (const fd of Object.values(m.fields)) if (!have.has(fd.column)) missing.push(`${m.table}.${fd.column}`);
  }
  return { ...status, missing, behind: status.changed.length > 0 || missing.length > 0 };
}
