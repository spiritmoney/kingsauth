// Shared helpers for the CLI: prompts, output, loading pg. No command reads
// or writes an env file: values come from the environment of the process.
import { existsSync, readFileSync } from "node:fs";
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
  /** Answers a question typed at a terminal. Tests give their own. */
  prompt?: (question: string) => Promise<string>;
}

export class UsageError extends Error {}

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

export function databaseURL(_ctx: Ctx, flag: string | undefined): string | undefined {
  return flag || process.env.DATABASE_URL || undefined;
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
