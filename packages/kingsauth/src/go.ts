// Starts a Go WebAssembly module. No Node imports: kingsauth/client uses it
// in browsers too.

/**
 * Runs a Go WebAssembly module and takes the global it installs. Starts are
 * queued so two modules (or a client and a server in one process) never
 * read each other's global.
 */
export async function startGo<T>(bytes: BufferSource, global: string): Promise<T> {
  const g = globalThis as any;
  const lock = Symbol.for("kingsauth.wasm.start");
  const prev: Promise<unknown> = g[lock] ?? Promise.resolve();
  const next = prev.then(async () => {
    const go = new g.Go();
    const { instance } = await WebAssembly.instantiate(bytes, go.importObject);
    void go.run(instance); // main() never returns; it waits for calls
    for (let i = 0; i < 200 && !g[global]; i++) {
      await new Promise((r) => setTimeout(r, i < 50 ? 0 : 5));
    }
    const mod = g[global] as T | undefined;
    delete g[global];
    if (!mod) throw new Error(`kingsauth: ${global.replace(/^__kingsauth/, "").toLowerCase()}.wasm did not start.`);
    return mod;
  });
  g[lock] = next.catch(() => undefined);
  return next;
}
