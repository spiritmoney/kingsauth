// Next.js: `kingsauth init` writes instrumentation.ts, and Next calls register() when the
// server starts, so a wrong setting is reported when `npm run dev` starts, before any
// request. Next, React and the kingsauth package come from this repository's node_modules,
// so the app is made inside the repository. Needs built output (npm run build).
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "../src/cli/main.ts";
import { freePort } from "./helpers/ports.ts";
import { freshDatabase, skipWithoutPostgres } from "./helpers/pg.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..", "..");
const nextBin = join(repo, "node_modules", "next", "dist", "bin", "next");
let dir = "";

before(async () => {
  dir = mkdtempSync(join(repo, ".tmp-next-startup-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "next-app", private: true, type: "module", dependencies: { next: "*", react: "*", "react-dom": "*", kingsauth: "*", pg: "*" } }));
  mkdirSync(join(dir, "app"));
  writeFileSync(join(dir, "app", "layout.js"), "export default function Layout({ children }) { return <html><body>{children}</body></html>; }\n");
  writeFileSync(join(dir, "app", "page.js"), "export default function Page() { return <p>hi</p>; }\n");
  // kingsauth is a linked package of this repository, which loads its own .wasm files: keep it external.
  writeFileSync(join(dir, "next.config.mjs"), `export default {
  serverExternalPackages: ["kingsauth", "pg"],
  webpack(config, { isServer }) {
    if (isServer) config.externals = [({ request }, done) => (request && /^kingsauth(\\/|$)/.test(request) ? done(null, \`module \${request}\`) : done()), ...[config.externals ?? []].flat()];
    return config;
  },
};\n`);
  const code = await main(["init", "--yes", "--no-install", "--framework", "next", "--wallet-chains", "base-sepolia", "--cwd", dir], { out: () => {}, err: () => {} });
  assert.equal(code, 0);
});
after(() => rmSync(dir, { recursive: true, force: true }));

/** Starts `next dev` and resolves with its output once `until` shows up. The page is never requested. */
function dev(port: number, env: Record<string, string>, until: RegExp): Promise<string> {
  return new Promise((resolve) => {
    const child: ChildProcess = spawn(process.execPath, [nextBin, "dev", "--webpack", "--port", String(port)], {
      cwd: dir, detached: true,
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", NEXT_TELEMETRY_DISABLED: "1", ...env },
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

describe("Next.js dev server", () => {
  const settings = { KINGSAUTH_SECRET: "s".repeat(40), KINGSAUTH_WALLET_KEY: "k".repeat(40) };

  test("a missing RPC address is reported when the server starts, before any request", { timeout: 120_000 }, async () => {
    const out = await dev(await freePort(), { ...settings, DATABASE_URL: "postgres://nobody@127.0.0.1:1/none" }, /Wallets on base-sepolia need an RPC address/);
    assert.match(out, /✗ kingsauth can't start/);
    assert.match(out, /BASE_SEPOLIA_RPC_URL is empty\./);
    assert.match(out, /Wallets on base-sepolia need an RPC address\./);
  });

  test("an address for another network is reported at start-up too", { timeout: 120_000 }, async () => {
    const rpc = await fakeRpc(1);
    try {
      const out = await dev(await freePort(), { ...settings, DATABASE_URL: "postgres://nobody@127.0.0.1:1/none", BASE_SEPOLIA_RPC_URL: rpc.url }, /is chain 84532/);
      assert.match(out, /serves chain 1, but base-sepolia is chain 84532\./);
    } finally { rpc.close(); }
  });

  test("with the right settings it says ready when the server starts", { skip: skipWithoutPostgres, timeout: 120_000 }, async () => {
    const rpc = await fakeRpc(84532);
    const db = await freshDatabase(false);
    try {
      const out = await dev(await freePort(), { ...settings, DATABASE_URL: db.url, BASE_SEPOLIA_RPC_URL: rpc.url }, /kingsauth ready|can't start/);
      assert.match(out, /✓ kingsauth ready/);
    } finally { rpc.close(); await db.drop(); }
  });
});
