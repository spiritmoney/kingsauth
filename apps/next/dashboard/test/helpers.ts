// Starts the built dashboard (`npm run build` first) as `next start` does, in
// demo mode or for real, and the wallet service it talks to.
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { toNodeHandler } from "kingsauth";
import { createApp } from "../../../../services/wallet/src/app.ts";
import { developmentKey } from "../../../../services/wallet/src/entitlement.ts";
import { memoryStore } from "../../../../services/wallet/src/store.ts";
import { stubProvider } from "../../../../services/wallet/src/payments.ts";

export const appDir = resolve(import.meta.dirname, "..");
const nextBin = createRequire(import.meta.url).resolve("next/dist/bin/next");

export async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  const port = (s.address() as { port: number }).port;
  await new Promise<void>((ok) => s.close(() => ok()));
  return port;
}

export interface Running { baseURL: string; log: () => string; stop: () => Promise<void> }

/** Runs `next start` with exactly these settings in its environment. KINGSAUTH_URL is the address the browser will visit, unless given. */
export async function startDashboard(settings: Record<string, string>): Promise<Running> {
  const port = await freePort();
  const baseURL = `http://127.0.0.1:${port}`;
  settings = { KINGSAUTH_URL: baseURL, ...settings };
  // Only what is given: no database, wallet service or KingsChat setting leaks in from the shell.
  const env = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", NODE_ENV: "production", ...settings } as NodeJS.ProcessEnv;
  const child: ChildProcess = spawn(process.execPath, [nextBin, "start", "-p", String(port), "-H", "127.0.0.1"], { cwd: appDir, env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout!.on("data", (d) => (out += d));
  child.stderr!.on("data", (d) => (out += d));
  const exited = new Promise<never>((_, bad) => child.on("exit", (code) => bad(new Error(`next start stopped (${code}):\n${out}`))));
  const ready = (async () => {
    for (let i = 0; i < 100; i++) {
      try { if ((await fetch(baseURL + "/")).status < 500) return; } catch { /* not yet */ }
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error("the dashboard did not start:\n" + out);
  })();
  await Promise.race([ready, exited]);
  return {
    baseURL,
    log: () => out,
    stop: () => new Promise<void>((ok) => { child.removeAllListeners("exit"); child.once("exit", () => ok()); child.kill("SIGTERM"); setTimeout(() => child.kill("SIGKILL"), 3000).unref(); }),
  };
}

/** The real wallet service, in this process on its memory store, behind a port. */
export async function startWalletService() {
  const store = memoryStore();
  const app = createApp({
    store, signer: developmentKey(), dashboardToken: "dash-token", adminToken: "admin-token",
    mailer: { async send() {} }, providers: [stubProvider("usd", "hook"), stubProvider("ngn", "hook"), stubProvider("espees", "hook")],
    rates: { ngn: 1500, espees: 1 },
  });
  const server: Server = createServer(toNodeHandler(app));
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { store, url, stop: () => new Promise<void>((ok) => { server.closeAllConnections(); server.close(() => ok()); }) };
}

export async function launchBrowser() {
  try {
    const { chromium } = await import("playwright");
    const browser = await chromium.launch();
    return { browser, skip: false as const };
  } catch (e) {
    if (process.env.CI) throw e;
    return { browser: undefined, skip: "no browser available here: " + String(e).split("\n")[0] };
  }
}
