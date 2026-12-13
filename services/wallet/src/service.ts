// Starts the wallet service: checks the settings, makes the database ready,
// serves requests, and stops cleanly. `server.ts` calls this; tests call it too.
import { createServer, type Server } from "node:http";
import pg from "pg";
import { createApp } from "./app.ts";
import { loadConfig, type Config } from "./config.ts";
import { developmentKey, privateKeyFromSeed } from "./entitlement.ts";
import { createLogger, type Logger } from "./log.ts";
import { consoleMailer, httpMailer } from "./mail.ts";
import { migrate } from "./migrate.ts";
import { stubProvider } from "./payments.ts";
import { pgStore } from "./store.ts";

export interface Running {
  server: Server;
  port: number;
  config: Config;
  /** Stops answering "ready", finishes requests in flight, closes the database. */
  stop(reason?: string): Promise<void>;
}

const MAX_BODY = 200_000;

export async function start(env: Record<string, string | undefined>, opts: { log?: Logger } = {}): Promise<Running> {
  const config = loadConfig(env);
  const log = opts.log ?? createLogger({ level: config.logLevel });

  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10, connectionTimeoutMillis: 10_000 });
  pool.on("error", (e) => log.error("database connection error", { error: e }));
  try {
    await migrate(pool, log);
  } catch (e) {
    await pool.end().catch(() => {});
    throw e;
  }

  const signer = config.entitlementSeed
    ? { kid: config.entitlementKid, key: privateKeyFromSeed(Buffer.from(config.entitlementSeed, "hex")) }
    : developmentKey();
  if (!config.entitlementSeed) log.warn("signing entitlements with the development key", { note: "development only" });

  const app = createApp({
    store: pgStore(pool),
    mailer: config.mail ? httpMailer(config.mail) : consoleMailer,
    providers: [stubProvider("usd", config.paymentSecret), stubProvider("ngn", config.paymentSecret), stubProvider("espees", config.paymentSecret)],
    signer, adminToken: config.adminToken, dashboardToken: config.dashboardToken, version: config.version, region: config.region,
    rates: config.rates,
  });

  let draining = false;
  let inFlight = 0;
  const server = createServer(async (req, res) => {
    const started = Date.now();
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const path = url.pathname;
    const done = (status: number) => {
      // Health checks are quiet; everything else is one line without the query string, which can hold secrets.
      if (path !== "/live" && path !== "/ready" && path !== "/health") log.info("request", { method: req.method, path, status, ms: Date.now() - started });
    };
    inFlight++;
    res.on("close", () => { inFlight--; });
    try {
      if (path === "/live") { res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end('{"ok":true}'); return; }
      if (path === "/ready") {
        let ok = !draining;
        let why = draining ? "shutting down" : "";
        if (ok) { try { await pool.query("SELECT 1"); } catch { ok = false; why = "the database cannot be reached"; } }
        res.writeHead(ok ? 200 : 503, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(ok ? { ready: true } : { ready: false, reason: why }));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const c of req) { size += c.length; if (size > MAX_BODY) { res.writeHead(413).end(); done(413); return; } chunks.push(c); }
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
      const r = await app(new Request(url, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method ?? "GET") ? undefined : Buffer.concat(chunks) }));
      const out: Record<string, string> = {};
      r.headers.forEach((v, k) => (out[k] = v));
      res.writeHead(r.status, { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", ...out }).end(Buffer.from(await r.arrayBuffer()));
      done(r.status);
    } catch (e) {
      log.error("request failed", { method: req.method, path, error: e });
      if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
      res.end('{"error":{"code":"internal","message":"Something went wrong on our side."}}');
      done(500);
    }
  });
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 5_000;

  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(config.port, () => resolve()); });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : config.port;
  log.info("wallet service listening", { port, version: config.version, region: config.region ?? "unset", production: config.production });

  // The periodic job: lapses, renewals, overage invoices. Idempotent, so every instance may run it.
  const timer = setInterval(() => app.runBilling().catch((e) => log.error("billing job failed", { error: e })), 15 * 60_000);
  timer.unref();

  let stopping: Promise<void> | undefined;
  const stop = (reason = "stop") => (stopping ??= (async () => {
    log.info("shutting down", { reason, inFlight });
    draining = true; // /ready now answers 503, so the load balancer stops sending requests
    clearInterval(timer);
    await new Promise((r) => setTimeout(r, config.shutdownGraceMs));
    const closed = new Promise<void>((r) => server.close(() => r()));
    server.closeIdleConnections();
    const timeout = new Promise<"timeout">((r) => setTimeout(() => r("timeout"), config.shutdownTimeoutMs).unref());
    if ((await Promise.race([closed.then(() => "closed" as const), timeout])) === "timeout") {
      log.warn("requests still running at shutdown; closing them", { inFlight });
      server.closeAllConnections();
    }
    await pool.end().catch(() => {});
    log.info("stopped");
  })());

  return { server, port, config, stop };
}
