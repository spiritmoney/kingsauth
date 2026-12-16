// The dashboard's own KingsAuth: email and password, passkeys, KingsChat (when
// a client ID is given), and one organization per project as its team.
//
// This is the Next.js integration. app/api/auth/[...all]/route.ts hands every
// request under /api/auth to `auth.handler`, a web Request in and a Response
// out, on the Node.js runtime. It is made on first use, never while the app is
// being built, so `next build` needs no database.
import { kingsAuth, migrate, type KingsAuth } from "kingsauth";
import { pgAdapter } from "kingsauth/adapters";
import { resend } from "kingsauth/plugins";
import pg from "pg";
import { baseURL } from "./env.ts";
import { linksSQL, pgLinks, type Links } from "./links.ts";
import { teamRoles } from "./roles.ts";

export interface Runtime {
  auth: KingsAuth;
  links: Links;
}

const need = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set.`);
  return v;
};

async function start(): Promise<Runtime> {
  const env = process.env;
  // One small pool per server instance: serverless functions come and go.
  const pool = new pg.Pool({ connectionString: need("DATABASE_URL"), max: 3 });
  const c = await pool.connect();
  try {
    await migrate(c);
    await c.query(linksSQL);
  } finally {
    c.release();
  }
  const auth = kingsAuth({
    baseURL: baseURL(),
    secret: need("KINGSAUTH_SECRET"),
    trustedOrigins: [new URL(baseURL()).origin],
    database: pgAdapter(pool),
    passkeys: { domain: new URL(baseURL()).hostname, appName: "KingsAuth dashboard" },
    organizations: { enabled: true, invitationPage: "/dashboard/accept-invitation" },
    permissions: { roles: teamRoles, creatorRole: "owner" },
    // Without a Resend key emails print in the terminal (development only).
    email: {
      verifyOnSignUp: true,
      appName: "KingsAuth dashboard",
      ...(env.RESEND_API_KEY ? { provider: resend({ apiKey: env.RESEND_API_KEY }), from: need("MAIL_FROM") } : {}),
    },
    ...(env.KINGSCHAT_CLIENT_ID ? { kingschat: { clientId: env.KINGSCHAT_CLIENT_ID, apiKey: env.KINGSCHAT_API_KEY } } : {}),
    // A serverless function has no hour-long timer to run the cleanup on.
    maintenance: false,
  });
  return { auth, links: pgLinks(pool) };
}

const g = globalThis as unknown as { __kingsauthDashboard?: Promise<Runtime> };

/** KingsAuth and the project links, started once per server instance. */
export function getRuntime(): Promise<Runtime> {
  g.__kingsauthDashboard ??= start().catch((e) => {
    g.__kingsauthDashboard = undefined; // try again on the next request
    throw e;
  });
  return g.__kingsauthDashboard;
}

export async function getAuth(): Promise<KingsAuth> {
  return (await getRuntime()).auth;
}
