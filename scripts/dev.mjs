#!/usr/bin/env node
// One command for everything, on your own machine:
//
//   npm run dev
//
// Starts a throwaway Postgres, the wallet service, the developer dashboard
// and the docs website, then prints their addresses. Emails (sign-in codes,
// verification links, invitations) are printed in this window, not sent.
// Press Ctrl+C to stop all of it. Add --keep-db to keep the database for next time.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const keepDb = process.argv.includes("--keep-db");
const ports = { wallet: Number(process.env.WALLET_PORT ?? 8080), dashboard: Number(process.env.DASHBOARD_PORT ?? 3100), docs: Number(process.env.DOCS_PORT ?? 3200) };
const dbScript = join(root, "packages/kingsauth/scripts/test-db.sh");
const dbEnv = { ...process.env, KINGSAUTH_TEST_DB_PORT: process.env.DEV_DB_PORT ?? "54330", KINGSAUTH_TEST_DB_DIR: process.env.DEV_DB_DIR ?? "/var/tmp/kingsauth-dev-pg" };
const log = (msg) => console.log(`\x1b[1m[dev]\x1b[0m ${msg}`);
const fail = (msg) => { console.error(`\x1b[1m[dev]\x1b[0m ${msg}`); process.exit(1); };

// Everything below needs the engine built once.
if (!existsSync(join(root, "packages/kingsauth/dist")) || !existsSync(join(root, "packages/kingsauth/dist/engine.wasm"))) {
  if (!existsSync(join(root, "node_modules"))) fail("Run `npm install` first.");
  log("Building the engine (first run only, takes a minute)...");
  const r = spawnSync("npm", ["run", "build", "-w", "kingsauth"], { cwd: root, stdio: "inherit" });
  if (r.status !== 0) fail("The build failed. It needs Go 1.25+ and Node 22.6+.");
}

log("Starting Postgres...");
const db = spawnSync("bash", [dbScript], { env: dbEnv, encoding: "utf8" });
if (db.status !== 0) fail(`Postgres did not start (it needs Docker, or the Postgres programs on your PATH):\n${db.stderr}`);
const adminUrl = db.stdout.trim().split("\n").pop();

const require = createRequire(join(root, "package.json"));
const pg = require("pg");
const admin = new pg.Client({ connectionString: adminUrl });
await admin.connect();
for (const name of ["kingsauth_wallet", "kingsauth_dashboard"]) {
  const { rowCount } = await admin.query("select 1 from pg_database where datname = $1", [name]);
  if (!rowCount) await admin.query(`create database ${name}`);
}
await admin.end();
const dbUrl = (name) => adminUrl.replace(/\/[^/]*$/, `/${name}`);

// Fixed development secrets: fine on your own machine, never for a real deployment.
const dashboardToken = "dev-dashboard-token-0123456789abcdef";
const children = [];
function start(name, color, cmd, args, env) {
  const child = spawn(cmd, args, { cwd: root, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  const tag = `\x1b[${color}m[${name}]\x1b[0m `;
  for (const stream of [child.stdout, child.stderr]) {
    let rest = "";
    stream.on("data", (d) => {
      const lines = (rest + d).split("\n");
      rest = lines.pop();
      for (const l of lines) console.log(tag + l);
    });
  }
  child.on("exit", (code) => { if (!stopping) { log(`${name} stopped (exit ${code}). Stopping everything.`); shutdown(1); } });
  children.push(child);
}

let stopping = false;
function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const c of children) c.kill("SIGTERM");
  if (!keepDb) spawnSync("bash", [dbScript, "stop"], { env: dbEnv });
  setTimeout(() => process.exit(code), 300);
}
process.on("SIGINT", () => shutdown());
process.on("SIGTERM", () => shutdown());

start("wallet", "36", "node", ["services/wallet/src/server.ts"], {
  DATABASE_URL: dbUrl("kingsauth_wallet"), PORT: String(ports.wallet), DASHBOARD_TOKEN: dashboardToken, ADMIN_TOKEN: "dev-admin-token", NODE_ENV: "development",
});
start("dashboard", "35", "node", ["apps/dashboard/src/main.ts"], {
  DATABASE_URL: dbUrl("kingsauth_dashboard"), PORT: String(ports.dashboard), DASHBOARD_URL: `http://localhost:${ports.dashboard}`,
  WALLET_SERVICE_URL: `http://localhost:${ports.wallet}`, DASHBOARD_TOKEN: dashboardToken, KINGSAUTH_SECRET: "dev-secret-dev-secret-dev-secret-0123456789",
});
const built = spawnSync("node", ["apps/docs/src/build.ts"], { cwd: root, encoding: "utf8" });
if (built.status !== 0) fail(`The docs did not build:\n${built.stderr}`);
start("docs", "33", "node", ["apps/docs/src/serve.ts", String(ports.docs)], {});

const ready = async (url) => {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(url)).status < 500) return true; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
};
const ok = await Promise.all([ready(`http://localhost:${ports.wallet}/health`), ready(`http://localhost:${ports.dashboard}/dash/config`), ready(`http://localhost:${ports.docs}/index.html`)]);
if (ok.includes(false)) fail("Something did not start. Look above for the reason.");
console.log(`
  KingsAuth is running on your machine:

    Dashboard      http://localhost:${ports.dashboard}      (sign up, make a project, copy a key)
    Docs           http://localhost:${ports.docs}
    Wallet service http://localhost:${ports.wallet}/health  (admin token for kill switches: dev-admin-token)

  Emails are printed in this window, not sent. Payments are not live.
  Press Ctrl+C to stop everything${keepDb ? "" : " (the database is removed; use --keep-db to keep it)"}.
`);
