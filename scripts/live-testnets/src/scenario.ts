// One test network, start to finish. Every step is written down, with the
// transaction and the gas it used. The first failure ends the chain's run, since
// later steps depend on earlier ones. Nothing here prints a secret: every message
// passes through the scrubber first.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  createPublicClient, createWalletClient, defineChain, formatEther, formatUnits, getAddress, http, parseEther, parseUnits,
  type Hex, type PublicClient, type WalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { kingsAuth, memoryAdapter } from "kingsauth";
import { createClient, memoryStorage, KingsAuthError } from "kingsauth/client";
import { developmentKey, issue, PRO_FEATURES } from "../../../services/wallet/src/entitlement.ts";
import { MAINNET_IDS, type LiveChain } from "./chains.ts";
import type { ChainRun, Step } from "./report.ts";
import { until, sleep } from "./util.ts";

const token = JSON.parse(readFileSync(new URL("../contracts/token.json", import.meta.url), "utf8")) as { abi: any[]; bytecode: Hex };

export interface ChainSetup {
  chain: LiveChain;
  rpcUrl: string;
  bundlerUrl?: string;
  paymasterUrl?: string;
  /** Non-secret options for the paymaster, such as a sponsorship policy id. */
  paymasterContext?: Record<string, unknown>;
  /** An existing test token. Without one, the runner deploys its own. */
  tokenAddress?: string;
}

export interface RunOptions {
  mode: "live" | "local";
  funderKey: Hex;
  scrub: (s: string) => string;
  log?: (line: string) => void;
}

const origin = "http://localhost:3000";
const SENT = "0.0001"; // what each test send moves, in native units
const PASSPHRASE = "a long backup passphrase for tests";
const erc20 = [
  { type: "function", name: "transfer", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "value", type: "uint256" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  { type: "function", name: "symbol", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
] as const;

class Stop extends Error {}

type Ctx = {
  run: ChainRun; step: (n: string, f: () => Promise<Partial<Step> | void>) => Promise<void>; skip: (n: string, w: string) => void;
  pub: PublicClient; funder: WalletClient; account: ReturnType<typeof privateKeyToAccount>; viemChain: any;
  fromFunder: (to: string, v: bigint) => Promise<any>; receipt: (h: Hex) => Promise<any>; explorer: (h: string) => string;
  setup: ChainSetup; opts: RunOptions; tokenAddress: () => Hex; tokenSymbol: () => string; tokenDecimals: () => number;
  tokenUnit: (n: string) => bigint; tokenBalance: (who: string) => Promise<bigint>; say: (s: string) => void;
};

export async function runChain(setup: ChainSetup, opts: RunOptions): Promise<ChainRun> {
  const { chain } = setup;
  const run: ChainRun = { chain: chain.key, name: chain.name, chainId: chain.id, mode: opts.mode, startedAt: new Date().toISOString(), steps: [] };
  const say = (s: string) => opts.log?.(`[${chain.key}] ${s}`);
  const viemChain = defineChain({ id: chain.id, name: chain.name, nativeCurrency: { name: chain.symbol, symbol: chain.symbol, decimals: 18 }, rpcUrls: { default: { http: [setup.rpcUrl] } } });
  const pub: PublicClient = createPublicClient({ chain: viemChain, transport: http(setup.rpcUrl, { timeout: 30_000, retryCount: 2 }) });
  const account = privateKeyToAccount(opts.funderKey);
  const funder: WalletClient = createWalletClient({ account, chain: viemChain, transport: http(setup.rpcUrl, { timeout: 30_000, retryCount: 2 }) });
  // A rehearsal chain has no explorer, so a link would lead nowhere.
  const explorer = (hash: string) => (opts.mode === "local" ? "" : `${chain.explorer}/tx/${hash}`);

  const step = async (name: string, fn: () => Promise<Partial<Step> | void>) => {
    const t = Date.now();
    say(name + "...");
    try {
      const r = (await fn()) ?? {};
      run.steps.push({ name, status: "pass", ms: Date.now() - t, ...r });
      say(`${name}: passed`);
    } catch (e) {
      if (e instanceof Stop) throw e;
      const msg = opts.scrub(e instanceof KingsAuthError ? `${e.code}: ${e.message}` : (e as Error).message ?? String(e)).split("\n")[0].slice(0, 300);
      run.steps.push({ name, status: "fail", detail: msg, ms: Date.now() - t });
      say(`${name}: FAILED ${msg}`);
      throw new Stop();
    }
  };
  const skip = (name: string, why: string) => run.steps.push({ name, status: "skip", detail: why });

  /** Waits for a transaction and reports its link and gas. */
  const receipt = async (hash: Hex) => {
    const r = await pub.waitForTransactionReceipt({ hash, timeout: 180_000, pollingInterval: 2_000 });
    if (r.status !== "success") throw new Error(`The transaction ${hash} reverted.`);
    const fee = r.gasUsed * (r.effectiveGasPrice ?? 0n);
    return { hash, explorerUrl: explorer(hash), gasUsed: r.gasUsed.toString(), fee: `${formatEther(fee)} ${chain.symbol}` };
  };
  const fromFunder = async (to: string, value: bigint) => receipt(await funder.sendTransaction({ account, chain: viemChain, to: to as Hex, value }));

  try {
    // ---- before anything: the right network, and enough to run ----
    await step("check the network", async () => {
      if (MAINNET_IDS.has(chain.id)) throw new Error(`Refusing to run: chain ${chain.id} is a main network.`);
      const id = await pub.getChainId();
      if (MAINNET_IDS.has(id)) throw new Error(`Refusing to run: the RPC serves chain ${id}, a main network.`);
      if (id !== chain.id) throw new Error(`The RPC serves chain ${id}, but ${chain.key} is chain ${chain.id}. Use ${chain.name}'s address.`);
      const have = await pub.getBalance({ address: account.address });
      if (have < parseEther(chain.funderNeeds)) {
        run.skipped = `the funder holds ${formatEther(have)} ${chain.symbol} and a run needs ${chain.funderNeeds}. Get free test coins at ${chain.faucet} and send them to ${account.address}.`;
        throw new Stop();
      }
      return { detail: `the funder holds ${formatEther(have)} ${chain.symbol}` };
    });

    // ---- the test token ----
    let tokenAddress = setup.tokenAddress as Hex | undefined;
    let tokenSymbol = "KAT", tokenDecimals = 6;
    await step(tokenAddress ? "use the configured test token" : "deploy a test token", async () => {
      if (tokenAddress) {
        tokenSymbol = (await pub.readContract({ address: tokenAddress, abi: erc20, functionName: "symbol" })) as string;
        tokenDecimals = Number(await pub.readContract({ address: tokenAddress, abi: erc20, functionName: "decimals" }));
        return { detail: `${tokenSymbol} at ${tokenAddress}` };
      }
      const hash = await funder.deployContract({ account, chain: viemChain, abi: token.abi, bytecode: token.bytecode });
      const r = await receipt(hash);
      const full = await pub.getTransactionReceipt({ hash });
      tokenAddress = full.contractAddress as Hex;
      return { hash: r.hash, explorerUrl: r.explorerUrl, gasUsed: r.gasUsed, detail: `KAT at ${tokenAddress}` };
    });
    const common: Ctx = {
      run, step, skip, pub, funder, account, viemChain, fromFunder, receipt, explorer, setup, opts, say,
      tokenAddress: () => tokenAddress!, tokenSymbol: () => tokenSymbol, tokenDecimals: () => tokenDecimals,
      tokenUnit: (n) => parseUnits(n, tokenDecimals),
      tokenBalance: async (who) => (await pub.readContract({ address: tokenAddress!, abi: erc20, functionName: "balanceOf", args: [who as Hex] })) as bigint,
    };

    // ---- one scenario on each kind of wallet ----
    await scenario(common, "eoa");

    if (!chain.smartAccounts) {
      skip("smart account", `${chain.name} has no smart accounts yet.`);
    } else if (!setup.bundlerUrl) {
      skip("smart account", `no bundler address (set ${chain.key.toUpperCase().replace(/-/g, "_")}_BUNDLER_URL).`);
    } else {
      await scenario(common, "smart");
      if (setup.paymasterUrl) await sponsored(common);
      else skip("sponsored send through a paymaster", "no paymaster address set.");
      if (chain.key === "ethereum-sepolia") await sessionKeys(common);
      else skip("session keys", "Safe's AllowanceModule is published on Ethereum Sepolia among the test networks.");
    }
  } catch (e) {
    if (!(e instanceof Stop)) run.steps.push({ name: "run", status: "fail", detail: opts.scrub((e as Error).message ?? String(e)).slice(0, 300) });
  }
  return run;
}

// ---------- the server and a person's devices ----------

function makeAuth(c: Ctx, wallets: { chain: object; plan?: boolean }) {
  const { chain } = c.setup;
  const entitlementUrl = "https://wallet-service.rehearsal.invalid";
  const fetchWith: typeof fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === entitlementUrl + "/v1/entitlement") {
      // The Pro features are tried with an entitlement made here, signed with the
      // development key that non-release builds of wallet.wasm trust. Checking real
      // entitlements is the wallet service's own test, not this suite's.
      const now = Date.now();
      return Response.json({ entitlement: issue(developmentKey(), { project: "prjlivetests", plan: "pro", features: PRO_FEATURES, issuedAt: now, expiresAt: now + 3_600_000 }) });
    }
    return fetch(input as any, init);
  };
  return kingsAuth({
    baseURL: origin, secret: randomBytes(24).toString("hex"), trustedOrigins: [origin], database: memoryAdapter(),
    emailAndPassword: { enabled: true }, password: { breachCheck: false }, maintenance: false,
    wallets: {
      walletKey: randomBytes(24).toString("hex"),
      perTransactionLimit: "1", dailyLimit: "10",
      chains: { [chain.key]: { rpcUrl: c.setup.rpcUrl, tokens: { [c.tokenSymbol()]: { address: c.tokenAddress(), decimals: c.tokenDecimals(), dailyLimit: "1000" } }, ...wallets.chain } },
      ...(wallets.plan ? { plan: "pro" as const, projectKey: "kwp_prjlivetests_0123456789abcdef0123", entitlementUrl } : {}),
    },
    fetch: fetchWith,
  } as any);
}

async function signUp(auth: ReturnType<typeof kingsAuth>) {
  const res = await auth.handler(new Request(origin + "/api/auth/sign-up/email", {
    method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ email: `live-${randomBytes(4).toString("hex")}@example.com`, password: "a long passphrase" }),
  }));
  if (res.status !== 200) throw new Error(`sign-up answered ${res.status}`);
  return res.headers.getSetCookie().map((x) => x.split(";")[0]).find((x) => x.startsWith("kingsauth.session="))!;
}

function device(auth: ReturnType<typeof kingsAuth>, cookie: string) {
  return createClient({
    baseURL: origin, storage: memoryStorage(),
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      headers.set("cookie", cookie);
      headers.set("origin", origin);
      return auth.handler(new Request(String(input), { ...init, headers }));
    }) as typeof fetch,
  });
}

/** After a smart account send: waits until the bundler's operation is in a block, and returns that transaction. */
async function opTransaction(phone: ReturnType<typeof device>, chain: string, sent: { userOpHash?: string; transactionId: string }): Promise<Hex> {
  return until("the operation to be included in a block", async () => {
    const rows = (await phone.wallet.transactions({ chain })).transactions as any[];
    const row = rows.find((r) => r.id === sent.transactionId || r.userOpHash === sent.userOpHash);
    if (row?.status === "failed") throw new Error("The bundler reported the operation as failed.");
    return row?.hash as Hex | undefined;
  }, 240_000, 3_000);
}

// ---------- the main scenario, for a plain wallet and for a smart account ----------

async function scenario(c: Ctx, kind: "eoa" | "smart") {
  const { chain } = c.setup;
  const smart = kind === "smart";
  const label = smart ? "smart account: " : "";
  const auth = makeAuth(c, { chain: smart ? { account: "safe", bundlerUrl: c.setup.bundlerUrl } : {} });
  const cookie = await signUp(auth);
  const phone = device(auth, cookie);
  const sym = c.tokenSymbol();
  let address = "", backupFile: any;

  await c.step(label + "create a wallet with split keys", async () => {
    const made = await phone.wallet.create({ chain: chain.key, backup: { kind: "file", passphrase: PASSPHRASE } });
    address = getAddress(made.wallet.address);
    backupFile = made.backupFile;
    if (!(await phone.wallet.hasDeviceShare(made.wallet))) throw new Error("The device did not keep its key piece.");
    if (smart) {
      if ((made.wallet as any).account !== "safe") throw new Error("The wallet is not a smart account.");
      c.run.smartAddress = address;
    } else c.run.address = address;
    return { detail: address };
  });

  await c.step(label + "fund the wallet from the funder", async () => {
    const r = await c.fromFunder(address, parseEther(chain.fund));
    await until("the balance to show", async () => (await c.pub.getBalance({ address: address as Hex })) > 0n, 60_000, 1_500);
    return { hash: r.hash, explorerUrl: r.explorerUrl, gasUsed: r.gasUsed, detail: `${chain.fund} ${chain.symbol}` };
  });

  if (smart) {
    const code = await c.pub.getCode({ address: address as Hex });
    if (code && code !== "0x") { c.run.steps.push({ name: label + "the account starts undeployed", status: "fail", detail: "the smart account was already deployed before the first send" }); throw new Stop(); }
  }

  /** One native send, and its proof on the chain. */
  const sendNative = async (client: typeof phone, to: string) => {
    const sent = await client.wallet.send({ chain: chain.key, to, value: SENT });
    const hash = smart ? await opTransaction(client, chain.key, sent) : (sent.hash as Hex);
    return c.receipt(hash);
  };

  await c.step(label + (smart ? "send native coin, deploying the account on the first send" : "send native coin"), async () => {
    const r = await sendNative(phone, c.account.address);
    if (smart) {
      const code = await c.pub.getCode({ address: address as Hex });
      if (!code || code === "0x") throw new Error("The first send did not deploy the smart account.");
    }
    return { hash: r.hash, explorerUrl: r.explorerUrl, gasUsed: r.gasUsed, detail: `${SENT} ${chain.symbol} to the funder, fee ${r.fee}${smart ? ", account deployed" : ""}` };
  });

  await c.step(label + `send an ERC-20 token (${sym})`, async () => {
    const ten = c.tokenUnit("10");
    await c.receipt(await c.funder.writeContract({ account: c.account, chain: c.viemChain, address: c.tokenAddress(), abi: erc20, functionName: "transfer", args: [address as Hex, ten] }));
    await until("the token balance to show", async () => (await c.tokenBalance(address)) >= ten, 60_000, 1_500);
    const funderBefore = await c.tokenBalance(c.account.address);
    const sent = await phone.wallet.sendToken({ chain: chain.key, token: sym, to: c.account.address, amount: "4" });
    const hash = smart ? await opTransaction(phone, chain.key, sent) : (sent.hash as Hex);
    const r = await c.receipt(hash);
    const funderAfter = await c.tokenBalance(c.account.address);
    if (funderAfter - funderBefore !== c.tokenUnit("4")) throw new Error(`The token balance moved by ${formatUnits(funderAfter - funderBefore, c.tokenDecimals())}, not 4.`);
    return { hash: r.hash, explorerUrl: r.explorerUrl, gasUsed: r.gasUsed, detail: `4 ${sym} to the funder, fee ${r.fee}` };
  });

  // A new device that has only the app's piece (on the server) and the backup.
  const laptop = device(auth, cookie);
  await c.step(label + "recover with the app piece and the backup, on a new device", async () => {
    const prf = new Uint8Array(randomBytes(32));
    const back = await laptop.wallet.recover({ chain: chain.key, backup: { kind: "file", file: JSON.stringify(backupFile), passphrase: PASSPHRASE }, newBackup: { kind: "prf", secret: prf, credentialId: "live-test" } });
    if (getAddress(back.wallet.address) !== address) throw new Error(`Recovery made ${back.wallet.address}, not ${address}.`);
    return { detail: "same address" };
  });

  await c.step(label + "send again from the same address", async () => {
    const r = await sendNative(laptop, c.account.address);
    return { hash: r.hash, explorerUrl: r.explorerUrl, gasUsed: r.gasUsed, detail: `${SENT} ${chain.symbol} from the recovered wallet, fee ${r.fee}` };
  });

  await c.step(label + "the old device piece no longer signs", async () => {
    try { await phone.wallet.send({ chain: chain.key, to: c.account.address, value: SENT }); } catch (e) {
      if (e instanceof KingsAuthError && (e.code === "run_failed" || e.code === "device_share_missing")) return { detail: e.code };
      throw e;
    }
    throw new Error("The old device could still send after a recovery.");
  });

  // Hand back what is left, so a nightly run costs only fees. A failure here is a note, not a failure.
  try {
    const left = await c.tokenBalance(address);
    if (left > 0n) {
      const s = await laptop.wallet.sendToken({ chain: chain.key, token: sym, to: c.account.address, amount: formatUnits(left, c.tokenDecimals()) });
      if (smart) await opTransaction(laptop, chain.key, s); else await c.receipt(s.hash as Hex);
    }
    await sleep(1_000);
    const bal = await c.pub.getBalance({ address: address as Hex });
    const reserve = smart ? parseEther(chain.fund) / 4n : parseEther("0.0005");
    if (bal > reserve * 2n) {
      const value = formatEther(bal - reserve);
      const s = await laptop.wallet.send({ chain: chain.key, to: c.account.address, value });
      const h = smart ? await opTransaction(laptop, chain.key, s) : (s.hash as Hex);
      const r = await c.receipt(h);
      c.run.steps.push({ name: label + "send what is left back to the funder", status: "pass", hash: r.hash, explorerUrl: r.explorerUrl, gasUsed: r.gasUsed, detail: `${value} ${chain.symbol}` });
    }
  } catch (e) {
    c.run.steps.push({ name: label + "send what is left back to the funder", status: "skip", detail: `not done: ${c.opts.scrub((e as Error).message).slice(0, 160)}` });
  }
}

// ---------- a send that a paymaster pays for ----------

async function sponsored(c: Ctx) {
  const { chain } = c.setup;
  const auth = makeAuth(c, { plan: true, chain: { account: "safe", bundlerUrl: c.setup.bundlerUrl, paymaster: { url: c.setup.paymasterUrl, ...(c.setup.paymasterContext ? { context: c.setup.paymasterContext } : {}) } } });
  const phone = device(auth, await signUp(auth));
  let address = "";
  await c.step("sponsored send: create a wallet and fund it with only the amount to send", async () => {
    const made = await phone.wallet.create({ chain: chain.key, backup: { kind: "file", passphrase: PASSPHRASE } });
    address = getAddress(made.wallet.address);
    const r = await c.fromFunder(address, parseEther("0.0002"));
    await until("the balance to show", async () => (await c.pub.getBalance({ address: address as Hex })) > 0n, 60_000, 1_500);
    return { hash: r.hash, explorerUrl: r.explorerUrl, gasUsed: r.gasUsed, detail: `0.0002 ${chain.symbol}, too little to pay a fee` };
  });
  await c.step("sponsored send through the paymaster", async () => {
    const before = await c.pub.getBalance({ address: address as Hex });
    const sent = await phone.wallet.send({ chain: chain.key, to: c.account.address, value: SENT });
    const hash = await opTransaction(phone, chain.key, sent);
    const r = await c.receipt(hash);
    const after = await c.pub.getBalance({ address: address as Hex });
    if (before - after !== parseEther(SENT)) throw new Error(`The wallet's balance fell by ${formatEther(before - after)}, not ${SENT}: the paymaster did not pay the fee.`);
    return { hash: r.hash, explorerUrl: r.explorerUrl, gasUsed: r.gasUsed, detail: `the wallet paid only the ${SENT} sent; the paymaster paid the fee` };
  });
}

// ---------- session keys (Safe's AllowanceModule is on Ethereum Sepolia) ----------

async function sessionKeys(c: Ctx) {
  const { chain } = c.setup;
  const auth = makeAuth(c, { plan: true, chain: { account: "safe", bundlerUrl: c.setup.bundlerUrl, sessionKeys: { enabled: true } } });
  const phone = device(auth, await signUp(auth));
  let address = "", sessionId = "";
  await c.step("session keys: create and fund a wallet", async () => {
    const made = await phone.wallet.create({ chain: chain.key, backup: { kind: "file", passphrase: PASSPHRASE } });
    address = getAddress(made.wallet.address);
    const r = await c.fromFunder(address, parseEther(chain.fund));
    await until("the balance to show", async () => (await c.pub.getBalance({ address: address as Hex })) > 0n, 60_000, 1_500);
    return { hash: r.hash, explorerUrl: r.explorerUrl, gasUsed: r.gasUsed, detail: `${chain.fund} ${chain.symbol}` };
  });
  await c.step("session keys: set up a session key with a small limit", async () => {
    const made = await phone.wallet.session.create({ chain: chain.key, limit: "0.001", seconds: 900 });
    sessionId = made.session.id;
    const hash = made.userOpHash ? await until("the setup operation", async () => {
      const rows = (await phone.wallet.transactions({ chain: chain.key })).transactions as any[];
      return rows.find((r) => r.userOpHash === made.userOpHash)?.hash as Hex | undefined;
    }, 240_000, 3_000) : undefined;
    const r = hash ? await c.receipt(hash) : undefined;
    return { hash: r?.hash, explorerUrl: r?.explorerUrl, gasUsed: r?.gasUsed, detail: "limit 0.001, 15 minutes" };
  });
  await c.step("session keys: send with the key and no device", async () => {
    const sent = await phone.wallet.session.send({ sessionId, to: c.account.address, value: SENT });
    const r = await c.receipt(sent.hash as Hex);
    let refused = "";
    try { await phone.wallet.session.send({ sessionId, to: c.account.address, value: "0.01" }); } catch (e) { refused = (e as KingsAuthError).code; }
    if (refused !== "session_limit_reached") throw new Error(`A send over the limit answered "${refused || "ok"}", not session_limit_reached.`);
    return { hash: r.hash, explorerUrl: r.explorerUrl, gasUsed: r.gasUsed, detail: `${SENT} sent by the session key; a send over its limit was refused` };
  });
  await c.step("session keys: end the session and take the key off the account", async () => {
    await phone.wallet.session.revoke({ sessionId });
    const removed = await phone.wallet.session.removeOnChain({ chain: chain.key });
    return { detail: `${removed.removed.length} key removed on chain` };
  });
}
