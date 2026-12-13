// CI starts a Postgres service and sets DATABASE_URL. Until the Postgres
// adapter lands, this only proves the service is reachable, so the adapter's
// tests can rely on it from day one. Skipped when DATABASE_URL is not set.
import { test } from "node:test";
import assert from "node:assert/strict";
import { connect } from "node:net";

test("the Postgres service answers", { skip: !process.env.DATABASE_URL && "DATABASE_URL is not set" }, async () => {
  const url = new URL(process.env.DATABASE_URL!);
  await new Promise<void>((resolve, reject) => {
    const socket = connect({ host: url.hostname, port: Number(url.port || 5432) }, () => { socket.end(); resolve(); });
    socket.setTimeout(5000, () => { socket.destroy(); reject(new Error("timed out")); });
    socket.on("error", reject);
  });
  assert.ok(true);
});
