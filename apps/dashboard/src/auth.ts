// The dashboard's own KingsAuth: email and password, passkeys, KingsChat
// (when a client ID is given), and teams as organizations.
import { kingsAuth, type KingsAuth, type StoreAdapter } from "kingsauth";
import { consoleMailer, type Mailer } from "kingsauth/plugins";
import { teamRoles } from "./dashboard.ts";

export interface AuthOptions {
  baseURL: string;
  secret: string;
  database: StoreAdapter;
  mailer?: Mailer;
  kingschat?: { clientId: string; apiKey?: string; accountsURL?: string; connectURL?: string; loginPath?: string };
  /** Turn off the hourly cleanup, for tests. */
  maintenance?: false;
  fetch?: typeof fetch;
}

export function makeAuth(o: AuthOptions): KingsAuth {
  return kingsAuth({
    baseURL: o.baseURL,
    secret: o.secret,
    trustedOrigins: [new URL(o.baseURL).origin],
    database: o.database,
    emailAndPassword: { enabled: true },
    emailVerification: { sendOnSignUp: true },
    passkey: { enabled: true, rpName: "KingsAuth dashboard" },
    organizations: { enabled: true, invitationPage: "/accept-invitation" },
    permissions: { roles: teamRoles, creatorRole: "owner" },
    email: { mailer: o.mailer ?? consoleMailer(), appName: "KingsAuth dashboard" },
    ...(o.kingschat ? { kingschat: o.kingschat } : {}),
    ...(o.maintenance === false ? { maintenance: false as const } : {}),
    ...(o.fetch ? { fetch: o.fetch } : {}),
  });
}
