// What KingsAuth checks before it answers its first request: the wallet
// settings, the doctor's checks that need no files, and the database
// schema. A mistake stops start-up with a message that names the setting and
// the fix. Warnings print once.
import type { Row, StoreAdapter } from "./store.ts";
import { listMigrations, migrate, schemaState } from "./migrate.ts";
import { checkKingsChat, checkOrigins, type Check } from "./cli/doctor.ts";
import { CHAINS, checkWallets, envName } from "./cli/wallet-checks.ts";

type Log = (level: string, message: string, fields: Row) => void;

const MAINNET_KEYS = ["ethereum", "base", "arbitrum", "optimism", "polygon", "bnb"];
export const supportedChains = () => Object.keys(CHAINS);

/**
 * The wallet settings that can be judged without asking anyone. Throws at
 * once, from kingsAuth(), so a missing key or a wrong chain never waits for
 * the first request.
 */
export function validateWalletSettings(wallets: { walletKey?: string; chains?: Record<string, any> }, secret: string): void {
  const key = wallets.walletKey;
  if (!key) {
    throw new Error(
      "kingsauth: wallets are on but wallets.walletKey is missing. Add `walletKey: process.env.KINGSAUTH_WALLET_KEY` to the wallets block in auth.ts, " +
        "and put a random value in KINGSAUTH_WALLET_KEY (`npx kingsauth init` makes one).",
    );
  }
  if (String(key).length < 32) {
    throw new Error("kingsauth: wallets.walletKey must be at least 32 characters. Use a random value, such as the one `npx kingsauth init` makes.");
  }
  if (key === secret) {
    throw new Error("kingsauth: wallets.walletKey must be different from the app secret. Put a separate random value in KINGSAUTH_WALLET_KEY.");
  }
  const chains = wallets.chains;
  if (!chains || typeof chains !== "object" || !Object.keys(chains).length) {
    throw new Error(
      "kingsauth: wallets.chains is empty. Choose the networks your app uses, each with its RPC address, " +
        `for example { "base-sepolia": { rpcUrl: process.env.BASE_SEPOLIA_RPC_URL } }. Supported chains: ${supportedChains().join(", ")}.`,
    );
  }
  for (const [chain, cc] of Object.entries(chains)) {
    if (!CHAINS[chain]) {
      const main = MAINNET_KEYS.includes(chain) ? " That is a main network, and wallets run on test networks only until the audit." : "";
      throw new Error(`kingsauth: wallets.chains.${chain} is not a supported chain.${main} Supported chains: ${supportedChains().join(", ")}.`);
    }
    if (!cc || typeof cc.rpcUrl !== "string" || !cc.rpcUrl.trim()) {
      throw new Error(
        `kingsauth: wallets.chains.${chain}.rpcUrl is missing. Every chain needs the address of a node for ${CHAINS[chain].name}: ` +
          `set ${envName(chain, "RPC_URL")} and use it as rpcUrl. Where to get one: docs/wallet-networks.md#what-an-rpc-address-is.`,
      );
    }
  }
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
    throw new Error(`kingsauth: cannot start.\n${errors.map((c) => `  - ${describe(c)}`).join("\n")}`);
  }
  await checkSchema(input.database, input.log);
}

async function checkSchema(db: StoreAdapter, log: Log): Promise<void> {
  if (!db.sql) return; // the memory adapter has no schema
  const production = process.env.NODE_ENV === "production";
  const read = { query: async (text: string, params?: unknown[]) => ({ rows: await db.sql!.query(text, params) }) };
  const state = await schemaState(read).catch((err) => {
    throw new Error(`kingsauth: cannot start. The database did not answer the schema check: ${(err as Error).message}`);
  });
  if (state.changed.length) {
    throw new Error(`kingsauth: cannot start. Migration ${state.changed.join(", ")} was edited after it was applied. Restore the original file and add changes as a new numbered migration.`);
  }
  if (!state.behind && !state.pending.length) return;
  if (!state.behind) return; // tables are in place, made another way
  if (production) {
    throw new Error(
      `kingsauth: cannot start. The database schema is behind: ${state.pending.length} migration(s) not applied (${state.pending.map((m) => m.version).join(", ") || "columns missing"}). ` +
        "Run `npx kingsauth migrate` before the app starts, and put it in your deploy step. KingsAuth never changes a production database by itself.",
    );
  }
  if (!db.sql.connect) {
    throw new Error(
      `kingsauth: cannot start. The database schema is behind (${state.pending.length} migration(s) not applied). ` +
        "Run `npx kingsauth migrate`, or add the migrations with your ORM (`npx kingsauth generate`). Only the pg adapter migrates by itself in development.",
    );
  }
  const client = await db.sql.connect();
  try {
    const done = await migrate(client, listMigrations());
    if (done.length) console.info(`[kingsauth] development: applied ${done.length} database migration(s): ${done.map((m) => `${m.version}_${m.name}`).join(", ")}`);
  } finally {
    client.release();
  }
}
