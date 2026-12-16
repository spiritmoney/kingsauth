// The smallest setup that works, on a local Anvil chain posing as a test network:
// a wallet key and one chain with an rpcUrl. From start-up to a created wallet to a send.
// Needs Anvil (Foundry) on the PATH. CI installs it and sets KINGSAUTH_REQUIRE_ANVIL=1.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { kingsAuth, memoryAdapter } from "../src/index.ts";
import { createClient, KingsAuthError, memoryStorage } from "../src/client/index.ts";
import { freePort } from "./helpers/ports.ts";

const origin = "http://localhost:3000";
const have = spawnSync("anvil", ["--version"]).status === 0;
const skip = have ? false : process.env.KINGSAUTH_REQUIRE_ANVIL ? undefined : "needs anvil (Foundry) in PATH";
const procs: ChildProcess[] = [];

// Chosen in before(): a fixed port is taken when an earlier run left an Anvil behind, and then this test talks to a chain with someone else's balances.
const ports = { "base-sepolia": 0, "arbitrum-sepolia": 0 };
const ids = { "base-sepolia": 84532, "arbitrum-sepolia": 421614 } as const;
const rpc = (chain: keyof typeof ports, method: string, params: unknown[]) =>
  fetch(`http://127.0.0.1:${ports[chain]}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((r) => r.json() as Promise<any>);

async function mined(chain: keyof typeof ports, hash: string) {
  for (let i = 0; i < 100; i++) {
    const r = (await rpc(chain, "eth_getTransactionReceipt", [hash])).result;
    if (r) return r;
    await new Promise((res) => setTimeout(res, 50));
  }
  throw new Error("the transaction was not mined within 5 seconds");
}

before(async () => {
  if (skip !== false) return;
  for (const c of Object.keys(ports) as (keyof typeof ports)[]) ports[c] = await freePort();
  for (const c of Object.keys(ports) as (keyof typeof ports)[]) {
    procs.push(spawn("anvil", ["--chain-id", String(ids[c]), "--port", String(ports[c]), "--silent"], { stdio: "ignore" }));
  }
  for (const c of Object.keys(ports) as (keyof typeof ports)[]) {
    for (let i = 0; i < 100; i++) {
      try { await rpc(c, "eth_chainId", []); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
  }
});
after(() => { for (const p of procs) p.kill(); });

function app(chains: (keyof typeof ports)[]) {
  return kingsAuth({
    baseURL: origin, secret: "s".repeat(40), trustedOrigins: [origin], database: memoryAdapter(),
    emailAndPassword: { enabled: true }, password: { breachCheck: false }, maintenance: false,
    wallets: {
      walletKey: "w".repeat(40),
      chains: Object.fromEntries(chains.map((c) => [c, { rpcUrl: `http://127.0.0.1:${ports[c]}` }])),
    },
  });
}

/** A browser's view of the app: cookies kept, every call goes to the handler, nothing else configured. */
async function browser(auth: ReturnType<typeof kingsAuth>, backup?: Parameters<typeof createClient>[0] extends infer O ? (O extends { backup?: infer B } ? B : never) : never) {
  let cookie = "";
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    if (cookie) headers.set("cookie", cookie);
    headers.set("origin", origin);
    const res = await auth.handler(new Request(String(input), { ...init, headers }));
    const set = res.headers.getSetCookie().map((c) => c.split(";")[0]).find((c) => c.startsWith("kingsauth.session="));
    if (set) cookie = set;
    return res;
  }) as typeof fetch;
  const email = `p${Math.random().toString(36).slice(2)}@example.com`;
  const up = await fetcher(origin + "/api/auth/sign-up/email", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "a long passphrase" }) });
  assert.equal(up.status, 200);
  const files: any[] = [];
  const client = createClient({
    baseURL: origin, fetch: fetcher, storage: memoryStorage(),
    backup: backup ?? { passphrase: () => "a backup passphrase!", saveFile: (f) => { files.push(f); }, loadFile: () => files[files.length - 1] },
  });
  return { client, files, fetcher };
}

test("minimal config: start, ensure() makes the wallet, and it sends", { skip }, async () => {
  const auth = app(["base-sepolia"]);
  await auth.ready();
  const { client, files } = await browser(auth);

  // No chain named: the app has exactly one turned on. wallet.wasm came from the handler.
  const w = await client.wallet.ensure();
  assert.equal(w.chain, "base-sepolia");
  assert.match(w.address, /^0x[0-9a-fA-F]{40}$/);
  assert.equal(files.length, 1, "the backup file was handed over before the wallet was made");
  assert.equal((await client.wallet.ensure()).address, w.address, "the second call returns the same wallet");
  assert.equal(files.length, 1);

  await rpc("base-sepolia", "anvil_setBalance", [w.address, "0x" + (10n ** 18n).toString(16)]);
  assert.equal((await w.balance()).native, "1");
  const to = "0x000000000000000000000000000000000000dEaD";
  const sent = await w.send({ to, value: "0.25" });
  assert.match(sent.hash!, /^0x[0-9a-f]{64}$/);
  // send() returns when the network has accepted the transaction, as on any chain. Anvil puts it in
  // a block a moment later, so wait for the receipt before reading the balance (found by
  // docs/release/flaky-tests.md: reading at once sometimes saw the balance from before the block).
  await mined("base-sepolia", sent.hash!);
  assert.equal(BigInt((await rpc("base-sepolia", "eth_getBalance", [to, "latest"])).result), 25n * 10n ** 16n);

  // The client-level calls use the only chain too.
  await client.wallet.send({ to, value: "0.01" });
});

test("several chains: ensure() needs the chain named, and each wallet stays on its own chain", { skip }, async () => {
  const auth = app(["base-sepolia", "arbitrum-sepolia"]);
  await auth.ready();
  const { client } = await browser(auth);
  await assert.rejects(client.wallet.ensure(), (e: KingsAuthError) => e.code === "chain_required" && /arbitrum-sepolia/.test(e.message) && /base-sepolia/.test(e.message));
  await assert.rejects(client.wallet.balance(), (e: KingsAuthError) => e.code === "chain_required");
  const a = await client.wallet.ensure("arbitrum-sepolia");
  assert.equal(a.chain, "arbitrum-sepolia");
  await rpc("arbitrum-sepolia", "anvil_setBalance", [a.address, "0x" + (10n ** 18n).toString(16)]);
  assert.equal((await a.balance()).native, "1");
  const b = await client.wallet.ensure("base-sepolia");
  assert.equal((await b.balance()).native, "0");
});

test("the backup is never skipped: with no passkey and no file callbacks, creating stops", { skip }, async () => {
  const auth = app(["base-sepolia"]);
  await auth.ready();
  const { client } = await browser(auth, {});
  await assert.rejects(client.wallet.ensure(), (e: KingsAuthError) => e.code === "backup_unavailable");
  assert.equal((await client.wallet.list()).wallets.length, 0, "no wallet was made");
});

test("recovery on a new device uses the same defaults", { skip }, async () => {
  const auth = app(["base-sepolia"]);
  await auth.ready();
  const first = await browser(auth);
  const w = await first.client.wallet.ensure();
  // A second device for the same person: same cookie, empty storage.
  const second = createClient({
    baseURL: origin, fetch: first.fetcher, storage: memoryStorage(),
    backup: { passphrase: () => "a backup passphrase!", saveFile: (f) => { first.files.push(f); }, loadFile: () => first.files[0] },
  });
  const mine = await second.wallet.ensure();
  assert.equal(mine.address, w.address);
  assert.equal(await mine.hasDeviceShare(), false);
  await rpc("base-sepolia", "anvil_setBalance", [w.address, "0x" + (10n ** 18n).toString(16)]);
  await assert.rejects(mine.send({ to: "0x000000000000000000000000000000000000dEaD", value: "0.01" }), (e: KingsAuthError) => e.code === "device_share_missing");
  const done = await mine.recover();
  assert.equal(done.wallet.address, w.address);
  assert.equal(await mine.hasDeviceShare(), true);
  assert.equal(first.files.length, 2, "a new backup file was handed over");
});
