// Loads a bundled WebAssembly engine once per file and checks that the file
// on disk is the one its release shipped.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

export interface EngineInstance {
  handle(requestJSON: string): Promise<string>;
  /** A working KingsChat access token for a user, refreshed if needed. */
  kingschatAccessToken(userId: string): Promise<string>;
}

export interface EngineModule {
  version: string;
  edition: string;
  hostInterface: string;
  create(configJSON: string, host: object): EngineInstance | { error: string };
}

/** Where an engine's files are. Both the core and the enterprise add-on give one. */
export interface EngineFiles {
  edition: "core" | "enterprise";
  wasm: string;
  sha256: string;
  wasmExec: string;
  /** The package that ships these files, named in error messages. */
  packageName: string;
}

const here = dirname(fileURLToPath(import.meta.url));

/** The core engine's files. Run from src/ in development and dist/js/ once built. */
export function coreFiles(packageName: string): EngineFiles {
  const dist = [join(here, "..", "dist"), join(here, "..")].find((d) => existsSync(join(d, "engine.wasm")));
  if (!dist) {
    throw new Error(`kingsauth: the engine file is missing. Reinstall the package with \`npm install ${packageName}\`.`);
  }
  return {
    edition: "core", packageName,
    wasm: join(dist, "engine.wasm"), sha256: join(dist, "engine.wasm.sha256"), wasmExec: join(dist, "wasm_exec.js"),
  };
}

const loaded = new Map<string, Promise<EngineModule>>();

/** Loads and starts an engine. Each engine file is started once per process. */
export function loadEngine(files: EngineFiles): Promise<EngineModule> {
  let p = loaded.get(files.wasm);
  if (!p) loaded.set(files.wasm, (p = load(files)));
  return p;
}

async function load(files: EngineFiles): Promise<EngineModule> {
  const reinstall = `Reinstall the package with \`npm install ${files.packageName}\`.`;
  const [bytes, expected] = await Promise.all([
    readFile(files.wasm),
    readFile(files.sha256, "utf8"),
  ]).catch(() => { throw new Error(`kingsauth: the engine file is missing from ${files.packageName}. ${reinstall}`); });
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== expected.trim()) {
    throw new Error(`kingsauth: the engine file in ${files.packageName} does not match this release. ${reinstall}`);
  }
  await import(pathToFileURL(files.wasmExec).href);
  const Go = (globalThis as any).Go;
  const go = new Go();
  const { instance } = await WebAssembly.instantiate(bytes, go.importObject);
  void go.run(instance); // main() never returns; it waits for calls
  for (let i = 0; i < 100 && !(globalThis as any).__kingsauthEngine; i++) {
    await new Promise((r) => setImmediate(r));
  }
  const mod = (globalThis as any).__kingsauthEngine as EngineModule | undefined;
  if (!mod) throw new Error("kingsauth: the engine did not start.");
  // The engine announces itself on a global. Take it and clear the name so a
  // second engine file can start in the same process.
  delete (globalThis as any).__kingsauthEngine;
  if (mod.edition !== files.edition) {
    throw new Error(`kingsauth: ${files.packageName} holds the "${mod.edition}" engine, not "${files.edition}". ${reinstall}`);
  }
  return mod;
}
