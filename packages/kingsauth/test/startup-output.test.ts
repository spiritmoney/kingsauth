// What KingsAuth prints when it starts: the exact text, in a real process, before
// any request; and that docs/start-up-checks.md lists every message.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { kingsAuth, memoryAdapter } from "../src/index.ts";
import { formatFailures, StartupError } from "../src/startup.ts";
import { settingFailures } from "../src/cli/wallet-checks.ts";

const here = dirname(fileURLToPath(import.meta.url));
const index = join(here, "..", "src", "index.ts");
const docs = readFileSync(join(here, "..", "..", "..", "docs", "start-up-checks.md"), "utf8");
const key = "k".repeat(40);
const base = { baseURL: "http://localhost:3000", secret: "s".repeat(40), trustedOrigins: ["http://localhost:3000"], database: memoryAdapter(), maintenance: false };

describe("the failure text", () => {
  test("one reason and one fix per problem, exactly", () => {
    assert.equal(formatFailures([{ message: "BASE_SEPOLIA_RPC_URL is empty.", fix: "Wallets on base-sepolia need an RPC address." }]),
      "✗ kingsauth can't start\n\n  BASE_SEPOLIA_RPC_URL is empty.\n  Wallets on base-sepolia need an RPC address.");
    assert.throws(() => kingsAuth({ ...base, wallets: { walletKey: key, chains: { "base-sepolia": { rpcUrl: undefined } } } }), (e: Error) => {
      assert.ok(e instanceof StartupError);
      assert.equal(e.message, "✗ kingsauth can't start\n\n  BASE_SEPOLIA_RPC_URL is empty.\n  Wallets on base-sepolia need an RPC address.");
      assert.equal(e.stack, e.message, "no stack trace under the message");
      return true;
    });
  });

  test("several problems are listed together, each with its own fix", () => {
    assert.throws(() => kingsAuth({ ...base, wallets: { chains: { base: { rpcUrl: "https://x.example" }, "base-sepolia": {} } } }), (e: Error) => {
      assert.equal(e.message.split("\n\n").length, 4, e.message);
      assert.match(e.message, /wallets\.walletKey is empty\.\n {2}Write walletKey/);
      assert.match(e.message, /"base" is a main network\.\n {2}Wallets run on test networks until the audit\./);
      assert.match(e.message, /BASE_SEPOLIA_RPC_URL is empty\./);
      return true;
    });
  });

  test("every settings message is in the docs page, with its fix", () => {
    const cases: Record<string, any>[] = [
      { chains: { "base-sepolia": { rpcUrl: "https://x.example" } } },
      { walletKey: "short", chains: { "base-sepolia": { rpcUrl: "https://x.example" } } },
      { walletKey: "s".repeat(40), chains: { "base-sepolia": { rpcUrl: "https://x.example" } } },
      { walletKey: key, chains: {} },
      { walletKey: key, chains: { base: { rpcUrl: "https://x.example" } } },
      { walletKey: key, chains: { nowhere: { rpcUrl: "https://x.example" } } },
      { walletKey: key, chains: { "base-sepolia": {} } },
      { walletKey: key, chains: { "base-sepolia": { rpcUrl: "http://x.example" } } },
    ];
    const generic = (t: string) => t.replace(/"(base|nowhere)"/g, '"<chain>"').replace(/BASE_SEPOLIA/g, "<CHAIN>").replace(/for base-sepolia/g, "for <chain>").replace(/on base-sepolia/g, "on <chain>").replace(/Use one of: .*$/, "Use one of the supported keys, which the message lists.");
    for (const c of cases) {
      for (const f of settingFailures(c, "s".repeat(40))) {
        assert.ok(docs.includes(generic(f.message)), `docs miss: ${f.message}`);
        const firstSentence = generic(f.fix).split(". ")[0].replace(/\.$/, "");
        assert.ok(docs.replace(/`/g, "").includes(firstSentence.replace(/`/g, "").slice(0, 40)), `docs miss the fix for: ${f.message} (${firstSentence})`);
      }
    }
  });
});

function script(dir: string, body: string): string {
  const file = join(dir, "server.mjs");
  writeFileSync(file, `import { createServer } from "node:http";
import { kingsAuth, memoryAdapter } from ${JSON.stringify(index)};
${body}
createServer(() => {}).listen(0);
`);
  return file;
}
const settings = (rpc: string) => `export const auth = kingsAuth({ baseURL: "http://localhost:3000", secret: "s".repeat(40), trustedOrigins: ["http://localhost:3000"], database: memoryAdapter(), maintenance: false,
  wallets: { walletKey: "k".repeat(40), chains: { "base-sepolia": { rpcUrl: ${rpc} } } } });`;

/** Runs a server file, collecting its output, until `until` matches or time runs out. */
function runServer(file: string, until: RegExp, env: Record<string, string> = {}): Promise<{ out: string; code: number | null }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [file], { env: { PATH: process.env.PATH ?? "", ...env } });
    let out = "";
    const done = () => { clearTimeout(timer); child.kill(); resolve({ out, code: child.exitCode }); };
    const timer = setTimeout(done, 15000);
    const take = (b: Buffer) => { out += b.toString(); if (until.test(out)) setTimeout(done, 50); };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.on("exit", () => { clearTimeout(timer); resolve({ out, code: child.exitCode }); });
  });
}

describe("a real server process, before any request", () => {
  const dir = mkdtempSync(join(tmpdir(), "kingsauth-start-"));

  test("a missing RPC address stops the process with the reason and the fix", async () => {
    const r = await runServer(script(dir, settings("process.env.BASE_SEPOLIA_RPC_URL")), /need an RPC address/);
    assert.match(r.out, /✗ kingsauth can't start\n\n {2}BASE_SEPOLIA_RPC_URL is empty\.\n {2}Wallets on base-sepolia need an RPC address\./);
    assert.doesNotMatch(r.out, /\n\s+at /, "no stack trace");
  });

  test("an address for another network is reported when the app starts, and the process keeps running", async () => {
    const rpc = await fakeRpc(1);
    try {
      const r = await runServer(script(dir, settings("process.env.BASE_SEPOLIA_RPC_URL")), /is chain 84532/, { BASE_SEPOLIA_RPC_URL: rpc.url });
      assert.match(r.out, /✗ kingsauth can't start\n\n {2}The RPC at http:\/\/127\.0\.0\.1:\d+ serves chain 1, but base-sepolia is chain 84532\./);
      assert.equal(r.code, null, "still running");
    } finally { rpc.close(); }
  });

  test("when everything is right it prints one line", async () => {
    const rpc = await fakeRpc(84532);
    try {
      const r = await runServer(script(dir, settings("process.env.BASE_SEPOLIA_RPC_URL")), /kingsauth ready/, { BASE_SEPOLIA_RPC_URL: rpc.url });
      assert.equal(r.out.trim(), "✓ kingsauth ready");
    } finally { rpc.close(); }
  });
});

function fakeRpc(chainId: number): Promise<{ url: string; close(): void }> {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const call = JSON.parse(body || "{}");
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ jsonrpc: "2.0", id: call.id, result: "0x" + chainId.toString(16) }));
      });
    }).listen(0, "127.0.0.1", () => {
      const port = (server.address() as { port: number }).port;
      resolve({ url: `http://127.0.0.1:${port}`, close: () => server.close() });
    });
  });
}
