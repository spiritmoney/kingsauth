// Loads the bundled WebAssembly engine once per process and checks that the
// file on disk is the one this release shipped.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

export interface EngineInstance {
  handle(requestJSON: string): Promise<string>;
  maintain(): Promise<string>;
}

export interface EngineModule {
  version: string;
  hostInterface: string;
  create(configJSON: string, host: object): EngineInstance | { error: string };
}

const distDir = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
let loading: Promise<EngineModule> | undefined;

export function loadEngine(): Promise<EngineModule> {
  loading ??= load();
  return loading;
}

async function load(): Promise<EngineModule> {
  const [bytes, expected] = await Promise.all([
    readFile(join(distDir, "engine.wasm")),
    readFile(join(distDir, "engine.wasm.sha256"), "utf8"),
  ]);
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== expected.trim()) {
    throw new Error(
      "kingsauth: the engine file does not match this release. Reinstall the package with `npm install kingsauth`.",
    );
  }
  await import(join(distDir, "wasm_exec.js"));
  const Go = (globalThis as any).Go;
  const go = new Go();
  const { instance } = await WebAssembly.instantiate(bytes, go.importObject);
  void go.run(instance); // main() never returns; it waits for calls
  for (let i = 0; i < 100 && !(globalThis as any).__kingsauthEngine; i++) {
    await new Promise((r) => setImmediate(r));
  }
  const mod = (globalThis as any).__kingsauthEngine as EngineModule | undefined;
  if (!mod) throw new Error("kingsauth: the engine did not start.");
  return mod;
}
