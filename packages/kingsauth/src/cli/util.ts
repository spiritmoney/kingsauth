// Shared helpers for the CLI: env files, prompts, output, loading pg.
import { existsSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";

export interface Ctx {
  cwd: string;
  /** Never prompt; take defaults. Also set when stdin is not a terminal. */
  yes: boolean;
  out: (line?: string) => void;
  err: (line?: string) => void;
}

export class UsageError extends Error {}

export const envFiles = [".env.local", ".env"];

/** Reads KEY=value lines. Quotes are removed; nothing is expanded. */
export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, "");
    out[m[1]] = v;
  }
  return out;
}

/** process.env first, then .env.local, then .env, as most frameworks do. */
export function loadEnv(cwd: string): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const f of [...envFiles].reverse()) {
    const p = join(cwd, f);
    if (existsSync(p)) Object.assign(merged, parseEnv(readFileSync(p, "utf8")));
  }
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) merged[k] = v;
  return merged;
}

/** Adds KEY=value to the env file unless the key is already there. Returns true when written. */
export function setEnv(cwd: string, key: string, value: string, file?: string): boolean {
  const target = file ?? (existsSync(join(cwd, ".env.local")) && !existsSync(join(cwd, ".env")) ? ".env.local" : ".env");
  const p = join(cwd, target);
  const current = existsSync(p) ? readFileSync(p, "utf8") : "";
  if (key in parseEnv(current)) return false;
  const sep = current === "" || current.endsWith("\n") ? "" : "\n";
  writeFileSync(p, `${current}${sep}${key}=${value}\n`);
  return true;
}

/** Makes sure .env files are ignored by git. */
export function ignoreEnvFiles(cwd: string): boolean {
  const p = join(cwd, ".gitignore");
  const current = existsSync(p) ? readFileSync(p, "utf8") : "";
  const lines = current.split(/\r?\n/).map((l) => l.trim());
  if (lines.some((l) => l === ".env" || l === ".env*" || l === ".env.*" || l === "*.env")) return false;
  const sep = current === "" || current.endsWith("\n") ? "" : "\n";
  appendFileSync(p, `${sep}.env\n.env.local\n`);
  return true;
}

export const newSecret = () => randomBytes(32).toString("base64url");

export async function ask(ctx: Ctx, question: string, fallback: string): Promise<string> {
  if (ctx.yes || !process.stdin.isTTY) return fallback;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const a = (await rl.question(`${question}${fallback ? ` (${fallback})` : ""}: `)).trim();
    return a || fallback;
  } finally {
    rl.close();
  }
}

export async function confirm(ctx: Ctx, question: string, fallback = true): Promise<boolean> {
  const a = await ask(ctx, `${question} [${fallback ? "Y/n" : "y/N"}]`, "");
  return a === "" ? fallback : /^y(es)?$/i.test(a);
}

export function readPackageJson(cwd: string): any | undefined {
  const p = join(cwd, "package.json");
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : undefined;
}

/** Loads pg from the app first (so it uses the app's version), then from KingsAuth's own dependencies. */
export async function loadPg(cwd: string): Promise<any> {
  try {
    return createRequire(join(cwd, "package.json"))("pg");
  } catch {
    try {
      return (await import("pg")).default;
    } catch {
      throw new UsageError("This command needs the pg package. Install it with `npm install pg`, then run it again.");
    }
  }
}

export function databaseURL(ctx: Ctx, flag: string | undefined): string | undefined {
  return flag || loadEnv(ctx.cwd).DATABASE_URL || undefined;
}

/** Hides the password in a database URL for printing. */
export function redactURL(u: string): string {
  try {
    const url = new URL(u);
    if (url.password) url.password = "****";
    return url.toString();
  } catch {
    return "(unreadable URL)";
  }
}

export async function withClient<T>(ctx: Ctx, url: string, fn: (client: any) => Promise<T>): Promise<T> {
  const pg = await loadPg(ctx.cwd);
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}
