// What the dashboard reads from its environment, in one place.
//
//   Demo (no database, no wallet service):  KINGSAUTH_DEMO=1, and in production also KINGSAUTH_DEMO_ALLOW=1
//   Real:  DATABASE_URL, KINGSAUTH_SECRET, KINGSAUTH_URL, WALLET_SERVICE_URL, DASHBOARD_TOKEN,
//          optional KINGSCHAT_CLIENT_ID and KINGSCHAT_API_KEY, RESEND_API_KEY and MAIL_FROM
const env = process.env;

/** Demo mode is on only when asked for. In production it also needs KINGSAUTH_DEMO_ALLOW, so it cannot ship by accident. */
export function demoProblem(e: Record<string, string | undefined> = env): string | null {
  if (e.KINGSAUTH_DEMO !== "1") return null;
  if (e.NODE_ENV === "production" && !e.KINGSAUTH_DEMO_ALLOW) {
    return "KINGSAUTH_DEMO=1 is set in production without KINGSAUTH_DEMO_ALLOW=1. Demo mode shows made-up data and signs anyone in, so it needs both. Remove KINGSAUTH_DEMO, or set KINGSAUTH_DEMO_ALLOW=1 on purpose.";
  }
  return null;
}

export function demoOn(): boolean {
  const problem = demoProblem();
  if (problem) throw new Error(problem);
  return env.KINGSAUTH_DEMO === "1";
}

const REQUIRED = ["DATABASE_URL", "KINGSAUTH_SECRET", "WALLET_SERVICE_URL", "DASHBOARD_TOKEN"] as const;

/** The names of the settings the real dashboard still needs. Empty when it can run. */
export function missingSettings(): string[] {
  return REQUIRED.filter((n) => !env[n]);
}

/** This dashboard's own address: the only origin allowed to post to it. */
export function baseURL(): string {
  return env.KINGSAUTH_URL ?? (env.VERCEL_URL ? `https://${env.VERCEL_URL}` : "http://localhost:3110");
}

export const kingsChatOn = () => !!env.KINGSCHAT_CLIENT_ID;

export interface PublicConfig {
  demo: boolean;
  kingschat: boolean;
  passkeys: boolean;
  paymentsLive: false;
  invitationPage: string;
  /** Real mode only: settings that are not set yet. */
  missing: string[];
}

export function publicConfig(): PublicConfig {
  const demo = demoOn();
  return { demo, kingschat: !demo && kingsChatOn(), passkeys: !demo, paymentsLive: false, invitationPage: "/dashboard/accept-invitation", missing: demo ? [] : missingSettings() };
}
