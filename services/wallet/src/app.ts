// The wallet service: a (Request) => Response handler. It holds no keys and
// no funds. It knows developers (by email), their projects, how many wallet
// transactions each project sent, and which plan each is on.

import { createHash, createHmac, randomBytes, timingSafeEqual, type KeyObject } from "node:crypto";
import { PRO_FEATURES, issue, ENTITLEMENT_SECONDS } from "./entitlement.ts";
import {
  FREE_QUOTA, PERIOD_MS, PAYMENT_GRACE_MS, OVERAGE_UNPAID_MS, PRO_INCLUDED, PRO_MONTHLY_CENTS, PRO_OVERAGE_CENTS_PER_TX,
  effectivePlan, monthOf, overageCents, previousMonth, usageCount, type Project,
} from "./billing.ts";
import { toMinor, type Currency, type PaymentProvider } from "./payments.ts";
import type { Mailer } from "./mail.ts";
import type { Row, Store } from "./store.ts";
import { statusPage, signUpPage } from "./page.ts";

export interface AppOptions {
  store: Store;
  mailer: Mailer;
  providers: PaymentProvider[];
  /** Signs entitlements. */
  signer: { kid: string; key: KeyObject };
  /** Bearer token for the admin routes. Without one they are off. */
  adminToken?: string;
  /**
   * Bearer token of the hosted dashboard. With it, the dashboard speaks for a
   * developer (header x-kingsauth-developer, "kd_..."), since it has already
   * signed that person in with KingsAuth. Without one this way in is off.
   */
  dashboardToken?: string;
  /** Units of NGN and Espees per US dollar, set by the operator. */
  rates: { ngn: number; espees: number };
  now?: () => number;
  version?: string;
  /** Where this service says it is, for the status page. */
  region?: string;
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const rand = (n: number) => randomBytes(n).toString("hex");
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
const fail = (status: number, code: string, message: string) => json(status, { error: { code, message } });
const emailOk = (e: string) => e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

const CODE_SECONDS = 600, CODE_TRIES = 5, RESEND_SECONDS = 60, SESSION_SECONDS = 30 * 24 * 3600;
const MAX_BODY = 100_000, MAX_EVENTS = 500, MAX_PROJECTS = 20;

export function createApp(opts: AppOptions) {
  const { store, mailer } = opts;
  const now = opts.now ?? Date.now;
  const providers = new Map(opts.providers.map((p) => [p.id, p]));
  const audit = (who: string, what: string, project = "") =>
    store.put("audit", `${String(now()).padStart(15, "0")}-${rand(4)}`, { at: now(), who, what, project });

  // ----- kill switches -----
  const globalKill = async () => (await store.get("setting", "kill"))?.on === true;
  const killed = async (p: Project) => p.disabled || (await globalKill());

  // ----- the entitlement -----
  async function entitlementBody(p: Project) {
    const t = now();
    const plan = (await killed(p)) ? "free" : effectivePlan(p, t);
    const count = await usageCount(store, p.id, monthOf(t));
    const disabled = await killed(p);
    const blocked = !disabled && plan === "free" && count >= FREE_QUOTA;
    return {
      project: p.id, plan, features: plan === "pro" ? PRO_FEATURES : [], blocked, ...(blocked ? { reason: "quota" } : disabled ? { reason: "disabled" } : {}),
      issuedAt: t, expiresAt: t + ENTITLEMENT_SECONDS * 1000,
    } as const;
  }
  const entitlementFor = async (p: Project) => {
    const b = await entitlementBody(p);
    return issue(opts.signer, { ...b, features: [...b.features] });
  };

  // ----- authentication -----
  async function developerOf(req: Request): Promise<Row | null> {
    // The hosted dashboard, speaking for a person it has signed in.
    if (opts.dashboardToken && same(req.headers.get("authorization") ?? "", `Bearer ${opts.dashboardToken}`)) {
      const id = req.headers.get("x-kingsauth-developer") ?? "";
      if (!/^kd_[\w-]{1,80}$/.test(id)) return null;
      let d = await store.get("developer", id);
      if (!d) {
        const email = (req.headers.get("x-kingsauth-email") ?? "").trim().toLowerCase().slice(0, 254);
        d = { email: emailOk(email) ? email : "", createdAt: now(), via: "dashboard" };
        await store.put("developer", id, d);
        await audit(id, "developer.created");
      }
      return { ...d, id };
    }
    const token = /^Bearer (kdv_[\w-]+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
    if (!token) return null;
    const s = await store.get("session", sha(token));
    if (!s || (s.expires as number) < now()) return null;
    const d = await store.get("developer", s.developerId as string);
    return d ? { ...d, id: s.developerId as string } : null;
  }

  async function projectOf(req: Request): Promise<Project | null> {
    const m = /^Bearer kwp_([a-z0-9]{8,32})_([0-9a-f]{16,})$/.exec(req.headers.get("authorization") ?? "");
    if (!m) return null;
    const p = (await store.get("project", m[1])) as Project | null;
    if (!p) return null;
    const h = sha(m[2]);
    if (same(p.keyHash, h)) return p;
    const k = await store.get("pkey", `${p.id}:${h.slice(0, 16)}`);
    return k && same(String(k.keyHash), h) ? p : null;
  }

  const isAdmin = (req: Request) => !!opts.adminToken && same(req.headers.get("authorization") ?? "", `Bearer ${opts.adminToken}`);

  async function ownedProject(dev: Row, id: string): Promise<Project | null> {
    const p = (await store.get("project", id)) as Project | null;
    return p && p.developerId === dev.id ? p : null;
  }

  // ----- views -----
  async function projectView(p: Project) {
    const t = now();
    const month = monthOf(t);
    const count = await usageCount(store, p.id, month);
    const plan = effectivePlan(p, t);
    return {
      id: p.id, name: p.name, keyPrefix: p.keyPrefix, plan, paidUntil: p.paidUntil || null, cancelAtEnd: p.cancelAtEnd,
      disabled: p.disabled, disabledBy: p.disabled ? (p.disabledBy === "owner" ? "owner" : "operator") : null, createdAt: p.createdAt,
      usage: { month, count, included: plan === "pro" ? PRO_INCLUDED : FREE_QUOTA, overageCents: plan === "pro" ? overageCents(count) : 0 },
    };
  }

  // ----- routes -----
  async function route(req: Request, url: URL): Promise<Response> {
    const path = url.pathname.replace(/\/$/, "") || "/";
    const method = req.method;
    const body = async (): Promise<any> => {
      const text = await req.text();
      if (text.length > MAX_BODY) throw new HttpError(413, "too_large", "That is too much to send at once.");
      try { return text ? JSON.parse(text) : {}; } catch { throw new HttpError(400, "bad_request", "Send JSON."); }
    };

    if (method === "GET" && path === "/") return new Response(signUpPage(), { headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'", "cache-control": "no-store" } });
    if (method === "GET" && (path === "/health" || path === "/status")) {
      let dbOk = true;
      try { await store.ping(); } catch { dbOk = false; }
      const info = {
        ok: dbOk, store: dbOk ? "ok" : "unreachable", version: opts.version ?? "dev", region: opts.region ?? "unset",
        signer: opts.signer.kid, killSwitch: await globalKill().catch(() => false),
      };
      if (path === "/status") return new Response(statusPage(info), { status: dbOk ? 200 : 503, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
      return json(dbOk ? 200 : 503, info);
    }

    // Sign-up and sign-in: a code by email.
    if (method === "POST" && path === "/v1/signup") {
      const b = await body();
      const email = String(b.email ?? "").trim().toLowerCase();
      if (!emailOk(email)) return fail(400, "invalid_email", "Give a valid email address.");
      if (await globalKill()) return fail(503, "service_paused", "Sign-ups are paused for now. Try again later.");
      const prev = await store.get("code", email);
      if (!prev || (prev.sentAt as number) + RESEND_SECONDS * 1000 <= now()) {
        const code = String(Number.parseInt(rand(4), 16) % 1_000_000).padStart(6, "0");
        await store.put("code", email, { hash: sha(email + ":" + code), expires: now() + CODE_SECONDS * 1000, tries: 0, sentAt: now() });
        await mailer.send(email, "Your KingsAuth wallet service code", `Your code is ${code}. It works for 10 minutes. If you did not ask for it, ignore this email.`);
      }
      return json(202, { sent: true }); // the same answer whether or not the address is new
    }
    if (method === "POST" && path === "/v1/login") {
      const b = await body();
      const email = String(b.email ?? "").trim().toLowerCase();
      const c = await store.get("code", email);
      if (!c || (c.expires as number) < now() || (c.tries as number) >= CODE_TRIES) return fail(400, "invalid_code", "That code is wrong or has expired.");
      if (!same(c.hash as string, sha(email + ":" + String(b.code ?? "")))) {
        await store.patch("code", email, { tries: (c.tries as number) + 1 });
        return fail(400, "invalid_code", "That code is wrong or has expired.");
      }
      await store.delete("code", email);
      let id = (await store.get("email", email))?.developerId as string | undefined;
      if (!id) {
        id = "dev_" + rand(8);
        await store.put("developer", id, { email, createdAt: now() });
        await store.put("email", email, { developerId: id });
        await audit(id, "developer.created");
      }
      const token = "kdv_" + randomBytes(32).toString("base64url");
      await store.put("session", sha(token), { developerId: id, expires: now() + SESSION_SECONDS * 1000 });
      return json(200, { token, developer: { id, email } });
    }

    // Project key routes.
    if (method === "POST" && path === "/v1/entitlement") {
      const p = await projectOf(req);
      if (!p) return fail(401, "invalid_key", "That project key is not recognised.");
      return json(200, { entitlement: await entitlementFor(p) });
    }
    if (method === "POST" && path === "/v1/usage") return usage(req, await req.text());
    if (method === "GET" && path === "/v1/usage") {
      const p = await projectOf(req);
      if (!p) return fail(401, "invalid_key", "That project key is not recognised.");
      return json(200, await projectView(p));
    }

    // Payments (provider webhooks).
    let m = /^\/v1\/payments\/(usd|ngn|espees)\/webhook$/.exec(path);
    if (method === "POST" && m) {
      const provider = providers.get(m[1] as Currency);
      const text = await req.text();
      const ev = provider?.parseWebhook(req.headers, text);
      if (!provider || !ev) return fail(400, "invalid_webhook", "That webhook did not check out.");
      const found = await store.find("payment", { providerRef: ev.providerRef }, 1);
      if (!found.length) return json(200, { ignored: true });
      await settle(found[0], ev.status);
      return json(200, { ok: true });
    }

    // Admin.
    if (path.startsWith("/v1/admin/")) {
      if (!isAdmin(req)) return fail(401, "invalid_token", "Admin token needed.");
      if (method === "POST" && path === "/v1/admin/kill") {
        const b = await body();
        const on = b.on === true;
        if (b.scope === "global") {
          await store.put("setting", "kill", { on, reason: String(b.reason ?? "").slice(0, 200), at: now() });
        } else if (typeof b.scope === "string" && b.scope.startsWith("prj")) {
          if (!(await store.patch("project", b.scope, { disabled: on, disabledBy: on ? "operator" : "" }))) return fail(404, "not_found", "No such project.");
        } else return fail(400, "bad_request", "scope is \"global\" or a project id.");
        await audit("admin", on ? "kill.on" : "kill.off", String(b.scope));
        return json(200, { scope: b.scope, on });
      }
      if (method === "GET" && path === "/v1/admin/status") {
        return json(200, { killSwitch: await globalKill(), projects: await store.count("project", {}), developers: await store.count("developer", {}) });
      }
      if (method === "POST" && path === "/v1/admin/billing/run") return json(200, await runBilling());
      return fail(404, "not_found", "No such route.");
    }

    // Developer routes.
    const dev = path.startsWith("/v1/") ? await developerOf(req) : null;
    if (path.startsWith("/v1/") && !dev) return fail(401, "sign_in_required", "Sign in first.");
    if (!dev) return fail(404, "not_found", "No such route.");

    if (method === "GET" && path === "/v1/me") return json(200, { developer: { id: dev.id, email: dev.email } });
    if (method === "GET" && path === "/v1/projects") {
      const ps = (await store.find("project", { developerId: dev.id as string })) as unknown as Project[];
      return json(200, { projects: await Promise.all(ps.map(projectView)) });
    }
    if (method === "POST" && path === "/v1/projects") {
      const b = await body();
      const name = String(b.name ?? "").trim();
      if (!name || name.length > 60) return fail(400, "invalid_name", "Give the project a name of up to 60 characters.");
      if (await globalKill()) return fail(503, "service_paused", "New projects are paused for now.");
      if ((await store.count("project", { developerId: dev.id as string })) >= MAX_PROJECTS) return fail(400, "too_many_projects", `A developer can have up to ${MAX_PROJECTS} projects.`);
      const id = "prj" + rand(5);
      const secret = rand(20);
      const project: Project = {
        id, developerId: dev.id as string, name, keyHash: sha(secret), keyPrefix: `kwp_${id}_${secret.slice(0, 4)}`,
        signingKey: createHash("sha256").update("kingsauth usage v1\0" + secret).digest("hex"),
        plan: "free", paidUntil: 0, disabled: false, cancelAtEnd: false, createdAt: now(),
      };
      await store.put("project", id, project);
      await audit(dev.id as string, "project.created", id);
      return json(201, { project: await projectView(project), apiKey: `kwp_${id}_${secret}`, note: "This is the only time the whole key is shown." });
    }
    m = /^\/v1\/projects\/(prj[0-9a-f]+)(?:\/([a-z-]+)(?:\/([\w-]+))?)?$/.exec(path);
    if (m) {
      const p = await ownedProject(dev, m[1]);
      if (!p) return fail(404, "not_found", "No such project.");
      const sub = m[2];
      if (method === "GET" && !sub) return json(200, { project: await projectView(p) });
      if (method === "PATCH" && !sub) {
        const name = String((await body()).name ?? "").trim();
        if (!name || name.length > 60) return fail(400, "invalid_name", "Give the project a name of up to 60 characters.");
        await store.patch("project", p.id, { name });
        await audit(dev.id as string, "project.renamed", p.id);
        return json(200, { project: await projectView({ ...p, name }) });
      }
      if (method === "DELETE" && !sub) {
        for (const k of await store.find("pkey", { projectId: p.id })) await store.delete("pkey", k.id);
        for (;;) {
          const rows = await store.find("usage", { projectId: p.id }, 500);
          if (!rows.length) break;
          for (const r of rows) await store.delete("usage", r.id);
        }
        await store.delete("project", p.id);
        await audit(dev.id as string, "project.deleted", p.id);
        return json(200, { deleted: true });
      }
      if (sub === "keys") {
        if (method === "GET" && !m[3]) {
          const extra = await store.find("pkey", { projectId: p.id });
          const keys = [
            ...(p.keyHash ? [{ id: "default", name: "Default key", prefix: p.keyPrefix, createdAt: p.createdAt }] : []),
            ...extra.map((k) => ({ id: k.id.split(":")[1], name: k.name, prefix: k.keyPrefix, createdAt: k.createdAt })),
          ];
          return json(200, { keys });
        }
        if (method === "POST" && !m[3]) {
          const name = String((await body()).name ?? "").trim() || "Key";
          if (name.length > 60) return fail(400, "invalid_name", "Give the key a name of up to 60 characters.");
          if ((await store.count("pkey", { projectId: p.id })) >= 20) return fail(400, "too_many_keys", "A project can have up to 20 extra keys. Revoke one first.");
          const secret = rand(20);
          const h = sha(secret);
          await store.put("pkey", `${p.id}:${h.slice(0, 16)}`, {
            projectId: p.id, name, keyHash: h, keyPrefix: `kwp_${p.id}_${secret.slice(0, 4)}`,
            signingKey: createHash("sha256").update("kingsauth usage v1\0" + secret).digest("hex"), createdAt: now(),
          });
          await audit(dev.id as string, "key.created", p.id);
          return json(201, { key: { id: h.slice(0, 16), name }, apiKey: `kwp_${p.id}_${secret}`, note: "This is the only time the whole key is shown." });
        }
        if (method === "DELETE" && m[3]) {
          if (m[3] === "default") await store.patch("project", p.id, { keyHash: "", signingKey: "" });
          else if (!(await store.get("pkey", `${p.id}:${m[3]}`))) return fail(404, "not_found", "No such key.");
          else await store.delete("pkey", `${p.id}:${m[3]}`);
          await audit(dev.id as string, "key.revoked", p.id);
          return json(200, { revoked: true });
        }
      }
      if (method === "GET" && sub === "entitlement") {
        const b = await entitlementBody(p);
        return json(200, { entitlement: { plan: b.plan, features: b.features, blocked: b.blocked, reason: "reason" in b ? b.reason : null, issuedAt: b.issuedAt, expiresAt: b.expiresAt } });
      }
      if (method === "POST" && sub === "kill") {
        const on = (await body()).on === true;
        if (p.disabled && p.disabledBy !== "owner") return fail(403, "operator_switch", "This project was switched off by the service operator. Contact them to switch it back on.");
        await store.patch("project", p.id, { disabled: on, disabledBy: on ? "owner" : "" });
        await audit(dev.id as string, on ? "kill.owner.on" : "kill.owner.off", p.id);
        return json(200, { project: await projectView({ ...p, disabled: on, disabledBy: on ? "owner" : "" }) });
      }
      if (method === "GET" && sub === "usage") {
        const month = url.searchParams.get("month") ?? monthOf(now());
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return fail(400, "invalid_month", "Use a month like 2027-03.");
        const count = await usageCount(store, p.id, month);
        return json(200, { month, count, included: effectivePlan(p, now()) === "pro" ? PRO_INCLUDED : FREE_QUOTA, overageCents: overageCents(count) });
      }
      if (method === "POST" && sub === "rotate-key") {
        const secret = rand(20);
        await store.patch("project", p.id, { keyHash: sha(secret), keyPrefix: `kwp_${p.id}_${secret.slice(0, 4)}`, signingKey: createHash("sha256").update("kingsauth usage v1\0" + secret).digest("hex") });
        await audit(dev.id as string, "project.key_rotated", p.id);
        return json(200, { apiKey: `kwp_${p.id}_${secret}`, note: "The old key stopped working. This is the only time the new one is shown." });
      }
      if (method === "POST" && sub === "plan") {
        const b = await body();
        if (b.plan === "free") {
          await store.patch("project", p.id, { cancelAtEnd: true });
          await audit(dev.id as string, "plan.cancel", p.id);
          return json(200, { project: await projectView({ ...p, cancelAtEnd: true }) });
        }
        if (b.plan !== "pro") return fail(400, "invalid_plan", "plan is \"pro\" or \"free\".");
        const provider = providers.get(String(b.provider ?? "usd") as Currency);
        if (!provider) return fail(400, "invalid_provider", "provider is usd, ngn or espees.");
        const payment = await startPayment(p, provider, "subscription", PRO_MONTHLY_CENTS, "KingsAuth wallet service Pro, one month");
        await audit(dev.id as string, "plan.checkout", p.id);
        return json(200, { payment });
      }
    }
    return fail(404, "not_found", "No such route.");
  }

  // ----- usage -----
  async function usage(req: Request, text: string): Promise<Response> {
    if (text.length > MAX_BODY) return fail(413, "too_large", "Send fewer events at once.");
    const p = (await store.get("project", req.headers.get("x-kingsauth-project") ?? "")) as Project | null;
    const sig = /^t=(\d{10,16}),v1=([0-9a-f]{64})$/.exec(req.headers.get("x-kingsauth-signature") ?? "");
    // Unknown project and bad signature answer alike.
    if (!p || !sig) return fail(401, "invalid_signature", "The report was not signed with this project's key.");
    const signingKeys = [p.signingKey, ...(await store.find("pkey", { projectId: p.id })).map((k) => String(k.signingKey))].filter((k) => /^[0-9a-f]{64}$/.test(k));
    const good = signingKeys.some((k) => same(createHmac("sha256", Buffer.from(k, "hex")).update(`${sig[1]}.${text}`).digest("hex"), sig[2]));
    if (!good || Math.abs(now() - Number(sig[1])) > 5 * 60_000) return fail(401, "invalid_signature", "The report was not signed with this project's key.");
    if (await killed(p)) return fail(403, "project_disabled", "This project is switched off.");
    let events: unknown;
    try { events = JSON.parse(text).events; } catch { return fail(400, "bad_request", "Send JSON."); }
    if (!Array.isArray(events) || events.length > MAX_EVENTS) return fail(400, "bad_request", `Send up to ${MAX_EVENTS} events.`);
    let accepted = 0, duplicates = 0, rejected = 0;
    const t = now();
    for (const e of events as { id?: unknown; at?: unknown; kind?: unknown }[]) {
      if (typeof e?.id !== "string" || !/^[\w-]{1,64}$/.test(e.id) || typeof e.at !== "number" || !Number.isFinite(e.at) ||
          e.at < t - 35 * 86_400_000 || e.at > t + 5 * 60_000 || typeof e.kind !== "string" || !/^[a-z]{1,16}$/.test(e.kind)) { rejected++; continue; }
      const fresh = await store.insertOnce("usage", `${p.id}:${e.id}`, { projectId: p.id, month: monthOf(e.at), at: e.at, kind: e.kind });
      if (fresh) accepted++; else duplicates++;
    }
    return json(200, { accepted, duplicates, rejected });
  }

  // ----- payments -----
  async function startPayment(p: Project, provider: PaymentProvider, purpose: "subscription" | "overage", usdCents: number, description: string, month = "") {
    const id = "pay_" + rand(8);
    const amountMinor = toMinor(usdCents, provider.currency, opts.rates);
    const co = await provider.createCheckout({ paymentId: id, amountMinor, description });
    const row: Row = { projectId: p.id, provider: provider.id, currency: provider.currency, usdCents, amountMinor, purpose, month, status: "pending", providerRef: co.providerRef, url: co.url, createdAt: now() };
    await store.put("payment", id, row);
    return { id, provider: provider.id, currency: provider.currency, amountMinor, usdCents, url: co.url, purpose };
  }

  async function settle(pay: Row & { id: string }, status: "paid" | "failed") {
    if (pay.status !== "pending") return; // a webhook can arrive twice
    await store.patch("payment", pay.id, { status, settledAt: now() });
    if (status !== "paid") return;
    const p = (await store.get("project", pay.projectId as string)) as Project | null;
    if (!p) return;
    if (pay.purpose === "subscription") {
      const start = Math.max(now(), p.paidUntil);
      await store.patch("project", p.id, { plan: "pro", paidUntil: start + PERIOD_MS, cancelAtEnd: false });
      await audit("payment", "plan.pro", p.id);
    }
  }

  /** The periodic job: lapses, renewals and overage invoices. Safe to run any number of times. */
  async function runBilling() {
    const t = now();
    const out = { lapsed: 0, renewals: 0, invoices: 0 };
    const projects = (await store.find("project", {}, 10_000)) as unknown as Project[];
    for (const p of projects) {
      if (p.plan !== "pro") continue;
      // Lapse: not paid up (plus grace), cancelled and over, or an overage unpaid too long.
      const unpaid = (await store.find("payment", { projectId: p.id, purpose: "overage", status: "pending" })).some((x) => (x.createdAt as number) + OVERAGE_UNPAID_MS < t);
      if (effectivePlan(p, t) === "free" || unpaid) {
        await store.patch("project", p.id, { plan: "free" });
        await audit("billing", unpaid ? "plan.lapsed.overage" : "plan.lapsed", p.id);
        out.lapsed++;
        continue;
      }
      // Overage for the month just ended, once.
      const month = previousMonth(t);
      if (await store.insertOnce("invoice", `${p.id}:${month}`, { projectId: p.id, month, at: t })) {
        const extra = overageCents(await usageCount(store, p.id, month));
        if (extra > 0) {
          await startPayment(p, providers.get("usd")!, "overage", extra, `KingsAuth wallet service transactions beyond ${PRO_INCLUDED} in ${month}`, month);
          out.invoices++;
        }
      }
      // Renewal request three days ahead, once per period.
      if (!p.cancelAtEnd && p.paidUntil - t < PAYMENT_GRACE_MS) {
        const pending = await store.find("payment", { projectId: p.id, purpose: "subscription", status: "pending" });
        if (!pending.some((x) => (x.createdAt as number) > p.paidUntil - 2 * PERIOD_MS)) {
          const pay = await startPayment(p, providers.get("usd")!, "subscription", PRO_MONTHLY_CENTS, "KingsAuth wallet service Pro, one month");
          const dev = await store.get("developer", p.developerId);
          if (dev) await mailer.send(dev.email as string, "Your wallet service plan renews soon", `The Pro plan for ${p.name} renews on ${new Date(p.paidUntil).toISOString().slice(0, 10)}. Pay here to keep it: ${pay.url}`).catch(() => {});
          out.renewals++;
        }
      }
    }
    return out;
  }

  const handler = async (req: Request): Promise<Response> => {
    try {
      return await route(req, new URL(req.url));
    } catch (err) {
      if (err instanceof HttpError) return fail(err.status, err.code, err.message);
      console.error("[wallet-service] error", err instanceof Error ? err.message : err);
      return fail(500, "internal_error", "Something went wrong. Try again.");
    }
  };
  return Object.assign(handler, { runBilling, entitlementFor });
}

class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}

export { PRO_OVERAGE_CENTS_PER_TX, PRO_MONTHLY_CENTS };
