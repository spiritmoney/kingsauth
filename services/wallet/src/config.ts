// Reads the service's settings from environment variables and checks them all
// at once, so a missing secret is reported with every other problem and the
// service never starts half set up.
//
//   DATABASE_URL              Postgres (required)
//   ENTITLEMENT_SEED          32 bytes, hex: the private key that signs entitlements (required in production)
//   ENTITLEMENT_KID           its id, matching the public key pinned in wallet.wasm (default k1)
//   ADMIN_TOKEN               enables the admin routes (required in production, 24 characters or more)
//   DASHBOARD_TOKEN           lets the hosted dashboard speak for the developers it signs in (off without it)
//   MAIL_URL, MAIL_TOKEN, MAIL_FROM   an HTTPS mail API (required in production; development prints codes to the log)
//   PAYMENT_WEBHOOK_SECRET    shared secret for the stub payment providers (required in production)
//   RATE_NGN_PER_USD, RATE_ESPEES_PER_USD   what US$1 is in those currencies
//   REGION, PORT, VERSION     for the status page, the listener and the release
//   LOG_LEVEL                 debug, info (default), warn or error
//   SHUTDOWN_GRACE_MS         how long to keep answering after SIGTERM while load balancers stop sending (default 5000)
//   SHUTDOWN_TIMEOUT_MS       the longest to wait for requests in flight before exiting (default 15000)

export interface Config {
  production: boolean;
  databaseUrl: string;
  entitlementSeed?: string;
  entitlementKid: string;
  adminToken?: string;
  dashboardToken?: string;
  mail?: { url: string; token: string; from: string };
  paymentSecret: string;
  rates: { ngn: number; espees: number };
  region?: string;
  version: string;
  port: number;
  logLevel: "debug" | "info" | "warn" | "error";
  shutdownGraceMs: number;
  shutdownTimeoutMs: number;
}

export class ConfigError extends Error {
  problems: string[];
  constructor(problems: string[]) {
    super(`The wallet service cannot start:\n- ${problems.join("\n- ")}`);
    this.problems = problems;
  }
}

type Env = Record<string, string | undefined>;

export function loadConfig(env: Env): Config {
  const problems: string[] = [];
  const production = env.NODE_ENV === "production";
  const get = (name: string) => (env[name] ?? "").trim() || undefined;
  const require = (name: string, why: string) => { const v = get(name); if (!v) problems.push(`${name} is not set. ${why}`); return v; };
  const number = (name: string, fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER) => {
    const raw = get(name);
    if (raw === undefined) return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < min || n > max) { problems.push(`${name} must be a number from ${min} to ${max}, not "${raw}".`); return fallback; }
    return n;
  };

  const databaseUrl = require("DATABASE_URL", "Give the address of a Postgres database, such as postgres://user:password@host:5432/dbname.") ?? "";
  if (databaseUrl && !/^postgres(ql)?:\/\//.test(databaseUrl)) problems.push("DATABASE_URL must start with postgres:// or postgresql://.");

  let entitlementSeed = get("ENTITLEMENT_SEED");
  if (!entitlementSeed && production) require("ENTITLEMENT_SEED", "It signs entitlements; run `node scripts/entitlement-key.ts k1` to make one. The development key is never used in production.");
  if (entitlementSeed && !/^[0-9a-f]{64}$/i.test(entitlementSeed)) { problems.push("ENTITLEMENT_SEED must be 64 hex characters (32 bytes)."); entitlementSeed = undefined; }

  const adminToken = get("ADMIN_TOKEN");
  if (production && !adminToken) problems.push("ADMIN_TOKEN is not set. It guards the kill switches and the billing job; use a random value of 24 characters or more.");
  for (const name of ["ADMIN_TOKEN", "DASHBOARD_TOKEN"]) {
    const v = get(name);
    if (v && v.length < 24 && production) problems.push(`${name} is too short. Use a random value of 24 characters or more.`);
  }

  const mailUrl = get("MAIL_URL"), mailToken = get("MAIL_TOKEN"), mailFrom = get("MAIL_FROM");
  let mail: Config["mail"];
  if (production || mailUrl || mailToken || mailFrom) {
    if (!mailUrl) problems.push("MAIL_URL is not set. Sign-in codes are sent through an HTTPS mail API.");
    if (!mailToken) problems.push("MAIL_TOKEN is not set.");
    if (!mailFrom) problems.push("MAIL_FROM is not set.");
    if (mailUrl && !/^https:\/\//.test(mailUrl) && !(!production && /^http:\/\/(localhost|127\.0\.0\.1)/.test(mailUrl))) problems.push("MAIL_URL must be an https address.");
    if (mailUrl && mailToken && mailFrom) mail = { url: mailUrl, token: mailToken, from: mailFrom };
  }

  let paymentSecret = get("PAYMENT_WEBHOOK_SECRET");
  if (production && !paymentSecret) problems.push("PAYMENT_WEBHOOK_SECRET is not set. It is the secret payment providers sign webhooks with.");
  else if (production && paymentSecret && paymentSecret.length < 16) problems.push("PAYMENT_WEBHOOK_SECRET is too short. Use 16 characters or more.");
  paymentSecret ??= "development";

  const level = get("LOG_LEVEL") ?? "info";
  if (!["debug", "info", "warn", "error"].includes(level)) problems.push(`LOG_LEVEL must be debug, info, warn or error, not "${level}".`);

  const config: Config = {
    production,
    databaseUrl,
    entitlementSeed,
    entitlementKid: get("ENTITLEMENT_KID") ?? "k1",
    adminToken,
    dashboardToken: get("DASHBOARD_TOKEN"),
    mail,
    paymentSecret,
    rates: { ngn: number("RATE_NGN_PER_USD", 1500, 0.0001), espees: number("RATE_ESPEES_PER_USD", 1, 0.0001) },
    region: get("REGION"),
    version: get("VERSION") ?? "dev",
    port: number("PORT", 8080, 0, 65535),
    logLevel: level as Config["logLevel"],
    shutdownGraceMs: number("SHUTDOWN_GRACE_MS", 5000, 0, 120_000),
    shutdownTimeoutMs: number("SHUTDOWN_TIMEOUT_MS", 15_000, 0, 300_000),
  };
  if (problems.length) throw new ConfigError(problems);
  return config;
}
