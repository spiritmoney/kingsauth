import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import pg from "pg";
import { memoryStore, pgStore, type Store } from "../src/store.ts";

async function contract(store: Store) {
  await store.put("t", "a", { x: 1, who: "ada" });
  assert.deepEqual(await store.get("t", "a"), { x: 1, who: "ada" });
  assert.equal(await store.get("t", "missing"), null);
  assert.equal(await store.insertOnce("t", "a", { x: 2 }), false, "an existing id is not replaced");
  assert.equal(await store.insertOnce("t", "b", { x: 2, who: "ada" }), true);
  assert.equal(await store.patch("t", "a", { x: 3 }), true);
  assert.equal(await store.patch("t", "zzz", { x: 3 }), false);
  assert.deepEqual((await store.get("t", "a"))?.x, 3);
  assert.equal(await store.count("t", { who: "ada" }), 2);
  assert.deepEqual((await store.find("t", { x: 2 })).map((r) => r.id), ["b"]);
  assert.equal((await store.find("other", {})).length, 0, "kinds are separate");
  await store.delete("t", "a");
  assert.equal(await store.count("t", {}), 1);
  await store.ping();
}

test("the memory store keeps the contract", async () => { await contract(memoryStore()); });

test("the Postgres store keeps the same contract", async (t) => {
  const url = process.env.KINGSAUTH_TEST_DATABASE_URL;
  if (!url) return t.skip("no KINGSAUTH_TEST_DATABASE_URL");
  const schema = "walletsvc_" + Math.random().toString(36).slice(2, 8);
  const pool = new pg.Pool({ connectionString: url, max: 2 });
  try {
    await pool.query(`CREATE SCHEMA ${schema}`);
    const client = await pool.connect();
    try {
      await client.query(`SET search_path TO ${schema}`);
      await client.query(readFileSync(new URL("../migrations/0001_doc.sql", import.meta.url), "utf8"));
      await contract(pgStore(client));
    } finally { client.release(); }
  } finally {
    await pool.query(`DROP SCHEMA ${schema} CASCADE`);
    await pool.end();
  }
});
