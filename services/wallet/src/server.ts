// Starts the wallet service from environment variables:
//
//   DATABASE_URL              Postgres (required)
//   ENTITLEMENT_SEED          32 bytes, hex: the private key that signs entitlements (required in production)
//   ENTITLEMENT_KID           its id, matching the public key pinned in wallet.wasm (default k1)
//   ADMIN_TOKEN               enables the admin routes (kill switches, billing run)
//   DASHBOARD_TOKEN           lets the hosted dashboard speak for the developers it signs in (off without it)
//   MAIL_URL, MAIL_TOKEN, MAIL_FROM   an HTTPS mail API (or leave out in development: codes print to the log)
//   PAYMENT_WEBHOOK_SECRET    shared secret for the stub payment providers
//   RATE_NGN_PER_USD, RATE_ESPEES_PER_USD   what US$1 is in those currencies
//   REGION, PORT              for the status page and the listener
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import pg from "pg";
import { createApp } from "./app.ts";
import { developmentKey, privateKeyFromSeed } from "./entitlement.ts";
import { consoleMailer, httpMailer } from "./mail.ts";
import { stubProvider } from "./payments.ts";
import { pgStore } from "./store.ts";

const env = process.env;
const production = env.NODE_ENV === "production";
const need = (name: string) => { const v = env[name]; if (!v) { console.error(`${name} is not set.`); process.exit(1); } return v; };

const pool = new pg.Pool({ connectionString: need("DATABASE_URL"), max: 10 });
await pool.query(readFileSync(new URL("../migrations/0001_doc.sql", import.meta.url), "utf8"));

let signer = developmentKey();
if (env.ENTITLEMENT_SEED) signer = { kid: env.ENTITLEMENT_KID ?? "k1", key: privateKeyFromSeed(Buffer.from(env.ENTITLEMENT_SEED, "hex")) };
else if (production) { console.error("ENTITLEMENT_SEED is not set. Refusing to sign entitlements with the development key."); process.exit(1); }

const secret = env.PAYMENT_WEBHOOK_SECRET ?? (production ? need("PAYMENT_WEBHOOK_SECRET") : "development");
const app = createApp({
  store: pgStore(pool),
  mailer: env.MAIL_URL || production ? httpMailer({ url: need("MAIL_URL"), token: need("MAIL_TOKEN"), from: need("MAIL_FROM") }) : consoleMailer,
  providers: [stubProvider("usd", secret), stubProvider("ngn", secret), stubProvider("espees", secret)],
  signer, adminToken: env.ADMIN_TOKEN, dashboardToken: env.DASHBOARD_TOKEN, version: env.VERSION ?? "dev", region: env.REGION,
  rates: { ngn: Number(env.RATE_NGN_PER_USD ?? 1500), espees: Number(env.RATE_ESPEES_PER_USD ?? 1) },
});

const server = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > 200_000) { res.writeHead(413).end(); return; } chunks.push(c); }
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
  const r = await app(new Request(url, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method ?? "GET") ? undefined : Buffer.concat(chunks) }));
  const out: Record<string, string> = {};
  r.headers.forEach((v, k) => (out[k] = v));
  res.writeHead(r.status, { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", ...out }).end(Buffer.from(await r.arrayBuffer()));
});
server.listen(Number(env.PORT ?? 8080), () => console.log(`wallet service listening on ${env.PORT ?? 8080}`));

// The periodic job: lapses, renewals, overage invoices. Idempotent, so every instance may run it.
setInterval(() => app.runBilling().catch((e) => console.error("[billing]", e.message)), 15 * 60_000).unref();

for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => server.close(() => pool.end().then(() => process.exit(0))));
