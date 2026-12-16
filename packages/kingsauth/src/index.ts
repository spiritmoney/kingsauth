// kingsauth: framework-agnostic authentication and authorization.
//
// kingsAuth() returns a standard (Request) => Response handler. Mount it at
// /api/auth/* in any framework that speaks web Requests, or use an adapter.
import { randomBytes } from "node:crypto";
import { loadEngine, loadWallet, walletWasmFile, type EngineInstance, type WalletInstance } from "./engine.ts";
import { hashPassword, verifyPassword } from "./passwords.ts";
import { publicKeyES256, signES256, verifySignature } from "./signatures.ts";

import type { Row, StoreAdapter } from "./store.ts";
import { formatFailures, isQuiet, runStartup, StartupError, validateWalletSettings } from "./startup.ts";
import type { EmailMessage, Mailer } from "./plugins/mail.ts";
import { resolveConfig } from "./config.ts";
import { renderHtml } from "./templates.ts";
import { AuthRequired, signedOutResponse, type User } from "./server.ts";

export { AuthRequired, isAuthRequired, type User } from "./server.ts";
export { StartupError } from "./startup.ts";

export type { Row, StoreAdapter } from "./store.ts";

export interface KingsAuthConfig {
  baseURL: string;
  secret: string;
  trustedOrigins: string[];
  database: StoreAdapter;
  /** @deprecated Use `email.password`. Password sign-in is on unless turned off. */
  emailAndPassword?: { enabled: boolean };
  /**
   * Everything about email, in one place. KingsAuth never sends email
   * itself: `provider` is your own account with a sending service.
   * Run `npx kingsauth add email --provider resend` to write it.
   */
  email?: {
    /** Who sends: `resend({ apiKey })`, `smtp({ url })` or `consoleMailer()` (development only). Required in production whenever anything sends email. */
    provider?: Mailer;
    /** The sender, such as "Your App <hello@your-domain.com>". Required in production whenever anything sends email. */
    from?: string;
    /** Send a link to confirm the address after sign-up. `"required"` also blocks password sign-in until it is confirmed. */
    verifyOnSignUp?: boolean | "required";
    /** Sign in with email and password. On by default. */
    password?: boolean;
    /** Sign in with a code sent by email. 5 minutes and 3 tries unless you say otherwise. `signUp: false` stops codes from making new accounts. */
    codes?: boolean | { expiresInSeconds?: number; attempts?: number; signUp?: boolean };
    /** Sign in with a link sent by email. 15 minutes unless you say otherwise. */
    links?: boolean | { expiresInSeconds?: number; signUp?: boolean };
    /** The address of a logo (https) shown at the top of built-in emails. */
    logoURL?: string;
    /** @deprecated Use `provider`, and put the sender in `from`. */
    mailer?: Mailer;
    /** Hosts that stop work when the answer is sent (such as serverless platforms) pass their waitUntil here, so a send can finish after the answer. */
    waitUntil?: (promise: Promise<unknown>) => void;
    /** Shown in emails. Defaults to your baseURL's host. */
    appName?: string;
    /**
     * Replace the wording or design of any email, by kind: verify-email,
     * verify-email-otp, sign-in-otp, email-change-otp, magic-link,
     * password-reset, existing-account, email-changed, security-notice
     * (two-step on or off, a new passkey: see data.event), org-invitation.
     */
    templates?: Partial<Record<string, (data: Record<string, string>, message: EmailMessage) =>
      Partial<Pick<EmailMessage, "subject" | "text" | "html">>>>;
  };
  /** @deprecated Use `email.verifyOnSignUp`. */
  emailVerification?: { sendOnSignUp?: boolean; required?: boolean };
  /** @deprecated Use `email.codes`. */
  emailOTP?: { enabled: boolean; disableSignUp?: boolean };
  /** @deprecated Use `email.links`. */
  magicLink?: { enabled: boolean; disableSignUp?: boolean };
  /** At least 8 characters always; minLength can raise it. Breach check is on unless turned off. */
  password?: { minLength?: number; breachCheck?: boolean };
  /** Limits per IP address and per account, kept in your database. On unless turned off. */
  rateLimit?: { enabled?: boolean; rules?: Record<string, { window: number; max: number; accountWindow?: number; accountMax?: number }> };
  /**
   * Where the caller's IP address comes from. With toNodeHandler it is the
   * socket address. Behind a proxy or on a hosting platform, name the
   * header your proxy sets, such as ["x-forwarded-for"] or ["cf-connecting-ip"].
   */
  ipAddress?: { headers?: string[] };
  /**
   * Sign-in with OAuth 2.0 providers. Authorization code with PKCE and
   * state, checked against a cookie in the person's browser. The provider's
   * redirect URL is {baseURL}{basePath}/callback/{id}.
   */
  oauthProviders?: OAuthProviderConfig[];
  /**
   * Sign in with KingsChat. clientId comes from the KingsChat developer
   * portal. apiKey is optional (server only) and unlocks the person's name,
   * picture and verified email. Register {baseURL}{basePath}/callback/kingschat
   * in the portal. See docs/kingschat.md.
   */
  kingschat?: { clientId: string; apiKey?: string; accountsURL?: string; loginPath?: string; connectURL?: string };
  /**
   * Sign-in through a company's SAML 2.0 identity provider. Only assertions
   * signed by a certificate listed here are accepted.
   */
  saml?: { providers: SAMLProviderConfig[] };
  /**
   * SCIM 2.0 provisioning: a company's identity provider keeps an
   * organization's people (users) and units (groups) in step with its
   * directory. Needs organizations. Tokens are made per organization.
   */
  oidcProvider?: OIDCProviderConfig;
  /**
   * Sends the audit log to your own HTTP endpoint: signed, batched and
   * retried. Needs the enterprise engine, which loads by itself.
   */
  /**
   * Watches for credential stuffing, impossible travel and session hijack,
   * and answers each with "step_up" or "block" (or "off"). Needs the
   * enterprise engine, which loads by itself.
   */
  sentinel?: SentinelConfig;
  /**
   * Rights over user data (GDPR, NDPR): a JSON export, deletion after a grace
   * period, and consent records. See docs/config.md#privacy.
   */
  privacy?: { enabled: boolean; deleteGraceDays?: number; consentPurposes?: string[] };
  logDrains?: { enabled: boolean; url: string; secret: string; batchSize?: number; maxDelaySeconds?: number; keepDays?: number };
  scim?: { enabled: boolean; defaultRole?: string; allowedDomains?: string[] };
  /**
   * Passkeys (WebAuthn): sign-in with a fingerprint, face or device PIN.
   * `domain` is your site's host (or a parent domain of it, so passkeys work
   * across subdomains). It must match baseURL's host in production, and
   * changing it later strands existing passkeys. Run
   * `npx kingsauth add passkeys --domain <host>` to write it.
   */
  passkeys?: { domain: string; appName?: string; userVerification?: "required" | "preferred"; enabled?: boolean };
  /** @deprecated Use `passkeys: { domain, appName }`. */
  passkey?: { enabled: boolean; rpId?: string; rpName?: string; userVerification?: "required" | "preferred" };
  /**
   * Two-step verification: an authenticator app code, a backup code or a
   * passkey after the first step. appName is the name the authenticator app
   * shows. page is where redirect sign-ins (magic links, OAuth) send people
   * for the second step. Run `npx kingsauth add two-step` to write it.
   */
  twoStep?: { appName?: string; page?: string; enabled?: boolean };
  /** @deprecated Use `twoStep: { appName }`. */
  twoFactor?: { enabled: boolean; issuer?: string; page?: string };
  /** How long a sign-in or POST /step-up counts as fresh for sensitive actions. Default 600. */
  stepUpSeconds?: number;
  /**
   * The admin API (no screens). Admins are users whose `role` is in
   * `roles` (default ["admin"]); set it with `auth.setRole`. Needs a mailer.
   */
  admin?: { enabled: boolean; roles?: string[]; resetWaitSeconds?: number; resetPage?: string; passwordResetPage?: string };
  /**
   * Work that is due rather than asked for (admin-assisted resets, and
   * cleaning up old data) runs every hour while the server is up. Set
   * false on platforms without long-running servers and call
   * `auth.maintain()` from a scheduled job instead.
   */
  maintenance?: { intervalSeconds?: number } | false;
  /**
   * How long user data is kept. Audit log 365 days; accounts unused for
   * 730 days are deleted, with an email 30 days before. 0 means no limit.
   */
  retention?: { auditLogDays?: number; inactiveAccountDays?: number; inactiveWarningDays?: number };
  /**
   * Organizations with nested units, members and email invitations (no
   * screens). Needs a mailer. invitationPage is where your screen to
   * accept an invitation lives (default "/accept-invitation").
   */
  organizations?: { enabled: boolean; maxDepth?: number; invitationSeconds?: number; invitationPage?: string };
  /**
   * Your roles and what each may do, as "resource:action" ("post:read"),
   * "resource:*" or "*". The same roles apply to a user's app-wide role
   * (auth.setRole) and to their roles in organizations. Without roles:
   * owner ["*"], admin (units, members, invitations) and member
   * (org:read, member:read). creatorRole (default "owner") is given to
   * whoever creates an organization.
   */
  permissions?: {
    roles?: Record<string, string[]>;
    creatorRole?: string;
    /**
     * Your own rule, asked after roles for every check (auth.can, POST
     * /can, and KingsAuth's organization routes). Return { allow: true }
     * or { allow: false } with a reason to decide, or nothing to let roles
     * decide. Decisions and reasons go to the audit log. If it throws,
     * the action is denied.
     */
    policy?: (input: PolicyInput) => PolicyResult | Promise<PolicyResult>;
  };
  /**
   * API keys for people and organizations, made with POST
   * /api/auth/api-key/create and checked with auth.can({ apiKey }, ...).
   */
  apiKeys?: { enabled: boolean };
  /**
   * Wallets: one per person, per chain, in this app, with the key split
   * three ways (the person's device, this app, a backup). Testnets only
   * for now. Loads wallet.wasm, separately from the main engine.
   */
  wallets?: WalletsConfig;
  /** The fetch used for outbound calls (breach check, OAuth, wallet RPC). Defaults to the global fetch. */
  fetch?: typeof fetch;
  session?: { idleSeconds?: number; absoluteSeconds?: number };
  basePath?: string;
  logger?: (level: string, message: string, fields: Row) => void;
}

export interface WalletChainConfig {
  rpcUrl?: string;
  /** ERC-20 tokens wallets may send, by symbol. dailyLimit is required, in token units. */
  tokens?: Record<string, { address: string; decimals: number; dailyLimit: string; perTransactionLimit?: string }>;
  /** Contracts wallets may call, by name, and the functions that may be called ("mint(address,uint256)"). */
  contracts?: Record<string, { address: string; functions: string[]; confirm?: boolean }>;
  /**
   * "safe" gives new wallets on this chain a Safe smart account owned by
   * the split key; sends then go through bundlerUrl. Default "eoa".
   */
  account?: "eoa" | "safe";
  /** Your ERC-4337 bundler for this chain (EntryPoint v0.7). Needed with account "safe". */
  bundlerUrl?: string;
  /**
   * Pro: your own ERC-7677 paymaster service. It pays the fees (context
   * goes to it as is, such as a sponsorship policy), or with feeToken the
   * fees are paid in that listed token, at most maxFee per send.
   */
  paymaster?: { url: string; context?: Record<string, unknown>; feeToken?: string; maxFee?: string };
  /** Short form of paymaster: { url }. Use paymaster instead when you need context, feeToken or maxFee. */
  paymasterUrl?: string;
  /** Pro: session keys (Safe's AllowanceModule; Ethereum Sepolia among the testnets). */
  sessionKeys?: { enabled: boolean; maxSeconds?: number; gasFloat?: string };
}

export interface WalletsConfig {
  /**
   * Chains to turn on, by key (such as "base-sepolia"), each with your RPC
   * address, and the tokens and contracts wallets may use there.
   */
  chains: Record<string, WalletChainConfig>;
  /**
   * Seals the app's piece of each key. Defaults to
   * process.env.KINGSAUTH_WALLET_KEY. At least 32 characters, and not the
   * same as the app secret. KingsAuth will not start without it.
   */
  walletKey?: string;
  /**
   * While rotating the wallet key: the old key(s). They only open; new
   * seals use walletKey. Defaults to process.env.KINGSAUTH_WALLET_KEY_PREVIOUS
   * (several may be separated by commas). Run `npx kingsauth rotate-wallet-key`,
   * then remove it.
   */
  walletKeyPrevious?: string | string[];
  /** Sending more than this (native units, such as "0.1") needs a fresh step-up. Default "0.1". */
  perTransactionLimit?: string;
  /** The most one wallet sends in any 24 hours, in native units. Default "1". */
  dailyLimit?: string;
  /** Ask for a fresh step-up before the first send to an address. Default true. */
  confirmNewRecipients?: boolean;
  /**
   * "pro" asks for paymasters, fees in tokens and session keys. They work
   * only while your project has a current Pro entitlement from the hosted
   * wallet service, which needs projectKey and entitlementUrl.
   */
  plan?: "pro";
  /** Your project key from the wallet service ("kwp_..."). Server only; keep it secret. */
  projectKey?: string;
  /** The address of the wallet service your project is on. */
  entitlementUrl?: string;
}

type SentinelAction = "off" | "step_up" | "block";

export interface SentinelConfig {
  enabled: boolean;
  credentialStuffing?: { action?: SentinelAction; accounts?: number; failures?: number; windowMinutes?: number; blockMinutes?: number };
  impossibleTravel?: { action?: SentinelAction; maxSpeedKmh?: number; minDistanceKm?: number };
  sessionHijack?: { action?: SentinelAction };
  /** Headers your CDN or proxy sets with the caller's position, such as x-vercel-ip-latitude. */
  geo?: { latitudeHeader: string; longitudeHeader: string };
  trustedIps?: string[];
}

export interface DrainReport {
  sent: number;
  batches: number;
  pending: number;
  dropped: number;
  failing: boolean;
  error?: string;
}

export interface OIDCClientConfig {
  id: string;
  name?: string;
  secret?: string;
  redirectUris: string[];
  scopes?: ("openid" | "profile" | "email")[];
  firstParty?: boolean;
}

export interface OIDCProviderConfig {
  enabled: boolean;
  loginPage: string;
  consentPage: string;
  clients: OIDCClientConfig[];
  keyId?: string;
  previousKeyIds?: string[];
  codeSeconds?: number;
  tokenSeconds?: number;
}

export interface SAMLProviderConfig {
  id: string;
  name?: string;
  entityId: string;
  ssoUrl: string;
  certificates: string[];
  spEntityId?: string;
  emailAttribute?: string;
  nameAttribute?: string;
  domains?: string[];
  organization?: string;
  role?: string;
  clockSkewSeconds?: number;
}

export interface OAuthProviderConfig {
  /** Lowercase letters, digits and dashes. Used in the sign-in and callback URLs. */
  id: string;
  name?: string;
  clientId: string;
  clientSecret?: string;
  authorizationURL: string;
  tokenURL: string;
  userInfoURL: string;
  scopes?: string[];
  /** How the client secret reaches the token endpoint. Defaults to client_secret_post. */
  tokenAuth?: "client_secret_post" | "client_secret_basic";
  /** Extra query parameters for the authorization URL. */
  authorizationParams?: Record<string, string>;
  /** Where each field sits in the user info response. Dotted paths, such as "data.email". */
  profile?: { id?: string; email?: string; emailVerified?: string; name?: string; image?: string };
}

/** What one maintenance run did. */
export interface MaintainReport {
  resetsDone: number;
  expiredRemoved: number;
  auditRemoved: number;
  inactiveWarned: number;
  inactiveDeleted: number;
  deletionsDone: number;
}

export interface KingsAuth {
  handler(request: Request): Promise<Response>;
  /**
   * Resolves when the start-up checks have passed (wallet settings, the
   * doctor's checks, the database schema) and rejects with every problem
   * found. They also run by themselves when the app is made, and every
   * request waits for them. Await this at boot to stop a server that is set up wrongly.
   */
  ready(): Promise<void>;
  /** The configuration, without the secret or the database. Read by `npx kingsauth doctor`. */
  options: { baseURL: string; trustedOrigins: string[]; basePath: string; kingschat?: { clientId: string; hasApiKey: boolean } };
  /** KingsChat, when `kingschat` is set. */
  kingschat: {
    /**
     * The person's KingsChat access token, refreshed when it is about to
     * expire. Server-side only. Throws an error with `code`
     * "kingschat_reauth_required" when the person must sign in again.
     */
    getAccessToken(userId: string): Promise<string>;
  };
  /** Resolves the signed-in user from a request (or its headers), for server code. */
  getSession(input: Request | Headers): Promise<{ user: User | null; session: Row | null }>;
  /**
   * The signed-in person, or throws `AuthRequired`: its `response` is a
   * redirect to `redirectTo` for a page, or a 401 with a JSON body for a
   * program. The helpers in kingsauth/next, /express, /hono, /nest,
   * /sveltekit, /nuxt and /astro do this for you.
   */
  requireUser(input: Request | Headers, options?: { redirectTo?: string }): Promise<User>;
  /** Runs work that is due now (see `maintenance`). Safe to call from several servers. */
  maintain(): Promise<MaintainReport>;
  /**
   * Posts waiting audit events to the log drain's endpoint (logDrains). The
   * package does this every 15 seconds by itself; call it from a scheduled
   * job on platforms without long-running servers.
   */
  drainLogs(): Promise<DrainReport>;
  /** Gives a user a role, such as "admin", or removes it with null. Server-side only. */
  setRole(userId: string, role: string | null): Promise<void>;
  /**
   * May this user do action ("post:delete")? Without orgId in resource, their
   * app-wide role decides; with it, their roles in that organization (and
   * unitId, when given). Server-side only.
   */
  can(who: Who, action: string, resource?: Resource): Promise<boolean>;
  /** Like can, with the reason. */
  check(who: Who, action: string, resource?: Resource): Promise<Decision>;
  /** What an API key is, or null when it is wrong, expired or revoked. Server-side only. */
  verifyApiKey(key: string): Promise<ApiKeyInfo | null>;
  /**
   * Seals every wallet's app piece with the current KINGSAUTH_WALLET_KEY.
   * Run by `npx kingsauth rotate-wallet-key`. Server-side only.
   */
  rotateWalletKey(): Promise<RotateReport>;
}

/** What auth.can is asked about. Fields besides orgId and unitId go to your policy function. */
export interface Resource {
  orgId?: string;
  unitId?: string;
  [field: string]: unknown;
}

/** What your policy function is asked. */
export interface PolicyInput {
  /** Null for an organization's API key. */
  user: { id: string; email: string; name: string; role: string | null } | null;
  /** The API key in use, if any. */
  apiKey?: { id: string; name: string; orgId: string | null };
  action: string;
  orgId?: string;
  unitId?: string;
  resource: Record<string, unknown>;
  /** The answer from roles alone, and why. */
  allowedByRole: boolean;
  roleReason: string;
  /** "server" for auth.can, "route" for KingsAuth's routes and POST /can, "api-key" for API keys. */
  via: "server" | "route" | "api-key";
}

/** Decide with { allow, reason }, or return nothing to let roles decide. */
export type PolicyResult = { allow: boolean; reason?: string } | boolean | null | undefined | void;

/** Who auth.can asks about: a user (or their id), or an API key. */
export type Who = string | { id: string } | { apiKey: string };

/** A live API key. A person's key has userId; an organization's has orgId. */
export interface ApiKeyInfo {
  id: string;
  name: string;
  userId?: string;
  orgId?: string;
  permissions: string[];
  expiresAt: number | null;
}

/** auth.check's answer. */
export interface Decision {
  allowed: boolean;
  reason: string;
}

/** What a wallet key rotation did. failed counts pieces that open with no key given. */
export interface RotateReport {
  wallets: number;
  /** Session keys still alive (Pro). */
  sessions: number;
  resealed: number;
  current: number;
  failed: number;
}

// Socket addresses that toNodeHandler saw, keyed by the Request it built.
const socketAddresses = new WeakMap<Request, string>();

/** For adapters that know the caller's socket address. */
// runPolicy calls the developer's policy and turns its answer into the
// engine's verdict. Anything unexpected is passed on as is, so the engine
// denies it.
async function runPolicy(policy: NonNullable<NonNullable<KingsAuthConfig["permissions"]>["policy"]>, json: string): Promise<string> {
  const q = JSON.parse(json);
  const input: PolicyInput = {
    user: q.user ? { id: q.user.id, email: q.user.email, name: q.user.name ?? "", role: q.user.role ?? null } : null,
    ...(q.apiKey ? { apiKey: q.apiKey } : {}),
    action: q.action, orgId: q.orgId || undefined, unitId: q.unitId || undefined, resource: q.resource ?? {},
    allowedByRole: !!q.allowedByRole, roleReason: q.roleReason ?? "", via: q.via,
  };
  const r = await policy(input);
  if (r === undefined || r === null) return JSON.stringify({ decision: "" });
  if (typeof r === "boolean") return JSON.stringify({ decision: r ? "allow" : "deny" });
  if (typeof r === "object" && typeof r.allow === "boolean") {
    return JSON.stringify({ decision: r.allow ? "allow" : "deny", reason: typeof r.reason === "string" ? r.reason : "" });
  }
  return JSON.stringify({ decision: "unreadable" });
}

export function rememberClientIP(request: Request, ip: string | undefined) {
  if (ip) socketAddresses.set(request, ip.replace(/^::ffff:/, ""));
}

/** paymasterUrl is the short form of paymaster: { url }. */
function withPaymasterUrl(chain: string, c: WalletChainConfig): WalletChainConfig {
  const { paymasterUrl, ...rest } = c;
  if (paymasterUrl === undefined) return c;
  if (c.paymaster && c.paymaster.url !== paymasterUrl) {
    throw new Error(`kingsauth: wallets.chains.${chain} has both paymasterUrl and paymaster.url, and they differ. Use one.`);
  }
  return { ...rest, paymaster: c.paymaster ?? { url: paymasterUrl } };
}

export function kingsAuth(config: KingsAuthConfig): KingsAuth {
  if (!config.database) {
    throw new Error(
      "kingsauth: no database is connected. Add `database` to auth.ts, then run `npx kingsauth migrate`.",
    );
  }
  const db = config.database;
  // Older keys still work; the mistakes that can be judged now stop start-up now.
  const resolved = resolveConfig(config);
  if (resolved.failures.length && process.env.NEXT_PHASE !== "phase-production-build") throw new StartupError(resolved.failures);
  if (config.kingschat && !String(config.kingschat.clientId ?? "").trim()) {
    throw new Error(
      "kingsauth: kingschat.clientId is empty. Set KINGSCHAT_CLIENT_ID (from the KingsChat developer portal), or remove `kingschat`.",
    );
  }
  // The wallet key is written in auth.ts, not found by a default: a missing
  // one, a short one, one equal to the secret, a missing chain or an
  // unsupported chain stops start-up here.
  const walletKey = config.wallets?.walletKey;
  // While `next build` collects pages it loads your auth file without your
  // runtime settings, so nothing is checked until the server runs.
  const building = process.env.NEXT_PHASE === "phase-production-build";
  if (config.wallets && !building) validateWalletSettings(config.wallets, config.secret);
  const previous = config.wallets ? config.wallets.walletKeyPrevious ?? process.env.KINGSAUTH_WALLET_KEY_PREVIOUS : undefined;
  const walletKeysPrevious = (Array.isArray(previous) ? previous : (previous ?? "").split(","))
    .map((k) => k.trim()).filter(Boolean);
  const log = config.logger ?? ((level, message, fields) => {
    if (level === "error" || level === "warn") console[level](`[kingsauth] ${message}`, fields);
  });
  if (process.env.NEXT_PHASE !== "phase-production-build") {
    for (const d of resolved.deprecated) log("warn", `Deprecated: ${d}`, {});
    for (const w of resolved.warnings) log("warn", w, {});
  }
  const brand = { appName: resolved.appName ?? (() => { try { return new URL(config.baseURL).host; } catch { return "this app"; } })(), logo: resolved.logo };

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
    deleteBefore: (m: string, field: string, before: number) => db.deleteBefore(m, field, before),
    findMany: async (m: string, q: string) => JSON.stringify(await db.findMany(m, JSON.parse(q))),
    count: (m: string, w: string) => db.count(m, JSON.parse(w) ?? {}),
    httpRequest: async (json: string) => {
      const r = JSON.parse(json) as { method: string; url: string; headers?: Record<string, string>; body?: string };
      const res = await (config.fetch ?? fetch)(r.url, {
        method: r.method, headers: r.headers, body: r.body || undefined,
        redirect: "manual", signal: AbortSignal.timeout(5000),
      });
      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => { headers[k] = v; });
      return JSON.stringify({ status: res.status, headers, body: await res.text() });
    },
    sendMail: async (json: string) => {
      const mail = config.email;
      const mailer = resolved.mailer;
      if (!mailer) throw new Error("no mailer configured");
      const msg = JSON.parse(json) as EmailMessage;
      msg.html = renderHtml(msg, brand);
      if (resolved.from) msg.from = resolved.from;
      const custom = mail?.templates?.[msg.kind]?.(msg.data ?? {}, msg);
      // The send is never awaited here: waiting for the mail provider would
      // make the answer slower for people who have an account than for people
      // who do not, which reveals who has one. A failure is logged instead.
      let sending: Promise<unknown>;
      try {
        sending = Promise.resolve(mailer.send({ ...msg, ...custom }));
      } catch (e) {
        sending = Promise.reject(e);
      }
      const done = sending.catch((e) => log("error", "the mailer could not send an email", { kind: msg.kind, error: String((e as Error)?.message ?? e) }));
      // On hosts that stop work when the answer is sent, pass their waitUntil so the send can finish.
      mail?.waitUntil?.(done);
    },
    passwordHash: (pw: string) => hashPassword(pw),
    passwordVerify: (hash: string, pw: string) => verifyPassword(hash, pw),
    verifySignature: async (alg: string, key: Uint8Array, data: Uint8Array, sig: Uint8Array) =>
      verifySignature(alg, key, data, sig),
    signES256: async (label: string, data: Uint8Array) => signES256(config.secret, label, data),
    publicKeyES256: async (label: string) => publicKeyES256(config.secret, label),
    ...(config.permissions?.policy ? { policy: async (json: string) => runPolicy(config.permissions!.policy!, json) } : {}),
    now: () => Date.now(),
    randomBytes: (n: number) => new Uint8Array(randomBytes(n)),
    log: (level: string, message: string, fields: string) => log(level, message, JSON.parse(fields || "{}")),
  };

  let engine: Promise<EngineInstance> | undefined;
  const ready = () => (engine ??= loadEngine(!!(config.saml?.providers?.length || config.scim?.enabled || config.oidcProvider?.enabled || config.logDrains?.enabled || config.sentinel?.enabled)).then((mod) => {
    const made = mod.create(JSON.stringify({
      baseURL: config.baseURL,
      secret: config.secret,
      trustedOrigins: config.trustedOrigins,
      basePath: config.basePath,
      emailPassword: resolved.emailPassword,
      sessionIdle: config.session?.idleSeconds,
      sessionAbsolute: config.session?.absoluteSeconds,
      appName: config.email?.appName,
      mailer: !!resolved.mailer,
      emailVerification: resolved.emailVerification,
      emailOTP: resolved.emailOTP,
      magicLink: resolved.magicLink,
      password: {
        minLength: config.password?.minLength,
        disableBreachCheck: config.password?.breachCheck === false,
      },
      rateLimit: { disabled: config.rateLimit?.enabled === false, rules: config.rateLimit?.rules },
      oauthProviders: config.oauthProviders ?? [],
      kingschat: config.kingschat ? { ...config.kingschat, enabled: true } : {},
      saml: config.saml ?? {},
      scim: config.scim ?? {},
      oidcProvider: config.oidcProvider ?? {},
      logDrains: config.logDrains ?? {},
      sentinel: config.sentinel ?? {},
      privacy: config.privacy ?? {},
      passkey: resolved.passkey,
      twoFactor: resolved.twoFactor,
      stepUpSeconds: config.stepUpSeconds,
      admin: config.admin ?? {},
      retention: config.retention ?? {},
      organizations: config.organizations ?? {},
      permissions: { roles: config.permissions?.roles, creatorRole: config.permissions?.creatorRole },
      apiKeys: config.apiKeys ?? {},
    }), host);
    if ("error" in made) throw new Error(made.error);
    return made;
  }));

  let walletEngine: Promise<WalletInstance> | undefined;
  const walletReady = () => (walletEngine ??= loadWallet().then((mod) => {
    const w = config.wallets!;
    const made = mod.create(JSON.stringify({
      basePath: config.basePath ?? "/api/auth",
      walletKey,
      walletKeysPrevious,
      chains: Object.fromEntries(Object.entries(w.chains).map(([key, c]) => [key, withPaymasterUrl(key, c)])),
      perTransactionLimit: w.perTransactionLimit,
      dailyLimit: w.dailyLimit,
      confirmNewRecipients: w.confirmNewRecipients,
      plan: w.plan,
      projectKey: w.projectKey,
      entitlementUrl: w.entitlementUrl,
    }), host);
    if ("error" in made) throw new Error(made.error);
    return made;
  }));

  // One line when ready; when not, the reason and the fix, each printed once.
  const said = new Set<string>();
  const say = (level: "info" | "error", text: string) => {
    if (said.has(text)) return;
    said.add(text);
    if (config.logger) config.logger(level, text, {});
    else if (!isQuiet() && process.env.NODE_ENV !== "test") (level === "error" ? console.error : console.log)(text);
  };
  // Start-up checks run once, as soon as the app is made, and again from the
  // next request if they failed (a provider can be down for a moment).
  let started: Promise<void> | undefined;
  const start = (): Promise<void> => {
    if (!started) {
      started = runStartup({
        options: { baseURL: config.baseURL, trustedOrigins: [...(config.trustedOrigins ?? [])] },
        kingschat: config.kingschat ? { clientId: config.kingschat.clientId, hasApiKey: !!config.kingschat.apiKey } : undefined,
        walletsConfig: config.wallets, walletKey, secret: config.secret, fetch: config.fetch,
        database: db, log,
      });
      started.then(
        () => say("info", "\u2713 kingsauth ready"),
        (err) => {
          say("error", err instanceof StartupError ? err.message : formatFailures([{ message: String((err as Error).message), fix: "Run `npx kingsauth doctor` for details." }]));
          setTimeout(() => { started = undefined; }, 5000).unref?.();
        },
      );
    }
    return started;
  };
  if (!building) start();

  function isWalletRoute(url: string): boolean {
    const path = new URL(url).pathname.replace(/\/$/, "");
    const base = config.basePath ?? "/api/auth";
    return path === base + "/wallets" || path.startsWith(base + "/wallet/");
  }

  function clientIP(request: Request): string {
    for (const name of config.ipAddress?.headers ?? []) {
      const v = request.headers.get(name);
      if (!v) continue;
      // x-forwarded-for lists every hop; the last one was added by your own proxy.
      const parts = v.split(",").map((p) => p.trim()).filter(Boolean);
      return parts[parts.length - 1] ?? "";
    }
    return socketAddresses.get(request) ?? "";
  }

  async function drainLogs(): Promise<DrainReport> {
    const e = await ready();
    return JSON.parse(await e.drain());
  }

  async function maintain(): Promise<MaintainReport> {
    const e = await ready();
    return JSON.parse(await e.maintain());
  }

  // The hourly run starts with the first request, so importing auth.ts in
  // a script or the CLI schedules nothing. unref() lets the process exit.
  let timer: ReturnType<typeof setInterval> | undefined;
  let drainTimer: ReturnType<typeof setInterval> | undefined;
  function schedule() {
    if (!timer && config.maintenance !== false) {
      const seconds = Math.max(60, config.maintenance?.intervalSeconds ?? 3600);
      timer = setInterval(() => {
        maintain().catch((err) => log("error", "maintenance failed", { error: String(err) }));
      }, seconds * 1000);
      timer.unref?.();
    }
    if (!drainTimer && config.logDrains?.enabled) {
      drainTimer = setInterval(() => {
        drainLogs().catch((err) => log("error", "the log drain failed", { error: String(err) }));
      }, 15_000);
      drainTimer.unref?.();
    }
  }

  /** Gives a user a role, such as "admin", or removes it with null. Server-side only. */
  async function setRole(userId: string, role: string | null): Promise<void> {
    const updated = await db.update("user", { id: userId }, { role, updatedAt: Date.now() });
    if (!updated) throw new Error(`kingsauth: no user with id ${userId}`);
  }

  async function walletWasmResponse(request: Request): Promise<Response> {
    const f = await walletWasmFile();
    const headers = {
      "content-type": "application/wasm",
      "cache-control": "public, max-age=31536000, immutable",
      etag: `"${f.sha256}"`,
      "content-length": String(f.bytes.length),
      "x-content-type-options": "nosniff",
    };
    if (request.headers.get("if-none-match") === headers.etag) return new Response(null, { status: 304, headers: { etag: headers.etag, "cache-control": headers["cache-control"] } });
    return new Response(request.method === "HEAD" ? null : new Uint8Array(f.bytes), { status: 200, headers });
  }

  async function handler(request: Request): Promise<Response> {
    if (config.wallets && (request.method === "GET" || request.method === "HEAD")
      && new URL(request.url).pathname.replace(/\/$/, "") === (config.basePath ?? "/api/auth") + "/wallet.wasm") {
      return walletWasmResponse(request);
    }
    await start();
    const e = await ready();
    // A wallet setting that is wrong stops every request, like any other.
    if (config.wallets) await walletReady();
    schedule();
    const headers: Record<string, string> = {};
    request.headers.forEach((v, k) => { headers[k] = v; });
    const body = request.method === "GET" || request.method === "HEAD" ? "" : await request.text();
    const ip = clientIP(request);
    const reqJSON = JSON.stringify({ method: request.method, url: request.url, headers, body, ip });
    let out;
    if (config.wallets && isWalletRoute(request.url)) {
      const w = await walletReady();
      const auth = JSON.parse(await e.authorize(reqJSON));
      out = auth.response ?? JSON.parse(await w.handle(JSON.stringify({ method: request.method, url: request.url, headers, body, ip, principal: auth.principal })));
    } else {
      out = JSON.parse(await e.handle(reqJSON));
    }
    const responseHeaders = new Headers(out.headers);
    for (const c of out.cookies ?? []) responseHeaders.append("set-cookie", c);
    return new Response(out.body, { status: out.status, headers: responseHeaders });
  }

  async function getSession(input: Request | Headers) {
    const headers = input instanceof Headers ? input : input.headers;
    const url = new URL((config.basePath ?? "/api/auth") + "/session", config.baseURL);
    const res = await handler(new Request(url, { headers }));
    return res.json();
  }

  async function requireUser(input: Request | Headers, options: { redirectTo?: string } = {}): Promise<User> {
    const { user } = await getSession(input);
    if (user) return user as User;
    const headers = input instanceof Headers ? input : input.headers;
    throw new AuthRequired(signedOutResponse(headers, input instanceof Request ? input.url : undefined, options.redirectTo), options.redirectTo);
  }

  const plainOptions = {
    baseURL: config.baseURL,
    trustedOrigins: [...(config.trustedOrigins ?? [])],
    basePath: config.basePath ?? "/api/auth",
    ...(config.kingschat ? { kingschat: { clientId: config.kingschat.clientId, hasApiKey: !!config.kingschat.apiKey } } : {}),
  };
  // The wallet settings carry provider addresses with keys inside, so they are
  // kept out of listings and JSON. `npx kingsauth doctor` reads them in this process.
  if (config.wallets) Object.defineProperty(plainOptions, "wallets", { enumerable: false, value: { ...config.wallets, walletKey } });
  const options = Object.freeze(plainOptions);

  async function kingschatAccessToken(userId: string): Promise<string> {
    if (!config.kingschat) throw new Error("kingsauth: KingsChat is not turned on in this auth file.");
    const e = await ready();
    const r = JSON.parse(await e.kingschatAccessToken(String(userId ?? ""))) as { token?: string; error?: { code: string; message: string } };
    if (r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code });
    return r.token as string;
  }

  async function rotateWalletKey(): Promise<RotateReport> {
    if (!config.wallets) throw new Error("kingsauth: wallets are not turned on in this auth file.");
    return JSON.parse(await (await walletReady()).rotate());
  }

  async function check(who: Who, action: string, resource: Resource = {}): Promise<Decision> {
    const e = await ready();
    const { orgId, unitId, ...rest } = resource;
    const asker = typeof who === "string" ? { userId: who }
      : who && "apiKey" in who ? { apiKey: String(who.apiKey ?? "") || "-" }
      : { userId: who?.id ?? "" };
    return JSON.parse(await e.can(JSON.stringify({ ...asker, action, orgId, unitId, resource: rest })));
  }
  const can = async (who: Who, action: string, resource?: Resource) => (await check(who, action, resource)).allowed;
  async function verifyApiKey(key: string): Promise<ApiKeyInfo | null> {
    const e = await ready();
    const info = JSON.parse(await e.verifyApiKey(String(key ?? "")));
    return info ? { ...info, expiresAt: info.expiresAt ?? null } : null;
  }

  const auth: KingsAuth = { handler, ready: start, getSession, requireUser, maintain, setRole, can, check, verifyApiKey, rotateWalletKey, drainLogs, options,
    kingschat: { getAccessToken: kingschatAccessToken } };
  // For `npx kingsauth doctor`, which runs in this process and checks that
  // no client secret ended up in a browser bundle. Hidden from listing and
  // from JSON; nothing is sent anywhere.
  Object.defineProperty(auth, doctorSecrets, {
    enumerable: false,
    value: () => [
      ...(config.oauthProviders ?? [])
        .filter((p) => p.clientSecret)
        .map((p) => ({ name: `the OAuth client secret for "${p.id}"`, value: p.clientSecret as string })),
      ...(config.kingschat?.apiKey ? [{ name: "the KingsChat API key", value: config.kingschat.apiKey }] : []),
    ],
  });
  return auth;
}

/** @internal Read by `npx kingsauth doctor`. */
export const doctorSecrets = Symbol.for("kingsauth.doctor.secrets");

export { memoryAdapter } from "./memory.ts";
export { migrate, migrationStatus, listMigrations } from "./migrate.ts";
export { toNodeHandler } from "./node.ts";
