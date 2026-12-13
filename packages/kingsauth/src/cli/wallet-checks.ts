// The wallet part of `kingsauth doctor`: for each chain you turned on, asks
// your RPC, bundler and paymaster the questions KingsAuth will ask at run time
// and says what is wrong in plain words. Provider addresses usually carry an
// API key, so they are never printed in full.
import type { Check } from "./doctor.ts";

interface ChainInfo { id: number; name: string; testnet: boolean; smartAccounts: boolean }
export const CHAINS: Record<string, ChainInfo> = {
  "ethereum-sepolia": { id: 11155111, name: "Ethereum Sepolia", testnet: true, smartAccounts: true },
  "base-sepolia": { id: 84532, name: "Base Sepolia", testnet: true, smartAccounts: true },
  "arbitrum-sepolia": { id: 421614, name: "Arbitrum Sepolia", testnet: true, smartAccounts: true },
  "optimism-sepolia": { id: 11155420, name: "OP Sepolia", testnet: true, smartAccounts: false },
  "polygon-amoy": { id: 80002, name: "Polygon Amoy", testnet: true, smartAccounts: true },
  "bnb-testnet": { id: 97, name: "BNB Chain Testnet", testnet: true, smartAccounts: true },
};
export const MAINNETS = ["ethereum", "base", "arbitrum", "optimism", "polygon", "bnb"];

export const ENTRY_POINT_V07 = "0x0000000071727De22E5E9d8BAf0edAc6f37da032";
const ALLOWANCE_MODULE_SEPOLIA = "0xCFbFaC74C26F8647cBDb8c5caf80BB5b32E43134";

export interface WalletCheckOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Check the settings only; ask no one. */
  offline?: boolean;
  env?: Record<string, string>;
}

/** The name an app would use for a chain's setting in its env file. */
export const envName = (chain: string, what: "RPC_URL" | "BUNDLER_URL" | "PAYMASTER_URL") => `${chain.toUpperCase().replace(/-/g, "_")}_${what}`;

/** One thing that is wrong: a short reason and a short fix. */
export interface Failure { message: string; fix: string }

export const REASON_MAINNET = "Wallets run on test networks until the audit.";

/** Why a chain key cannot be used, or undefined when it can. */
export function chainKeyFailure(chain: string): Failure | undefined {
  if (CHAINS[chain]) return undefined;
  const list = `Use one of: ${Object.keys(CHAINS).join(", ")}.`;
  return MAINNETS.includes(chain)
    ? { message: `"${chain}" is a main network.`, fix: `${REASON_MAINNET} ${list}` }
    : { message: `"${chain}" is not a supported chain.`, fix: list };
}

/** The wallet settings that can be judged without asking anyone. */
export function settingFailures(wallets: { walletKey?: string; chains?: Record<string, any> }, secret: string | undefined): Failure[] {
  const out: Failure[] = [];
  const key = wallets.walletKey;
  if (!key) out.push({ message: "wallets.walletKey is empty.", fix: "Write walletKey: process.env.KINGSAUTH_WALLET_KEY in auth.ts, and give it a random value of 32 characters or more." });
  else if (String(key).length < 32) out.push({ message: "The wallet key is shorter than 32 characters.", fix: "Use a random value, such as the one `npx kingsauth add wallets` prints." });
  else if (key === secret) out.push({ message: "The wallet key is the same as KINGSAUTH_SECRET.", fix: "Keep them apart: use a separate random value for KINGSAUTH_WALLET_KEY." });
  const chains = wallets.chains;
  if (!chains || typeof chains !== "object" || !Object.keys(chains).length) {
    out.push({ message: "wallets.chains is empty.", fix: "Add a chain, such as: npx kingsauth add wallets --chains base-sepolia" });
    return out;
  }
  for (const [chain, cc] of Object.entries(chains)) {
    const bad = chainKeyFailure(chain);
    if (bad) { out.push(bad); continue; }
    if (!cc || typeof cc.rpcUrl !== "string" || !cc.rpcUrl.trim()) {
      out.push({ message: `${envName(chain, "RPC_URL")} is empty.`, fix: `Wallets on ${chain} need an RPC address.` });
    } else if (!/^https:\/\//.test(cc.rpcUrl.trim()) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(cc.rpcUrl.trim())) {
      out.push({ message: `The RPC address for ${chain} must start with https://.`, fix: "Copy the https address from your provider. http:// is only for localhost." });
    }
  }
  return out;
}

/** An address safe to print: the host, and "/..." where a path (and a key) was. */
export function shown(raw: string): string {
  try {
    const u = new URL(raw);
    return u.origin + (u.pathname !== "/" || u.search ? "/..." : "");
  } catch {
    return "(not a valid address)";
  }
}

type Reply =
  | { ok: true; result: unknown }
  | { ok: false; kind: "unreachable" | "status" | "answer" | "rpc-error"; status?: number; code?: number; message?: string };

async function call(f: typeof fetch, url: string, method: string, params: unknown[], timeoutMs: number): Promise<Reply> {
  let res: Response;
  try {
    res = await f(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "error",
    });
  } catch {
    return { ok: false, kind: "unreachable" };
  }
  const text = await res.text().catch(() => "");
  let body: any;
  try { body = JSON.parse(text); } catch { /* handled below */ }
  // Many providers answer a JSON-RPC error with a 4xx status and a body; read the body first.
  if (body && typeof body === "object" && body.error) return { ok: false, kind: "rpc-error", status: res.status, code: Number(body.error.code), message: String(body.error.message ?? "").slice(0, 160) };
  if (!res.ok) return { ok: false, kind: "status", status: res.status };
  if (!body || typeof body !== "object" || !("result" in body)) return { ok: false, kind: "answer" };
  return { ok: true, result: body.result };
}

function problem(what: string, setting: string, r: Extract<Reply, { ok: false }>, extraFix = ""): { message: string; fix: string } {
  switch (r.kind) {
    case "unreachable":
      return { message: `${what} could not be reached.`, fix: `Check ${setting}: the address, your network, and that the provider is up.${extraFix}` };
    case "status":
      if (r.status === 401 || r.status === 403) return { message: `${what} refused the request (${r.status}).`, fix: `The key inside ${setting} is wrong, expired or not allowed for this network. Make a new one in the provider's dashboard.` };
      if (r.status === 429) return { message: `${what} is limiting requests (429).`, fix: "You hit the free plan's rate limit. Wait a minute, or use a plan with more room." };
      if (r.status === 404) return { message: `${what} answered 404: nothing is served at that address.`, fix: `Check ${setting}. Copy the full address from the provider's dashboard.` };
      return { message: `${what} answered ${r.status}.`, fix: `Check ${setting} and the provider's status page.` };
    case "rpc-error":
      return { message: `${what} answered with an error: ${r.message}`, fix: `Check ${setting}.` };
    default:
      return { message: `${what} did not answer like a JSON-RPC server.`, fix: `Check ${setting}. It must be the provider's JSON-RPC address, not a website.` };
  }
}

const hexNumber = (v: unknown) => (typeof v === "string" && /^0x[0-9a-f]+$/i.test(v) ? Number(BigInt(v)) : NaN);

export async function checkWallets(wallets: any, env: Record<string, string>, opts: WalletCheckOptions = {}): Promise<Check[]> {
  const out: Check[] = [];
  const f = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 8000;

  // The settings that need no network.
  const bad = settingFailures(wallets, env.KINGSAUTH_SECRET);
  for (const f of bad) out.push({ name: "wallets: settings", status: "fail", message: f.message, fix: f.fix });
  if (!bad.length) out.push({ name: "wallets: key", status: "pass", message: "The wallet key is set and separate from KINGSAUTH_SECRET." });

  const chains = (wallets.chains ?? {}) as Record<string, any>;
  if (!Object.keys(chains).length) return out;

  for (const [chain, cc] of Object.entries(chains)) {
    const name = `wallets ${chain}`;
    const info = CHAINS[chain];
    if (!info) continue; // reported above
    const smart = cc?.account === "safe";
    const paymasterUrl: string | undefined = cc?.paymasterUrl ?? cc?.paymaster?.url;

    // --- the RPC ---
    const rpcSetting = `wallets.chains.${chain}.rpcUrl (${envName(chain, "RPC_URL")})`;
    let rpcOk = false;
    if (!cc?.rpcUrl || !/^https:\/\//.test(cc.rpcUrl) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(cc.rpcUrl)) {
      // reported above
    } else if (opts.offline) {
      out.push({ name: `${name} RPC`, status: "warn", message: `Not asked (offline): ${shown(cc.rpcUrl)}.`, fix: "Run doctor without --offline to check it." });
    } else {
      const r = await call(f, cc.rpcUrl, "eth_chainId", [], timeoutMs);
      if (!r.ok) {
        const p = problem(`The RPC at ${shown(cc.rpcUrl)}`, rpcSetting, r);
        out.push({ name: `${name} RPC`, status: r.kind === "status" && r.status === 429 ? "warn" : "fail", ...p });
      } else if (hexNumber(r.result) !== info.id) {
        out.push({ name: `${name} RPC`, status: "fail", message: `The RPC at ${shown(cc.rpcUrl)} serves chain ${Number.isNaN(hexNumber(r.result)) ? String(r.result) : hexNumber(r.result)}, but ${chain} is chain ${info.id}.`, fix: `Use ${info.name}'s address in ${rpcSetting}. Providers give one address per network.` });
      } else {
        rpcOk = true;
        out.push({ name: `${name} RPC`, status: "pass", message: `${shown(cc.rpcUrl)} serves ${info.name} (chain ${info.id}).` });
      }
    }

    // --- smart accounts: bundler and contracts ---
    if (smart) {
      if (!info.smartAccounts) {
        out.push({ name: `${name} account`, status: "fail", message: `Smart accounts are not offered on ${info.name} yet.`, fix: 'Remove account: "safe" for this chain, or use another chain.' });
        continue;
      }
      const bundlerSetting = `wallets.chains.${chain}.bundlerUrl (${envName(chain, "BUNDLER_URL")})`;
      if (!cc.bundlerUrl) {
        out.push({ name: `${name} bundler`, status: "fail", message: 'bundlerUrl is missing, and account: "safe" sends through a bundler.', fix: `Set ${envName(chain, "BUNDLER_URL")} to your provider's ERC-4337 bundler address for ${info.name}. See docs/bundlers-and-paymasters.md.` });
      } else if (!/^https:\/\//.test(cc.bundlerUrl) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(cc.bundlerUrl)) {
        out.push({ name: `${name} bundler`, status: "fail", message: "bundlerUrl must start with https:// (http:// is only for localhost).", fix: `Copy the https address from your provider into ${bundlerSetting}.` });
      } else if (opts.offline) {
        out.push({ name: `${name} bundler`, status: "warn", message: `Not asked (offline): ${shown(cc.bundlerUrl)}.`, fix: "Run doctor without --offline to check it." });
      } else {
        const id = await call(f, cc.bundlerUrl, "eth_chainId", [], timeoutMs);
        if (!id.ok) {
          out.push({ name: `${name} bundler`, status: id.kind === "status" && id.status === 429 ? "warn" : "fail", ...problem(`The bundler at ${shown(cc.bundlerUrl)}`, bundlerSetting, id) });
        } else if (hexNumber(id.result) !== info.id) {
          out.push({ name: `${name} bundler`, status: "fail", message: `The bundler at ${shown(cc.bundlerUrl)} serves chain ${Number.isNaN(hexNumber(id.result)) ? String(id.result) : hexNumber(id.result)}, but ${chain} is chain ${info.id}.`, fix: `Use the address your provider gives for ${info.name} in ${bundlerSetting}.` });
        } else {
          const eps = await call(f, cc.bundlerUrl, "eth_supportedEntryPoints", [], timeoutMs);
          if (!eps.ok) {
            out.push({ name: `${name} bundler`, status: "fail", ...problem(`The bundler at ${shown(cc.bundlerUrl)} (eth_supportedEntryPoints)`, bundlerSetting, eps, " It must be a standard ERC-4337 bundler.") });
          } else if (!Array.isArray(eps.result) || !eps.result.some((e) => String(e).toLowerCase() === ENTRY_POINT_V07.toLowerCase())) {
            const list = Array.isArray(eps.result) ? eps.result.map(String).join(", ") : "none";
            out.push({ name: `${name} bundler`, status: "fail", message: `The bundler does not serve EntryPoint v0.7 (${ENTRY_POINT_V07}). It serves: ${list}.`, fix: "KingsAuth uses EntryPoint v0.7. Turn on v0.7 in the provider's dashboard, or use a bundler that supports it." });
          } else {
            out.push({ name: `${name} bundler`, status: "pass", message: `${shown(cc.bundlerUrl)} serves ${info.name} and EntryPoint v0.7.` });
          }
        }
      }
      // The contracts must exist on the chain.
      if (rpcOk) {
        const code = await call(f, cc.rpcUrl, "eth_getCode", [ENTRY_POINT_V07, "latest"], timeoutMs);
        if (code.ok && (code.result === "0x" || code.result === "0x0")) {
          out.push({ name: `${name} contracts`, status: "fail", message: `EntryPoint v0.7 is not deployed on ${info.name}.`, fix: "Smart accounts need it. Use another chain." });
        } else if (code.ok) {
          out.push({ name: `${name} contracts`, status: "pass", message: "EntryPoint v0.7 is deployed on this chain." });
        }
      }
    } else if (cc?.bundlerUrl) {
      out.push({ name: `${name} bundler`, status: "warn", message: 'bundlerUrl is set, but the chain does not use smart accounts.', fix: 'Add account: "safe" to use it, or remove bundlerUrl.' });
    }

    // --- session keys ---
    if (cc?.sessionKeys?.enabled) {
      if (chain !== "ethereum-sepolia") {
        out.push({ name: `${name} session keys`, status: "fail", message: `Session keys are not offered on ${info.name}: Safe's AllowanceModule is published on Ethereum Sepolia among the test networks.`, fix: "Turn on sessionKeys for ethereum-sepolia only." });
      } else if (!smart) {
        out.push({ name: `${name} session keys`, status: "fail", message: 'Session keys need a smart account.', fix: 'Add account: "safe" to this chain.' });
      } else if (rpcOk) {
        const code = await call(f, cc.rpcUrl, "eth_getCode", [ALLOWANCE_MODULE_SEPOLIA, "latest"], timeoutMs);
        out.push(code.ok && code.result !== "0x"
          ? { name: `${name} session keys`, status: "pass", message: "The AllowanceModule is deployed on this chain." }
          : { name: `${name} session keys`, status: "fail", message: "The AllowanceModule is not found on this chain.", fix: "Check that rpcUrl points at Ethereum Sepolia." });
      }
    }

    // --- the paymaster ---
    if (paymasterUrl !== undefined || cc?.paymaster) {
      const pmSetting = `wallets.chains.${chain}.paymasterUrl (${envName(chain, "PAYMASTER_URL")})`;
      if (!paymasterUrl) {
        out.push({ name: `${name} paymaster`, status: "fail", message: "The paymaster address is missing or empty.", fix: `Set ${envName(chain, "PAYMASTER_URL")}, or remove the paymaster.` });
      } else if (!smart) {
        out.push({ name: `${name} paymaster`, status: "fail", message: 'A paymaster pays for smart account sends, and this chain has no smart accounts.', fix: 'Add account: "safe" and a bundlerUrl.' });
      } else if (wallets.plan !== "pro") {
        out.push({ name: `${name} paymaster`, status: "fail", message: 'Paymasters are a Pro feature, and wallets.plan is not "pro".', fix: 'Set plan: "pro" with your project key (docs/wallet-service/README.md).' });
      } else if (!/^https:\/\//.test(paymasterUrl) && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(paymasterUrl)) {
        out.push({ name: `${name} paymaster`, status: "fail", message: "The paymaster address must start with https:// (http:// is only for localhost).", fix: `Copy the https address from your provider into ${pmSetting}.` });
      } else if (opts.offline) {
        out.push({ name: `${name} paymaster`, status: "warn", message: `Not asked (offline): ${shown(paymasterUrl)}.`, fix: "Run doctor without --offline to check it." });
      } else {
        // A real sponsorship call needs a whole operation. An empty call tells us enough:
        // an ERC-7677 paymaster answers "invalid params", anything else says the method is missing.
        const r = await call(f, paymasterUrl, "pm_getPaymasterStubData", [], timeoutMs);
        if (r.ok || (r.kind === "rpc-error" && r.code !== -32601)) {
          out.push({ name: `${name} paymaster`, status: "pass", message: `${shown(paymasterUrl)} answers ERC-7677 calls.` });
        } else if (r.kind === "rpc-error") {
          out.push({ name: `${name} paymaster`, status: "fail", message: `The paymaster at ${shown(paymasterUrl)} does not offer pm_getPaymasterStubData (ERC-7677).`, fix: "Use the provider's ERC-7677 (paymaster service) address, which is often not the same as its bundler address." });
        } else {
          out.push({ name: `${name} paymaster`, status: r.kind === "status" && r.status === 429 ? "warn" : "fail", ...problem(`The paymaster at ${shown(paymasterUrl)}`, pmSetting, r) });
        }
      }
    }
  }
  return out;
}
