// kingsauth: framework-agnostic authentication and authorization.
//
// kingsAuth() returns a standard (Request) => Response handler. Mount it at
// /api/auth/* in any framework that speaks web Requests, or use an adapter.
import { randomBytes } from "node:crypto";
import { coreFiles, loadEngine, type EngineFiles, type EngineInstance } from "./engine.ts";
import { httpRequest, verifySignature } from "./hosts.ts";
import { corePackage, enterprisePackage } from "./names.ts";
import { hashPassword, verifyPassword } from "./passwords.ts";

export type Row = Record<string, unknown>;

/** The storage contract every database adapter implements. */
export interface StoreAdapter {
  name: string;
  create(model: string, data: Row): Promise<Row>;
  findOne(model: string, where: Row): Promise<Row | null>;
  update(model: string, where: Row, data: Row): Promise<Row | null>;
  delete(model: string, where: Row): Promise<void>;
}

/** Sign-in with KingsChat. Register `<baseURL>/api/auth/callback/kingschat` as the redirect URL in the KingsChat developer portal. */
export interface KingsChatConfig {
  /** From the KingsChat developer portal. */
  clientId: string;
  /** Optional. With it, KingsAuth also reads the user's name, email and picture. */
  apiKey?: string;
  /** Only for tests and if KingsChat changes its addresses. */
  accountsURL?: string;
  /** Defaults to /login. KingsChat's docs also show /log-in. */
  loginPath?: string;
  connectURL?: string;
}

export interface KingsAuthConfig {
  baseURL: string;
  secret: string;
  trustedOrigins: string[];
  database: StoreAdapter;
  emailAndPassword?: { enabled: boolean };
  kingschat?: KingsChatConfig;
  /** Loads the optional enterprise add-on instead of the core engine. The add-on package must be installed. */
  enterprise?: { enabled: boolean };
  session?: { idleSeconds?: number; absoluteSeconds?: number };
  basePath?: string;
  logger?: (level: string, message: string, fields: Row) => void;
}

export interface KingsAuth {
  handler(request: Request): Promise<Response>;
  /** Resolves the signed-in user from request headers, for server code. */
  getSession(headers: Headers): Promise<{ user: Row | null; session: Row | null }>;
  kingschat: {
    /**
     * A working KingsChat access token for a user, for your own server code.
     * Refreshes it first if it is about to expire. Never send it to the browser.
     */
    getAccessToken(userId: string): Promise<string>;
  };
}

function assertEnterpriseInstalled(): void {
  try {
    import.meta.resolve(enterprisePackage);
  } catch {
    throw new Error(
      `kingsauth: enterprise is turned on in auth.ts, but ${enterprisePackage} is not installed. Run \`npm install ${enterprisePackage}\`, or remove \`enterprise\` from auth.ts.`,
    );
  }
}

export function kingsAuth(config: KingsAuthConfig): KingsAuth {
  if (!config.database) {
    throw new Error(
      "kingsauth: no database is connected. Add `database` to auth.ts, then run `npx kingsauth migrate`.",
    );
  }
  if (config.kingschat && !config.kingschat.clientId) {
    throw new Error("kingsauth: kingschat.clientId is not set. Copy the client ID from the KingsChat developer portal into auth.ts.");
  }
  // Fail at start-up, not on the first request, if the add-on is missing.
  if (config.enterprise?.enabled) assertEnterpriseInstalled();
  const db = config.database;
  const log = config.logger ?? ((level, message, fields) => {
    if (level === "error" || level === "warn") console[level](`[kingsauth] ${message}`, fields);
  });

  const host = {
    create: async (m: string, d: string) => JSON.stringify(await db.create(m, JSON.parse(d))),
    findOne: async (m: string, w: string) => {
      const row = await db.findOne(m, JSON.parse(w));
      return row ? JSON.stringify(row) : null;
    },
    update: async (m: string, w: string, d: string) => {
      const row = await db.update(m, JSON.parse(w), JSON.parse(d));
      return row ? JSON.stringify(row) : null;
    },
    delete: async (m: string, w: string) => { await db.delete(m, JSON.parse(w)); },
    passwordHash: (pw: string) => hashPassword(pw),
    passwordVerify: (hash: string, pw: string) => verifyPassword(hash, pw),
    httpRequest,
    verifySignature,
    now: () => Date.now(),
    randomBytes: (n: number) => new Uint8Array(randomBytes(n)),
    log: (level: string, message: string, fields: string) => log(level, message, JSON.parse(fields || "{}")),
  };

  let engine: Promise<EngineInstance> | undefined;
  async function engineFiles(): Promise<EngineFiles> {
    if (!config.enterprise?.enabled) return coreFiles(corePackage);
    const addon = await import(enterprisePackage);
    return addon.engineFiles() as EngineFiles;
  }
  const ready = () => (engine ??= engineFiles().then(loadEngine).then((mod) => {
    const made = mod.create(JSON.stringify({
      baseURL: config.baseURL,
      secret: config.secret,
      trustedOrigins: config.trustedOrigins,
      basePath: config.basePath,
      emailPassword: config.emailAndPassword?.enabled ?? false,
      kingschat: config.kingschat,
      sessionIdle: config.session?.idleSeconds,
      sessionAbsolute: config.session?.absoluteSeconds,
    }), host);
    if ("error" in made) throw new Error(made.error);
    return made;
  }));

  async function handler(request: Request): Promise<Response> {
    const e = await ready();
    const headers: Record<string, string> = {};
    request.headers.forEach((v, k) => { headers[k] = v; });
    const body = request.method === "GET" || request.method === "HEAD" ? "" : await request.text();
    const out = JSON.parse(await e.handle(JSON.stringify({ method: request.method, url: request.url, headers, body })));
    const responseHeaders = new Headers(out.headers);
    for (const cookie of out.cookies ?? []) responseHeaders.append("set-cookie", cookie);
    return new Response(out.body || null, { status: out.status, headers: responseHeaders });
  }

  async function getSession(headers: Headers) {
    const url = new URL((config.basePath ?? "/api/auth") + "/session", config.baseURL);
    const res = await handler(new Request(url, { headers }));
    return res.json();
  }

  const kingschat = {
    async getAccessToken(userId: string) {
      if (!config.kingschat) throw new Error("kingsauth: KingsChat is not configured. Add `kingschat` to auth.ts.");
      return (await ready()).kingschatAccessToken(userId);
    },
  };

  return { handler, getSession, kingschat };
}

export { memoryAdapter } from "./memory.ts";
export { toNodeHandler } from "./node.ts";
