// kingsauth: framework-agnostic authentication and authorization.
//
// kingsAuth() returns a standard (Request) => Response handler. Mount it at
// /api/auth/* in any framework that speaks web Requests, or use an adapter.
import { randomBytes } from "node:crypto";
import { loadEngine, type EngineInstance } from "./engine.ts";
import { hashPassword, verifyPassword } from "./passwords.ts";

import type { Row, StoreAdapter } from "./store.ts";
import type { EmailMessage, Mailer } from "./plugins/mail.ts";

export type { Row, StoreAdapter } from "./store.ts";

export interface KingsAuthConfig {
  baseURL: string;
  secret: string;
  trustedOrigins: string[];
  database: StoreAdapter;
  emailAndPassword?: { enabled: boolean };
  /** Your mailer. KingsAuth never sends email itself. */
  email?: {
    mailer: Mailer;
    /** Shown in emails. Defaults to your baseURL's host. */
    appName?: string;
    /** Replace the wording or design of any email, by kind. */
    templates?: Partial<Record<string, (data: Record<string, string>, message: EmailMessage) =>
      Partial<Pick<EmailMessage, "subject" | "text" | "html">>>>;
  };
  emailVerification?: { sendOnSignUp?: boolean; required?: boolean };
  emailOTP?: { enabled: boolean; disableSignUp?: boolean };
  magicLink?: { enabled: boolean; disableSignUp?: boolean };
  session?: { idleSeconds?: number; absoluteSeconds?: number };
  basePath?: string;
  logger?: (level: string, message: string, fields: Row) => void;
}

export interface KingsAuth {
  handler(request: Request): Promise<Response>;
  /** The configuration, without the secret or the database. Read by `npx kingsauth doctor`. */
  options: { baseURL: string; trustedOrigins: string[]; basePath: string };
  /** Resolves the signed-in user from request headers, for server code. */
  getSession(headers: Headers): Promise<{ user: Row | null; session: Row | null }>;
}

export function kingsAuth(config: KingsAuthConfig): KingsAuth {
  if (!config.database) {
    throw new Error(
      "kingsauth: no database is connected. Add `database` to auth.ts, then run `npx kingsauth migrate`.",
    );
  }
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
    consume: async (m: string, w: string) => {
      const row = await db.consume(m, JSON.parse(w));
      return row ? JSON.stringify(row) : null;
    },
    increment: async (m: string, id: string, field: string, c: string) =>
      JSON.stringify(await db.increment(m, id, field, JSON.parse(c))),
    deleteExpired: (m: string, before: number) => db.deleteExpired(m, before),
    sendMail: async (json: string) => {
      const mail = config.email;
      if (!mail) throw new Error("no mailer configured");
      const msg = JSON.parse(json) as EmailMessage;
      const custom = mail.templates?.[msg.kind]?.(msg.data ?? {}, msg);
      await mail.mailer.send({ ...msg, ...custom });
    },
    passwordHash: (pw: string) => hashPassword(pw),
    passwordVerify: (hash: string, pw: string) => verifyPassword(hash, pw),
    now: () => Date.now(),
    randomBytes: (n: number) => new Uint8Array(randomBytes(n)),
    log: (level: string, message: string, fields: string) => log(level, message, JSON.parse(fields || "{}")),
  };

  let engine: Promise<EngineInstance> | undefined;
  const ready = () => (engine ??= loadEngine().then((mod) => {
    const made = mod.create(JSON.stringify({
      baseURL: config.baseURL,
      secret: config.secret,
      trustedOrigins: config.trustedOrigins,
      basePath: config.basePath,
      emailPassword: config.emailAndPassword?.enabled ?? false,
      sessionIdle: config.session?.idleSeconds,
      sessionAbsolute: config.session?.absoluteSeconds,
      appName: config.email?.appName,
      mailer: !!config.email?.mailer,
      emailVerification: config.emailVerification ?? {},
      emailOTP: config.emailOTP ?? {},
      magicLink: config.magicLink ?? {},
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
    return new Response(out.body, { status: out.status, headers: out.headers });
  }

  async function getSession(headers: Headers) {
    const url = new URL((config.basePath ?? "/api/auth") + "/session", config.baseURL);
    const res = await handler(new Request(url, { headers }));
    return res.json();
  }

  const options = Object.freeze({
    baseURL: config.baseURL,
    trustedOrigins: [...(config.trustedOrigins ?? [])],
    basePath: config.basePath ?? "/api/auth",
  });

  return { handler, getSession, options };
}

export { memoryAdapter } from "./memory.ts";
export { migrate, migrationStatus, listMigrations } from "./migrate.ts";
export { toNodeHandler } from "./node.ts";
