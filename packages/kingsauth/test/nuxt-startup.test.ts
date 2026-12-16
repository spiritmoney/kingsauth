// A second framework with a start-up hook: Nuxt. `kingsauth init` writes a server plugin, and
// Nuxt loads server plugins when `nuxt dev` starts, so a wrong setting is reported then and
// not on the first request. This test installs Nuxt (a minute or so, and the network), so it
// runs when KINGSAUTH_FRAMEWORK_TESTS=1 (CI sets it). It needs built output (npm run build).
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "../src/cli/main.ts";
import { freePort } from "./helpers/ports.ts";
import { freshDatabase, skipWithoutPostgres } from "./helpers/pg.ts";

const skip = process.env.KINGSAUTH_FRAMEWORK_TESTS === "1" ? false : "set KINGSAUTH_FRAMEWORK_TESTS=1 to install Nuxt and run this";
const here = dirname(fileURLToPath(import.meta.url));
const pkgDir = join(here, "..");
const repo = join(pkgDir, "..", "..");
let dir = "";

before(() => {
  if (skip) return;
  dir = mkdtempSync(join(tmpdir(), "kingsauth-nuxt-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "nuxt-app", private: true, type: "module", dependencies: { nuxt: "^4", vue: "^3" } }));
  const r = spawnSync("npm", ["install", "--no-audit", "--no-fund"], { cwd: dir, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  // The packages of this repository, as an app would have installed them.
  symlinkSync(pkgDir, join(dir, "node_modules", "kingsauth"));
  symlinkSync(join(repo, "node_modules", "pg"), join(dir, "node_modules", "pg"));
  mkdirSync(join(dir, "app"));
  writeFileSync(join(dir, "app", "app.vue"), "<template><div>hi</div></template>\n");
  writeFileSync(join(dir, "nuxt.config.ts"), `export default defineNuxtConfig({ compatibilityDate: "2025-01-01", telemetry: false, nitro: { externals: { external: ["kingsauth", "pg"] } } });\n`);
});

/** Starts `nuxt dev` and resolves with its output once `until` shows up, or after the time is up. The page is never requested. */
function dev(port: number, env: Record<string, string>, until: RegExp): Promise<string> {
  return new Promise((resolve) => {
    const child: ChildProcess = spawn("npx", ["nuxt", "dev", "--port", String(port)], {
      cwd: dir, detached: true,
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...env },
    });
    let out = "";
    const stop = () => { clearTimeout(timer); try { process.kill(-child.pid!); } catch { /* gone */ } resolve(out); };
    const timer = setTimeout(stop, 90_000);
    const take = (b: Buffer) => { out += b.toString(); if (until.test(out)) setTimeout(stop, 200); };
    child.stdout!.on("data", take);
    child.stderr!.on("data", take);
  });
}

function fakeRpc(chainId: number): Promise<{ url: string; close(): void }> {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ jsonrpc: "2.0", id: JSON.parse(body || "{}").id, result: "0x" + chainId.toString(16) }));
      });
    }).listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, close: () => server.close() }));
  });
}

describe("Nuxt", { skip }, () => {
  const settings = { KINGSAUTH_SECRET: "s".repeat(40), KINGSAUTH_WALLET_KEY: "k".repeat(40) };

  test("init writes the server plugin; a missing RPC address is reported when the dev server starts", { timeout: 300_000 }, async () => {
    const r = await main(["init", "--yes", "--no-install", "--framework", "nuxt", "--wallet-chains", "base-sepolia", "--cwd", dir], { out: () => {}, err: () => {} });
    assert.equal(r, 0);
    const out = await dev(await freePort(), { ...settings, DATABASE_URL: "postgres://nobody@127.0.0.1:1/none" }, /Wallets on base-sepolia need an RPC address/);
    assert.match(out, /✗ kingsauth can't start/);
    assert.match(out, /BASE_SEPOLIA_RPC_URL is empty\./);
    assert.match(out, /Wallets on base-sepolia need an RPC address\./);
  });

  test("with the right settings it says ready when the dev server starts", { skip: skipWithoutPostgres, timeout: 300_000 }, async () => {
    const rpc = await fakeRpc(84532);
    const db = await freshDatabase(false);
    try {
      const out = await dev(await freePort(), { ...settings, DATABASE_URL: db.url, BASE_SEPOLIA_RPC_URL: rpc.url }, /kingsauth ready|can't start/);
      assert.match(out, /✓ kingsauth ready/);
    } finally {
      rpc.close();
      await db.drop();
    }
  });
});

