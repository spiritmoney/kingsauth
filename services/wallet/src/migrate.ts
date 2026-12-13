// Applies the files in migrations/ (NNNN_name.sql) in order, once each. The
// versions applied are kept in `schema_migrations` with a checksum, so an
// edited file is reported instead of silently skipped. A lock makes several
// instances starting together safe: one runs the migrations, the others wait.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import type { Logger } from "./log.ts";

interface Client { query(text: string, values?: unknown[]): Promise<{ rows: any[] }>; release(): void }
interface Pool { connect(): Promise<Client> }

const LOCK_ID = 7_302_100_001; // any number all instances share
export const migrationsDir = new URL("../migrations/", import.meta.url);

export function listMigrations(dir: URL = migrationsDir) {
  return readdirSync(dir)
    .filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f))
    .sort()
    .map((f) => {
      const sql = readFileSync(new URL(f, dir), "utf8");
      return { version: f.replace(/\.sql$/, ""), sql, checksum: createHash("sha256").update(sql).digest("hex") };
    });
}

export async function migrate(pool: Pool, log?: Logger, dir: URL = migrationsDir): Promise<string[]> {
  const files = listMigrations(dir);
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query("SELECT pg_advisory_lock($1)", [LOCK_ID]);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const have = new Map<string, string>((await client.query("SELECT version, checksum FROM schema_migrations")).rows.map((r) => [r.version, r.checksum]));
    for (const m of files) {
      const was = have.get(m.version);
      if (was) {
        if (was !== m.checksum) throw new Error(`Migration ${m.version} was changed after it was applied. Restore the file and add a new migration instead.`);
        continue;
      }
      await client.query("BEGIN");
      try {
        await client.query(m.sql);
        await client.query("INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)", [m.version, m.checksum]);
        await client.query("COMMIT");
      } catch (e) {
        await client.query("ROLLBACK").catch(() => {});
        throw new Error(`Migration ${m.version} failed: ${(e as Error).message}`);
      }
      applied.push(m.version);
      log?.info("migration applied", { version: m.version });
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [LOCK_ID]).catch(() => {});
    client.release();
  }
  return applied;
}
