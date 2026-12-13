// What KingsAuth checks before it answers its first request: the wallet
// settings, the doctor's checks that need no files, and the database
// schema. A mistake stops start-up with a message that names the setting and
// the fix. Warnings print once.
import type { Row, StoreAdapter } from "./store.ts";
import { listMigrations, migrate, schemaState } from "./migrate.ts";
import { checkKingsChat, checkOrigins, type Check } from "./cli/doctor.ts";
import { CHAINS, checkWallets, settingFailures, type Failure } from "./cli/wallet-checks.ts";

type Log = (level: string, message: string, fields: Row) => void;

export const supportedChains = () => Object.keys(CHAINS);

/** Silences the ready and failure lines. The command line tools set it: they load your auth file to read its settings. */
export const quiet = () => { process.env.KINGSAUTH_QUIET = "1"; };
export const isQuiet = () => process.env.KINGSAUTH_QUIET === "1";

/** The text printed when KingsAuth cannot start: one reason and one fix for each thing that is wrong. */
export function formatFailures(items: Failure[]): string {
  return `\u2717 kingsauth can't start\n\n${items.map((i) => `  ${i.message}\n  ${i.fix}`).join("\n\n")}`;
}

export class StartupError extends Error {
  failures: Failure[];
  constructor(failures: Failure[]) {
    super(formatFailures(failures));
    this.name = "StartupError";
    this.failures = failures;
    // The message is the whole report; a stack trace under it would be noise.
    this.stack = this.message;
  }
}

/**
 * The wallet settings that can be judged without asking anyone. Throws at
 * once, from kingsAuth(), so a missing key or a wrong chain never waits for
 * the first request.
 */
export function validateWalletSettings(wallets: { walletKey?: string; chains?: Record<string, any> }, secret: string): void {
  const failures = settingFailures(wallets, secret);
  if (failures.length) throw new StartupError(failures);
}

const printed = new Set<string>();

function describe(c: Check): string {
  return `${c.name}: ${c.message}${c.fix ? ` Fix: ${c.fix}` : ""}`;
}

export interface StartupInput {
  options: { baseURL: string; trustedOrigins: string[] };
  kingschat?: unknown;
  walletsConfig?: any;
  walletKey?: string;
  secret: string;
  fetch?: typeof fetch;
  database: StoreAdapter;
  log: Log;
}

/**
 * Runs the checks. Rejects with every error found, so one start-up shows
 * all of them. In production a database that is behind is refused with the
 * command to run; in development it is migrated.
 */
export async function runStartup(input: StartupInput): Promise<void> {
  // Settings that need no network are judged first; kingsAuth() has already done this unless it was loaded by `next build`.
  if (input.walletsConfig) validateWalletSettings({ ...input.walletsConfig, walletKey: input.walletKey }, input.secret);
  const checks: Check[] = [];
  checks.push(...checkOrigins({ options: input.options, file: "auth.ts" }, {}));
  if (input.kingschat) checks.push(...checkKingsChat({ options: { ...input.options, kingschat: input.kingschat } } as any));
  if (input.walletsConfig) {
    checks.push(
      ...(await checkWallets({ ...input.walletsConfig, walletKey: input.walletKey },
        { KINGSAUTH_SECRET: input.secret, KINGSAUTH_WALLET_KEY: input.walletKey ?? "" }, { fetch: input.fetch })),
    );
  }
  const errors = checks.filter((c) => c.status === "fail");
  for (const c of checks.filter((c) => c.status === "warn")) {
    const text = describe(c);
    if (!printed.has(text)) { printed.add(text); input.log("warn", text, {}); }
  }
  if (errors.length) {
    throw new StartupError(errors.map((c) => ({ message: c.message, fix: c.fix ?? "Run `npx kingsauth doctor` for details." })));
  }
  await checkSchema(input.database);
}

async function checkSchema(db: StoreAdapter): Promise<void> {
  if (!db.sql) return; // the memory adapter has no schema
  const production = process.env.NODE_ENV === "production";
  const read = { query: async (text: string, params?: unknown[]) => ({ rows: await db.sql!.query(text, params) }) };
  const state = await schemaState(read).catch((err) => {
    throw new StartupError([{ message: `The database did not answer: ${(err as Error).message}`, fix: "Check DATABASE_URL and that Postgres is running." }]);
  });
  if (state.changed.length) {
    throw new StartupError([{ message: `Migration ${state.changed.join(", ")} was edited after it was applied.`, fix: "Restore the original file and add changes as a new numbered migration." }]);
  }
  if (!state.behind && !state.pending.length) return;
  if (!state.behind) return; // tables are in place, made another way
  const behind = `The database is behind: ${state.pending.length || "some"} migration(s) not applied.`;
  if (production) {
    throw new StartupError([{ message: behind, fix: "Run `npx kingsauth migrate` before the app starts. Put it in your deploy step." }]);
  }
  if (!db.sql.connect) {
    throw new StartupError([{ message: behind, fix: "Run `npx kingsauth migrate`, or add them with your ORM (`npx kingsauth generate`)." }]);
  }
  const client = await db.sql.connect();
  try {
    await migrate(client, listMigrations());
  } finally {
    client.release();
  }
}
