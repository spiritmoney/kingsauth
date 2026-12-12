import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { listMigrations, migrate, migrationStatus } from "../src/migrate.ts";
import { schema } from "../src/schema.ts";
import { freshDatabase, skipWithoutPostgres } from "./helpers/pg.ts";

const pgType: Record<string, string> = {
  string: "text", boolean: "boolean", integer: "integer", bigint: "bigint", timestamp: "timestamp with time zone", json: "jsonb",
};

test("migration files are numbered without gaps", () => {
  const all = listMigrations();
  assert.ok(all.length > 0);
  all.forEach((m, i) => assert.equal(Number(m.version), i + 1));
});

test("migrations create exactly the tables and columns in schema.ts", { skip: skipWithoutPostgres }, async () => {
  const db = await freshDatabase();
  const c = new pg.Client({ connectionString: db.url });
  await c.connect();
  try {
    for (const model of Object.values(schema)) {
      const { rows } = await c.query(
        `SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
        [model.table],
      );
      const cols = new Map(rows.map((r) => [r.column_name, r]));
      assert.equal(cols.size, Object.keys(model.fields).length, `${model.table}: column count`);
      for (const fd of Object.values(model.fields)) {
        const col = cols.get(fd.column);
        assert.ok(col, `${model.table}.${fd.column} exists`);
        assert.equal(col.data_type, pgType[fd.type], `${model.table}.${fd.column} type`);
        assert.equal(col.is_nullable === "YES", !!fd.optional, `${model.table}.${fd.column} nullability`);
      }
    }
  } finally {
    await c.end();
    await db.drop();
  }
});

test("migrate is safe to run again and at the same time", { skip: skipWithoutPostgres }, async () => {
  const db = await freshDatabase(false);
  const clients = [new pg.Client({ connectionString: db.url }), new pg.Client({ connectionString: db.url })];
  await Promise.all(clients.map((c) => c.connect()));
  try {
    const [a, b] = await Promise.all(clients.map((c) => migrate(c)));
    assert.equal(a.length + b.length, listMigrations().length, "each file applied once");
    assert.deepEqual(await migrate(clients[0]), []);
    const status = await migrationStatus(clients[0]);
    assert.equal(status.pending.length, 0);
  } finally {
    await Promise.all(clients.map((c) => c.end()));
    await db.drop();
  }
});

test("an edited migration is reported, not re-run", { skip: skipWithoutPostgres }, async () => {
  const db = await freshDatabase();
  const c = new pg.Client({ connectionString: db.url });
  await c.connect();
  try {
    const edited = listMigrations().map((m, i) => (i === 0 ? { ...m, checksum: "edited" } : m));
    assert.deepEqual((await migrationStatus(c, edited)).changed, ["0001"]);
    await assert.rejects(migrate(c, edited), /changed after it was applied/);
  } finally {
    await c.end();
    await db.drop();
  }
});
