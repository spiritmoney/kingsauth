import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, createPublicKey } from "node:crypto";
import { createApp } from "../src/app.ts";
import { check, developmentKey } from "../src/entitlement.ts";
import { memoryStore } from "../src/store.ts";
import { stubProvider, stubSignature } from "../src/payments.ts";
import { FREE_QUOTA, PAYMENT_GRACE_MS, PERIOD_MS, overageCents } from "../src/billing.ts";

const dev = developmentKey();
const pub = { dev: createPublicKey(dev.key) };

function setup() {
  const clock = { t: Date.UTC(2027, 2, 10, 12, 0, 0) };
  const mails: { to: string; subject: string; text: string }[] = [];
  const store = memoryStore();
  const app = createApp({
    store, signer: dev, adminToken: "admin-secret", dashboardToken: "dash-secret", now: () => clock.t, region: "test",
    mailer: { async send(to, subject, text) { mails.push({ to, subject, text }); } },
    providers: [stubProvider("usd", "hook"), stubProvider("ngn", "hook"), stubProvider("espees", "hook")],
    rates: { ngn: 1500, espees: 2 },
  });
  const call = async (method: string, path: string, opts: { token?: string; body?: unknown; headers?: Record<string, string>; raw?: string } = {}) => {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    const body = opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined);
    const res = await app(new Request("https://wallet.test" + path, { method, headers, body }));
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* html */ }
    return { status: res.status, json, text, res };
  };
  const signIn = async (email = "ada@example.com") => {
    await call("POST", "/v1/signup", { body: { email } });
    const code = /code is (\d{6})/.exec(mails.at(-1)!.text)![1];
    const r = await call("POST", "/v1/login", { body: { email, code } });
    assert.equal(r.status, 200);
    return r.json.token as string;
  };
  const newProject = async (token: string, name = "App") => {
    const r = await call("POST", "/v1/projects", { token, body: { name } });
    assert.equal(r.status, 201);
    return { id: r.json.project.id as string, key: r.json.apiKey as string };
  };
  // What the engine sends (see engine/wallet/service/usage.go).
  const report = (p: { id: string; key: string }, events: unknown[], at = clock.t, mutate?: (sig: string) => string) => {
    const secret = p.key.split("_")[2];
    const signing = createHash("sha256").update("kingsauth usage v1\0" + secret).digest();
    const body = JSON.stringify({ events });
    const sig = createHmac("sha256", signing).update(`${at}.${body}`).digest("hex");
    return call("POST", "/v1/usage", { raw: body, headers: { "x-kingsauth-project": p.id, "x-kingsauth-signature": mutate ? mutate(`t=${at},v1=${sig}`) : `t=${at},v1=${sig}` } });
  };
  const events = (n: number, prefix = "tx", at = clock.t) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, at, kind: "send" }));
  const entitlement = async (p: { key: string }) => {
    const r = await call("POST", "/v1/entitlement", { token: p.key });
    assert.equal(r.status, 200);
    return check(r.json.entitlement, pub)!;
  };
  const pay = async (projectId: string, token: string, provider = "usd") => {
    const r = await call("POST", `/v1/projects/${projectId}/plan`, { token, body: { plan: "pro", provider } });
    assert.equal(r.status, 200, r.text);
    return r.json.payment;
  };
  const webhook = (provider: string, providerRef: string, status = "paid", secret = "hook") => {
    const raw = JSON.stringify({ providerRef, status });
    return call("POST", `/v1/payments/${provider}/webhook`, { raw, headers: { "x-stub-signature": stubSignature(secret, raw) } });
  };
  return { call, mails, clock, store, app, signIn, newProject, report, events, entitlement, pay, webhook };
}

test("sign up with an email code: the same answer for every address, five tries, one code at a time", async () => {
  const s = setup();
  const a = await s.call("POST", "/v1/signup", { body: { email: "ada@example.com" } });
  const b = await s.call("POST", "/v1/signup", { body: { email: "new@example.com" } });
  assert.deepEqual([a.status, a.json], [b.status, b.json]);
  assert.equal((await s.call("POST", "/v1/signup", { body: { email: "nope" } })).status, 400);
  const code = /code is (\d{6})/.exec(s.mails[0].text)![1];
  const wrong = code === "000000" ? "000001" : "000000";
  for (let i = 0; i < 5; i++) assert.equal((await s.call("POST", "/v1/login", { body: { email: "ada@example.com", code: wrong } })).status, 400);
  assert.equal((await s.call("POST", "/v1/login", { body: { email: "ada@example.com", code } })).status, 400, "the code is dead after five tries");
  // A second request inside a minute sends nothing new.
  const before = s.mails.length;
  await s.call("POST", "/v1/signup", { body: { email: "ada@example.com" } });
  assert.equal(s.mails.length, before);
  s.clock.t += 61_000;
  await s.call("POST", "/v1/signup", { body: { email: "ada@example.com" } });
  assert.equal(s.mails.length, before + 1);
  const fresh = /code is (\d{6})/.exec(s.mails.at(-1)!.text)![1];
  const ok = await s.call("POST", "/v1/login", { body: { email: "ada@example.com", code: fresh } });
  assert.equal(ok.status, 200);
  assert.equal((await s.call("POST", "/v1/login", { body: { email: "ada@example.com", code: fresh } })).status, 400, "a code works once");
  assert.equal((await s.call("GET", "/v1/me", { token: ok.json.token })).json.developer.email, "ada@example.com");
  assert.equal((await s.call("GET", "/v1/me")).status, 401);
});

test("projects: the key is shown once, kept as a hash, and belongs to its developer", async () => {
  const s = setup();
  const ada = await s.signIn();
  const p = await s.newProject(ada);
  assert.match(p.key, /^kwp_prj[0-9a-f]+_[0-9a-f]{40}$/);
  const list = await s.call("GET", "/v1/projects", { token: ada });
  assert.equal(list.json.projects.length, 1);
  assert.ok(!JSON.stringify(list.json).includes(p.key.split("_")[2]), "the secret is not shown again");
  assert.ok(!JSON.stringify(await s.store.find("project", {})).includes(p.key.split("_")[2]), "the secret is not stored");
  const bob = await s.signIn("bob@example.com");
  assert.equal((await s.call("GET", `/v1/projects/${p.id}`, { token: bob })).status, 404);
  assert.equal((await s.call("POST", `/v1/projects/${p.id}/rotate-key`, { token: bob })).status, 404);
  const rotated = await s.call("POST", `/v1/projects/${p.id}/rotate-key`, { token: ada });
  assert.equal((await s.call("POST", "/v1/entitlement", { token: p.key })).status, 401, "the old key stopped working");
  assert.equal((await s.call("POST", "/v1/entitlement", { token: rotated.json.apiKey })).status, 200);
  assert.equal((await s.report(p, s.events(1))).status, 401, "reports signed with the old key stopped too");
});

test("usage: signed, idempotent, per month, and only for the project's own key", async () => {
  const s = setup();
  const p = await s.newProject(await s.signIn());
  const r1 = await s.report(p, s.events(3));
  assert.deepEqual(r1.json, { accepted: 3, duplicates: 0, rejected: 0 });
  assert.deepEqual((await s.report(p, s.events(3))).json, { accepted: 0, duplicates: 3, rejected: 0 }, "a repeated report counts once");
  assert.deepEqual((await s.report(p, [...s.events(3), ...s.events(2, "more")])).json, { accepted: 2, duplicates: 3, rejected: 0 });
  const usage = await s.call("GET", "/v1/usage", { token: p.key });
  assert.equal(usage.json.usage.count, 5);
  // Bad signatures, old timestamps, other projects.
  assert.equal((await s.report(p, s.events(1, "x"), s.clock.t, (sig) => sig.slice(0, -1) + (sig.endsWith("0") ? "1" : "0"))).status, 401);
  assert.equal((await s.report(p, s.events(1, "y"), s.clock.t - 6 * 60_000)).status, 401);
  const other = await s.newProject(await s.signIn("bob@example.com"));
  const forged = await s.report({ id: other.id, key: p.key }, s.events(1, "z"));
  assert.equal(forged.status, 401, "one project's key cannot report for another");
  assert.equal((await s.call("POST", "/v1/usage", { raw: "{}" })).status, 401);
  // Events from far away in time, or malformed, are rejected, not counted.
  const odd = await s.report(p, [{ id: "a", at: s.clock.t + 3_600_000, kind: "send" }, { id: "b c", at: s.clock.t, kind: "send" }, { id: "old", at: s.clock.t - 40 * 86_400_000, kind: "send" }]);
  assert.deepEqual(odd.json, { accepted: 0, duplicates: 0, rejected: 3 });
  // Events land in the month they happened.
  await s.report(p, [{ id: "feb", at: Date.UTC(2027, 1, 20), kind: "send" }]);
  const feb = await s.call("GET", `/v1/projects/${p.id}/usage?month=2027-02`, { token: await s.signIn() });
  assert.equal(feb.json.count, 1);
  assert.equal((await s.call("GET", `/v1/projects/${p.id}/usage?month=2027-13`, { token: await s.signIn() })).status, 400);
});

test("the free plan allows 1,000 transactions a month, then the entitlement says blocked", async () => {
  const s = setup();
  const p = await s.newProject(await s.signIn());
  let e = await s.entitlement(p);
  assert.deepEqual([e.plan, e.features, e.blocked ?? false], ["free", [], false]);
  assert.equal(e.project, p.id);
  assert.equal(e.expiresAt - e.issuedAt, 24 * 3600 * 1000);
  for (let i = 0; i < 2; i++) await s.report(p, s.events(500, `b${i}-`));
  e = await s.entitlement(p);
  assert.equal(e.blocked, true);
  assert.equal(e.reason, "quota");
  // Next month starts clean.
  s.clock.t = Date.UTC(2027, 3, 1, 0, 1);
  assert.equal((await s.entitlement(p)).blocked ?? false, false);
  assert.equal(FREE_QUOTA, 1000);
});

test("Pro: paid through a provider, the same price in every currency, and lapses after the grace", async () => {
  const s = setup();
  const ada = await s.signIn();
  const p = await s.newProject(ada);
  const usd = await s.pay(p.id, ada, "usd");
  const ngn = await s.pay(p.id, ada, "ngn");
  const esp = await s.pay(p.id, ada, "espees");
  assert.equal(usd.amountMinor, 2900);                // US$29.00 in cents
  assert.equal(ngn.amountMinor, 29 * 1500 * 100);     // the same price at the operator's rate, in kobo
  assert.equal(esp.amountMinor, 29 * 2 * 100);
  assert.equal(usd.usdCents, ngn.usdCents);
  assert.equal((await s.call("POST", `/v1/projects/${p.id}/plan`, { token: ada, body: { plan: "pro", provider: "card" } })).status, 400);

  // A webhook that is not signed by the provider changes nothing.
  assert.equal((await s.webhook("usd", usd.id.replace("pay_", "usd_pay_"), "paid", "wrong")).status, 400);
  assert.equal((await s.entitlement(p)).plan, "free");
  assert.equal((await s.webhook("usd", `usd_${usd.id}`)).status, 200);
  let e = await s.entitlement(p);
  assert.deepEqual([e.plan, e.features], ["pro", ["paymaster", "feeToken", "sessionKeys"]]);
  // The same webhook twice does not extend it twice.
  await s.webhook("usd", `usd_${usd.id}`);
  const view = await s.call("GET", `/v1/projects/${p.id}`, { token: ada });
  assert.equal(view.json.project.paidUntil, s.clock.t + PERIOD_MS);
  // Beyond 1,000 transactions is never blocked on Pro.
  for (let i = 0; i < 3; i++) await s.report(p, s.events(500, `p${i}-`));
  assert.equal((await s.entitlement(p)).blocked ?? false, false);

  // Payment lapses: after the period and the grace, entitlements are free ones.
  s.clock.t += PERIOD_MS + PAYMENT_GRACE_MS - 60_000;
  assert.equal((await s.entitlement(p)).plan, "pro");
  s.clock.t += 120_000;
  e = await s.entitlement(p);
  assert.deepEqual([e.plan, e.features], ["free", []]);
  const run = await s.app.runBilling();
  assert.equal(run.lapsed, 1);
  const later = await s.signIn(); // the earlier sign-in is a month old
  assert.equal((await s.call("GET", `/v1/projects/${p.id}`, { token: later })).json.project.plan, "free");
  // Paying again brings it back.
  const again = await s.pay(p.id, later);
  await s.webhook("usd", `usd_${again.id}`);
  assert.equal((await s.entitlement(p)).plan, "pro");
});

test("billing: the first 1,000 are included, the rest cost US$0.005 each, invoiced once", async () => {
  assert.equal(overageCents(1000), 0);
  assert.equal(overageCents(1001), 1);       // 0.5 cent rounds up to a cent
  assert.equal(overageCents(3000), 1000);    // 2,000 x 0.5 cent = US$10
  const s = setup();
  const ada = await s.signIn();
  const p = await s.newProject(ada);
  await s.webhook("usd", `usd_${(await s.pay(p.id, ada)).id}`);
  for (let i = 0; i < 6; i++) await s.report(p, s.events(500, `m${i}-`));
  s.clock.t = Date.UTC(2027, 3, 2, 12); // April: March is complete
  await s.store.patch("project", p.id, { paidUntil: s.clock.t + 20 * 86_400_000 });
  const run = await s.app.runBilling();
  assert.equal(run.invoices, 1);
  const [invoice] = await s.store.find("payment", { projectId: p.id, purpose: "overage" });
  assert.equal(invoice.usdCents, 1000);
  assert.equal((await s.app.runBilling()).invoices, 0, "the same month is not invoiced twice");
  // An overage left unpaid for too long ends Pro.
  s.clock.t += 15 * 86_400_000;
  await s.store.patch("project", p.id, { paidUntil: s.clock.t + 20 * 86_400_000 });
  assert.equal((await s.app.runBilling()).lapsed, 1);
  assert.equal((await s.entitlement(p)).plan, "free");
});

test("renewals: three days ahead the developer gets a payment link, once", async () => {
  const s = setup();
  const ada = await s.signIn();
  const p = await s.newProject(ada);
  await s.webhook("usd", `usd_${(await s.pay(p.id, ada)).id}`);
  const before = s.mails.length;
  s.clock.t += PERIOD_MS - 2 * 86_400_000;
  assert.equal((await s.app.runBilling()).renewals, 1);
  assert.match(s.mails.at(-1)!.text, /stub:\/\/usd\/checkout\//);
  assert.equal(s.mails.length, before + 1);
  assert.equal((await s.app.runBilling()).renewals, 0);
  // Cancelling keeps Pro to the end of the paid period, then no grace.
  await s.call("POST", `/v1/projects/${p.id}/plan`, { token: ada, body: { plan: "free" } });
  s.clock.t += 3 * 86_400_000;
  assert.equal((await s.entitlement(p)).plan, "free");
});

test("kill switches: per project and global; Pro goes off, nothing else is promised", async () => {
  const s = setup();
  const ada = await s.signIn();
  const p = await s.newProject(ada);
  const q = await s.newProject(ada, "Other");
  for (const x of [p, q]) await s.webhook("usd", `usd_${(await s.pay(x.id, ada)).id}`);
  const admin = { token: "admin-secret" };
  assert.equal((await s.call("POST", "/v1/admin/kill", { body: { scope: p.id, on: true } })).status, 401);
  assert.equal((await s.call("POST", "/v1/admin/kill", { token: "nope", body: { scope: p.id, on: true } })).status, 401);
  await s.call("POST", "/v1/admin/kill", { ...admin, body: { scope: p.id, on: true } });
  let e = await s.entitlement(p);
  assert.deepEqual([e.plan, e.features, e.reason, e.blocked ?? false], ["free", [], "disabled", false], "disabled never blocks sends");
  assert.equal((await s.entitlement(q)).plan, "pro");
  assert.equal((await s.report(p, s.events(1))).status, 403);
  assert.equal((await s.report(q, s.events(1))).status, 200);
  await s.call("POST", "/v1/admin/kill", { ...admin, body: { scope: p.id, on: false } });
  assert.equal((await s.entitlement(p)).plan, "pro");

  await s.call("POST", "/v1/admin/kill", { ...admin, body: { scope: "global", on: true, reason: "incident" } });
  assert.equal((await s.entitlement(q)).features.length, 0);
  assert.equal((await s.call("POST", "/v1/signup", { body: { email: "new@example.com" } })).status, 503);
  assert.equal((await s.call("POST", "/v1/projects", { token: ada, body: { name: "x" } })).status, 503);
  const health = await s.call("GET", "/health");
  assert.equal(health.json.killSwitch, true);
  await s.call("POST", "/v1/admin/kill", { ...admin, body: { scope: "global", on: false } });
  assert.equal((await s.entitlement(q)).plan, "pro");
});

test("health and status pages", async () => {
  const s = setup();
  const h = await s.call("GET", "/health");
  assert.deepEqual([h.status, h.json.ok, h.json.store, h.json.signer], [200, true, "ok", "dev"]);
  const page = await s.call("GET", "/status");
  assert.equal(page.status, 200);
  assert.match(page.text, /development key: not for production/);
  const home = await s.call("GET", "/");
  assert.match(home.text, /1,000 wallet transactions a month/);
  assert.match(home.text, /US\$29 a month/);
  assert.match(home.res.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
});

test("the admin routes are off without a token", async () => {
  const app = createApp({ store: memoryStore(), signer: dev, mailer: { async send() {} }, providers: [], rates: { ngn: 1, espees: 1 } });
  const res = await app(new Request("https://wallet.test/v1/admin/status", { headers: { authorization: "Bearer " } }));
  assert.equal(res.status, 401);
});

// ----- the hosted dashboard speaks for developers it has signed in -----

test("dashboard: only with its token and a valid developer id; the developer is made on first use", async () => {
  const s = setup();
  const as = (id: string, extra: Record<string, string> = {}) => ({ token: "dash-secret", headers: { "x-kingsauth-developer": id, ...extra } });
  assert.equal((await s.call("GET", "/v1/me", { token: "wrong", headers: { "x-kingsauth-developer": "kd_u1" } })).status, 401);
  assert.equal((await s.call("GET", "/v1/me", { token: "dash-secret", headers: { "x-kingsauth-developer": "dev_u1" } })).status, 401);
  assert.equal((await s.call("GET", "/v1/me", { token: "dash-secret" })).status, 401);
  const me = await s.call("GET", "/v1/me", as("kd_u1"));
  assert.equal(me.status, 200);
  assert.deepEqual(me.json.developer, { id: "kd_u1", email: "" }); // a person who signed in with KingsChat may have no email
  const withEmail = await s.call("GET", "/v1/me", as("kd_u2", { "x-kingsauth-email": "Ruth@Example.com" }));
  assert.equal(withEmail.json.developer.email, "ruth@example.com");
});

test("dashboard: without DASHBOARD_TOKEN set, the way in is off", async () => {
  const app = createApp({
    store: memoryStore(), signer: dev, mailer: { async send() {} }, providers: [], rates: { ngn: 1, espees: 1 },
  });
  const r = await app(new Request("https://wallet.test/v1/me", { headers: { authorization: "Bearer undefined", "x-kingsauth-developer": "kd_u1" } }));
  assert.equal(r.status, 401);
});

test("projects can be renamed and deleted, only by their developer", async () => {
  const s = setup();
  const a = { token: "dash-secret", headers: { "x-kingsauth-developer": "kd_a" } };
  const b = { token: "dash-secret", headers: { "x-kingsauth-developer": "kd_b" } };
  const made = await s.call("POST", "/v1/projects", { ...a, body: { name: "Notes" } });
  const id = made.json.project.id as string;
  const key = made.json.apiKey as string;
  assert.equal((await s.call("PATCH", `/v1/projects/${id}`, { ...b, body: { name: "Mine now" } })).status, 404);
  assert.equal((await s.call("PATCH", `/v1/projects/${id}`, { ...a, body: { name: "" } })).status, 400);
  const renamed = await s.call("PATCH", `/v1/projects/${id}`, { ...a, body: { name: "Notes app" } });
  assert.equal(renamed.json.project.name, "Notes app");
  await s.report({ id, key }, s.events(3));
  assert.equal((await s.call("DELETE", `/v1/projects/${id}`, b)).status, 404);
  assert.equal((await s.call("DELETE", `/v1/projects/${id}`, a)).status, 200);
  assert.equal((await s.call("GET", "/v1/projects", a)).json.projects.length, 0);
  assert.equal((await s.call("POST", "/v1/entitlement", { token: key })).status, 401, "a deleted project's key must stop working");
  assert.equal(await s.store.count("usage", { projectId: id }), 0);
});

test("keys: several per project, each shown once, each revocable, usage signed by any live key", async () => {
  const s = setup();
  const a = { token: "dash-secret", headers: { "x-kingsauth-developer": "kd_a" } };
  const made = await s.call("POST", "/v1/projects", { ...a, body: { name: "Notes" } });
  const id = made.json.project.id as string;
  const first = { id, key: made.json.apiKey as string };
  const second = await s.call("POST", `/v1/projects/${id}/keys`, { ...a, body: { name: "CI" } });
  assert.equal(second.status, 201);
  const secondKey = { id, key: second.json.apiKey as string };
  const list = await s.call("GET", `/v1/projects/${id}/keys`, a);
  assert.deepEqual(list.json.keys.map((k: any) => k.name), ["Default key", "CI"]);
  assert.ok(!JSON.stringify(list.json).includes(secondKey.key.split("_")[2]), "a key is never shown again");
  for (const k of [first, secondKey]) {
    assert.equal((await s.call("POST", "/v1/entitlement", { token: k.key })).status, 200);
    assert.equal((await s.report(k, s.events(1, "k" + k.key.slice(-4)))).json.accepted, 1);
  }
  assert.equal((await s.call("DELETE", `/v1/projects/${id}/keys/${second.json.key.id}`, a)).status, 200);
  assert.equal((await s.call("POST", "/v1/entitlement", { token: secondKey.key })).status, 401);
  assert.equal((await s.report(secondKey, s.events(1, "late"))).status, 401);
  assert.equal((await s.call("DELETE", `/v1/projects/${id}/keys/nope`, a)).status, 404);
  assert.equal((await s.call("DELETE", `/v1/projects/${id}/keys/default`, a)).status, 200);
  assert.equal((await s.call("POST", "/v1/entitlement", { token: first.key })).status, 401);
  assert.equal((await s.call("GET", `/v1/projects/${id}/keys`, a)).json.keys.length, 0);
});

test("the owner's switch: off and on by the developer, but not over the operator's", async () => {
  const s = setup();
  const a = { token: "dash-secret", headers: { "x-kingsauth-developer": "kd_a" } };
  const made = await s.call("POST", "/v1/projects", { ...a, body: { name: "Notes" } });
  const id = made.json.project.id as string;
  const off = await s.call("POST", `/v1/projects/${id}/kill`, { ...a, body: { on: true } });
  assert.deepEqual([off.json.project.disabled, off.json.project.disabledBy], [true, "owner"]);
  assert.equal((await s.entitlement({ key: made.json.apiKey })).reason, "disabled");
  const on = await s.call("POST", `/v1/projects/${id}/kill`, { ...a, body: { on: false } });
  assert.equal(on.json.project.disabled, false);
  // The operator's switch wins.
  await s.call("POST", "/v1/admin/kill", { token: "admin-secret", body: { scope: id, on: true } });
  assert.equal((await s.call("GET", `/v1/projects/${id}`, a)).json.project.disabledBy, "operator");
  const refused = await s.call("POST", `/v1/projects/${id}/kill`, { ...a, body: { on: false } });
  assert.equal(refused.status, 403);
  assert.equal(refused.json.error.code, "operator_switch");
  await s.call("POST", "/v1/admin/kill", { token: "admin-secret", body: { scope: id, on: false } });
  assert.equal((await s.call("GET", `/v1/projects/${id}`, a)).json.project.disabled, false);
});

test("entitlement status for a developer: the plan and whether sends are blocked", async () => {
  const s = setup();
  const a = { token: "dash-secret", headers: { "x-kingsauth-developer": "kd_a" } };
  const made = await s.call("POST", "/v1/projects", { ...a, body: { name: "Notes" } });
  const id = made.json.project.id as string;
  const e = await s.call("GET", `/v1/projects/${id}/entitlement`, a);
  assert.equal(e.json.entitlement.plan, "free");
  assert.equal(e.json.entitlement.blocked, false);
  assert.ok(e.json.entitlement.expiresAt > e.json.entitlement.issuedAt);
  for (let i = 0; i < 2; i++) await s.report({ id, key: made.json.apiKey }, s.events(500, `b${i}-`));
  const full = await s.call("GET", `/v1/projects/${id}/entitlement`, a);
  assert.deepEqual([full.json.entitlement.blocked, full.json.entitlement.reason], [true, "quota"]);
});
