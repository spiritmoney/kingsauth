// Checks a project's settings before the app runs. Pure functions over an
// environment map, so tests and the command line use the same code.

export type Level = "ok" | "warn" | "fail";
export interface Check { level: Level; name: string; message: string }

export const env = {
  secret: "KINGSAUTH_SECRET",
  baseURL: "KINGSAUTH_BASE_URL",
  database: "DATABASE_URL",
  kcClientId: "KINGSCHAT_CLIENT_ID",
  kcApiKey: "KINGSCHAT_API_KEY",
} as const;

export const callbackPath = "/api/auth/callback/kingschat";

export function isLocalhost(host: string): boolean {
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".localhost");
}

/** The address to register as the redirect URL in the KingsChat developer portal. */
export function kingsChatCallbackURL(baseURL: string): string {
  return new URL(callbackPath, baseURL).toString();
}

export function doctor(vars: Record<string, string | undefined>, opts: { kingschat?: boolean } = {}): Check[] {
  const out: Check[] = [];
  const add = (level: Level, name: string, message: string) => out.push({ level, name, message });
  const production = vars.NODE_ENV === "production";

  const secret = vars[env.secret] ?? "";
  if (!secret) add("fail", "secret", `${env.secret} is not set. Run \`npx kingsauth secret\` and put the result in ${env.secret}.`);
  else if (secret.length < 32) add("fail", "secret", `${env.secret} is shorter than 32 characters. Run \`npx kingsauth secret\` to make a new one.`);
  else add("ok", "secret", `${env.secret} is set.`);

  let base: URL | undefined;
  try { base = new URL(vars[env.baseURL] ?? ""); } catch { /* reported below */ }
  if (!base) add("fail", "base URL", `${env.baseURL} is not a full web address. Use something like https://app.example.com.`);
  else if (base.protocol !== "https:" && !isLocalhost(base.hostname)) {
    add(production ? "fail" : "warn", "base URL", `${env.baseURL} is ${base.protocol}//${base.host}. Sessions need https outside local development.`);
  } else add("ok", "base URL", `${env.baseURL} is ${base.origin}.`);

  if (!vars[env.database]) {
    add(production ? "fail" : "warn", "database", `${env.database} is not set. KingsAuth will not start in production without Postgres.`);
  } else add("ok", "database", `${env.database} is set.`);

  const kcInUse = opts.kingschat || !!vars[env.kcClientId] || !!vars[env.kcApiKey];
  if (!kcInUse) {
    add("ok", "KingsChat", "Not configured. Skipped.");
    return out;
  }
  if (!vars[env.kcClientId]) {
    add("fail", "KingsChat client ID", `${env.kcClientId} is not set. Copy the client ID from the KingsChat developer portal.`);
  } else add("ok", "KingsChat client ID", `${env.kcClientId} is set.`);

  add("ok", "KingsChat profile", vars[env.kcApiKey]
    ? `${env.kcApiKey} is set, so names, emails and pictures are read.`
    : `${env.kcApiKey} is not set. Sign-in works; names, emails and pictures are not read.`);

  // A key whose name makes a bundler publish it to the browser.
  const leaked = Object.keys(vars).filter((k) => /^(NEXT_PUBLIC|NUXT_PUBLIC|VITE|PUBLIC|REACT_APP|EXPO_PUBLIC|GATSBY)_/.test(k) && /KINGSCHAT.*(API|KEY|SECRET)|KINGSAUTH.*SECRET/i.test(k));
  if (leaked.length) add("fail", "KingsChat key exposure", `${leaked.join(", ")} would be sent to the browser. Rename it without the public prefix.`);

  if (base) {
    const cb = kingsChatCallbackURL(base.toString());
    const u = new URL(cb);
    if (u.protocol === "https:" || (u.protocol === "http:" && isLocalhost(u.hostname))) {
      add("ok", "KingsChat callback URL", `Register exactly ${cb} as the redirect URL in the KingsChat developer portal.`);
    } else {
      add("fail", "KingsChat callback URL", `${cb} is not https or localhost. KingsChat's sign-in cookie needs a secure address. Use an https base URL.`);
    }
  } else {
    add("fail", "KingsChat callback URL", `Cannot work out the callback URL until ${env.baseURL} is fixed.`);
  }
  return out;
}

export function failed(checks: Check[]): boolean {
  return checks.some((c) => c.level === "fail");
}
