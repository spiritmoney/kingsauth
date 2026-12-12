// Test databases. Set KINGSAUTH_TEST_DATABASE_URL to a Postgres server you
// can create databases on (scripts/test-db.sh starts a throwaway one). Each
// call makes a fresh, migrated database and drops it afterwards.
import { randomBytes } from "node:crypto";
import pg from "pg";
import { migrate } from "../../src/migrate.ts";

export const testDatabaseURL = process.env.KINGSAUTH_TEST_DATABASE_URL;

export const skipWithoutPostgres = testDatabaseURL
  ? false
  : "set KINGSAUTH_TEST_DATABASE_URL (see scripts/test-db.sh) to run the Postgres tests";

export async function freshDatabase(migrated = true): Promise<{ url: string; drop: () => Promise<void> }> {
  const name = "kingsauth_test_" + randomBytes(6).toString("hex");
  const admin = new pg.Client({ connectionString: testDatabaseURL });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  await admin.end();
  const url = new URL(testDatabaseURL!);
  url.pathname = "/" + name;
  if (migrated) {
    const c = new pg.Client({ connectionString: url.toString() });
    await c.connect();
    await migrate(c);
    await c.end();
  }
  return {
    url: url.toString(),
    drop: async () => {
      const a = new pg.Client({ connectionString: testDatabaseURL });
      await a.connect();
      await a.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await a.end();
    },
  };
}
