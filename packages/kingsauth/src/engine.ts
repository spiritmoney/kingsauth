// Loads the bundled WebAssembly files once per process and checks that each
// file on disk is the one this release shipped. wallet.wasm is loaded only
// when wallets are turned on.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { startGo } from "./go.ts";
import { enterprisePackage } from "./names.ts";

export interface EngineInstance {
  handle(requestJSON: string): Promise<string>;
  authorize(requestJSON: string): Promise<string>;
  can(queryJSON: string): Promise<string>;
  verifyApiKey(key: string): Promise<string>;
  maintain(): Promise<string>;
  kingschatAccessToken(userId: string): Promise<string>;
  drain(): Promise<string>;
}

export interface EngineModule {
  version: string;
  hostInterface: string;
  create(configJSON: string, host: object): EngineInstance | { error: string };
}

export interface WalletInstance {
  handle(requestJSON: string): Promise<string>;
  rotate(): Promise<string>;
}

export interface WalletModule {
  version: string;
  hostInterface: string;
  create(configJSON: string, host: object): WalletInstance | { error: string };
}

const distDir = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const engines = new Map<string, Promise<EngineModule>>();
let wallet: Promise<WalletModule> | undefined;

/**
 * The main engine, or, when an enterprise feature is configured (SAML, SCIM
 * and what follows), the enterprise engine from the add-on package. Only one
 * of the two is ever loaded in a process.
 */
export function loadEngine(enterprise = false): Promise<EngineModule> {
  const name = enterprise ? "engine-enterprise" : "engine";
  if (!engines.has(name)) {
    engines.set(name, enterprise ? loadEnterprise() : load<EngineModule>(join(distDir, "engine.wasm"), join(distDir, "engine.wasm.sha256"), "__kingsauthEngine", "engine.wasm"));
  }
  return engines.get(name)!;
}

let walletFile: Promise<{ bytes: Buffer; sha256: string }> | undefined;

/** wallet.wasm as the browser's device party needs it, read once and checked like the server's copy. */
export function walletWasmFile(): Promise<{ bytes: Buffer; sha256: string }> {
  walletFile ??= (async () => {
    const bytes = await readFile(join(distDir, "wallet.wasm"));
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const want = (await readFile(join(distDir, "wallet.wasm.sha256"), "utf8")).trim();
    if (sha256 !== want) throw new Error("kingsauth: wallet.wasm does not match the checksum this release shipped. Reinstall the package.");
    return { bytes, sha256 };
  })();
  walletFile.catch(() => { walletFile = undefined; });
  return walletFile;
}

export function loadWallet(): Promise<WalletModule> {
  wallet ??= load(join(distDir, "wallet.wasm"), join(distDir, "wallet.wasm.sha256"), "__kingsauthWallet", "wallet.wasm");
  return wallet;
}

async function loadEnterprise(): Promise<EngineModule> {
  let files: { wasm: string; sha256: string };
  try {
    const mod = (await import(enterprisePackage)) as { engineFiles(): { wasm: string; sha256: string } };
    files = mod.engineFiles();
  } catch (err) {
    if ((err as { code?: string }).code === "ERR_MODULE_NOT_FOUND" && String((err as Error).message).includes(enterprisePackage)) {
      throw new Error(
        `kingsauth: this auth file uses an enterprise feature (SAML, SCIM, OpenID Connect provider, log drains or Sentinel), which needs the add-on package. Run \`npm install ${enterprisePackage}\`.`,
      );
    }
    throw err;
  }
  return load<EngineModule>(files.wasm, files.sha256, "__kingsauthEngine", "engine-enterprise.wasm", `Reinstall the add-on with \`npm install ${enterprisePackage}\`.`);
}

async function load<T>(wasmPath: string, sumPath: string, global: string, label: string, fix = "Reinstall the package with `npm install kingsauth`."): Promise<T> {
  const [bytes, expected] = await Promise.all([readFile(wasmPath), readFile(sumPath, "utf8")]);
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== expected.trim()) {
    throw new Error(`kingsauth: ${label} does not match this release. ${fix}`);
  }
  await import(join(distDir, "wasm_exec.js"));
  return startGo<T>(bytes, global);
}
