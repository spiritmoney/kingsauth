#!/usr/bin/env node
// The `kingsauth` command: init, doctor, secret.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, realpathSync, writeFileSync, appendFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { doctor, env, failed, kingsChatCallbackURL, type Check } from "./doctor.ts";
import { corePackage } from "./names.ts";

/** Every flag the commands take. docs/reference.md must list the same ones; a test checks. */
export const cliFlags = {
  init: ["--base-url", "--kingschat-client-id", "--kingschat-api-key", "--dir", "--force"],
  doctor: ["--dir", "--kingschat"],
  secret: [],
} as const;

type Flags = Record<string, string | true>;

export function parseArgs(argv: string[], allowed: readonly string[]): Flags {
  const flags: Flags = {};
  for (let i = 0; i < argv.length; i++) {
    const [name, inline] = argv[i].split(/=(.*)/s, 2);
    if (!allowed.includes(name)) throw new Error(`Unknown option ${name}. Allowed: ${allowed.join(", ") || "none"}.`);
    if (inline !== undefined) flags[name] = inline;
    else if (name === "--force" || name === "--kingschat") flags[name] = true;
    else {
      const next = argv[++i];
      if (next === undefined || next.startsWith("--")) throw new Error(`${name} needs a value.`);
      flags[name] = next;
    }
  }
  return flags;
}

export function parseEnvFile(text: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m) vars[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return vars;
}

export function authTemplate(withKingsChat: boolean): string {
  return `import { kingsAuth } from "${corePackage}";

export const auth = kingsAuth({
  baseURL: process.env.${env.baseURL}!,
  secret: process.env.${env.secret}!,
  trustedOrigins: [process.env.${env.baseURL}!],
  emailAndPassword: { enabled: true },${withKingsChat ? `
  kingschat: {
    clientId: process.env.${env.kcClientId}!,
    apiKey: process.env.${env.kcApiKey}, // optional: unlocks names, emails and pictures
  },` : ""}
  // Connect Postgres here. KingsAuth will not start without a database.
  database: undefined as never,
});

// Mount auth.handler at /api/auth/* in your framework.
`;
}

export function init(dir: string, flags: Flags): string[] {
  const lines: string[] = [];
  const baseURL = String(flags["--base-url"] ?? "http://localhost:3000");
  new URL(baseURL); // throws a clear error if it is not a web address
  const clientId = flags["--kingschat-client-id"] as string | undefined;
  const apiKey = flags["--kingschat-api-key"] as string | undefined;
  if (apiKey && !clientId) throw new Error("--kingschat-api-key needs --kingschat-client-id too.");

  const authFile = join(dir, "auth.ts");
  if (existsSync(authFile) && !flags["--force"]) lines.push("auth.ts already exists. Left it alone (use --force to replace it).");
  else { writeFileSync(authFile, authTemplate(!!clientId)); lines.push("Wrote auth.ts."); }

  const envFile = join(dir, ".env");
  const have = existsSync(envFile) ? parseEnvFile(readFileSync(envFile, "utf8")) : {};
  const want: Record<string, string | undefined> = {
    [env.secret]: randomBytes(32).toString("base64url"),
    [env.baseURL]: baseURL,
    [env.kcClientId]: clientId,
    [env.kcApiKey]: apiKey,
  };
  const added = Object.entries(want).filter(([k, v]) => v && !(k in have));
  if (added.length) {
    const prefix = existsSync(envFile) && !readFileSync(envFile, "utf8").endsWith("\n") ? "\n" : "";
    appendFileSync(envFile, prefix + added.map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
    lines.push(`Added to .env: ${added.map(([k]) => k).join(", ")}.`);
  } else lines.push(".env already has everything. Left it alone.");

  const gitignore = join(dir, ".gitignore");
  if (!existsSync(gitignore) || !/^\.env\*?$/m.test(readFileSync(gitignore, "utf8"))) {
    lines.push("Warning: .env is not listed in .gitignore. It holds secrets. Add it before you commit.");
  }
  if (clientId) {
    lines.push("", "KingsChat: register this exact redirect URL in the KingsChat developer portal:", `  ${kingsChatCallbackURL(baseURL)}`,
      "It cannot be changed per request, so the path must match exactly.");
  }
  lines.push("", "Next: connect Postgres in auth.ts, then run `npx kingsauth doctor`.");
  return lines;
}

const mark = { ok: "ok  ", warn: "warn", fail: "FAIL" } as const;
export const formatChecks = (checks: Check[]) => checks.map((c) => `${mark[c.level]}  ${c.name}: ${c.message}`);

export function runDoctor(dir: string, flags: Flags): { lines: string[]; failed: boolean } {
  const envFile = join(dir, ".env");
  const vars = { ...(existsSync(envFile) ? parseEnvFile(readFileSync(envFile, "utf8")) : {}), ...process.env };
  const checks = doctor(vars, { kingschat: !!flags["--kingschat"] });
  return { lines: formatChecks(checks), failed: failed(checks) };
}

function main(argv: string[]): number {
  const [command, ...rest] = argv;
  try {
    if (command === "init" || command === "doctor") {
      const flags = parseArgs(rest, cliFlags[command]);
      const dir = resolve(String(flags["--dir"] ?? "."));
      if (command === "init") { console.log(init(dir, flags).join("\n")); return 0; }
      const r = runDoctor(dir, flags);
      console.log(r.lines.join("\n"));
      return r.failed ? 1 : 0;
    }
    if (command === "secret") { parseArgs(rest, cliFlags.secret); console.log(randomBytes(32).toString("base64url")); return 0; }
    console.log(`Usage:
  npx kingsauth init [--base-url URL] [--kingschat-client-id ID] [--kingschat-api-key KEY] [--dir DIR] [--force]
  npx kingsauth doctor [--dir DIR] [--kingschat]
  npx kingsauth secret`);
    return command ? 1 : 0;
  } catch (e) {
    console.error((e as Error).message);
    return 1;
  }
}

// Run only when started as a command, not when imported by tests.
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  process.exitCode = main(process.argv.slice(2));
}
