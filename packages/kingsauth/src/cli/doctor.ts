// `kingsauth doctor`: checks that KingsAuth is set up safely. Every check
// says what is wrong and how to fix it. Exit codes for CI:
//   0  everything passed (warnings allowed, unless --strict)
//   1  a check failed (or a warning, with --strict)
//   2  doctor could not run (bad flags)
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { listMigrations, migrationStatus } from "../migrate.ts";
import { schema } from "../schema.ts";
import { checkWallets, type WalletCheckOptions } from "./wallet-checks.ts";
import { databaseURL, envFiles, loadEnv, parseEnv, redactURL, withClient, type Ctx } from "./util.ts";

export type Status = "pass" | "warn" | "fail";
export interface Check {
  name: string;
  status: Status;
  message: string;
  fix?: string;
}

export const authCandidates = [
  "auth.ts", "auth.js", "auth.mjs",
  "src/auth.ts", "src/auth.js", "src/auth.mjs",
  "lib/auth.ts", "lib/auth.js", "src/lib/auth.ts", "src/lib/auth.js",
  "src/lib/server/auth.ts", "src/lib/server/auth.js",
  "server/utils/auth.ts", "server/utils/auth.js",
];

// Folders that frameworks send to the browser.
const clientDirs = [
  ".next/static", "out", "dist", "build", "public",
  ".svelte-kit/output/client", ".output/public", ".vercel/output/static", ".netlify/static",
];
const publicPrefixes = ["NEXT_PUBLIC_", "VITE_", "PUBLIC_", "NUXT_PUBLIC_", "EXPO_PUBLIC_", "REACT_APP_", "GATSBY_"];
const scanExt = /\.(m?js|cjs|html|css|map|json|txt|svg)$/;

function checkSecret(env: Record<string, string>): Check {
  const s = env.KINGSAUTH_SECRET;
  if (!s) return { name: "secret", status: "fail", message: "KINGSAUTH_SECRET is not set.", fix: "Run `npx kingsauth secret --write`." };
  if (s.length < 32) {
    return { name: "secret", status: "fail", message: `KINGSAUTH_SECRET is ${s.length} characters; it needs at least 32.`, fix: "Run `npx kingsauth secret` and use the value it prints." };
  }
  if (new Set(s).size < 10) {
    return { name: "secret", status: "warn", message: "KINGSAUTH_SECRET repeats a few characters; it does not look random.", fix: "Run `npx kingsauth secret` for a random one." };
  }
  return { name: "secret", status: "pass", message: `KINGSAUTH_SECRET is set (${s.length} characters).` };
}

async function checkDatabase(ctx: Ctx, url: string | undefined): Promise<Check[]> {
  if (!url) {
    return [{ name: "database", status: "fail", message: "DATABASE_URL is not set.", fix: "Add DATABASE_URL=postgres://... to your env file, or pass --db-url." }];
  }
  try {
    return await withClient(ctx, url, async (client) => {
      const out: Check[] = [{ name: "database", status: "pass", message: `Connected to ${redactURL(url)}.` }];
      const s = await migrationStatus(client);
      const missing: string[] = [];
      for (const m of Object.values(schema)) {
        const { rows } = await client.query(
          `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`, [m.table]);
        const have = new Set(rows.map((r: any) => r.column_name));
        for (const fd of Object.values(m.fields)) if (!have.has(fd.column)) missing.push(`${m.table}.${fd.column}`);
      }
      if (s.changed.length) {
        out.push({ name: "migrations", status: "fail", message: `Migration ${s.changed.join(", ")} was edited after it was applied.`, fix: "Restore the original file; add changes as a new migration." });
      } else if (s.pending.length && missing.length) {
        out.push({ name: "migrations", status: "fail", message: `${s.pending.length} migration(s) not applied: ${s.pending.map((m) => m.version).join(", ")}.`, fix: "Run `npx kingsauth migrate`." });
      } else if (missing.length) {
        out.push({ name: "migrations", status: "fail", message: `Missing columns: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? "..." : ""}.`, fix: "Run `npx kingsauth migrate`, or regenerate your ORM schema with `npx kingsauth generate`." });
      } else if (s.pending.length) {
        out.push({ name: "migrations", status: "pass", message: "All KingsAuth tables are in place (managed outside `kingsauth migrate`)." });
      } else {
        out.push({ name: "migrations", status: "pass", message: `All ${listMigrations().length} migration(s) applied.` });
      }
      return out;
    });
  } catch (err) {
    return [{ name: "database", status: "fail", message: `Could not connect to ${redactURL(url)}: ${(err as Error).message}`, fix: "Check DATABASE_URL and that Postgres is running." }];
  }
}

type Loaded = { file?: string; options?: any; error?: string; secrets?: { name: string; value: string }[] };

async function loadAuthOptions(ctx: Ctx, configPath?: string): Promise<Loaded> {
  const file = configPath ?? authCandidates.find((f) => existsSync(join(ctx.cwd, f)));
  if (!file) return {};
  // Let the auth file see the env file, as the framework would at runtime,
  // then put process.env back the way it was.
  const added = Object.entries(loadEnv(ctx.cwd)).filter(([k]) => process.env[k] === undefined);
  for (const [k, v] of added) process.env[k] = v;
  try {
    const mod = await import(pathToFileURL(join(ctx.cwd, file)).href);
    const auth = mod.auth ?? mod.default;
    if (!auth?.options) return { file, error: "it does not export `auth`" };
    const secrets = auth[Symbol.for("kingsauth.doctor.secrets")];
    return { file, options: auth.options, secrets: typeof secrets === "function" ? secrets() : [] };
  } catch (err) {
    return { file, error: (err as Error).message.split("\n")[0] };
  } finally {
    for (const [k] of added) delete process.env[k];
  }
}

function originOf(s: string): string | undefined {
  try {
    const u = new URL(s);
    return u.origin === "null" ? undefined : u.origin;
  } catch {
    return undefined;
  }
}

function checkOrigins(loaded: { file?: string; options?: any; error?: string }, env: Record<string, string>): Check[] {
  const out: Check[] = [];
  let origins: string[];
  let baseURL: string | undefined;
  if (loaded.options) {
    origins = loaded.options.trustedOrigins ?? [];
    baseURL = loaded.options.baseURL;
    out.push({ name: "config", status: "pass", message: `Loaded ${loaded.file}.` });
  } else {
    out.push({
      name: "config",
      status: "warn",
      message: loaded.file ? `Could not load ${loaded.file}: ${loaded.error}.` : "No auth file found.",
      fix: loaded.file ? "Checked KINGSAUTH_URL instead. Pass --config <file> to point doctor at your auth file." : "Run `npx kingsauth init`, or pass --config <file>.",
    });
    baseURL = env.KINGSAUTH_URL;
    origins = baseURL ? [baseURL] : [];
  }
  if (!origins.length) {
    out.push({ name: "trustedOrigins", status: "fail", message: "trustedOrigins is empty, so every sign-in from a browser will be refused.", fix: 'Set trustedOrigins: ["https://your-app.example"] in your auth file.' });
    return out;
  }
  const problems: string[] = [];
  let insecure = false;
  for (const o of origins) {
    if (o.includes("*")) problems.push(`${o} uses a wildcard`);
    else if (!originOf(o)) problems.push(`${o} is not a full origin`);
    else if (new URL(o).pathname !== "/" ) problems.push(`${o} has a path; use only scheme, host and port`);
    else if (new URL(o).protocol === "http:" && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(o).hostname)) insecure = true;
  }
  if (problems.length) {
    out.push({ name: "trustedOrigins", status: "fail", message: problems.join("; ") + ".", fix: "List exact origins such as https://app.example.com." });
  } else if (baseURL && originOf(baseURL) && !origins.some((o) => originOf(o) === originOf(baseURL!))) {
    out.push({ name: "trustedOrigins", status: "warn", message: `baseURL ${originOf(baseURL)} is not in trustedOrigins.`, fix: "Add your app's own origin to trustedOrigins." });
  } else if (insecure) {
    out.push({ name: "trustedOrigins", status: "warn", message: "An origin other than localhost uses http://.", fix: "Use https:// outside local development." });
  } else {
    out.push({ name: "trustedOrigins", status: "pass", message: `${origins.length} trusted origin(s): ${origins.join(", ")}.` });
  }
  return out;
}

function checkKingsChat(loaded: Loaded): Check[] {
  const kc = loaded.options?.kingschat;
  if (!kc) return [];
  const out: Check[] = [];
  if (!String(kc.clientId ?? "").trim()) {
    out.push({ name: "kingschat", status: "fail", message: "kingschat.clientId is empty.", fix: "Set KINGSCHAT_CLIENT_ID to the client ID from the KingsChat developer portal." });
  } else {
    out.push({ name: "kingschat", status: "pass", message: `Client ID is set${kc.hasApiKey ? " (and an API key, so names and emails can be read)" : " (no API key: people sign in with their KingsChat id only)"}.` });
  }
  const base = loaded.options.baseURL as string | undefined;
  const path = String(loaded.options.basePath ?? "/api/auth").replace(/\/+$/, "");
  if (base) {
    let u: URL | undefined;
    try { u = new URL(base); } catch { /* reported below */ }
    const callback = `${base.replace(/\/+$/, "")}${path}/callback/kingschat`;
    const local = u && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
    if (!u) {
      out.push({ name: "kingschat callback", status: "fail", message: `baseURL ${base} is not a full URL.`, fix: "Set baseURL to your app's address, such as https://app.example.com." });
    } else if (u.protocol !== "https:" && !local) {
      out.push({ name: "kingschat callback", status: "fail", message: `The callback address ${callback} is not https. KingsChat's state cookie needs a secure connection.`, fix: "Use an https baseURL (http is only for localhost)." });
    } else {
      out.push({ name: "kingschat callback", status: "pass", message: `Register ${callback} in the KingsChat developer portal.` });
    }
  }
  return out;
}

function* walk(dir: string, budget = { files: 20000 }): Generator<string> {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (budget.files-- <= 0) return;
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== "node_modules") yield* walk(p, budget);
    } else if (e.isFile() && scanExt.test(e.name)) {
      yield p;
    }
  }
}

// Names that hold OAuth client secrets, by the usual conventions
// (GOOGLE_CLIENT_SECRET, KINGSCHAT_OAUTH_SECRET, ...).
const clientSecretName = /CLIENT_SECRET|OAUTH_SECRET/;

function checkClientBundles(ctx: Ctx, env: Record<string, string>, loaded: Loaded): Check {
  // Every secret we know of: the app secret, the client secrets in the
  // auth file, and env values whose names say they are client secrets.
  const secrets: { name: string; value: string; oauth: boolean }[] = [];
  const add = (name: string, value: string | undefined, oauth: boolean) => {
    if (value && value.length >= 8 && !secrets.some((s) => s.value === value)) secrets.push({ name, value, oauth });
  };
  add("KINGSAUTH_SECRET", env.KINGSAUTH_SECRET, false);
  add("KINGSAUTH_WALLET_KEY", env.KINGSAUTH_WALLET_KEY, false);
  for (const old of (env.KINGSAUTH_WALLET_KEY_PREVIOUS ?? "").split(",")) add("KINGSAUTH_WALLET_KEY", old.trim(), false);
  for (const s of loaded.secrets ?? []) add(s.name, s.value, true);
  for (const [k, v] of Object.entries(env)) if (clientSecretName.test(k)) add(k, v, true);
  // The wallet service project key ("kwp_...") is a secret too, whatever it is called.
  for (const [k, v] of Object.entries(env)) if (v.startsWith("kwp_")) add(k, v, true);

  const leaks: { where: string; oauth: boolean; name: string }[] = [];
  // A public prefix makes a value part of the browser bundle.
  for (const f of envFiles.concat([".env.production", ".env.development"])) {
    const p = join(ctx.cwd, f);
    if (!existsSync(p)) continue;
    for (const [k, v] of Object.entries(parseEnv(readFileSync(p, "utf8")))) {
      if (!publicPrefixes.some((pre) => k.startsWith(pre))) continue;
      const known = secrets.find((s) => s.value === v);
      if (k.includes("KINGSAUTH_SECRET")) leaks.push({ where: `${f}: ${k}`, oauth: false, name: "KINGSAUTH_SECRET" });
      else if (k.includes("KINGSAUTH_WALLET_KEY")) leaks.push({ where: `${f}: ${k}`, oauth: false, name: "KINGSAUTH_WALLET_KEY" });
      else if (clientSecretName.test(k)) leaks.push({ where: `${f}: ${k}`, oauth: true, name: k });
      else if (known) leaks.push({ where: `${f}: ${k}`, oauth: known.oauth, name: known.name });
    }
  }
  const dirs = clientDirs.map((d) => join(ctx.cwd, d)).filter((d) => existsSync(d));
  let scanned = 0;
  if (secrets.length) {
    for (const d of dirs) {
      for (const file of walk(d)) {
        if (statSync(file).size > 10 * 1024 * 1024) continue;
        scanned++;
        const text = readFileSync(file, "utf8");
        for (const s of secrets) if (text.includes(s.value)) leaks.push({ where: relative(ctx.cwd, file), oauth: s.oauth, name: s.name });
      }
    }
  }
  if (leaks.length) {
    const names = [...new Set(leaks.map((l) => l.name))];
    const where = [...new Set(leaks.map((l) => l.where))];
    const fixes: string[] = [];
    if (leaks.some((l) => l.name === "KINGSAUTH_SECRET")) {
      fixes.push("Import your auth file only from server code, never give the secret a public prefix, rotate it with `npx kingsauth secret`, and rebuild.");
    }
    if (leaks.some((l) => l.name === "KINGSAUTH_WALLET_KEY")) {
      fixes.push("Keep KINGSAUTH_WALLET_KEY in a server-only env var with no public prefix and rebuild. It seals your server's wallet pieces, which stay in your database, so keep database access tight while it is exposed.");
    }
    if (leaks.some((l) => l.oauth)) {
      fixes.push("Keep OAuth client secrets in server-only env vars with no public prefix, make a new client secret in the provider's console, and rebuild.");
    }
    return {
      name: "client bundles",
      status: "fail",
      message: `${names.join(", ")} can reach browsers: ${where.slice(0, 5).join(", ")}${where.length > 5 ? "..." : ""}.`,
      fix: fixes.join(" "),
    };
  }
  if (!dirs.length) {
    return { name: "client bundles", status: "pass", message: "No client build found to scan. Run doctor again after building for production." };
  }
  const what = secrets.length <= 1 ? "The secret is" : `None of the ${secrets.length} secrets is`;
  return { name: "client bundles", status: "pass", message: `${what} in ${scanned} client file(s).` };
}

export async function runChecks(ctx: Ctx, opts: { dbUrl?: string; config?: string; offline?: boolean; wallet?: WalletCheckOptions }): Promise<Check[]> {
  const env = loadEnv(ctx.cwd);
  const loaded = await loadAuthOptions(ctx, opts.config);
  return [
    checkSecret(env),
    ...(await checkDatabase(ctx, databaseURL(ctx, opts.dbUrl))),
    ...checkOrigins(loaded, env),
    ...checkKingsChat(loaded),
    ...(loaded.options?.wallets ? await checkWallets(loaded.options.wallets, env, { offline: opts.offline, ...opts.wallet }) : []),
    checkClientBundles(ctx, env, loaded),
  ];
}

export async function doctorCommand(ctx: Ctx, opts: { dbUrl?: string; config?: string; json?: boolean; strict?: boolean; offline?: boolean }) {
  const checks = await runChecks(ctx, opts);
  const failed = checks.some((c) => c.status === "fail") || (opts.strict && checks.some((c) => c.status === "warn"));
  if (opts.json) {
    ctx.out(JSON.stringify({ ok: !failed, checks }, null, 2));
  } else {
    for (const c of checks) {
      ctx.out(`${c.status.toUpperCase().padEnd(4)}  ${c.name}: ${c.message}`);
      if (c.fix && c.status !== "pass") ctx.out(`      Fix: ${c.fix}`);
    }
    ctx.out(failed ? "\nSome checks failed." : "\nKingsAuth looks good.");
  }
  return failed ? 1 : 0;
}
