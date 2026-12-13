import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findChain, LIVE_CHAINS, MAINNET_IDS } from "../src/chains.ts";
import { chainOk, recordRun, summaryMarkdown, type ChainRun } from "../src/report.ts";
import { runChain } from "../src/scenario.ts";
import { startLocalChain, startRehearsalPaymaster } from "../src/local.ts";
import { scrubber } from "../src/util.ts";

const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as const;
const noAnvil = (() => { try { execFileSync("anvil", ["--version"], { stdio: "ignore" }); return false; } catch { return true; } })();

/** A JSON-RPC server that answers from a table. */
async function fakeRpc(answers: Record<string, unknown>) {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const call = JSON.parse(body);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(call.method in answers ? { jsonrpc: "2.0", id: call.id, result: answers[call.method] } : { jsonrpc: "2.0", id: call.id, error: { code: -32601, message: "no" } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}/v2/APIKEY-1234567890`, close: () => server.close() };
}

const opts = (scrub = (s: string) => s) => ({ mode: "live" as const, funderKey: KEY, scrub });

test("only the six test networks may run, and none is a main network", () => {
  assert.deepEqual(LIVE_CHAINS.map((c) => c.key).sort(), ["arbitrum-sepolia", "base-sepolia", "bnb-testnet", "ethereum-sepolia", "optimism-sepolia", "polygon-amoy"]);
  for (const c of LIVE_CHAINS) assert.ok(!MAINNET_IDS.has(c.id), c.key);
  for (const main of ["ethereum", "base", "polygon", "bnb", "arbitrum", "optimism"]) assert.throws(() => findChain(main), /not one of the test networks/);
});

test("a run stops, writes no transaction and says so when the RPC serves a main network", async () => {
  const rpc = await fakeRpc({ eth_chainId: "0x1" });
  try {
    const run = await runChain({ chain: findChain("base-sepolia"), rpcUrl: rpc.url }, opts());
    assert.equal(run.steps.length, 1);
    assert.equal(run.steps[0].status, "fail");
    assert.match(run.steps[0].detail!, /Refusing to run: the RPC serves chain 1, a main network/);
  } finally { rpc.close(); }
});

test("the wrong test network is named, and a funder with too little is skipped with the faucet", async () => {
  let rpc = await fakeRpc({ eth_chainId: "0x14a34" }); // Base Sepolia
  try {
    const run = await runChain({ chain: findChain("ethereum-sepolia"), rpcUrl: rpc.url }, opts());
    assert.match(run.steps[0].detail!, /serves chain 84532, but ethereum-sepolia is chain 11155111/);
  } finally { rpc.close(); }
  rpc = await fakeRpc({ eth_chainId: "0x14a34", eth_getBalance: "0x0" });
  try {
    const run = await runChain({ chain: findChain("base-sepolia"), rpcUrl: rpc.url }, opts());
    assert.match(run.skipped!, /the funder holds 0 ETH and a run needs 0.01\. Get free test coins at https:\/\//);
    assert.ok(chainOk(run), "too little funding is a skip, not a failure");
    assert.match(summaryMarkdown([run]), /skipped/);
  } finally { rpc.close(); }
});

test("secrets never reach the report, even in an error", async () => {
  const url = "http://127.0.0.1:1/v2/APIKEY-1234567890?apikey=QUERYKEY-9999999";
  const scrub = scrubber([KEY, KEY.slice(2), url]);
  const run = await runChain({ chain: findChain("base-sepolia"), rpcUrl: url }, opts(scrub));
  const text = JSON.stringify(run) + summaryMarkdown([run]);
  assert.equal(run.steps[0].status, "fail");
  for (const secret of ["APIKEY-1234567890", "QUERYKEY-9999999", KEY.slice(2)]) assert.ok(!text.includes(secret), `leaked ${secret.slice(0, 6)}...`);
  assert.ok(text.includes("[hidden]") || !/127\.0\.0\.1:1\/v2/.test(text));
  assert.equal(scrubber([KEY])("key " + KEY + " and " + KEY.slice(2)), "key [hidden] and [hidden]");
});

test("the record keeps the newest runs first and no more than asked", () => {
  const file = join(mkdtempSync(join(tmpdir(), "runs-")), "testnet-runs.md");
  const run: ChainRun = { chain: "base-sepolia", name: "Base Sepolia", chainId: 84532, mode: "live", startedAt: "x", steps: [{ name: "send", status: "pass", hash: "0xabc0000000", explorerUrl: "https://e.example/tx/0xabc", gasUsed: "21000" }] };
  for (let i = 1; i <= 4; i++) recordRun(file, [run], `run ${i}`, 3);
  const text = readFileSync(file, "utf8");
  assert.ok(text.startsWith("# Test network runs"));
  assert.deepEqual([...text.matchAll(/^## Run (.*)$/gm)].map((m) => m[1]), ["run 4", "run 3", "run 2"]);
  assert.match(text, /\[0xabc00000\.\.\.\]\(https:\/\/e\.example\/tx\/0xabc\)/);
});

test("the whole suite on a local Ethereum Sepolia: wallets, tokens, smart accounts, a paymaster, session keys, recovery", { skip: noAnvil && "anvil is not installed", timeout: 600_000 }, async (t) => {
  const local = await startLocalChain(11155111);
  const pm = await startRehearsalPaymaster(local.rpcUrl, 11155111, KEY);
  t.after(() => { local.stop(); pm.stop(); });
  const run = await runChain({ chain: findChain("ethereum-sepolia"), rpcUrl: local.rpcUrl, bundlerUrl: local.bundlerUrl, paymasterUrl: pm.url }, { ...opts(), mode: "local" });
  const failed = run.steps.filter((s) => s.status === "fail");
  assert.deepEqual(failed, [], JSON.stringify(failed));
  const passed = new Set(run.steps.filter((s) => s.status === "pass").map((s) => s.name));
  for (const name of [
    "create a wallet with split keys", "send native coin", "send an ERC-20 token (KAT)", "recover with the app piece and the backup, on a new device", "send again from the same address",
    "smart account: send native coin, deploying the account on the first send", "smart account: send an ERC-20 token (KAT)", "smart account: send again from the same address",
    "sponsored send through the paymaster", "session keys: send with the key and no device", "session keys: end the session and take the key off the account",
  ]) assert.ok(passed.has(name), `step did not pass: ${name}`);
});
