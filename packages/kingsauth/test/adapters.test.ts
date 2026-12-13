// One test suite every database adapter must pass. Each SQL adapter gets
// its own fresh, migrated Postgres database.
import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import type { StoreAdapter } from "../src/store.ts";
import { memoryAdapter, pgAdapter, prismaAdapter, drizzleAdapter, typeormAdapter } from "../src/adapters/index.ts";
import { freshDatabase, skipWithoutPostgres } from "./helpers/pg.ts";

const here = dirname(fileURLToPath(import.meta.url));

interface Harness {
  store: StoreAdapter;
  close(): Promise<void>;
}

type Factory = (url: string) => Promise<Harness>;

const sqlAdapters: Record<string, Factory> = {
  pg: async (url) => {
    const pool = new pg.Pool({ connectionString: url });
    return { store: pgAdapter(pool), close: () => pool.end() };
  },
  prisma: async (url) => {
    const client = join(here, "prisma", "client", "client.ts");
    if (!existsSync(client)) {
      execFileSync(join(here, "..", "..", "..", "node_modules", ".bin", "prisma"), ["generate", "--schema", join(here, "prisma", "schema.prisma")], { stdio: "ignore" });
    }
    const { PrismaClient } = await import(client);
    const { PrismaPg } = await import("@prisma/adapter-pg");
    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
    return { store: prismaAdapter(prisma), close: () => prisma.$disconnect() };
  },
  drizzle: async (url) => {
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const db = drizzle(url);
    return { store: drizzleAdapter(db), close: () => db.$client.end() };
  },
  typeorm: async (url) => {
    const { DataSource } = await import("typeorm");
    const ds = new DataSource({ type: "postgres", url });
    await ds.initialize();
    return { store: typeormAdapter(ds), close: () => ds.destroy() };
  },
};

const t0 = Date.UTC(2027, 0, 4, 9, 0, 0);
let n = 0;
const id = () => `id_${process.pid}_${++n}`;

function user(over: Record<string, unknown> = {}) {
  const i = id();
  return { id: i, email: `${i}@example.com`, name: "Ada", emailVerified: false, createdAt: t0, updatedAt: t0, ...over };
}

function contract(name: string, h: () => StoreAdapter, opts: { sql: boolean }) {
  test(`${name}: create and find keep every type`, async () => {
    const s = h();
    const u = await s.create("user", user({ emailVerified: true }));
    assert.equal(u.emailVerified, true);
    assert.equal(u.createdAt, t0);
    const found = await s.findOne("user", { email: u.email });
    assert.equal(found?.id, u.id);
    assert.equal(found?.createdAt, t0);
    assert.equal(found?.emailVerified, true);

    const ev = await s.create("audit_event", { id: id(), type: "test", metadata: JSON.stringify({ a: 1 }), createdAt: t0 });
    assert.deepEqual(JSON.parse(String(ev.metadata)), { a: 1 });
    assert.equal(ev.userId ?? null, null);
    assert.equal((await s.findOne("audit_event", { id: ev.id, userId: null }))?.id, ev.id);
  });

  test(`${name}: missing rows come back as null`, async () => {
    const s = h();
    assert.equal(await s.findOne("user", { email: "nobody@example.com" }), null);
    assert.equal(await s.update("user", { id: "missing" }, { name: "x" }), null);
    assert.equal(await s.consume("verification", { value: "missing" }), null);
  });

  test(`${name}: update and delete`, async () => {
    const s = h();
    const u = await s.create("user", user());
    const up = await s.update("user", { id: u.id }, { name: "Grace", updatedAt: t0 + 1000 });
    assert.equal(up?.name, "Grace");
    assert.equal(up?.updatedAt, t0 + 1000);
    await s.delete("user", { id: u.id });
    assert.equal(await s.findOne("user", { id: u.id }), null);
  });

  test(`${name}: values are data, never SQL`, async () => {
    const s = h();
    const evil = `x'); DROP TABLE "user"; --`;
    const u = await s.create("user", user({ name: evil }));
    assert.equal((await s.findOne("user", { name: evil, id: u.id }))?.name, evil);
    assert.equal(await s.findOne("user", { email: `' OR '1'='1` }), null);
    assert.ok(await s.findOne("user", { id: u.id }), "the table is still there");
  });

  test(`${name}: refuses unknown models, unknown fields and empty filters`, async () => {
    const s = h();
    await assert.rejects(s.findOne("user", { 'email" OR 1=1 --': "x" }), /unknown field/);
    await assert.rejects(s.findOne("pg_shadow", { id: "x" }), /unknown model/);
    await assert.rejects(s.delete("user", {}), /empty where/);
    await assert.rejects(s.update("user", {}, { name: "x" }), /empty where/);
  });

  test(`${name}: consume hands a row to exactly one caller`, async () => {
    const s = h();
    const v = { id: id(), identifier: "magic-link:a@example.com", value: "hash_" + id(), attempts: 0, createdAt: t0, expiresAt: t0 + 60_000 };
    await s.create("verification", v);
    const results = await Promise.all(Array.from({ length: 10 }, () => s.consume("verification", { value: v.value })));
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(results.find(Boolean)?.identifier, v.identifier);
    assert.equal(await s.findOne("verification", { value: v.value }), null);
  });

  test(`${name}: increment is atomic and creates the row`, async () => {
    const s = h();
    const key = "rl_" + id();
    const counts = await Promise.all(Array.from({ length: 20 }, () =>
      s.increment("rate_limit", key, "count", { expiresAt: t0 + 60_000 })));
    assert.deepEqual(counts.map((r) => r.count).sort((a, b) => Number(a) - Number(b)), Array.from({ length: 20 }, (_, i) => i + 1));
    const row = await s.findOne("rate_limit", { id: key });
    assert.equal(row?.count, 20);
    assert.equal(row?.expiresAt, t0 + 60_000);
  });

  test(`${name}: deleteExpired removes only expired rows`, async () => {
    const s = h();
    const a = "old_" + id(), b = "new_" + id();
    await s.increment("rate_limit", a, "count", { expiresAt: 1000 });
    await s.increment("rate_limit", b, "count", { expiresAt: 9e12 });
    const removed = await s.deleteExpired("rate_limit", 2000);
    assert.ok(removed >= 1);
    assert.equal(await s.findOne("rate_limit", { id: a }), null);
    assert.ok(await s.findOne("rate_limit", { id: b }));
  });

  test(`${name}: deleteBefore removes rows older than a time, by any time field`, async () => {
    const s = h();
    const old = "audit_old_" + id(), fresh = "audit_new_" + id();
    await s.create("audit_event", { id: old, type: "test.retention", createdAt: 1000 });
    await s.create("audit_event", { id: fresh, type: "test.retention", createdAt: 9e12 });
    assert.ok(await s.deleteBefore("audit_event", "createdAt", 2000) >= 1);
    assert.equal(await s.findOne("audit_event", { id: old }), null);
    assert.ok(await s.findOne("audit_event", { id: fresh }));
    await assert.rejects(s.deleteBefore("audit_event", "type", 2000));
    await assert.rejects(s.deleteBefore("audit_event", "nope", 2000));
  });

  test(`${name}: findMany pages in order, filters and counts`, async () => {
    const s = h();
    const tag = "list_" + id();
    for (let i = 0; i < 5; i++) {
      await s.create("audit_event", { id: `${tag}_${i}`, type: tag, userId: i % 2 ? "odd" : null, createdAt: t0 + (5 - i) * 1000 });
    }
    const all = await s.findMany("audit_event", { where: { type: tag }, orderBy: "createdAt", desc: true, limit: 10 });
    assert.deepEqual(all.map((r) => r.id), [0, 1, 2, 3, 4].map((i) => `${tag}_${i}`));
    const page = await s.findMany("audit_event", { where: { type: tag }, orderBy: "createdAt", limit: 2, offset: 1 });
    assert.deepEqual(page.map((r) => r.id), [`${tag}_3`, `${tag}_2`]);
    const old = await s.findMany("audit_event", { where: { type: tag }, before: { field: "createdAt", millis: t0 + 3000 }, limit: 10 });
    assert.deepEqual(old.map((r) => r.id).sort(), [`${tag}_3`, `${tag}_4`]);
    assert.equal((await s.findMany("audit_event", { where: { type: tag, userId: null }, limit: 10 })).length, 3);
    assert.equal(await s.count("audit_event", { type: tag }), 5);
    assert.equal(await s.count("audit_event", { type: tag, userId: "odd" }), 2);
    assert.ok(await s.count("audit_event") >= 5, "an empty where counts everything");
    assert.equal((await s.findMany("audit_event", { limit: 1 })).length, 1, "an empty where lists everything");
    // Hostile paging values are clamped, never passed through.
    assert.equal((await s.findMany("audit_event", { where: { type: tag }, limit: -5, offset: -1 })).length, 1);
    assert.equal((await s.findMany("audit_event", { where: { type: tag }, limit: "2; select 1" as any })).length, 1);
    await assert.rejects(s.findMany("audit_event", { where: {}, orderBy: 'id" desc; --', limit: 1 }), /unknown field/);
    await assert.rejects(s.findMany("audit_event", { before: { field: "type", millis: 1 }, limit: 1 }), /not a time field/);
  });

  if (opts.sql) {
    test(`${name}: database rules hold`, async () => {
      const s = h();
      const u = await s.create("user", user());
      await assert.rejects(s.create("user", user({ email: u.email })), "email is unique");
      await s.create("session", { id: id(), userId: u.id, tokenHash: "th_" + id(), createdAt: t0, lastActiveAt: t0, expiresAt: t0 + 1 });
      await s.delete("user", { id: u.id });
      assert.equal(await s.findOne("session", { userId: u.id }), null, "sessions go with their user");
    });
  }
}

describe("memory adapter", () => {
  const store = memoryAdapter();
  contract("memory", () => store, { sql: false });
});

for (const [name, make] of Object.entries(sqlAdapters)) {
  describe(`${name} adapter`, { skip: skipWithoutPostgres }, () => {
    let harness: Harness;
    let drop: () => Promise<void>;
    before(async () => {
      const db = await freshDatabase();
      drop = db.drop;
      harness = await make(db.url);
    });
    after(async () => {
      await harness?.close();
      await drop?.();
    });
    contract(name, () => harness.store, { sql: true });
  });
}
