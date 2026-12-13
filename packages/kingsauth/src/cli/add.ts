// `kingsauth add <thing>`: turns on one more part of KingsAuth in an app that
// already uses it. Each thing is a small handler in `adders`; today there is
// one, `wallets`. A handler edits the developer's files with the code
// transform in codemod.ts, never with string edits, shows what it will add,
// asks, writes, and prints the values to put in the environment. It never
// reads or writes an env file.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { addWallets, envReader, quoteStyle, Unsafe, walletsLines } from "./codemod.ts";
import { authCandidates } from "./doctor.ts";
import { detectFramework } from "./init.ts";
import { planStartupFile, type StartupChange } from "./startup-file.ts";
import { chainKeyFailure, envName, REASON_MAINNET, CHAINS } from "./wallet-checks.ts";
import { newSecret, readPackageJson, UsageError, type Ctx } from "./util.ts";

export interface AddOptions {
  chains?: string;
  config?: string;
  dryRun?: boolean;
  json?: boolean;
}

type Adder = (ctx: Ctx, opts: AddOptions) => Promise<number>;

const adders: Record<string, Adder> = { wallets: addWalletsCommand };
export const addable = Object.keys(adders);

export async function addCommand(ctx: Ctx, what: string | undefined, opts: AddOptions): Promise<number> {
  const adder = what ? adders[what] : undefined;
  if (!adder) throw new UsageError(`Say what to add: ${addable.map((a) => `kingsauth add ${a}`).join(", ")}.`);
  return adder(ctx, opts);
}

/** "y" for yes. With --yes, with --json, or when nothing can answer, it is yes without asking. */
async function approve(ctx: Ctx, question: string, auto: boolean): Promise<boolean> {
  const text = `  ${question} (y/n) `;
  let answer: string;
  if (auto || (!ctx.prompt && !process.stdin.isTTY)) {
    answer = "y";
    ctx.out(text + answer);
  } else if (ctx.prompt) {
    answer = (await ctx.prompt(text)).trim().toLowerCase();
    ctx.out(text + answer);
  } else {
    const { createInterface } = await import("node:readline/promises");
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try { answer = (await rl.question(text)).trim().toLowerCase(); } finally { rl.close(); }
  }
  return answer === "y" || answer === "yes";
}

function chainList(raw: string | undefined): string[] {
  const chains = [...new Set((raw ?? "").split(",").map((c) => c.trim()).filter(Boolean))];
  if (!chains.length) throw new UsageError(`--chains needs at least one chain, for example --chains base-sepolia. Supported: ${Object.keys(CHAINS).join(", ")}.`);
  for (const c of chains) {
    const bad = chainKeyFailure(c);
    if (!bad) continue;
    // One line: what is wrong and why.
    throw new UsageError(bad.message.includes("main network") ? `${bad.message} ${REASON_MAINNET} Use one of: ${Object.keys(CHAINS).join(", ")}.` : `${bad.message} ${bad.fix}`);
  }
  return chains;
}

function write(cwd: string, file: string, text: string) {
  const p = join(cwd, file);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
}

async function addWalletsCommand(ctx: Ctx, opts: AddOptions): Promise<number> {
  const chains = chainList(opts.chains);
  const file = opts.config ?? authCandidates.find((f) => existsSync(join(ctx.cwd, f)));
  if (!file || !existsSync(join(ctx.cwd, file))) throw new UsageError("No auth file found. Run `npx kingsauth init` first.");
  const text = readFileSync(join(ctx.cwd, file), "utf8");
  const pkg = readPackageJson(ctx.cwd);
  const framework = detectFramework(pkg);

  let change: Awaited<ReturnType<typeof addWallets>>;
  let unsafe: string | undefined;
  try {
    change = await addWallets(text, file, chains);
  } catch (err) {
    if (!(err instanceof Unsafe)) throw err;
    unsafe = err.message.split("\n")[0].replace(/\.$/, "");
  }
  const startup = await planStartupFile(ctx.cwd, framework, file);

  const keyKnown = text.includes("KINGSAUTH_WALLET_KEY");
  const newChains = change ? change.chains : chains;
  const needKey = unsafe ? !keyKnown : !!change && change.keyAdded && !keyKnown;
  const rpc = newChains.map((c) => envName(c, "RPC_URL"));
  const apply = !opts.dryRun;
  const auto = !!ctx.yes || !!opts.json;

  // What to paste when the file cannot be changed safely: the same lines, as they would have been written.
  const paste = () => {
    const env = envReader(text);
    return walletsLines("", "  ", chains, env, quoteStyle(text));
  };

  const values = (): Record<string, string> => {
    const v: Record<string, string> = {};
    if (needKey) v.KINGSAUTH_WALLET_KEY = newSecret();
    for (const name of rpc) v[name] = "";
    return v;
  };

  if (opts.json) {
    const done = apply && !unsafe && !!change;
    if (done) write(ctx.cwd, file, change!.text);
    const startupDone = apply && !unsafe && startup && startup.action !== "manual";
    if (startupDone) write(ctx.cwd, startup!.file, (startup as { text: string }).text);
    ctx.out(JSON.stringify({
      command: "add wallets",
      file,
      applied: done || !!startupDone,
      changed: !unsafe && !!change,
      reason: unsafe ?? null,
      diff: unsafe ? [] : change?.added ?? [],
      paste: unsafe ? paste() : null,
      startupFile: startup ? { file: startup.file, action: startup.action, paste: startup.action === "manual" ? startup.paste : null } : null,
      env: opts.dryRun ? {} : values(),
    }, null, 2));
    return unsafe ? 1 : 0;
  }

  if (unsafe) {
    ctx.out(`  Could not change ${file} safely: ${unsafe}.`);
    ctx.out("  Add this inside kingsAuth({ ... }), skipping what is already there:");
    ctx.out("");
    for (const l of paste()) ctx.out("  " + l);
    printEnv(ctx, needKey ? { KINGSAUTH_WALLET_KEY: newSecret(), ...Object.fromEntries(rpc.map((n) => [n, ""])) } : Object.fromEntries(rpc.map((n) => [n, ""])));
    return 1;
  }

  if (change) {
    ctx.out(`  Changes to ${file}:`);
    ctx.out("");
    for (const l of change.added) ctx.out(`  +  ${l}`);
    ctx.out("");
    if (!apply) return 0;
    if (!(await approve(ctx, "Apply this change?", auto))) {
      ctx.out("  Nothing changed.");
      return 0;
    }
    write(ctx.cwd, file, change.text);
    ctx.out(`  ✓ Updated ${file}`);
  } else if (!startup) {
    ctx.out(`  Nothing to change in ${file}.`);
    return 0;
  }
  if (startup) reportStartup(ctx, startup, apply);
  if (apply && (needKey || rpc.length)) printEnv(ctx, values());
  return 0;
}

function reportStartup(ctx: Ctx, s: StartupChange, apply: boolean) {
  if (!apply) return;
  if (s.action === "manual") {
    ctx.out(`  ! Could not change ${s.file}. Add: ${s.paste}`);
    return;
  }
  write(ctx.cwd, s.file, s.text);
  ctx.out(`  ✓ ${s.action === "created" ? "Created" : "Updated"} ${s.file}`);
}

export function printEnv(ctx: Ctx, values: Record<string, string>) {
  ctx.out("");
  ctx.out("  Add to your environment:");
  ctx.out("");
  for (const [k, v] of Object.entries(values)) ctx.out(`  ${k}=${v}`);
}
