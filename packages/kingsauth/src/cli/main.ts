#!/usr/bin/env node
// The kingsauth command. Every question it asks can also be answered with a
// flag, so people and AI agents can both run it; with --yes, or when input
// is not a terminal, it never waits for an answer.
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { initCommand, frameworks } from "./init.ts";
import { addCommand, addable } from "./add.ts";
import { migrateCommand } from "./migrate.ts";
import { generateCommand, orms } from "./generate.ts";
import { doctorCommand } from "./doctor.ts";
import { secretCommand } from "./secret.ts";
import { rotateCommand } from "./rotate.ts";
import { UsageError, type Ctx } from "./util.ts";

const help = `kingsauth: set up and check KingsAuth

Usage: npx kingsauth <command> [flags]

Commands
  init       Add KingsAuth to this app: auth file, /api/auth/* mount, start-up file
  add        Turn on one more part in an app that uses KingsAuth: ${addable.join(", ")}
  migrate    Create or update KingsAuth's tables in Postgres
  generate   Print KingsAuth's tables for your ORM
  doctor     Check the setup; exits 1 when a check fails
  secret     Print a new random value for KINGSAUTH_SECRET
  rotate-wallet-key   Seal every wallet piece with the current KINGSAUTH_WALLET_KEY

Flags
  --yes, -y              Never ask; use defaults (also when input is not a terminal)
  --config <file>        add, doctor, rotate-wallet-key: path to your auth file
  --cwd <dir>            Run in another folder
  --framework <name>     init: ${frameworks.join(" | ")}
  --db-url <url>         migrate, doctor: Postgres URL (default: DATABASE_URL in the environment); init: the value to print
  --base-url <url>       init: your app's URL, printed as KINGSAUTH_URL (default: http://localhost:<framework port>)
  --install / --no-install   init: install kingsauth and pg if missing (asks when neither is given)
  --kingschat-client-id <id>   init: turn on KingsChat sign-in
  --wallet-chains <list> init: also write the wallets block for these chains (the same as running add wallets)
  --chains <list>        add wallets: chains to turn on, such as base-sepolia,polygon-amoy
  --provider <name>      add email: resend | smtp | console
  --with <list>          add email: also turn on codes, links, verify (comma separated)
  --domain <host>        add passkeys: your site's host, such as example.com (localhost while you build)
  --app-name <name>      add passkeys, add two-step: the name people see
  --kingschat-api-key <key>    init: KingsChat API key (needs --kingschat-client-id)
  --dry-run              migrate: list what would be applied; add: show the change only
  --print                migrate: print the SQL instead of running it
  --orm <name>           generate: ${orms.join(" | ")} (default: sql)
  --out <file>           generate: write to a file instead of printing
  --json                 doctor, rotate-wallet-key, add: machine-readable output (add includes the new values)
  --strict               doctor: treat warnings as failures
  --offline              doctor: do not call your RPC, bundler or paymaster
  --help, -h             Show this help

No command reads or writes an env file. Values the commands print are for you to put where your app keeps its settings.

Exit codes: 0 success, 1 a check or command failed, 2 wrong usage.
`;

export async function main(argv: string[], io: Partial<Ctx> = {}): Promise<number> {
  const out = io.out ?? ((l = "") => process.stdout.write(l + "\n"));
  const err = io.err ?? ((l = "") => process.stderr.write(l + "\n"));
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        yes: { type: "boolean", short: "y" },
        cwd: { type: "string" },
        framework: { type: "string" },
        "db-url": { type: "string" },
        "base-url": { type: "string" },
        install: { type: "boolean" },
        "no-install": { type: "boolean" },
        "kingschat-client-id": { type: "string" },
        "kingschat-api-key": { type: "string" },
        "wallet-chains": { type: "string" },
        "dry-run": { type: "boolean" },
        print: { type: "boolean" },
        orm: { type: "string" },
        out: { type: "string" },
        config: { type: "string" },
        json: { type: "boolean" },
        strict: { type: "boolean" },
        offline: { type: "boolean" },
        chains: { type: "string" },
        provider: { type: "string" },
        with: { type: "string" },
        domain: { type: "string" },
        "app-name": { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (e) {
    err((e as Error).message);
    err("Run `npx kingsauth --help` for the list of flags.");
    return 2;
  }
  const { values: v, positionals } = parsed;
  const command = positionals[0];
  if (v.help || !command) {
    out(help);
    return command || v.help ? 0 : 2;
  }
  const ctx: Ctx = { cwd: v.cwd ?? io.cwd ?? process.cwd(), yes: !!v.yes || !!io.yes, out, err, prompt: io.prompt };
  try {
    switch (command) {
      case "init":
        return await initCommand(ctx, {
          kingschatClientId: v["kingschat-client-id"], kingschatApiKey: v["kingschat-api-key"], walletChains: v["wallet-chains"],
          framework: v.framework, dbUrl: v["db-url"], baseUrl: v["base-url"],
          install: v["no-install"] ? false : v.install ?? (ctx.yes ? true : undefined),
        });
      case "add":
        return await addCommand(ctx, positionals[1], { chains: v.chains, provider: v.provider, with: v.with, domain: v.domain, appName: v["app-name"], config: v.config, dryRun: v["dry-run"], json: v.json });
      case "migrate":
        return await migrateCommand(ctx, { dbUrl: v["db-url"], dryRun: v["dry-run"], print: v.print });
      case "generate":
        return await generateCommand(ctx, { orm: v.orm, out: v.out });
      case "doctor":
        return await doctorCommand(ctx, { dbUrl: v["db-url"], config: v.config, json: v.json, strict: v.strict, offline: v.offline });
      case "secret":
        return await secretCommand(ctx);
      case "rotate-wallet-key":
        return await rotateCommand(ctx, { config: v.config, json: v.json });
      default:
        err(`Unknown command "${command}".`);
        out(help);
        return 2;
    }
  } catch (e) {
    err(`kingsauth ${command}: ${(e as Error).message}`);
    return e instanceof UsageError ? 2 : 1;
  }
}

function invokedDirectly(): boolean {
  try {
    // npm runs bins through a symlink (node_modules/.bin/kingsauth).
    return !!process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url;
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
