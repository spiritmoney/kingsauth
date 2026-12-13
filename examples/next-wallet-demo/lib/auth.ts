// KingsAuth for the demo: email and password, and wallets on the networks that have an RPC address.
//
// app/api/auth/[...all]/route.ts hands every request under /api/auth to `auth.handler`
// (a web Request in, a Response out). It is made on first use, never while the app is
// being built, so `next build` needs no database.
import { kingsAuth, memoryAdapter, type KingsAuth } from "kingsauth";
import { pgAdapter } from "kingsauth/adapters";
import pg from "pg";
import { enabledChains, envName } from "./chains.ts";

const need = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set. See examples/next-wallet-demo/README.md.`);
  return v;
};

export function baseURL(): string {
  const e = process.env;
  if (e.KINGSAUTH_URL) return e.KINGSAUTH_URL.replace(/\/$/, "");
  if (e.VERCEL_PROJECT_PRODUCTION_URL) return `https://${e.VERCEL_PROJECT_PRODUCTION_URL}`;
  if (e.VERCEL_URL) return `https://${e.VERCEL_URL}`;
  return "http://localhost:3300";
}

async function start(): Promise<KingsAuth> {
  const env = process.env;
  const chains = enabledChains();
  if (!chains.length) throw new Error("No network is turned on. Set at least one RPC address, such as BASE_SEPOLIA_RPC_URL.");

  // Postgres keeps people and wallets between visits. A memory store is for trying the demo on
  // one machine: serverless functions each have their own memory, so it does not work on Vercel.
  let database;
  if (env.KINGSAUTH_DEMO_MEMORY === "1") {
    database = memoryAdapter();
  } else {
    // In development KingsAuth makes its own tables. In production it never changes the
    // database by itself: `npm run build` runs scripts/migrate.mjs, which is the deploy step.
    database = pgAdapter(new pg.Pool({ connectionString: need("DATABASE_URL"), max: 3 }));
  }

  const origin = new URL(baseURL()).origin;
  return kingsAuth({
    baseURL: baseURL(),
    secret: need("KINGSAUTH_SECRET"),
    trustedOrigins: [origin, ...(env.VERCEL_URL ? [`https://${env.VERCEL_URL}`] : [])],
    database,
    emailAndPassword: { enabled: true },
    password: { breachCheck: env.KINGSAUTH_DEMO_NO_BREACH_CHECK !== "1" },
    wallets: {
      walletKey: need("KINGSAUTH_WALLET_KEY"),
      chains: Object.fromEntries(chains.map((c) => {
        const bundlerUrl = (env[envName(c.key, "BUNDLER_URL")] ?? "").trim();
        return [c.key, { rpcUrl: need(envName(c.key, "RPC_URL")), ...(bundlerUrl ? { account: "safe" as const, bundlerUrl } : {}) }];
      })),
    },
    maintenance: false,
  });
}

const g = globalThis as unknown as { __walletDemoAuth?: Promise<KingsAuth> };

/** KingsAuth, started once per server instance. */
export function getAuth(): Promise<KingsAuth> {
  g.__walletDemoAuth ??= start().catch((e) => {
    g.__walletDemoAuth = undefined; // try again on the next request
    throw e;
  });
  return g.__walletDemoAuth;
}
