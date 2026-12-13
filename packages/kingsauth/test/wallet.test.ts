// Wallets end to end: the server (kingsAuth with wallet.wasm) and the
// client (kingsauth/client, running the device and backup pieces) in one
// process, with a fake chain behind the developer's RPC address. Runs with
// the memory store and, when available, Postgres.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import pg from "pg";
import { kingsAuth, memoryAdapter, type StoreAdapter } from "../src/index.ts";
import { pgAdapter } from "../src/adapters/index.ts";
import { createClient, memoryStorage, KingsAuthError } from "../src/client/index.ts";
import { developmentKey, issue, PRO_FEATURES } from "../../../services/wallet/src/entitlement.ts";
import { freshDatabase, skipWithoutPostgres } from "./helpers/pg.ts";

const origin = "http://localhost:3000";
const rpcUrl = "https://rpc.test/base-sepolia";
const walletKey = "w".repeat(40);
const bob = "0x00000000000000000000000000000000000000b0";

function fakeChain() {
  const chain = { balance: 10n ** 19n, nonce: 0, sent: [] as string[] };
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url !== rpcUrl) throw new Error(`unexpected outbound call to ${url}`);
    const call = JSON.parse(String(init?.body));
    const hex = (n: bigint | number) => "0x" + n.toString(16);
    const results: Record<string, unknown> = {
      eth_chainId: "0x14a34",
      eth_getTransactionCount: hex(chain.nonce),
      eth_getBlockByNumber: { baseFeePerGas: hex(10n ** 9n) },
      eth_maxPriorityFeePerGas: hex(10n ** 8n),
      eth_estimateGas: hex(21000),
      eth_getBalance: hex(chain.balance),
      eth_call: "0x" + (10n ** 9n).toString(16).padStart(64, "0"), // 1000 of a 6-decimal token
    };
    let result = results[call.method];
    if (call.method === "eth_sendRawTransaction") {
      chain.sent.push(call.params[0]);
      chain.nonce++;
      result = "0x" + createHash("sha256").update(call.params[0]).digest("hex");
    }
    return Response.json({ jsonrpc: "2.0", id: call.id, result });
  }) as typeof globalThis.fetch;
  return { chain, fetch };
}

function server(database: StoreAdapter, fetch: typeof globalThis.fetch, wallets: object = {}, extra: object = {}) {
  return kingsAuth({
    ...extra,
    baseURL: origin, secret: "k".repeat(32), trustedOrigins: [origin], database,
    emailAndPassword: { enabled: true }, password: { breachCheck: false }, maintenance: false,
    wallets: { chains: { "base-sepolia": { rpcUrl } }, walletKey, ...wallets }, fetch,
  });
}

async function signUp(auth: ReturnType<typeof kingsAuth>, email: string) {
  const res = await auth.handler(new Request(origin + "/api/auth/sign-up/email", {
    method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ email, password: "a long passphrase" }),
  }));
  assert.equal(res.status, 200);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).find((c) => c.startsWith("kingsauth.session="))!;
}

// A client on one device, signed in with cookie. tamper can change a
// server answer before the client sees it.
function device(auth: ReturnType<typeof kingsAuth>, cookie: string, tamper?: (path: string, body: any) => any) {
  return createClient({
    baseURL: origin,
    storage: memoryStorage(),
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      headers.set("cookie", cookie);
      headers.set("origin", origin);
      const res = await auth.handler(new Request(String(input), { ...init, headers }));
      if (!tamper) return res;
      const path = new URL(String(input)).pathname;
      const body = await res.json();
      return Response.json(tamper(path, body), { status: res.status });
    }) as typeof fetch,
  });
}

async function walletFlow(database: StoreAdapter) {
  const { chain, fetch } = fakeChain();
  const auth = server(database, fetch);
  const cookie = await signUp(auth, "ada@example.com");
  const phone = device(auth, cookie);

  await assert.rejects(phone.wallet.create({ chain: "base-sepolia", backup: { kind: "file", passphrase: "short" } }),
    (e: KingsAuthError) => e.code === "weak_passphrase");
  await assert.rejects(phone.wallet.create({ chain: "ethereum", backup: { kind: "file", passphrase: "a long backup passphrase" } }),
    (e: KingsAuthError) => e.code === "chain_not_enabled");

  const made = await phone.wallet.create({ chain: "base-sepolia", backup: { kind: "file", passphrase: "a long backup passphrase" } });
  const address = made.wallet.address;
  assert.match(address, /^0x[0-9a-fA-F]{40}$/);
  assert.equal(made.backupFile?.address, address);
  assert.ok(!JSON.stringify(made.backupFile).includes("device"), "the backup file holds only sealed data");
  assert.ok(await phone.wallet.hasDeviceShare({ chain: "base-sepolia", address }));
  await assert.rejects(phone.wallet.create({ chain: "base-sepolia", backup: { kind: "file", passphrase: "a long backup passphrase" } }),
    (e: KingsAuthError) => e.code === "wallet_exists");

  const listed = await phone.wallet.list();
  assert.deepEqual(listed.wallets.map((w) => w.address), [address]);
  assert.equal(listed.limits.perTransaction, "0.1");

  const sent = await phone.wallet.send({ chain: "base-sepolia", to: bob, value: "0.01" });
  assert.match(sent.hash, /^0x[0-9a-f]{64}$/);
  assert.equal(chain.sent.length, 1);
  assert.ok(chain.sent[0].startsWith("0x02"), "an EIP-1559 transaction was broadcast");
  assert.equal(sent.explorerUrl, `https://sepolia.basescan.org/tx/${sent.hash}`);
  const txs = await phone.wallet.transactions({ chain: "base-sepolia" });
  assert.equal((txs.transactions[0] as any).status, "sent");
  assert.equal((txs.transactions[0] as any).value, "0.01");

  // The client refuses a transaction other than the one asked for.
  const fooled = device(auth, cookie, (path, body) => {
    if (path.endsWith("/wallet/send") && body.tx) body.tx.to = "0x00000000000000000000000000000000000000e5";
    return body;
  });
  await assert.rejects(fooled.wallet.send({ chain: "base-sepolia", to: bob, value: "0.01" }),
    (e: KingsAuthError) => e.code === "transaction_mismatch");
  await assert.rejects(device(auth, cookie).wallet.send({ chain: "base-sepolia", to: bob, value: "0.01" }),
    (e: KingsAuthError) => e.code === "device_share_missing", "the cancelled send freed the wallet");

  // A person can stop at the fee.
  await assert.rejects(phone.wallet.send({ chain: "base-sepolia", to: bob, value: "0.01", confirm: (tx) => {
    assert.equal(tx.value, "0.01");
    assert.equal(tx.maxFee, "0.00005292"); // 25,200 gas at 2.1 gwei
    return false;
  } }), (e: KingsAuthError) => e.code === "cancelled");

  // Lost phone: recover on a new laptop with the file backup.
  const laptop = device(auth, cookie);
  const prf = new Uint8Array(randomBytes(32));
  await assert.rejects(laptop.wallet.recover({
    chain: "base-sepolia", backup: { kind: "file", file: made.backupFile!, passphrase: "the wrong passphrase" },
    newBackup: { kind: "prf", secret: prf },
  }), (e: KingsAuthError) => e.code === "backup_not_opened");
  const recovered = await laptop.wallet.recover({
    chain: "base-sepolia", backup: { kind: "file", file: JSON.stringify(made.backupFile), passphrase: "a long backup passphrase" },
    newBackup: { kind: "prf", secret: prf, credentialId: "cred-1" },
  });
  assert.equal(recovered.wallet.address, address);
  assert.equal(recovered.wallet.backupKind, "prf");
  assert.equal((await laptop.wallet.send({ chain: "base-sepolia", to: bob, value: "0.02" })).hash.length, 66);
  await assert.rejects(phone.wallet.send({ chain: "base-sepolia", to: bob, value: "0.01" }),
    (e: KingsAuthError) => e.code === "run_failed", "the old device piece no longer signs");

  // And again from the passkey backup, onto a third device.
  const tablet = device(auth, cookie);
  const again = await tablet.wallet.recover({
    chain: "base-sepolia", backup: { kind: "prf", secret: prf }, newBackup: { kind: "file", passphrase: "another long passphrase" },
  });
  assert.equal(again.wallet.address, address);
  assert.equal((await tablet.wallet.send({ chain: "base-sepolia", to: bob, value: "0.01" })).hash.length, 66);
  assert.equal(chain.sent.length, 3);

  // Somebody else sees nothing and cannot drive these runs.
  const eve = device(auth, await signUp(auth, "eve@example.com"));
  assert.deepEqual((await eve.wallet.list()).wallets, []);
  await assert.rejects(eve.request("POST", "/wallet/run", { runId: "x", messages: [] }), (e: KingsAuthError) => e.code === "run_not_found");
}

test("wallets: create, send, recover (memory store)", async () => {
  await walletFlow(memoryAdapter());
});

test("wallets: create, send, recover (Postgres)", { skip: skipWithoutPostgres }, async () => {
  const db = await freshDatabase();
  const pool = new pg.Pool({ connectionString: db.url });
  try {
    await walletFlow(pgAdapter(pool));
  } finally {
    await pool.end();
    await db.drop();
  }
});

test("wallets: limits and step-up", async () => {
  const { fetch } = fakeChain();
  const auth = server(memoryAdapter(), fetch, { perTransactionLimit: "0.03", dailyLimit: "0.05" }, { stepUpSeconds: 1 });
  const cookie = await signUp(auth, "ada@example.com");
  const phone = device(auth, cookie);
  await phone.wallet.create({ chain: "base-sepolia", backup: { kind: "prf", secret: new Uint8Array(randomBytes(32)) } });
  await new Promise((r) => setTimeout(r, 1100)); // the sign-up's step-up goes stale
  await assert.rejects(phone.wallet.send({ chain: "base-sepolia", to: bob, value: "0.04" }),
    (e: KingsAuthError) => e.code === "step_up_required" && String(e.details.reasons) === "above_limit,new_recipient");
  await assert.rejects(phone.wallet.send({ chain: "base-sepolia", to: bob, value: "0.01" }),
    (e: KingsAuthError) => e.code === "step_up_required" && String(e.details.reasons) === "new_recipient");
  await assert.rejects(phone.wallet.recover({ chain: "base-sepolia", backup: { kind: "prf" }, newBackup: { kind: "file", passphrase: "a long backup passphrase" } }),
    (e: KingsAuthError) => e.code === "step_up_required");
  await phone.request("POST", "/step-up", { password: "a long passphrase" });
  await phone.wallet.send({ chain: "base-sepolia", to: bob, value: "0.03" });
  await assert.rejects(phone.wallet.send({ chain: "base-sepolia", to: bob, value: "0.03" }),
    (e: KingsAuthError) => e.code === "daily_limit_reached" && e.details.remaining === "0.02");
});

const appOf = (wallets: object, extra: object = {}) => ({
  baseURL: origin, secret: "k".repeat(32), trustedOrigins: [origin], database: memoryAdapter(), maintenance: false, wallets, ...extra,
}) as Parameters<typeof kingsAuth>[0];

test("wallets: start-up refuses a missing key, a key equal to the secret, a short key, no chains, an unknown chain and a missing rpcUrl", () => {
  const chains = { "base-sepolia": { rpcUrl } };
  // The key is written in auth.ts: the environment is not a silent fallback.
  const saved = process.env.KINGSAUTH_WALLET_KEY;
  process.env.KINGSAUTH_WALLET_KEY = walletKey;
  try {
    assert.throws(() => kingsAuth(appOf({ chains })), /kingsauth can't start[\s\S]*wallets\.walletKey is empty\./);
  } finally {
    if (saved === undefined) delete process.env.KINGSAUTH_WALLET_KEY;
    else process.env.KINGSAUTH_WALLET_KEY = saved;
  }
  assert.throws(() => kingsAuth(appOf({ chains, walletKey: "k".repeat(32) })), /same as KINGSAUTH_SECRET\.\n  Keep them apart/);
  assert.throws(() => kingsAuth(appOf({ chains, walletKey: "short" })), /shorter than 32 characters/);
  assert.throws(() => kingsAuth(appOf({ walletKey })), /wallets\.chains is empty\.\n  Add a chain, such as: npx kingsauth add wallets --chains base-sepolia/);
  assert.throws(() => kingsAuth(appOf({ walletKey, chains: {} })), /wallets\.chains is empty/);
  assert.throws(() => kingsAuth(appOf({ walletKey, chains: { nowhere: { rpcUrl } } })), /"nowhere" is not a supported chain\.\n  Use one of: ethereum-sepolia, base-sepolia/);
  assert.throws(() => kingsAuth(appOf({ walletKey, chains: { ethereum: { rpcUrl } } })), /"ethereum" is a main network\.\n  Wallets run on test networks until the audit/);
  assert.throws(() => kingsAuth(appOf({ walletKey, chains: { "base-sepolia": {} } })), /BASE_SEPOLIA_RPC_URL is empty\.\n  Wallets on base-sepolia need an RPC address\./);
  assert.throws(() => kingsAuth(appOf({ walletKey, chains: { "base-sepolia": { rpcUrl: "  " } } })), /BASE_SEPOLIA_RPC_URL is empty/);
  assert.doesNotThrow(() => kingsAuth(appOf({ walletKey, chains })));
});

test("wallets: an rpcUrl serving another chain, or not answering, stops start-up and every request", async () => {
  const wrong = (async (_u: unknown, init?: RequestInit) => {
    const call = JSON.parse(String(init?.body));
    return Response.json({ jsonrpc: "2.0", id: call.id, result: "0x1" });
  }) as typeof globalThis.fetch;
  const bad = kingsAuth(appOf({ walletKey, chains: { "base-sepolia": { rpcUrl } } }, { fetch: wrong }));
  await assert.rejects(bad.ready(), /kingsauth can't start[\s\S]*serves chain 1, but base-sepolia is chain 84532/);
  await assert.rejects(bad.handler(new Request(origin + "/api/auth/ok")), /serves chain 1/);
  assert.ok(!String(await bad.ready().catch((e) => e.message)).includes("rpc.test/base-sepolia"), "the path of the address (where a key sits) is not printed");

  const down = (async () => { throw new TypeError("fetch failed"); }) as typeof globalThis.fetch;
  await assert.rejects(kingsAuth(appOf({ walletKey, chains: { "base-sepolia": { rpcUrl } } }, { fetch: down })).ready(), /could not be reached/);

  const good = fakeChain().fetch;
  await kingsAuth(appOf({ walletKey, chains: { "base-sepolia": { rpcUrl } } }, { fetch: good })).ready();
});

test("wallets: the handler serves wallet.wasm, cached for a year, and the client loads it from there", async () => {
  const { fetch } = fakeChain();
  const auth = server(memoryAdapter(), fetch);
  const res = await auth.handler(new Request(origin + "/api/auth/wallet.wasm?v=abc"));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/wasm");
  assert.match(res.headers.get("cache-control")!, /max-age=31536000/);
  const bytes = new Uint8Array(await res.arrayBuffer());
  assert.equal(new TextDecoder().decode(bytes.slice(1, 4)), "asm");
  const again = await auth.handler(new Request(origin + "/api/auth/wallet.wasm", { headers: { "if-none-match": res.headers.get("etag")! } }));
  assert.equal(again.status, 304);
  // Without wallets there is no such file.
  const off = kingsAuth({ baseURL: origin, secret: "k".repeat(32), trustedOrigins: [origin], database: memoryAdapter(), maintenance: false });
  assert.equal((await off.handler(new Request(origin + "/api/auth/wallet.wasm"))).status, 404);
});

test("wallets: a bad wallet setting stops every request; no wallets means no wallet routes", async () => {
  const { fetch } = fakeChain();
  // paymasterUrl is the short form of paymaster: { url }; two different ones are refused.
  const clash = server(memoryAdapter(), fetch, { chains: { "base-sepolia": { rpcUrl, account: "safe", bundlerUrl: "https://bundler.example.com", paymasterUrl: "https://a.example.com", paymaster: { url: "https://b.example.com" } } } });
  await assert.rejects(clash.handler(new Request(origin + "/api/auth/ok")), /both paymasterUrl and paymaster.url|kingsauth can.t start/);

  const off = kingsAuth({ baseURL: origin, secret: "k".repeat(32), trustedOrigins: [origin], database: memoryAdapter(), maintenance: false });
  assert.equal((await off.handler(new Request(origin + "/api/auth/wallets"))).status, 404);

  const on = server(memoryAdapter(), fetch);
  assert.equal((await on.handler(new Request(origin + "/api/auth/wallets"))).status, 401);
  const cookie = await signUp(on, "ada@example.com");
  const foreign = await on.handler(new Request(origin + "/api/auth/wallet/create", {
    method: "POST", headers: { origin: "https://evil.example", cookie, "content-type": "application/json" }, body: "{}",
  }));
  assert.equal(foreign.status, 403);
});

// Two servers (or serverless calls) that share only the database. Every
// request goes to the other one, so each wallet step continues somewhere
// other than where it started.
test("wallets: steps continue on another server", { skip: skipWithoutPostgres }, async () => {
  const db = await freshDatabase();
  const pool = new pg.Pool({ connectionString: db.url });
  try {
    const { chain, fetch } = fakeChain();
    const servers = [server(pgAdapter(pool), fetch), server(pgAdapter(pool), fetch)];
    const cookie = await signUp(servers[0], "ada@example.com");
    let n = 0;
    const either = { handler: (r: Request) => servers[n++ % 2].handler(r) } as ReturnType<typeof kingsAuth>;
    const phone = device(either, cookie);
    const made = await phone.wallet.create({ chain: "base-sepolia", backup: { kind: "file", passphrase: "a long backup passphrase" } });
    const sent = await phone.wallet.send({ chain: "base-sepolia", to: bob, value: "0.01" });
    assert.match(sent.hash, /^0x[0-9a-f]{64}$/);
    assert.equal(chain.sent.length, 1);
    assert.ok(n > 10, "requests went to both servers");
    const rows = await pool.query(`SELECT count(*)::int AS n FROM "wallet_run"`);
    assert.equal(rows.rows[0].n, 0, "finished steps leave nothing behind");
    assert.match(made.wallet.address, /^0x[0-9a-fA-F]{40}$/);
  } finally {
    await pool.end();
    await db.drop();
  }
});

// Rotating KINGSAUTH_WALLET_KEY: the new key with the old one as previous
// keeps every wallet working, rotateWalletKey() seals them all again, and
// then the old key can go.
test("wallets: rotating the wallet key", async () => {
  const { chain, fetch } = fakeChain();
  const db = memoryAdapter();
  const before = server(db, fetch);
  const cookie = await signUp(before, "ada@example.com");
  let current = before;
  const phone = device({ handler: (r: Request) => current.handler(r) } as ReturnType<typeof kingsAuth>, cookie);
  const made = await phone.wallet.create({ chain: "base-sepolia", backup: { kind: "file", passphrase: "a long backup passphrase" } });

  const newKey = "n".repeat(40);
  const during = server(db, fetch, { walletKey: newKey, walletKeyPrevious: walletKey });
  assert.deepEqual(await during.rotateWalletKey(), { wallets: 1, sessions: 0, resealed: 1, current: 0, failed: 0 });
  assert.deepEqual(await during.rotateWalletKey(), { wallets: 1, sessions: 0, resealed: 0, current: 1, failed: 0 });

  current = server(db, fetch, { walletKey: newKey });
  assert.match((await phone.wallet.send({ chain: "base-sepolia", to: bob, value: "0.01" })).hash, /^0x[0-9a-f]{64}$/);
  assert.equal(chain.sent.length, 1);
  assert.equal((await phone.wallet.list()).wallets[0].address, made.wallet.address);

  // The old key alone no longer opens anything.
  const stale = server(db, fetch, { walletKey });
  assert.deepEqual(await stale.rotateWalletKey(), { wallets: 1, sessions: 0, resealed: 0, current: 0, failed: 1 });
});

// The device holds the backup piece only for the moment it takes to seal
// it: the passkey is asked and the passphrase key derived before the run
// starts, and the piece's bytes are wiped once sealed.
test("wallets: the backup is ready to seal before the key is made", async () => {
  const { fetch } = fakeChain();
  const auth = server(memoryAdapter(), fetch);
  const cookie = await signUp(auth, "ada@example.com");
  const calls: string[] = [];
  const watched = { handler: (r: Request) => { calls.push(new URL(r.url).pathname); return auth.handler(r); } } as ReturnType<typeof kingsAuth>;
  // No passkeys in Node: asking for one fails before any wallet request.
  await assert.rejects(device(watched, cookie).wallet.create({ chain: "base-sepolia", backup: { kind: "prf" } }));
  assert.deepEqual(calls.filter((c) => c.includes("/wallet")), []);

  const { prepareFileSeal, openFile } = await import("../src/client/backup.ts");
  const seal = await prepareFileSeal("a long backup passphrase", "base-sepolia");
  const piece = new TextEncoder().encode("c2VjcmV0IHBpZWNl");
  const file = await seal(piece, "0x00000000000000000000000000000000000000a1");
  assert.ok(piece.every((b) => b === 0), "the piece was wiped once sealed");
  assert.equal(await openFile(file, "a long backup passphrase"), "c2VjcmV0IHBpZWNl");
});

test("wallets: tokens and contract calls on the app's lists", async () => {
  const { chain, fetch } = fakeChain();
  const usdc = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
  const auth = server(memoryAdapter(), fetch, {
    chains: { "base-sepolia": {
      rpcUrl,
      tokens: { USDC: { address: usdc, decimals: 6, dailyLimit: "100" } },
      contracts: { badges: { address: "0x1111111111111111111111111111111111111111", functions: ["mint(address,uint256)"], confirm: false } },
    } },
  });
  const cookie = await signUp(auth, "ada@example.com");
  const phone = device(auth, cookie);
  const made = await phone.wallet.create({ chain: "base-sepolia", backup: { kind: "file", passphrase: "a long backup passphrase" } });
  // Sign-up counted as a fresh step-up, so the first send to bob goes.
  let seen: any;
  const sent = await phone.wallet.sendToken({ chain: "base-sepolia", token: "USDC", to: bob, amount: "2.5", confirm: (tx) => { seen = tx; return true; } });
  assert.match(sent.hash, /^0x[0-9a-f]{64}$/);
  assert.equal(seen.kind, "token");
  assert.equal(seen.token, "USDC");
  assert.equal(seen.amount, "2.5");
  assert.equal(seen.to.toLowerCase(), bob);
  assert.ok(chain.sent[0].includes("a9059cbb"), "a transfer() call was signed");
  const bal = await phone.wallet.balance("base-sepolia");
  assert.equal(bal.tokens.USDC, "1000");
  await assert.rejects(phone.wallet.sendToken({ chain: "base-sepolia", token: "DAI", to: bob, amount: "1" }),
    (e: KingsAuthError) => e.code === "token_not_allowed");

  // A server that swaps the amount inside the call data is caught.
  const fooled = device(auth, cookie, (path, body) => {
    if (path.endsWith("/wallet/send") && body.tx) body.tx.data = body.tx.data.replace(/.{8}$/, "ffffffff");
    return body;
  });
  await assert.rejects(fooled.wallet.sendToken({ chain: "base-sepolia", token: "USDC", to: bob, amount: "1" }),
    (e: KingsAuthError) => e.code === "transaction_mismatch");

  const called = await phone.wallet.call({ chain: "base-sepolia", contract: "badges", function: "mint(address,uint256)", args: [made.wallet.address, "3"] });
  assert.match(called.hash, /^0x/);
  const txs = (await phone.wallet.transactions({ chain: "base-sepolia" })).transactions as any[];
  assert.deepEqual(txs.filter((t) => t.status === "sent").map((t) => t.kind), ["call", "token"]);
  assert.equal(txs[0].function, "mint(address,uint256)");
});

test("wallets: a smart account through the developer's bundler", async () => {
  // The chain answers with the published contract code, so the server's
  // check of the contracts passes; the account itself is not deployed.
  const { readFileSync } = await import("node:fs");
  const codes: Record<string, string> = JSON.parse(readFileSync(new URL("../../../engine/wallet/internal/anviltest/testdata/contracts.json", import.meta.url), "utf8"));
  const code = new Map(Object.entries(codes).map(([a, c]) => [a.toLowerCase(), c]));
  const bundlerUrl = "https://bundler.test/base-sepolia";
  const ops: any[] = [];
  const hex = (n: bigint | number) => "0x" + n.toString(16);
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = JSON.parse(String(init?.body));
    const answer = (result: unknown) => Response.json({ jsonrpc: "2.0", id: call.id, result });
    if (String(input) === bundlerUrl) {
      if (call.method === "eth_chainId") return answer("0x14a34");
      if (call.method === "eth_supportedEntryPoints") return answer(["0x0000000071727De22E5E9d8BAf0edAc6f37da032"]);
      if (call.method === "eth_getUserOperationReceipt") return answer({ success: true, receipt: { transactionHash: "0x" + "cd".repeat(32) } });
      if (call.method === "eth_estimateUserOperationGas") return answer({ preVerificationGas: "0xc350", verificationGasLimit: "0x7a120", callGasLimit: "0x30d40" });
      if (call.method === "eth_sendUserOperation") { ops.push(call.params[0]); return answer("0x" + "ab".repeat(32)); }
      throw new Error(`unexpected bundler call ${call.method}`);
    }
    if (String(input) !== rpcUrl) throw new Error(`unexpected outbound call to ${input}`);
    const results: Record<string, unknown> = {
      eth_chainId: "0x14a34",
      eth_getCode: code.get(String(call.params[0]).toLowerCase()) ?? "0x",
      eth_call: "0x" + "0".repeat(64), // the EntryPoint's nonce for the account
      eth_getBlockByNumber: { baseFeePerGas: hex(10n ** 9n) },
      eth_maxPriorityFeePerGas: hex(10n ** 8n),
      eth_getBalance: hex(10n ** 18n),
    };
    if (!(call.method in results)) throw new Error(`unexpected RPC call ${call.method}`);
    return answer(results[call.method]);
  }) as typeof globalThis.fetch;
  const auth = server(memoryAdapter(), fetch, { chains: { "base-sepolia": { rpcUrl, account: "safe", bundlerUrl } } });
  const cookie = await signUp(auth, "ada@example.com");
  const phone = device(auth, cookie);
  const { wallet } = await phone.wallet.create({ chain: "base-sepolia", backup: { kind: "file", passphrase: "a long backup passphrase" } });
  assert.equal(wallet.account, "safe");
  assert.notEqual(wallet.address.toLowerCase(), wallet.owner.toLowerCase());
  assert.ok(await phone.wallet.hasDeviceShare(wallet));

  let seen: any;
  const sent = await phone.wallet.send({ chain: "base-sepolia", to: bob, value: "0.01", confirm: (tx) => { seen = tx; return true; } });
  assert.match(sent.userOpHash!, /^0x[0-9a-f]{64}$/);
  assert.equal(seen.account, "safe");
  assert.equal(seen.deploys, true);
  assert.equal(seen.value, "0.01");
  assert.equal(ops.length, 1);
  assert.equal(ops[0].sender, wallet.address);
  assert.equal(ops[0].factory, "0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67");
  const listed = (await phone.wallet.transactions({ chain: "base-sepolia" })).transactions as any[];
  assert.equal(listed[0].hash, "0x" + "cd".repeat(32), "the receipt's transaction hash is recorded");

  // A server that changes the call, or deploys another account, is caught.
  for (const change of [
    (op: any) => { op.callData = op.callData.replace(/00b0/, "00e5"); },
    (op: any) => { op.factoryData = op.factoryData.slice(0, -2) + "01"; },
    (op: any) => { op.sender = "0x00000000000000000000000000000000000000e5"; },
  ]) {
    const fooled = device(auth, cookie, (path, body) => {
      if (path.endsWith("/wallet/send") && body.userOp) change(body.userOp);
      return body;
    });
    await assert.rejects(fooled.wallet.send({ chain: "base-sepolia", to: bob, value: "0.01" }),
      (e: KingsAuthError) => e.code === "transaction_mismatch");
  }
  assert.equal(ops.length, 1);
});

test("wallets: session keys (Pro) send without the device, within their limit", async () => {
  const { readFileSync } = await import("node:fs");
  const codes: Record<string, string> = JSON.parse(readFileSync(new URL("../../../engine/wallet/internal/anviltest/testdata/contracts.json", import.meta.url), "utf8"));
  const code = new Map(Object.entries(codes).map(([a, c]) => [a.toLowerCase(), c]));
  const rpc = "https://rpc.test/sepolia";
  const bundlerUrl = "https://bundler.test/sepolia";
  const hex = (n: bigint | number) => "0x" + n.toString(16);
  const word = (n: bigint) => n.toString(16).padStart(64, "0");
  const ops: any[] = [];
  const raw: string[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === "https://wallet.test/v1/entitlement") {
      const now = Date.now();
      return Response.json({ entitlement: issue(developmentKey(), { project: "prj12345678", plan: "pro", features: PRO_FEATURES, issuedAt: now, expiresAt: now + 86_400_000 }) });
    }
    const call = JSON.parse(String(init?.body));
    const answer = (result: unknown) => Response.json({ jsonrpc: "2.0", id: call.id, result });
    if (String(input) === bundlerUrl) {
      const r: Record<string, unknown> = {
        eth_chainId: "0xaa36a7", eth_supportedEntryPoints: ["0x0000000071727De22E5E9d8BAf0edAc6f37da032"],
        eth_estimateUserOperationGas: { preVerificationGas: "0xc350", verificationGasLimit: "0x7a120", callGasLimit: "0x927c0" },
      };
      if (call.method === "eth_sendUserOperation") { ops.push(call.params[0]); return answer("0x" + "ab".repeat(32)); }
      return answer(r[call.method]);
    }
    if (String(input) !== rpc) throw new Error(`unexpected outbound call to ${input}`);
    if (call.method === "eth_call") {
      const data: string = call.params[0].data;
      // getTokenAllowance: [amount 0.05, spent 0.02, reset, last, nonce]
      if (data.startsWith("0x94b31fbd")) return answer("0x" + word(5n * 10n ** 16n) + word(2n * 10n ** 16n) + word(0n) + word(0n) + word(1n));
      return answer("0x" + word(0n)); // the EntryPoint's nonce
    }
    if (call.method === "eth_sendRawTransaction") { raw.push(call.params[0]); return answer("0x" + "ef".repeat(32)); }
    const r: Record<string, unknown> = {
      eth_chainId: "0xaa36a7",
      eth_getCode: code.get(String(call.params[0]).toLowerCase()) ?? "0x",
      eth_getBlockByNumber: { baseFeePerGas: hex(10n ** 9n) }, eth_maxPriorityFeePerGas: hex(10n ** 8n),
      eth_getBalance: hex(10n ** 18n), eth_getTransactionCount: "0x0", eth_estimateGas: hex(80000),
    };
    if (!(call.method in r)) throw new Error(`unexpected RPC call ${call.method}`);
    return answer(r[call.method]);
  }) as typeof globalThis.fetch;
  const auth = server(memoryAdapter(), fetch, {
    plan: "pro", projectKey: "kwp_prj12345678_0123456789abcdef0123", entitlementUrl: "https://wallet.test",
    chains: { "ethereum-sepolia": { rpcUrl: rpc, account: "safe", bundlerUrl, sessionKeys: { enabled: true } } },
  });
  const cookie = await signUp(auth, "ada@example.com");
  const phone = device(auth, cookie);
  await phone.wallet.create({ chain: "ethereum-sepolia", backup: { kind: "file", passphrase: "a long backup passphrase" } });

  // A server that sets up a bigger limit than asked is caught.
  const fooled = device(auth, cookie, (path, body) => {
    if (path.endsWith("/wallet/session/create") && body.session) body.session.request.limit = "5";
    return body;
  });
  await assert.rejects(fooled.wallet.session.create({ chain: "ethereum-sepolia", limit: "0.05" }),
    (e: KingsAuthError) => e.code === "transaction_mismatch");

  let seen: any;
  const made = await phone.wallet.session.create({ chain: "ethereum-sepolia", limit: "0.05", seconds: 3600, confirm: (s) => { seen = s; return true; } });
  assert.equal(seen.limit, "0.05");
  assert.equal(seen.gasFloat, "0.002");
  assert.equal(seen.deploys, true);
  assert.equal(ops.length, 1);
  const [listed] = (await phone.wallet.session.list({ chain: "ethereum-sepolia" })).sessions;
  assert.equal(listed.status, "active");
  assert.equal(listed.delegate, made.session.delegate);

  const sent = await phone.wallet.session.send({ sessionId: made.session.id, to: bob, value: "0.01" });
  assert.match(sent.hash, /^0x[0-9a-f]{64}$/);
  assert.equal(raw.length, 1, "the session key sent the transaction itself");
  await assert.rejects(phone.wallet.session.send({ sessionId: made.session.id, to: bob, value: "0.04" }),
    (e: KingsAuthError) => e.code === "session_limit_reached");
  await phone.wallet.session.revoke({ sessionId: made.session.id });
  await assert.rejects(phone.wallet.session.send({ sessionId: made.session.id, to: bob, value: "0.01" }),
    (e: KingsAuthError) => e.code === "session_revoked");

  // The revoked key's delegate is still on the account: the device takes it
  // off, and refuses an operation that does anything else.
  const [ended] = (await phone.wallet.session.list({ chain: "ethereum-sepolia" })).sessions;
  assert.equal(ended.removal, "queued");
  const tricked = device(auth, cookie, (path, body) => {
    if (path.endsWith("/wallet/session/remove") && body.removals) body.removals = [bob];
    return body;
  });
  await assert.rejects(tricked.wallet.session.removeOnChain({ chain: "ethereum-sepolia" }), (e: KingsAuthError) => e.code === "transaction_mismatch");
  let shown: any;
  const removed = await phone.wallet.session.removeOnChain({ chain: "ethereum-sepolia", confirm: (r) => { shown = r; return true; } });
  assert.deepEqual(removed.removed, [made.session.delegate]);
  assert.deepEqual(shown.delegates, [made.session.delegate]);
  assert.equal(ops.length, 2);
  const [after] = (await phone.wallet.session.list({ chain: "ethereum-sepolia" })).sessions;
  assert.equal(after.removal, "sent");
  await assert.rejects(phone.wallet.session.removeOnChain({ chain: "ethereum-sepolia" }), (e: KingsAuthError) => e.code === "nothing_to_remove");
});
