import { test } from "node:test";
import assert from "node:assert/strict";
import { checkWallets, envName, shown, ENTRY_POINT_V07 } from "../src/cli/wallet-checks.ts";

type Handler = (method: string, params: unknown[]) => { result?: unknown; error?: { code: number; message: string } } | { status: number } | "down";

function fakeFetch(routes: Record<string, Handler>): typeof fetch {
  return (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const h = routes[u.origin];
    if (!h) throw new TypeError("fetch failed");
    const body = JSON.parse(String(init.body));
    const r = h(body.method, body.params);
    if (r === "down") throw new TypeError("fetch failed");
    if ("status" in r) return new Response("nope", { status: r.status });
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, ...r }), { status: r.error ? 200 : 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

const env = { KINGSAUTH_SECRET: "s".repeat(40), KINGSAUTH_WALLET_KEY: "w".repeat(40) };
const rpc = (id: number): Handler => (m) => (m === "eth_chainId" ? { result: "0x" + id.toString(16) } : m === "eth_getCode" ? { result: "0x6080" } : { error: { code: -32601, message: "no" } });
const bundler = (id: number, eps: string[]): Handler => (m) => (m === "eth_chainId" ? { result: "0x" + id.toString(16) } : m === "eth_supportedEntryPoints" ? { result: eps } : { error: { code: -32601, message: "no" } });
const find = (cs: { name: string }[], name: string) => cs.find((c) => c.name === name) as any;

const good = (extra: any = {}) => ({ walletKey: "w".repeat(40), chains: { "base-sepolia": { rpcUrl: "https://rpc.example/v2/KEY123", ...extra } } });

test("a good EOA chain passes and the address key is never printed", async () => {
  const cs = await checkWallets(good(), env, { fetch: fakeFetch({ "https://rpc.example": rpc(84532) }) });
  assert.equal(find(cs, "wallets base-sepolia RPC").status, "pass");
  assert.equal(find(cs, "wallets: key").status, "pass");
  assert.ok(!JSON.stringify(cs).includes("KEY123"));
  assert.equal(shown("https://rpc.example/v2/KEY123?x=1"), "https://rpc.example/...");
});

test("missing, insecure and unreachable RPC addresses are named with the setting", async () => {
  let cs = await checkWallets({ walletKey: "k".repeat(40), chains: { "base-sepolia": {} } }, env, {});
  assert.equal(find(cs, "wallets: settings").status, "fail");
  assert.equal(find(cs, "wallets: settings").message, "BASE_SEPOLIA_RPC_URL is empty.");
  assert.equal(find(cs, "wallets: settings").fix, "Wallets on base-sepolia need an RPC address.");
  cs = await checkWallets({ walletKey: "k".repeat(40), chains: { "base-sepolia": { rpcUrl: "http://rpc.example" } } }, env, {});
  assert.match(find(cs, "wallets: settings").message, /must start with https/);
  cs = await checkWallets(good(), env, { fetch: fakeFetch({}) });
  assert.match(find(cs, "wallets base-sepolia RPC").message, /could not be reached/);
  assert.ok(!JSON.stringify(cs).includes("KEY123"));
});

test("a wrong chain, a refused key and a rate limit each say so", async () => {
  let cs = await checkWallets(good(), env, { fetch: fakeFetch({ "https://rpc.example": rpc(1) }) });
  assert.match(find(cs, "wallets base-sepolia RPC").message, /serves chain 1, but base-sepolia is chain 84532/);
  cs = await checkWallets(good(), env, { fetch: fakeFetch({ "https://rpc.example": () => ({ status: 401 }) }) });
  assert.match(find(cs, "wallets base-sepolia RPC").message, /refused the request \(401\)/);
  assert.match(find(cs, "wallets base-sepolia RPC").fix, /key inside/);
  cs = await checkWallets(good(), env, { fetch: fakeFetch({ "https://rpc.example": () => ({ status: 429 }) }) });
  assert.equal(find(cs, "wallets base-sepolia RPC").status, "warn");
});

const safeChain = (b = "https://bundler.example/rpc?apikey=SECRET9", extra: any = {}) => good({ account: "safe", bundlerUrl: b, ...extra });

test("a smart account chain needs a bundler for the same chain and EntryPoint v0.7", async () => {
  const ok = fakeFetch({ "https://rpc.example": rpc(84532), "https://bundler.example": bundler(84532, [ENTRY_POINT_V07.toLowerCase()]) });
  let cs = await checkWallets(safeChain(), env, { fetch: ok });
  assert.equal(find(cs, "wallets base-sepolia bundler").status, "pass");
  assert.equal(find(cs, "wallets base-sepolia contracts").status, "pass");

  cs = await checkWallets(good({ account: "safe" }), env, { fetch: ok });
  assert.match(find(cs, "wallets base-sepolia bundler").message, /bundlerUrl is missing/);
  assert.match(find(cs, "wallets base-sepolia bundler").fix, /BASE_SEPOLIA_BUNDLER_URL/);

  cs = await checkWallets(safeChain(), env, { fetch: fakeFetch({ "https://rpc.example": rpc(84532), "https://bundler.example": bundler(11155111, [ENTRY_POINT_V07]) }) });
  assert.match(find(cs, "wallets base-sepolia bundler").message, /serves chain 11155111, but base-sepolia is chain 84532/);

  cs = await checkWallets(safeChain(), env, { fetch: fakeFetch({ "https://rpc.example": rpc(84532), "https://bundler.example": bundler(84532, ["0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789"]) }) });
  assert.match(find(cs, "wallets base-sepolia bundler").message, /does not serve EntryPoint v0.7/);
  assert.match(find(cs, "wallets base-sepolia bundler").message, /0x5FF137D4/);

  cs = await checkWallets(safeChain(), env, { fetch: fakeFetch({ "https://rpc.example": rpc(84532), "https://bundler.example": () => ({ status: 403 }) }) });
  assert.match(find(cs, "wallets base-sepolia bundler").message, /refused the request \(403\)/);
  assert.ok(!JSON.stringify(cs).includes("SECRET9"));
});

test("a paymaster must speak ERC-7677 and needs the Pro plan", async () => {
  const base = { "https://rpc.example": rpc(84532), "https://bundler.example": bundler(84532, [ENTRY_POINT_V07]) };
  const pm = (h: Handler) => fakeFetch({ ...base, "https://pm.example": h });
  const withPm = (plan: string | undefined) => ({ ...safeChain("https://bundler.example/x", { paymasterUrl: "https://pm.example/KEY" }), plan });
  const w = withPm("pro");
  let cs = await checkWallets(w, env, { fetch: pm((m) => (m === "pm_getPaymasterStubData" ? { error: { code: -32602, message: "invalid params" } } : { error: { code: -32601, message: "no" } })) });
  assert.equal(find(cs, "wallets base-sepolia paymaster").status, "pass");
  cs = await checkWallets(w, env, { fetch: pm(() => ({ error: { code: -32601, message: "method not found" } })) });
  assert.match(find(cs, "wallets base-sepolia paymaster").message, /does not offer pm_getPaymasterStubData/);
  cs = await checkWallets(withPm(undefined), env, { fetch: pm(() => ({ result: {} })) });
  assert.match(find(cs, "wallets base-sepolia paymaster").message, /Pro feature/);
  cs = await checkWallets(w, env, { fetch: pm(() => "down") });
  assert.match(find(cs, "wallets base-sepolia paymaster").message, /could not be reached/);
});

test("main networks, unknown chains and a bad wallet key are refused", async () => {
  let cs = await checkWallets({ walletKey: "k".repeat(40), chains: { base: { rpcUrl: "https://x.example" } } }, env, {});
  assert.equal(find(cs, "wallets: settings").message, '"base" is a main network.');
  assert.match(find(cs, "wallets: settings").fix, /test networks until the audit[\s\S]*base-sepolia/);
  cs = await checkWallets({ walletKey: "k".repeat(40), chains: { nowhere: { rpcUrl: "https://x.example" } } }, env, {});
  assert.equal(find(cs, "wallets: settings").message, '"nowhere" is not a supported chain.');
  cs = await checkWallets({ ...good(), walletKey: "x".repeat(40) }, { KINGSAUTH_SECRET: "x".repeat(40) }, { offline: true });
  assert.match(find(cs, "wallets: settings").message, /same as KINGSAUTH_SECRET/);
  cs = await checkWallets({ ...good(), walletKey: undefined }, env, { offline: true });
  assert.match(find(cs, "wallets: settings").message, /wallets\.walletKey is empty/);
});

test("session keys: only Ethereum Sepolia, and only with a smart account", async () => {
  let cs = await checkWallets(safeChain("https://bundler.example/x", { sessionKeys: { enabled: true } }), env, { fetch: fakeFetch({ "https://rpc.example": rpc(84532), "https://bundler.example": bundler(84532, [ENTRY_POINT_V07]) }) });
  assert.match(find(cs, "wallets base-sepolia session keys").message, /not offered on Base Sepolia/);
  const eth = { chains: { "ethereum-sepolia": { rpcUrl: "https://rpc.example/k", account: "safe", bundlerUrl: "https://bundler.example/k", sessionKeys: { enabled: true } } } };
  cs = await checkWallets(eth, env, { fetch: fakeFetch({ "https://rpc.example": rpc(11155111), "https://bundler.example": bundler(11155111, [ENTRY_POINT_V07]) }) });
  assert.equal(find(cs, "wallets ethereum-sepolia session keys").status, "pass");
});

test("offline asks no one", async () => {
  const f = (() => { throw new Error("must not be called"); }) as unknown as typeof fetch;
  const cs = await checkWallets(safeChain(), env, { offline: true, fetch: f });
  assert.equal(find(cs, "wallets base-sepolia RPC").status, "warn");
  assert.equal(find(cs, "wallets base-sepolia bundler").status, "warn");
  assert.equal(envName("polygon-amoy", "PAYMASTER_URL"), "POLYGON_AMOY_PAYMASTER_URL");
});
