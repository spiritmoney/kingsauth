// Starts the dashboard from environment variables:
//
//   DATABASE_URL              Postgres: KingsAuth's tables and the project teams (required)
//   KINGSAUTH_SECRET          32+ random characters (required)
//   DASHBOARD_URL             this dashboard's public address (default http://localhost:3100)
//   WALLET_SERVICE_URL        the wallet service (default http://localhost:8080)
//   DASHBOARD_TOKEN           the same value the wallet service was started with (required)
//   KINGSCHAT_CLIENT_ID, KINGSCHAT_API_KEY   turn on "Sign in with KingsChat" (both optional)
//   RESEND_API_KEY, MAIL_FROM  send email with Resend; without them emails print to the log
//   PORT                      default 3100
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import pg from "pg";
import { migrate, toNodeHandler } from "kingsauth";
import { pgAdapter } from "kingsauth/adapters";
import { resendMailer } from "kingsauth/plugins";
import { makeAuth } from "./auth.ts";
import { createDashboard } from "./dashboard.ts";
import { linksSQL, pgLinks } from "./links.ts";

const env = process.env;
const need = (name: string) => { const v = env[name]; if (!v) { console.error(`${name} is not set.`); process.exit(1); } return v; };
const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const fontDir = (name: string) => join(dirname(require.resolve(`${name}/package.json`)), "files");

const baseURL = env.DASHBOARD_URL ?? "http://localhost:3100";
const pool = new pg.Pool({ connectionString: need("DATABASE_URL"), max: 10 });
{
  const c = await pool.connect();
  try { await migrate(c); await c.query(linksSQL); } finally { c.release(); }
}

const auth = makeAuth({
  baseURL, secret: need("KINGSAUTH_SECRET"), database: pgAdapter(pool),
  mailer: env.RESEND_API_KEY ? resendMailer({ apiKey: env.RESEND_API_KEY, from: need("MAIL_FROM") }) : undefined,
  kingschat: env.KINGSCHAT_CLIENT_ID ? { clientId: env.KINGSCHAT_CLIENT_ID, apiKey: env.KINGSCHAT_API_KEY } : undefined,
});

const handler = createDashboard({
  auth, links: pgLinks(pool), baseURL,
  wallet: { url: env.WALLET_SERVICE_URL ?? "http://localhost:8080", token: need("DASHBOARD_TOKEN") },
  publicDir: join(here, "..", "public"),
  fontsDir: [fontDir("@fontsource/inter"), fontDir("@fontsource/jetbrains-mono")],
  features: { kingschat: !!env.KINGSCHAT_CLIENT_ID },
});

const port = Number(env.PORT ?? 3100);
const server = createServer(toNodeHandler(handler));
server.listen(port, () => console.log(`dashboard listening on ${baseURL} (port ${port})`));
for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => server.close(() => pool.end().then(() => process.exit(0))));
