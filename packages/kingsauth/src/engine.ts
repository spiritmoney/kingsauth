// Loads the bundled WebAssembly files once per process and checks that each
// file on disk is the one this release shipped. wallet.wasm is loaded only
// when wallets are turned on.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { startGo } from "./go.ts";

export interface EngineInstance {
  handle(requestJSON: string): Promise<string>;
  authorize(requestJSON: string): Promise<string>;
  can(queryJSON: string): Promise<string>;
  verifyApiKey(key: string): Promise<string>;
  maintain(): Promise<string>;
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
let engine: Promise<EngineModule> | undefined;
let wallet: Promise<WalletModule> | undefined;

export function loadEngine(): Promise<EngineModule> {
  engine ??= load("engine", "__kingsauthEngine");
  return engine;
}

export function loadWallet(): Promise<WalletModule> {
  wallet ??= load("wallet", "__kingsauthWallet");
  return wallet;
}

async function load<T>(name: string, global: string): Promise<T> {
  const [bytes, expected] = await Promise.all([
    readFile(join(distDir, `${name}.wasm`)),
    readFile(join(distDir, `${name}.wasm.sha256`), "utf8"),
  ]);
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== expected.trim()) {
    throw new Error(
      `kingsauth: ${name}.wasm does not match this release. Reinstall the package with \`npm install kingsauth\`.`,
    );
  }
  await import(join(distDir, "wasm_exec.js"));
  return startGo<T>(bytes, global);
}
