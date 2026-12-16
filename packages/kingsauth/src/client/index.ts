// kingsauth/client: the typed client for the browser and Node. It calls your
// KingsAuth routes and, for wallets, runs the device and backup pieces of
// each wallet key on this device, talking to your server's piece through
// POST {basePath}/wallet/run. No screens: build your own.
import "../../dist/wasm_exec.js";
import checksums from "../../dist/checksums.js";
import { startGo } from "../go.ts";
import {
  DEFAULT_PRF_SALT, MIN_PASSPHRASE, openFile, openPRF, prfFromPasskey, prepareFileSeal, preparePRFSeal, unb64,
  type BackupFile, type PRFBlob,
} from "./backup.ts";
import { indexedDBStorage, memoryStorage, type WalletStorage } from "./storage.ts";
import { authApi, type AuthOptions } from "./auth.ts";

export type { AuthError, AuthOptions, AuthSession, PasskeyInfo, Result, SecondStepMethod, SignInData, User } from "./auth.ts";

export { memoryStorage, indexedDBStorage, prfFromPasskey, type WalletStorage, type BackupFile };

export interface ClientOptions extends AuthOptions {
  /** Your app's address. Defaults to the page's origin in a browser. */
  baseURL?: string;
  /** Where your KingsAuth handler is mounted. Default "/api/auth". */
  basePath?: string;
  /** The fetch to use. In the browser it sends cookies (credentials: "include"). */
  fetch?: typeof fetch;
  /**
   * Where wallet.wasm is: a URL, or its bytes. Leave it out: your server
   * serves the file at {basePath}/wallet.wasm. Its checksum is checked
   * either way.
   */
  walletWasm?: string | URL | ArrayBuffer | Uint8Array;
  /** Where device shares are kept. IndexedDB in a browser, memory elsewhere. */
  storage?: WalletStorage;
  /**
   * How a wallet's backup is kept when you do not choose per call. The
   * backup is never skipped: a passkey (WebAuthn PRF) is used when this
   * device has one that supports it, otherwise a passphrase file, which
   * needs `passphrase` and `saveFile`. With neither, creating a wallet
   * stops with `backup_unavailable`.
   */
  backup?: {
    /** Asks the person for a passphrase of at least 12 characters. `purpose` is "create" for a new backup and "open" for an existing file. */
    passphrase?: (ask: { purpose: "create" | "open"; chain: string }) => string | Promise<string>;
    /** Receives a new backup file to keep. Offer it as a download. It runs before the wallet is made final, so a failure here stops everything. */
    saveFile?: (file: BackupFile, wallet: { chain: string; address: string }) => void | Promise<void>;
    /** Gives back the backup file during recovery. */
    loadFile?: (ask: { chain: string }) => string | BackupFile | Promise<string | BackupFile>;
    /** Set to false to never use a passkey for the backup. */
    passkey?: boolean;
  };
}

export class KingsAuthError extends Error {
  code: string;
  status: number;
  details: Record<string, unknown>;
  constructor(code: string, message: string, status = 0, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "KingsAuthError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface Wallet {
  id: string;
  chain: string;
  /** Where the funds are: the smart account, or the key's own address. */
  address: string;
  /** "safe" when a Safe smart account holds the funds, else "eoa". */
  account: "eoa" | "safe";
  /** The split key's own address. With "eoa" it is the same as address. */
  owner: string;
  chainId: number;
  symbol: string;
  backupKind: "prf" | "file";
  createdAt: number;
  explorerUrl: string;
}

/** How to seal a new backup: with a passkey (PRF) or a passphrase file. */
export type NewBackup =
  | { kind: "file"; passphrase: string }
  | { kind: "prf"; secret?: Uint8Array<ArrayBuffer>; credentialId?: string; salt?: Uint8Array<ArrayBuffer> };

/** How to open the existing backup during recovery. */
export type ExistingBackup =
  | { kind: "file"; file: BackupFile | string; passphrase: string }
  | { kind: "prf"; secret?: Uint8Array<ArrayBuffer> };

/** A wallet with its actions aimed at its own chain. What `wallet.ensure()` returns. */
export interface WalletHandle extends Wallet {
  send(a: { to: string; value: string; confirm?: (tx: TransactionPreview) => boolean | Promise<boolean> }): Promise<SendResult>;
  sendToken(a: { token: string; to: string; amount: string; confirm?: (tx: TransactionPreview) => boolean | Promise<boolean> }): Promise<SendResult>;
  call(a: { contract: string; function: string; args?: unknown[]; value?: string; confirm?: (tx: TransactionPreview) => boolean | Promise<boolean> }): Promise<SendResult>;
  balance(): Promise<{ address: string; native: string; tokens: Record<string, string> }>;
  recover(a?: { backup?: ExistingBackup; newBackup?: NewBackup }): Promise<{ wallet: Wallet; backupFile?: BackupFile }>;
  hasDeviceShare(): Promise<boolean>;
}

export interface TransactionPreview {
  chain: string;
  /** "native", "token" or "call". */
  kind: string;
  /** The recipient, or the contract for a call. */
  to: string;
  /** Native coin sent, in native units. */
  value: string;
  /** For a token: its symbol and the amount in token units. */
  token?: string;
  amount?: string;
  /** For a call: the function and its arguments. */
  function?: string;
  args?: unknown[];
  /** The most the network fee can be, in native units. */
  maxFee: string;
  nonce: number;
  /** "safe" when the send is a smart account operation. */
  account: "eoa" | "safe";
  /** For a smart account: this send also deploys the account. */
  deploys?: boolean;
  /** Your paymaster pays the fee (Pro). */
  sponsored?: boolean;
  /** The fee is paid in this token (Pro); maxFee is then in its units, such as "2 USDC". */
  feeToken?: string;
}

/** What a new session key will be allowed to do, for confirm. */
export interface SessionPreview {
  chain: string;
  /** The token's symbol, or undefined for the native coin. */
  token?: string;
  /** The most it may send, in the asset's units. */
  limit: string;
  /** The limit renews every so many minutes; 0 means once for the session's life. */
  resetMinutes: number;
  expiresAt: number;
  /** Native coin the session key gets for its own gas. */
  gasFloat: string;
  /** The session key's address. */
  delegate: string;
  maxFee: string;
  deploys: boolean;
}

export interface SessionInfo {
  id: string; chain: string; delegate: string; token?: string; limit: string; resetMinutes: number;
  status: "pending" | "active" | "expired" | "revoked"; expiresAt: number; createdAt: number;
  /**
   * Where taking the key off the account stands. An ended key's delegate
   * stays on the account ("queued") until an operation this device signs
   * removes it: the next send does, or wallet.session.removeOnChain().
   */
  removal?: "none" | "queued" | "sent" | "done";
}

/** What wallet.session.removeOnChain() shows before the device signs. */
export interface SessionRemovalPreview {
  chain: string;
  /** The session keys' addresses that come off the account. */
  delegates: string[];
  maxFee: string;
}

interface FeeApproval { token: { symbol: string; address: string; decimals: number }; amount: string; spender: string }

/**
 * A send that went out. A plain wallet gets the transaction hash; a smart
 * account gets the user operation's hash, and the transaction hash later
 * in wallet.transactions().
 */
export interface SendResult { hash?: string; explorerUrl?: string; userOpHash?: string; transactionId: string }

/** A chain as GET /wallets lists it, with what the app allows on it. */
export interface ChainInfo {
  key: string; name: string; id: number; symbol: string; testnet: boolean;
  /** "safe" when new wallets on this chain get a smart account. */
  account: "eoa" | "safe";
  tokens: { symbol: string; address: string; decimals: number; perTransactionLimit: string; dailyLimit: string }[];
  contracts: { name: string; address: string; functions: string[]; confirm: boolean }[];
}

interface Intent {
  kind: "native" | "token" | "call";
  to: string;
  value?: string;
  amount?: string;
  token?: { symbol: string; address: string; decimals: number };
  function?: string;
  args?: unknown[];
}

interface Party {
  startRun(plan: string, local: string): { id: number } | { error: string };
  deliver(id: number, messages: string): string;
  wait(id: number, ms: number): Promise<{ messages: unknown[]; done: boolean; error?: string }>;
  result(id: number): { shares: Record<string, string>; backup?: Uint8Array; address: string; signature?: unknown } | { error: string };
  close(id: number): void;
  shareInfo(share: string): { party: string; address: string } | { error: string };
  txSigningHash(tx: string): { digest: string } | { error: string };
  checkTx(intent: string, chainId: number, tx: string): { digest: string } | { error: string };
  checkUserOp(intent: string, chainId: number, owner: string, userOp: string, fee?: string, removals?: string): { digest: string } | { error: string };
  checkRemovalOp(chainId: number, owner: string, userOp: string, removals: string, fee?: string): { digest: string } | { error: string };
  checkSessionOp(session: string, chainId: number, owner: string, userOp: string, fee?: string): { digest: string } | { error: string };
  chains(): { key: string; id: number; symbol: string; testnet: boolean }[];
  parseUnits(v: string): string;
  formatUnits(v: string): string;
}

interface Plan { op: string; base?: string; digest?: string; signers?: string[]; address?: string }

interface UserOpJSON {
  sender: string; nonce: string; factory?: string; factoryData?: string; callData: string;
  callGasLimit: string; verificationGasLimit: string; preVerificationGas: string;
  maxFeePerGas: string; maxPriorityFeePerGas: string;
  paymaster?: string; paymasterVerificationGasLimit?: string; paymasterPostOpGasLimit?: string; paymasterData?: string;
  signature: string;
}

interface TxJSON {
  chainId: string; nonce: number; maxPriorityFeePerGas: string; maxFeePerGas: string;
  gas: number; to: string; value: string; data: string;
}

let party: Promise<Party> | undefined;

async function loadParty(src: ClientOptions["walletWasm"], serverURL: string, doFetch: typeof fetch): Promise<Party> {
  let bytes: ArrayBuffer | Uint8Array;
  if (src instanceof ArrayBuffer || src instanceof Uint8Array) {
    bytes = src;
  } else if (!src) {
    // By default the server your handler runs on serves it, at {basePath}/wallet.wasm.
    // The checksum in the address keeps a cached copy from outliving an upgrade.
    const res = await doFetch(`${serverURL}?v=${checksums["wallet.wasm"].slice(0, 12)}`);
    if (!res.ok) throw new KingsAuthError("wallet_wasm_missing", `wallet.wasm could not be loaded from ${serverURL} (${res.status}). Turn wallets on in auth.ts, or pass walletWasm.`);
    bytes = await res.arrayBuffer();
  } else {
    const url = new URL(String(src), (globalThis as any).location?.href);
    if (url.protocol === "file:") {
      const fs = "node:fs/promises";
      const { readFile } = await import(/* @vite-ignore */ fs);
      bytes = await readFile(url);
    } else {
      const res = await fetch(url);
      if (!res.ok) throw new KingsAuthError("wallet_wasm_missing", `wallet.wasm could not be loaded from ${url} (${res.status}).`);
      bytes = await res.arrayBuffer();
    }
  }
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", view as Uint8Array<ArrayBuffer>));
  const hex = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
  if (hex !== checksums["wallet.wasm"]) {
    throw new KingsAuthError("wallet_wasm_mismatch", "wallet.wasm does not match this release of kingsauth/client. Serve the file from the same package version.");
  }
  return startGo<Party>(view as Uint8Array<ArrayBuffer>, "__kingsauthWallet");
}

export function createClient(options: ClientOptions = {}) {
  const loc = (globalThis as any).location;
  const baseURL = (options.baseURL ?? loc?.origin ?? "").replace(/\/$/, "");
  if (!baseURL) throw new KingsAuthError("bad_config", "createClient needs baseURL outside a browser.");
  const basePath = options.basePath ?? "/api/auth";
  const doFetch = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, { credentials: "include", ...init }));
  let storage = options.storage;
  const store = () => (storage ??= (globalThis as any).indexedDB ? indexedDBStorage() : memoryStorage());
  const wasm = () => (party ??= loadParty(options.walletWasm, baseURL + basePath + "/wallet.wasm", doFetch).catch((err) => { party = undefined; throw err; }));

  async function request<T = any>(method: string, route: string, body?: unknown): Promise<T> {
    const res = await doFetch(baseURL + basePath + route, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let out: any = {};
    try { out = text ? JSON.parse(text) : {}; } catch { /* not JSON */ }
    if (!res.ok) {
      const { error, ...details } = out;
      throw new KingsAuthError(error?.code ?? "http_error", error?.message ?? `Request failed with ${res.status}.`, res.status, details);
    }
    return out as T;
  }

  const shareKey = (chain: string, address: string) => `kingsauth.wallet.${chain}.${address.toLowerCase()}`;

  // Plays this device's parties until both sides have finished. One loop
  // sends this side's messages as soon as they exist; the other waits for
  // the server's.
  async function drive(p: Party, runId: string, id: number): Promise<void> {
    const deadline = Date.now() + 3 * 60_000;
    let serverDone = false;
    let failure: unknown;
    const deliver = (messages: unknown[]) => {
      if (!messages.length) return;
      const err = p.deliver(id, JSON.stringify(messages));
      if (err) throw new KingsAuthError("run_failed", err);
    };
    const step = async (messages: unknown[], waitMs: number) => {
      const res = await request<{ messages: unknown[]; done: boolean; error?: string }>("POST", "/wallet/run", { runId, messages, waitMs });
      if (res.error) throw new KingsAuthError("run_failed", "The wallet step failed on the server. Try again.");
      deliver(res.messages);
      if (res.done) serverDone = true;
    };
    const guard = () => {
      if (failure) throw failure;
      if (Date.now() > deadline) throw new KingsAuthError("run_timeout", "The wallet step took too long. Try again.");
    };
    // Once this side is done its last messages are in hand, so the sender
    // stops. (Looping on an already-finished wait would settle only
    // microtasks and starve the network replies the receiver needs.)
    const sender = async () => {
      for (;;) {
        guard();
        const local = await p.wait(id, 500);
        if (local.error) throw new KingsAuthError("run_failed", local.error);
        if (local.messages.length) await step(local.messages, 0);
        if (local.done) return;
      }
    };
    const receiver = async () => {
      while (!serverDone) {
        guard();
        await step([], 5000);
      }
    };
    const both = [sender(), receiver()].map((pr) => pr.catch((err) => { failure ??= err; throw err; }));
    try {
      await Promise.all(both);
    } catch {
      await Promise.allSettled(both);
      throw failure;
    }
  }

  async function run(plan: Plan, local: { parties?: string[]; shares?: string[] }, runId: string) {
    const p = await wasm();
    const started = p.startRun(JSON.stringify(plan), JSON.stringify(local));
    if ("error" in started) throw new KingsAuthError("run_failed", started.error);
    try {
      await drive(p, runId, started.id);
      const res = p.result(started.id);
      if ("error" in res) throw new KingsAuthError("run_failed", res.error);
      return res;
    } catch (err) {
      await request("POST", "/wallet/cancel", { runId }).catch(() => undefined);
      throw err;
    } finally {
      p.close(started.id);
    }
  }

  type Sealed = { kind: "prf" | "file"; blob?: string; file?: BackupFile };

  /**
   * Gets ready to seal a new backup before the run that makes it: the
   * passphrase key is derived and the passkey asked here, so the device
   * holds the backup piece only for the moment it takes to encrypt it.
   */
  async function prepareBackup(backup: NewBackup, chain: string): Promise<(share: Uint8Array, address: string) => Promise<Sealed>> {
    if (backup?.kind === "file") {
      if ((backup.passphrase ?? "").length < MIN_PASSPHRASE) {
        throw new KingsAuthError("weak_passphrase", `Use a passphrase of at least ${MIN_PASSPHRASE} characters.`);
      }
      const seal = await prepareFileSeal(backup.passphrase, chain);
      return async (share, address) => ({ kind: "file", file: await seal(share, address) });
    }
    if (backup?.kind === "prf") {
      let { secret, credentialId, salt } = backup;
      if (!secret) ({ secret, credentialId, salt } = await prfFromPasskey({ credentialId, salt }));
      const seal = await preparePRFSeal(secret, chain, salt ?? DEFAULT_PRF_SALT, credentialId);
      return async (share, address) => ({ kind: "prf", blob: JSON.stringify(await seal(share, address)) });
    }
    throw new KingsAuthError("bad_request", "backup.kind must be \"file\" or \"prf\".");
  }

  /** Seals the backup piece straight from the run's result and wipes it. */
  async function sealResult(seal: (share: Uint8Array, address: string) => Promise<Sealed>, res: { backup?: Uint8Array; address: string }): Promise<Sealed> {
    if (!res.backup) throw new KingsAuthError("run_failed", "The wallet step made no backup piece.");
    try {
      return await seal(res.backup, res.address);
    } finally {
      res.backup.fill(0);
      delete res.backup;
    }
  }

  async function openBackup(backup: ExistingBackup, stored: { kind: string; blob?: string | null }): Promise<string> {
    try {
      if (backup.kind === "file") {
        const file = typeof backup.file === "string" ? JSON.parse(backup.file) as BackupFile : backup.file;
        return await openFile(file, backup.passphrase);
      }
      if (!stored.blob) throw new Error("no passkey backup is stored for this wallet");
      const blob = JSON.parse(stored.blob) as PRFBlob;
      const secret = backup.secret ?? (await prfFromPasskey({ credentialId: blob.credentialId, salt: unb64(blob.prfSalt) })).secret;
      return await openPRF(blob, secret);
    } catch (err) {
      throw new KingsAuthError("backup_not_opened", "The backup could not be opened. Check the passphrase, file or passkey.", 0, { cause: String(err) });
    }
  }

  // The backup when the caller does not choose one. A passkey when this device can do
  // WebAuthn PRF; otherwise a passphrase file through the callbacks you gave. Never none.
  const hasPasskeys = () => !!(globalThis as any).navigator?.credentials?.get && !!(globalThis as any).PublicKeyCredential;
  async function defaultNewBackup(chain: string): Promise<NewBackup> {
    const o = options.backup ?? {};
    if (o.passkey !== false && hasPasskeys()) {
      try {
        return { kind: "prf", ...(await prfFromPasskey()) };
      } catch { /* no passkey with PRF on this device: fall back to a file */ }
    }
    if (!o.passphrase || !o.saveFile) {
      throw new KingsAuthError(
        "backup_unavailable",
        "This device cannot keep the backup in a passkey, and no passphrase file is set up. " +
          "Give createClient({ backup: { passphrase, saveFile } }) so the person can keep a backup file. A wallet is never made without a backup.",
      );
    }
    return { kind: "file", passphrase: await o.passphrase({ purpose: "create", chain }) };
  }
  async function defaultExistingBackup(chain: string): Promise<ExistingBackup> {
    const mine = ((await request<{ wallets: Wallet[] }>("GET", "/wallets")).wallets).find((w) => w.chain === chain);
    if (!mine) throw new KingsAuthError("wallet_not_found", `You have no wallet on ${chain} to recover.`);
    if (mine.backupKind === "prf") return { kind: "prf" };
    const o = options.backup ?? {};
    if (!o.loadFile || !o.passphrase) {
      throw new KingsAuthError("backup_unavailable", "This wallet's backup is a passphrase file. Give createClient({ backup: { loadFile, passphrase } }) to ask the person for it, or pass backup to recover().");
    }
    return { kind: "file", file: await o.loadFile({ chain }), passphrase: await o.passphrase({ purpose: "open", chain }) };
  }
  async function keep(sealed: Sealed, wallet: { chain: string; address: string }) {
    if (sealed.file && options.backup?.saveFile) await options.backup.saveFile(sealed.file, wallet);
  }

  // Which chain a call is about. Named, or the only one this app has turned on. Never a guess.
  async function resolveChain(chain?: string): Promise<string> {
    if (chain) return chain;
    listing ??= request<{ chains: ChainInfo[] }>("GET", "/wallets").catch((err) => { listing = undefined; throw err; });
    const keys = (await listing).chains.map((c) => c.key);
    if (keys.length === 1) return keys[0];
    throw new KingsAuthError("chain_required", `This app has ${keys.length} chains turned on (${keys.join(", ")}). Say which one: pass chain.`);
  }

  // What the app allows on each chain, from GET /wallets, read once.
  let listing: Promise<{ chains: ChainInfo[] }> | undefined;
  async function chainInfo(chain: string): Promise<ChainInfo> {
    listing ??= request<{ chains: ChainInfo[] }>("GET", "/wallets").catch((err) => { listing = undefined; throw err; });
    const c = (await listing).chains.find((x) => x.key === chain);
    if (!c) throw new KingsAuthError("chain_not_enabled", `${chain} is not turned on in this app.`);
    return { ...c, tokens: c.tokens ?? [], contracts: c.contracts ?? [] };
  }

  // signSend asks the server for a send, rebuilds what must be signed from
  // what this device asked for (in wallet.wasm), shows it, signs, finishes.
  async function signSend(chain: string, body: object, intent: Intent, confirm?: (tx: TransactionPreview) => boolean | Promise<boolean>): Promise<SendResult> {
    const p = await wasm();
    const start = await request<{ runId: string; plan: Plan; tx?: TxJSON; userOp?: UserOpJSON; fee?: FeeApproval | null; sponsored?: boolean; removals?: string[] }>("POST", "/wallet/send", body);
    const cancel = () => request("POST", "/wallet/cancel", { runId: start.runId }).catch(() => undefined);
    const { plan, tx, userOp } = start;
    const c = p.chains().find((x) => x.key === chain);
    const checked = !c || plan.op !== "sign" ? { error: "no chain" }
      : userOp ? p.checkUserOp(JSON.stringify(intent), c.id, plan.address ?? "", JSON.stringify(userOp), start.fee ? JSON.stringify(start.fee) : "", start.removals?.length ? JSON.stringify(start.removals) : "")
      : tx ? p.checkTx(JSON.stringify(intent), c.id, JSON.stringify(tx))
      : { error: "nothing to sign" };
    if ("error" in checked || checked.digest !== plan.digest) {
      await cancel();
      throw new KingsAuthError("transaction_mismatch", "The server's transaction does not match what you asked to send, so nothing was signed.");
    }
    const common = {
      chain, kind: intent.kind, to: intent.to, token: intent.kind === "token" ? intent.token!.symbol : undefined,
      amount: intent.amount, function: intent.function, args: intent.args,
    };
    let preview: TransactionPreview;
    if (userOp) {
      // The intent was checked against the operation's call, so its
      // value is what goes out.
      const gas = BigInt(userOp.callGasLimit) + BigInt(userOp.verificationGasLimit) + BigInt(userOp.preVerificationGas);
      const fee = start.fee;
      preview = {
        ...common, value: intent.kind === "token" ? "0" : (intent.value ?? "0"),
        maxFee: fee ? `${fee.amount} ${fee.token.symbol}` : userOp.paymaster ? "0" : p.formatUnits((gas * BigInt(userOp.maxFeePerGas)).toString()),
        nonce: Number(BigInt(userOp.nonce)), account: "safe", deploys: !!userOp.factory,
        sponsored: !!userOp.paymaster && !fee, feeToken: fee?.token.symbol,
      };
    } else {
      preview = {
        ...common, to: intent.kind === "token" ? intent.to : tx!.to, value: p.formatUnits(tx!.value),
        maxFee: p.formatUnits((BigInt(tx!.maxFeePerGas) * BigInt(tx!.gas)).toString()), nonce: tx!.nonce, account: "eoa",
      };
    }
    if (confirm && !(await confirm(preview))) {
      await cancel();
      throw new KingsAuthError("cancelled", "The send was cancelled.");
    }
    const device = await store().get(shareKey(chain, plan.address!));
    if (!device) {
      await cancel();
      throw new KingsAuthError("device_share_missing", "This device does not hold this wallet's key piece. Recover the wallet on this device first.");
    }
    await run(plan, { shares: [device] }, start.runId);
    return request("POST", "/wallet/send/finish", { runId: start.runId });
  }

  // signSession sets a session key up: checks the setup operation against
  // what this device asked for, shows it, signs, finishes.
  async function signSession(chain: string, body: { chain: string; token?: string; limit: string; resetMinutes: number; seconds?: number },
    confirm?: (s: SessionPreview) => boolean | Promise<boolean>): Promise<{ session: SessionInfo; userOpHash?: string }> {
    const p = await wasm();
    type SessionRequest = { delegate: string; token?: { symbol: string; address: string; decimals: number }; limit: string; resetMinutes: number; gasFloat: string };
    const start = await request<{ runId: string; plan: Plan; userOp: UserOpJSON; fee?: FeeApproval | null; maxFee: string;
      session: { id: string; expiresAt: number; request: SessionRequest } }>("POST", "/wallet/session/create", body);
    const cancel = () => request("POST", "/wallet/cancel", { runId: start.runId }).catch(() => undefined);
    const { plan, userOp, session } = start;
    const req = session.request;
    const c = p.chains().find((x) => x.key === chain);
    let token: ChainInfo["tokens"][number] | undefined;
    if (body.token) token = (await chainInfo(chain)).tokens.find((t) => t.symbol === body.token);
    // What the person asked for must be what the server set up.
    const asked = req.limit === body.limit && req.resetMinutes === body.resetMinutes &&
      (body.token ? !!token && req.token?.address.toLowerCase() === token.address.toLowerCase() && req.token.decimals === token.decimals : !req.token);
    const checked = !c || plan.op !== "sign" || !asked ? { error: "mismatch" }
      : p.checkSessionOp(JSON.stringify(req), c.id, plan.address ?? "", JSON.stringify(userOp), start.fee ? JSON.stringify(start.fee) : "");
    if ("error" in checked || checked.digest !== plan.digest) {
      await cancel();
      throw new KingsAuthError("transaction_mismatch", "The server's session setup does not match what you asked for, so nothing was signed.");
    }
    const preview: SessionPreview = {
      chain, token: body.token, limit: body.limit, resetMinutes: body.resetMinutes, expiresAt: session.expiresAt,
      gasFloat: req.gasFloat, delegate: req.delegate, maxFee: start.maxFee, deploys: !!userOp.factory,
    };
    if (confirm && !(await confirm(preview))) {
      await cancel();
      throw new KingsAuthError("cancelled", "The session key was cancelled.");
    }
    const device = await store().get(shareKey(chain, plan.address!));
    if (!device) {
      await cancel();
      throw new KingsAuthError("device_share_missing", "This device does not hold this wallet's key piece. Recover the wallet on this device first.");
    }
    await run(plan, { shares: [device] }, start.runId);
    const done = await request<{ userOpHash?: string }>("POST", "/wallet/send/finish", { runId: start.runId });
    return {
      session: { id: session.id, chain, delegate: req.delegate, token: body.token, limit: body.limit, resetMinutes: body.resetMinutes, status: "active", expiresAt: session.expiresAt, createdAt: Date.now() },
      userOpHash: done.userOpHash,
    };
  }

  /**
   * Session keys (Pro, smart accounts): let your app send from the
   * person's wallet without their device, within limits they approve
   * once. The limit is held on chain by Safe's AllowanceModule; the key
   * stays sealed on your server and is deleted when the session ends.
   */
  const session = {
    /** Sets a session key up. Needs a fresh step-up; the device signs once. */
    create: async ({ chain, token, limit, resetMinutes = 0, seconds, confirm }: {
      chain: string; token?: string; limit?: string; resetMinutes?: number; seconds?: number;
      confirm?: (s: SessionPreview) => boolean | Promise<boolean>;
    }) => {
      // Without a limit the key gets the small allowance: what one send
      // may be without a step-up.
      if (!limit) {
        limit = token ? (await chainInfo(chain)).tokens.find((t) => t.symbol === token)?.perTransactionLimit
          : (await request<{ limits: { perTransaction: string } }>("GET", "/wallets")).limits.perTransaction;
        if (!limit) throw new KingsAuthError("token_not_allowed", `${token} is not turned on for this chain.`);
      }
      return signSession(chain, { chain, token, limit, resetMinutes, seconds }, confirm);
    },

    /**
     * Takes ended session keys off the account now, instead of with the
     * next send. Name one session (even an active one, which is revoked
     * first) or leave it out for every ended one. The device signs a
     * single operation that can only remove delegates.
     */
    async removeOnChain({ chain, sessionId, confirm }: {
      chain: string; sessionId?: string; confirm?: (r: SessionRemovalPreview) => boolean | Promise<boolean>;
    }): Promise<{ userOpHash?: string; removed: string[] }> {
      const p = await wasm();
      const start = await request<{ runId: string; plan: Plan; userOp: UserOpJSON; fee?: FeeApproval | null; removals: string[]; maxFee: string }>(
        "POST", "/wallet/session/remove", { chain, sessionId });
      const cancel = () => request("POST", "/wallet/cancel", { runId: start.runId }).catch(() => undefined);
      const c = p.chains().find((x) => x.key === chain);
      const checked = !c || start.plan.op !== "sign" ? { error: "no chain" }
        : p.checkRemovalOp(c.id, start.plan.address ?? "", JSON.stringify(start.userOp), JSON.stringify(start.removals), start.fee ? JSON.stringify(start.fee) : "");
      if ("error" in checked || checked.digest !== start.plan.digest) {
        await cancel();
        throw new KingsAuthError("transaction_mismatch", "The server's operation does not do only what was asked, so nothing was signed.");
      }
      if (confirm && !(await confirm({ chain, delegates: start.removals, maxFee: start.maxFee }))) {
        await cancel();
        throw new KingsAuthError("cancelled", "The removal was cancelled.");
      }
      const device = await store().get(shareKey(chain, start.plan.address!));
      if (!device) {
        await cancel();
        throw new KingsAuthError("device_share_missing", "This device does not hold this wallet's key piece. Recover the wallet on this device first.");
      }
      await run(start.plan, { shares: [device] }, start.runId);
      const done = await request<{ userOpHash?: string }>("POST", "/wallet/send/finish", { runId: start.runId });
      return { userOpHash: done.userOpHash, removed: start.removals };
    },

    /** Sends with a session key. No device needed. */
    send: (body: { sessionId: string; to: string; value?: string; token?: string; amount?: string }) =>
      request<{ hash: string; explorerUrl: string; transactionId: string }>("POST", "/wallet/session/send", body),

    /** Ends a session key at once: its key is deleted. */
    revoke: ({ sessionId }: { sessionId: string }) => request<{ status: string }>("POST", "/wallet/session/revoke", { sessionId }),

    /** Session keys on a chain, newest first. */
    list: ({ chain }: { chain: string }) => request<{ sessions: SessionInfo[] }>("GET", `/wallet/sessions?chain=${encodeURIComponent(chain)}`),
  };

  const wallet = {
    session,

    /** Your wallets, the chains turned on and the sending limits. */
    list: () => request<{ wallets: Wallet[]; chains: unknown[]; limits: { perTransaction: string; daily: string; confirmNewRecipients: boolean } }>("GET", "/wallets"),

    /** Recent sends from your wallet on a chain. */
    transactions: ({ chain }: { chain: string }) => request<{ transactions: unknown[] }>("GET", `/wallet/transactions?chain=${encodeURIComponent(chain)}`),

    /**
     * Makes your wallet on a chain. The key is made in three pieces: this
     * device keeps one, your app's server keeps one, and the backup is
     * sealed with a passkey or a passphrase. With a file backup, give
     * the returned file to the person to keep.
     */
    async create({ chain, backup }: { chain?: string; backup?: NewBackup } = {}): Promise<{ wallet: Wallet; backupFile?: BackupFile }> {
      chain = await resolveChain(chain);
      backup ??= await defaultNewBackup(chain);
      const seal = await prepareBackup(backup, chain);
      const start = await request<{ runId: string; plan: Plan }>("POST", "/wallet/create", { chain });
      if (start.plan?.op !== "keygen") throw new KingsAuthError("bad_plan", "The server sent an unexpected plan.");
      const res = await run(start.plan, { parties: ["device", "backup"] }, start.runId);
      const sealed = await sealResult(seal, res);
      const device = res.shares.device;
      const key = shareKey(chain, res.address);
      await store().set(key, device);
      try {
        await keep(sealed, { chain, address: res.address });
        const done = await request<{ wallet: Wallet }>("POST", "/wallet/create/finish", {
          runId: start.runId, address: res.address, backup: { kind: sealed.kind, blob: sealed.blob },
        });
        return { wallet: done.wallet, backupFile: sealed.file };
      } catch (err) {
        await store().delete(key);
        throw err;
      }
    },

    /**
     * Sends the chain's own coin from your wallet. The client checks what
     * the server built (recipient, amount, chain and what is signed) before
     * this device signs. `confirm` can show the person the fee and stop.
     */
    async send({ chain, to, value, confirm }: {
      chain?: string; to: string; value: string;
      confirm?: (tx: TransactionPreview) => boolean | Promise<boolean>;
    }): Promise<SendResult> {
      chain = await resolveChain(chain);
      const p = await wasm();
      if (!p.parseUnits(value)) throw new KingsAuthError("invalid_amount", "Give an amount in native units, such as \"0.01\".");
      return signSend(chain, { chain, to, value }, { kind: "native", to, value }, confirm);
    },

    /**
     * Sends a token from the app's list (wallets.chains[chain].tokens), by
     * symbol, with the amount in token units ("12.5").
     */
    async sendToken({ chain, token, to, amount, confirm }: {
      chain?: string; token: string; to: string; amount: string;
      confirm?: (tx: TransactionPreview) => boolean | Promise<boolean>;
    }): Promise<SendResult> {
      chain = await resolveChain(chain);
      const t = (await chainInfo(chain)).tokens.find((x) => x.symbol === token);
      if (!t) throw new KingsAuthError("token_not_allowed", `${token} is not in this app's token list for ${chain}.`);
      return signSend(chain, { chain, token, to, amount },
        { kind: "token", to, amount, token: { symbol: t.symbol, address: t.address, decimals: t.decimals } }, confirm);
    },

    /**
     * Calls a function of a contract on the app's list
     * (wallets.chains[chain].contracts), by name. args are JSON: addresses
     * and numbers as text, booleans as true or false.
     */
    async call({ chain, contract, function: fn, args = [], value, confirm }: {
      chain?: string; contract: string; function: string; args?: unknown[]; value?: string;
      confirm?: (tx: TransactionPreview) => boolean | Promise<boolean>;
    }): Promise<SendResult> {
      chain = await resolveChain(chain);
      const c = (await chainInfo(chain)).contracts.find((x) => x.name === contract);
      if (!c) throw new KingsAuthError("contract_not_allowed", `${contract} is not in this app's contract list for ${chain}.`);
      return signSend(chain, { chain, contract, function: fn, args, value },
        { kind: "call", to: c.address, value, function: fn, args }, confirm);
    },

    /** The wallet's balance on a chain: the native coin and each listed token. */
    async balance(chain?: string): Promise<{ address: string; native: string; tokens: Record<string, string> }> {
      return request("GET", "/wallet/balance?chain=" + encodeURIComponent(await resolveChain(chain)));
    },

    /**
     * A lost or new device: rebuilds this device's piece from the backup
     * and your app's piece. The address stays the same; the old device's
     * piece and the old backup stop working, so a new backup is sealed.
     * Needs a fresh step-up.
     */
    async recover({ chain, backup, newBackup }: { chain?: string; backup?: ExistingBackup; newBackup?: NewBackup } = {}): Promise<{ wallet: Wallet; backupFile?: BackupFile }> {
      chain = await resolveChain(chain);
      backup ??= await defaultExistingBackup(chain);
      newBackup ??= await defaultNewBackup(chain);
      const seal = await prepareBackup(newBackup, chain);
      const start = await request<{ runId: string; plan: Plan; backup: { kind: string; blob?: string | null } }>("POST", "/wallet/recover", { chain });
      const cancel = () => request("POST", "/wallet/cancel", { runId: start.runId }).catch(() => undefined);
      if (start.plan?.op !== "reshare") {
        await cancel();
        throw new KingsAuthError("bad_plan", "The server sent an unexpected plan.");
      }
      let old: string;
      try {
        old = await openBackup(backup, start.backup);
      } catch (err) {
        await cancel();
        throw err;
      }
      const p = await wasm();
      const info = p.shareInfo(old);
      if ("error" in info || info.party !== "backup" || info.address.toLowerCase() !== start.plan.address!.toLowerCase()) {
        await cancel();
        throw new KingsAuthError("backup_not_opened", "This backup belongs to another wallet.");
      }
      const res = await run(start.plan, { shares: [old], parties: ["device", "backup"] }, start.runId);
      old = "";
      const sealed = await sealResult(seal, res);
      const key = shareKey(chain, res.address);
      const previous = await store().get(key);
      await store().set(key, res.shares.device);
      try {
        await keep(sealed, { chain, address: res.address });
        const done = await request<{ wallet: Wallet }>("POST", "/wallet/recover/finish", {
          runId: start.runId, address: res.address, backup: { kind: sealed.kind, blob: sealed.blob },
        });
        return { wallet: done.wallet, backupFile: sealed.file };
      } catch (err) {
        if (previous) await store().set(key, previous);
        else await store().delete(key);
        throw err;
      }
    },

    /**
     * Your wallet on a chain, made on the first call. `chain` is needed
     * unless your app has exactly one chain turned on. The backup follows
     * the createClient `backup` settings (a passkey if the device has one,
     * else a passphrase file); the call fails rather than skip it. The
     * result has send, sendToken, call, balance and recover already aimed
     * at that wallet's chain.
     */
    async ensure(chain?: string): Promise<WalletHandle> {
      const where = await resolveChain(chain);
      const find = async () => ((await request<{ wallets: Wallet[] }>("GET", "/wallets")).wallets).find((w) => w.chain === where);
      let mine = await find();
      if (!mine) {
        try {
          mine = (await wallet.create({ chain: where })).wallet;
        } catch (err) {
          if ((err as KingsAuthError).code !== "wallet_exists") throw err;
          mine = await find(); // made a moment ago by another tab
        }
      }
      if (!mine) throw new KingsAuthError("wallet_not_found", `No wallet on ${where}.`);
      const w = mine;
      return {
        ...w,
        send: (a) => wallet.send({ ...a, chain: w.chain }),
        sendToken: (a) => wallet.sendToken({ ...a, chain: w.chain }),
        call: (a) => wallet.call({ ...a, chain: w.chain }),
        balance: () => wallet.balance(w.chain),
        recover: (a = {}) => wallet.recover({ ...a, chain: w.chain }),
        hasDeviceShare: () => wallet.hasDeviceShare({ chain: w.chain, address: w.address, owner: w.owner }),
      };
    },

    /** Whether this device holds its piece of a wallet's key. Pass the wallet. */
    async hasDeviceShare({ chain, address, owner }: { chain: string; address: string; owner?: string }): Promise<boolean> {
      return (await store().get(shareKey(chain, owner ?? address))) !== null;
    },
  };

  return { request, wallet, ...authApi(request, options) };
}

export type KingsAuthClient = ReturnType<typeof createClient>;
