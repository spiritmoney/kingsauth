// `kingsauth add <thing>`: turns on one more part of KingsAuth in an app that
// already uses it. Each thing is a small handler in `adders`; today there is
// one, `wallets`. A handler edits the developer's files with the code
// transform in codemod.ts, never with string edits, shows what it will add,
// asks, writes, and prints the values to put in the environment. It never
// reads or writes an env file. `runAdd` is the one flow they share.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  addEmail, addPasskeys, addTwoStep, addWallets, emailLines, envReader, mailEnvNames, mailExtras, mailProviders, passkeysLines, quoteStyle,
  twoStepLines, Unsafe, walletsLines, type MailExtra, type MailProvider,
} from "./codemod.ts";
import { authCandidates } from "./doctor.ts";
import { detectFramework } from "./init.ts";
import { planStartupFile, type StartupChange } from "./startup-file.ts";
import { chainKeyFailure, envName, REASON_MAINNET, CHAINS } from "./wallet-checks.ts";
import { newSecret, readPackageJson, UsageError, type Ctx } from "./util.ts";

export interface AddOptions {
  chains?: string;
  provider?: string;
  /** add email: more to turn on, comma separated (codes, links, verify). */
  with?: string;
  domain?: string;
  appName?: string;
  config?: string;
  dryRun?: boolean;
  json?: boolean;
}

type Adder = (ctx: Ctx, opts: AddOptions) => Promise<number>;

const adders: Record<string, Adder> = { wallets: addWalletsCommand, email: addEmailCommand, passkeys: addPasskeysCommand, "two-step": addTwoStepCommand };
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

/** What one `add` does, apart from the steps they all share. */
interface AddPlan {
  /** For --json: "add wallets". */
  command: string;
  /** The edited file text, or undefined when everything is there already. Throws Unsafe when the file cannot be edited. */
  apply: (text: string, file: string) => Promise<{ text: string; added: string[] } | undefined>;
  /** What to paste when the file cannot be changed safely: lines for the top of the file, then lines for inside kingsAuth({ ... }). */
  paste: (text: string) => { imports: string[]; inside: string[] };
  /** The values to put in the environment, given what happened. Only names that are not set up yet. */
  env: (state: { changed: boolean; unsafe: boolean; text: string }) => Record<string, string>;
}

async function runAdd(ctx: Ctx, opts: AddOptions, plan: AddPlan): Promise<number> {
  const file = opts.config ?? authCandidates.find((f) => existsSync(join(ctx.cwd, f)));
  if (!file || !existsSync(join(ctx.cwd, file))) throw new UsageError("No auth file found. Run `npx kingsauth init` first.");
  const text = readFileSync(join(ctx.cwd, file), "utf8");
  const framework = detectFramework(readPackageJson(ctx.cwd));

  let change: Awaited<ReturnType<AddPlan["apply"]>>;
  let unsafe: string | undefined;
  try {
    change = await plan.apply(text, file);
  } catch (err) {
    if (!(err instanceof Unsafe)) throw err;
    unsafe = err.message.split("\n")[0].replace(/\.$/, "");
  }
  const startup = await planStartupFile(ctx.cwd, framework, file);
  const values = () => plan.env({ changed: !!change, unsafe: !!unsafe, text });
  const apply = !opts.dryRun;
  const auto = !!ctx.yes || !!opts.json;

  if (opts.json) {
    const done = apply && !unsafe && !!change;
    if (done) write(ctx.cwd, file, change!.text);
    const startupDone = apply && !unsafe && startup && startup.action !== "manual";
    if (startupDone) write(ctx.cwd, startup!.file, (startup as { text: string }).text);
    ctx.out(JSON.stringify({
      command: plan.command,
      file,
      applied: done || !!startupDone,
      changed: !unsafe && !!change,
      reason: unsafe ?? null,
      diff: unsafe ? [] : change?.added ?? [],
      paste: unsafe ? ((p) => [...p.imports, ...(p.imports.length ? [""] : []), ...p.inside])(plan.paste(text)) : null,
      startupFile: startup ? { file: startup.file, action: startup.action, paste: startup.action === "manual" ? startup.paste : null } : null,
      env: opts.dryRun ? {} : values(),
    }, null, 2));
    return unsafe ? 1 : 0;
  }

  if (unsafe) {
    ctx.out(`  Could not change ${file} safely: ${unsafe}.`);
    const p = plan.paste(text);
    if (p.imports.length) {
      ctx.out("  Add this at the top, skipping what is already there:");
      ctx.out("");
      for (const l of p.imports) ctx.out("  " + l);
      ctx.out("");
    }
    ctx.out("  Add this inside kingsAuth({ ... }), skipping what is already there:");
    ctx.out("");
    for (const l of p.inside) ctx.out("  " + l);
    printEnv(ctx, values());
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
  if (apply) printEnv(ctx, values());
  return 0;
}

async function addWalletsCommand(ctx: Ctx, opts: AddOptions): Promise<number> {
  const chains = chainList(opts.chains);
  let result: Awaited<ReturnType<typeof addWallets>>;
  return runAdd(ctx, opts, {
    command: "add wallets",
    apply: async (text, file) => (result = await addWallets(text, file, chains)),
    paste: (text) => ({ imports: [], inside: walletsLines("", "  ", chains, envReader(text), quoteStyle(text)) }),
    env: ({ unsafe, changed, text }) => {
      const keyKnown = text.includes("KINGSAUTH_WALLET_KEY");
      const newChains = result && !unsafe ? result.chains : chains;
      const needKey = unsafe ? !keyKnown : changed && !!result && result.keyAdded && !keyKnown;
      return {
        ...(needKey ? { KINGSAUTH_WALLET_KEY: newSecret() } : {}),
        ...Object.fromEntries(newChains.map((c) => [envName(c, "RPC_URL"), ""])),
      };
    },
  });
}

/** The names a file does not mention yet, as empty values to fill in. */
const unset = (text: string, names: string[]) => Object.fromEntries(names.filter((n) => !text.includes(n)).map((n) => [n, ""]));

async function addEmailCommand(ctx: Ctx, opts: AddOptions): Promise<number> {
  const provider = opts.provider as MailProvider | undefined;
  if (!provider || !mailProviders.includes(provider)) {
    throw new UsageError(`--provider needs one of: ${mailProviders.join(", ")}. For example: npx kingsauth add email --provider resend.`);
  }
  const extras = [...new Set((opts.with ?? "").split(",").map((x) => x.trim()).filter(Boolean))] as MailExtra[];
  for (const x of extras) if (!mailExtras.includes(x)) throw new UsageError(`--with does not know "${x}". Use: ${mailExtras.join(", ")}.`);
  let added: string[] = [];
  return runAdd(ctx, opts, {
    command: "add email",
    apply: async (text, file) => {
      const r = await addEmail(text, file, provider, extras);
      added = r?.added ?? [];
      return r;
    },
    paste: (text) => {
      const env = envReader(text);
      const name = provider === "console" ? "consoleMailer" : provider;
      return { imports: [`import { ${name} } from "kingsauth/plugins";`], inside: emailLines("", "  ", provider, extras, env) };
    },
    // Only a provider that was just written needs its values.
    env: ({ text, unsafe }) => (unsafe || added.some((l) => /\bprovider:/.test(l)) ? unset(text, mailEnvNames(provider)) : {}),
  });
}

/** A host such as example.com or localhost: no scheme, port or path. */
function hostName(raw: string | undefined): string {
  const d = (raw ?? "").trim().toLowerCase();
  if (!d) throw new UsageError("--domain needs your site's host, for example: npx kingsauth add passkeys --domain example.com. Use localhost while you build.");
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(d)) {
    throw new UsageError(`--domain is "${raw}". Use only the host, such as example.com: no https://, no port, no path.`);
  }
  return d;
}

async function addPasskeysCommand(ctx: Ctx, opts: AddOptions): Promise<number> {
  const domain = hostName(opts.domain);
  return runAdd(ctx, opts, {
    command: "add passkeys",
    apply: (text, file) => addPasskeys(text, file, domain, opts.appName),
    paste: (text) => ({ imports: [], inside: passkeysLines("", "  ", domain, opts.appName, quoteStyle(text)) }),
    env: () => ({}),
  });
}

async function addTwoStepCommand(ctx: Ctx, opts: AddOptions): Promise<number> {
  return runAdd(ctx, opts, {
    command: "add two-step",
    apply: (text, file) => addTwoStep(text, file, opts.appName),
    paste: (text) => ({ imports: [], inside: twoStepLines("", opts.appName, quoteStyle(text)) }),
    env: () => ({}),
  });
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
  if (!Object.keys(values).length) return;
  ctx.out("");
  ctx.out("  Add to your environment:");
  ctx.out("");
  for (const [k, v] of Object.entries(values)) ctx.out(`  ${k}=${v}`);
}
