// The Phase 1 setup test: from an empty folder to working sign-in, timed.
//
//   node scripts/setup-test.ts [--db-url postgres://...] [--keep] [--json]
//
// It does what a person or an AI agent following docs/setup.md does:
//
//   1. npm init -y in an empty folder
//   2. install kingsauth (packed from this checkout, standing in for the registry)
//   3. npx kingsauth init --yes --framework node --db-url <fresh database>
//   4. npx kingsauth migrate
//   5. npx kingsauth doctor
//   6. npm start
//   7. sign up, sign in, read the session, sign out
//
// Packing the package and creating the throwaway database are not timed:
// people get the package from the registry and bring their own Postgres.
// Without --db-url it starts one with scripts/test-db.sh.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { randomBytes } from "node:crypto";
import pg from "pg";

const { values: opts } = parseArgs({
  options: { "db-url": { type: "string" }, keep: { type: "boolean" }, json: { type: "boolean" } },
});
const pkgDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const log = (line: string) => { if (!opts.json) process.stdout.write(line + "\n"); };
const sh = (cmd: string, args: string[], cwd: string, env: Record<string, string> = {}) =>
  execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, npm_config_fund: "false", npm_config_audit: "false", npm_config_update_notifier: "false", ...env } });

// ----- Untimed preparation -----
log("Preparing (not timed): packing kingsauth and creating a throwaway database...");
const work = mkdtempSync(join(tmpdir(), "kingsauth-setup-"));
execFileSync("npm", ["run", "build"], { cwd: pkgDir, stdio: "ignore" });
const tarball = sh("npm", ["pack", "--ignore-scripts", "--pack-destination", work], pkgDir).trim().split("\n").pop()!;
const adminURL = opts["db-url"] ?? execFileSync(join(pkgDir, "scripts/test-db.sh"), { encoding: "utf8" }).trim();
const dbName = "kingsauth_setup_" + randomBytes(4).toString("hex");
const admin = new pg.Client({ connectionString: adminURL });
await admin.connect();
await admin.query(`CREATE DATABASE "${dbName}"`);
const dbURL = new URL(adminURL);
dbURL.pathname = "/" + dbName;

// ----- Timed: what a person or agent does -----
const app = join(work, "my-app");
const steps: { step: string; ms: number }[] = [];
const started = performance.now();
async function step<T>(name: string, fn: () => T | Promise<T>): Promise<T> {
  const t = performance.now();
  const out = await fn();
  steps.push({ step: name, ms: Math.round(performance.now() - t) });
  log(`  ${name.padEnd(44)} ${(performance.now() - t).toFixed(0).padStart(6)} ms`);
  return out;
}

let server: ChildProcess | undefined;
let ok = false;
try {
  log("\nFrom an empty folder to working sign-in:");
  await step("npm init -y", () => {
    execFileSync("mkdir", ["-p", app]);
    sh("npm", ["init", "-y"], app);
  });
  await step("npm install kingsauth", () => sh("npm", ["install", join(work, tarball)], app));
  const initOut = await step("npx kingsauth init --yes --framework node", () =>
    sh("npx", ["kingsauth", "init", "--yes", "--framework", "node", "--db-url", dbURL.toString()], app));
  // init writes no env file: it prints the values, and the person puts them where the app reads them.
  const secret = /KINGSAUTH_SECRET=(\S+)/.exec(initOut)?.[1];
  if (!secret) throw new Error("init did not print KINGSAUTH_SECRET:\n" + initOut);
  await step("put the printed values in .env", () => writeFileSync(join(app, ".env"), `KINGSAUTH_SECRET=${secret}\nDATABASE_URL=${dbURL}\n`));
  const env = { KINGSAUTH_SECRET: secret, DATABASE_URL: dbURL.toString(), KINGSAUTH_URL: "http://localhost:3000" };
  await step("npx kingsauth migrate", () => sh("npx", ["kingsauth", "migrate"], app, env));
  await step("npx kingsauth doctor", () => sh("npx", ["kingsauth", "doctor"], app, env));

  const port = 3900 + Math.floor(Math.random() * 90);
  const origin = `http://localhost:${port}`;
  await step("npm start (until /api/auth/ok answers)", async () => {
    server = spawn("npm", ["start"], { cwd: app, env: { ...process.env, PORT: String(port), KINGSAUTH_URL: origin }, stdio: ["ignore", "pipe", "pipe"], detached: true });
    let output = "";
    server.stdout!.on("data", (d) => { output += d; });
    server.stderr!.on("data", (d) => { output += d; });
    for (let i = 0; i < 200; i++) {
      try {
        if ((await fetch(`${origin}/api/auth/ok`)).ok) return;
      } catch {}
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error("The server did not start:\n" + output);
  });

  const post = (path: string, body: object, cookie = "") => fetch(origin + "/api/auth" + path, {
    method: "POST", headers: { origin, "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body),
  });
  const cookieOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0]).find((c) => c.startsWith("kingsauth.session="));
  const account = { email: "first.user@example.com", password: "a long and happy passphrase", name: "First User" };

  await step("sign up", async () => {
    const res = await post("/sign-up/email", account);
    if (res.status !== 200 || !cookieOf(res)) throw new Error(`sign-up answered ${res.status}: ${await res.text()}`);
  });
  const cookie = await step("sign in", async () => {
    const res = await post("/sign-in/email", { email: account.email, password: account.password });
    const c = cookieOf(res);
    if (res.status !== 200 || !c) throw new Error(`sign-in answered ${res.status}: ${await res.text()}`);
    return c;
  });
  await step("read the session, sign out", async () => {
    const me = await (await fetch(origin + "/api/auth/session", { headers: { cookie } })).json();
    if (me.user?.email !== account.email) throw new Error("session did not return the user: " + JSON.stringify(me));
    const out = await post("/sign-out", {}, cookie);
    const after = await (await fetch(origin + "/api/auth/session", { headers: { cookie } })).json();
    if (out.status !== 200 || after.user !== null) throw new Error("sign-out did not end the session");
  });
  ok = true;

  const total = Math.round(performance.now() - started);
  const files = readdirSync(app).filter((f) => !["node_modules", "package-lock.json"].includes(f));
  if (opts.json) {
    process.stdout.write(JSON.stringify({ ok, totalMs: total, steps, node: process.version, files }, null, 2) + "\n");
  } else {
    log(`  ${"total".padEnd(44)} ${String(total).padStart(6)} ms  (${(total / 1000).toFixed(1)} s)`);
    log(`\nFiles in the app: ${files.join(", ")}`);
    log(`init said:\n${initOut.replace(/^/gm, "  ")}`);
    if (existsSync(join(app, "server.js"))) log("server.js was written by init.");
    log(`env file keys: ${readFileSync(join(app, ".env"), "utf8").split("\n").filter(Boolean).map((l) => l.split("=")[0]).join(", ")}`);
  }
} catch (err) {
  const e = err as { message: string; stdout?: string; stderr?: string };
  process.stderr.write(`Setup test failed: ${e.message}\n${e.stdout ?? ""}${e.stderr ?? ""}\n`);
} finally {
  if (server?.pid) { try { process.kill(-server.pid); } catch {} }
  await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => {});
  await admin.end();
  if (opts.keep) log(`\nKept the app at ${app}`);
  else rmSync(work, { recursive: true, force: true });
}
process.exit(ok ? 0 : 1);
