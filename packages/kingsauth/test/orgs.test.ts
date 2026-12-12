// Organizations and permissions through the real package, with the memory
// store and with Postgres: units, invitations, roles.
import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { kingsAuth, memoryAdapter, type StoreAdapter } from "../src/index.ts";
import { pgAdapter } from "../src/adapters/index.ts";
import { freshDatabase, skipWithoutPostgres } from "./helpers/pg.ts";

const origin = "http://localhost:3000";

async function run(database: StoreAdapter) {
  const sent: any[] = [];
  const auth = kingsAuth({
    baseURL: origin, secret: "k".repeat(32), trustedOrigins: [origin], database,
    emailAndPassword: { enabled: true }, password: { breachCheck: false },
    email: { mailer: { send: async (m) => { sent.push(m); } } },
    emailVerification: { sendOnSignUp: true },
    organizations: { enabled: true }, maintenance: false,
  });
  const call = async (path: string, body?: object, cookie = "") => {
    const res = await auth.handler(new Request(origin + "/api/auth" + path, body === undefined
      ? { headers: { cookie } }
      : { method: "POST", headers: { origin, cookie, "content-type": "application/json" }, body: JSON.stringify(body) }));
    const set = res.headers.getSetCookie().map((c) => c.split(";")[0]).find((c) => c.startsWith("kingsauth.session="));
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, cookie: set };
  };
  const signUp = async (email: string) => {
    const r = await call("/sign-up/email", { email, password: "a long passphrase" });
    const link = sent.findLast((m) => m.kind === "verify-email" && m.to === email);
    await auth.handler(new Request(link.data.url));
    return { cookie: r.cookie!, id: r.body.user.id as string };
  };
  const ok = (r: { status: number; body: any }) => {
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body;
  };

  const owner = await signUp("owner@example.com");
  const org = ok(await call("/org/create", { name: "Lagos Zone", slug: "lagos-zone" }, owner.cookie)).organization;
  const group = ok(await call("/org/unit/create", { orgId: org.id, name: "Group 1" }, owner.cookie)).unit;
  const cell = ok(await call("/org/unit/create", { orgId: org.id, parentId: group.id, name: "Cell A" }, owner.cookie)).unit;

  ok(await call("/org/invite", { orgId: org.id, unitId: group.id, email: "ada@example.com", role: "admin" }, owner.cookie));
  const token = new URL(sent.findLast((m) => m.kind === "org-invitation").data.url).searchParams.get("token");
  const preview = ok(await call("/org/invitation?token=" + token));
  assert.equal(preview.invitation.unit.name, "Group 1");
  const ada = await signUp("ada@example.com");
  const joined = ok(await call("/org/invitation/accept", { token }, ada.cookie)).member;
  assert.equal(joined.unitId, group.id);

  // Ada looks after Group 1 and the cells under it, and nothing else.
  ok(await call("/org/unit/update", { orgId: org.id, unitId: cell.id, name: "Cell One" }, ada.cookie));
  assert.equal((await call("/org/update", { orgId: org.id, name: "Mine" }, ada.cookie)).body.error.code, "forbidden");
  const members = ok(await call(`/org/members?orgId=${org.id}&unitId=${group.id}`, undefined, ada.cookie)).members;
  assert.deepEqual(members.map((m: any) => m.user.email), ["ada@example.com"]);

  const list = ok(await call("/org/list", undefined, ada.cookie)).organizations;
  assert.equal(list.length, 1);
  assert.equal(list[0].memberships[0].role, "admin");
  return { auth, call, owner, ada, org, group, cell, ok, signUp, sent };
}

test("organizations, memory store", () => run(memoryAdapter()));

test("auth.can with roles from the auth file", async () => {
  const sent: any[] = [];
  const auth = kingsAuth({
    baseURL: origin, secret: "k".repeat(32), trustedOrigins: [origin], database: memoryAdapter(),
    emailAndPassword: { enabled: true }, password: { breachCheck: false },
    email: { mailer: { send: async (m) => { sent.push(m); } } },
    organizations: { enabled: true }, maintenance: false,
    permissions: { roles: { pastor: ["*"], singer: ["org:read", "song:read"], editor: ["post:*"] }, creatorRole: "pastor" },
  });
  const res = await auth.handler(new Request(origin + "/api/auth/sign-up/email", {
    method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ email: "ed@example.com", password: "a long passphrase" }),
  }));
  const user = (await res.json()).user;
  const cookie = res.headers.getSetCookie()[0].split(";")[0];
  assert.equal(await auth.can(user, "post:delete"), false);
  await auth.setRole(user.id, "editor");
  assert.equal(await auth.can(user, "post:delete"), true);
  assert.equal(await auth.can(user.id, "song:read"), false);
  const made = await auth.handler(new Request(origin + "/api/auth/org/create", {
    method: "POST", headers: { origin, cookie, "content-type": "application/json" }, body: JSON.stringify({ name: "Choir" }),
  }));
  const org = (await made.json()).organization;
  assert.equal(await auth.can(user, "song:delete", { orgId: org.id }), true);
  assert.deepEqual(await auth.check("nobody", "song:read", { orgId: org.id }), { allowed: false, reason: "no such user" });
  await assert.rejects(auth.can(user, "song:*"));
});

test("organizations, Postgres", { skip: skipWithoutPostgres }, async () => {
  const db = await freshDatabase();
  const pool = new pg.Pool({ connectionString: db.url });
  try {
    await run(pgAdapter(pool));
    const { rows } = await pool.query(`SELECT unit_id, role FROM "org_member" ORDER BY role DESC`);
    assert.equal(rows.length, 2);
    assert.equal(rows[0].unit_id, "");
    const inv = await pool.query(`SELECT count(*)::int AS n FROM "org_invitation"`);
    assert.equal(inv.rows[0].n, 0);
  } finally {
    await pool.end();
    await db.drop();
  }
});

test("a policy function can allow or deny anything, and is audited", async () => {
  const db = memoryAdapter();
  const asked: any[] = [];
  const auth = kingsAuth({
    baseURL: origin, secret: "k".repeat(32), trustedOrigins: [origin], database: db,
    emailAndPassword: { enabled: true }, password: { breachCheck: false },
    email: { mailer: { send: async () => {} } },
    organizations: { enabled: true }, maintenance: false,
    permissions: {
      policy: async (input) => {
        asked.push(input);
        if (input.action === "org:update") return { allow: false, reason: "frozen" };
        if (input.action === "report:read") return { allow: input.resource.public === true, reason: "public only" };
        if (input.action === "report:export") throw new Error("down");
      },
    },
  });
  const res = await auth.handler(new Request(origin + "/api/auth/sign-up/email", {
    method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ email: "ed@example.com", password: "a long passphrase" }),
  }));
  const user = (await res.json()).user;
  const cookie = res.headers.getSetCookie()[0].split(";")[0];
  const post = (path: string, body: object) => auth.handler(new Request(origin + "/api/auth" + path, {
    method: "POST", headers: { origin, cookie, "content-type": "application/json" }, body: JSON.stringify(body),
  }));
  const org = (await (await post("/org/create", { name: "Choir" })).json()).organization;
  const upd = await post("/org/update", { orgId: org.id, name: "New" });
  assert.equal(upd.status, 403);
  assert.equal(asked.at(-1).via, "route");
  assert.equal(asked.at(-1).allowedByRole, true);
  assert.deepEqual(await auth.check(user, "report:read", { public: true }), { allowed: true, reason: "allowed by policy: public only" });
  assert.equal(await auth.can(user, "report:read", { public: false }), false);
  assert.equal(await auth.can(user, "org:read", { orgId: org.id }), true);
  assert.deepEqual(await auth.check(user, "report:export"), { allowed: false, reason: "the policy function failed" });
  const audit = await db.findMany("audit_event", { where: { type: "policy.deny" }, limit: 10 });
  assert.ok(audit.some((a: any) => JSON.stringify(a.metadata).includes("frozen")));
});

async function apiKeys(database: StoreAdapter) {
  const auth = kingsAuth({
    baseURL: origin, secret: "k".repeat(32), trustedOrigins: [origin], database,
    emailAndPassword: { enabled: true }, password: { breachCheck: false },
    email: { mailer: { send: async () => {} } },
    organizations: { enabled: true }, apiKeys: { enabled: true }, maintenance: false,
    permissions: { roles: { owner: ["*"], editor: ["post:*"] } },
  });
  const res = await auth.handler(new Request(origin + "/api/auth/sign-up/email", {
    method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ email: "ed@example.com", password: "a long passphrase" }),
  }));
  const user = (await res.json()).user;
  const cookie = res.headers.getSetCookie()[0].split(";")[0];
  const post = async (path: string, body: object) => (await auth.handler(new Request(origin + "/api/auth" + path, {
    method: "POST", headers: { origin, cookie, "content-type": "application/json" }, body: JSON.stringify(body),
  }))).json();
  await auth.setRole(user.id, "editor");
  const mine = await post("/api-key/create", { name: "CI", permissions: ["post:read"], expiresInSeconds: 3600 });
  assert.match(mine.key, /^ka_[a-z2-9]{8}_/);
  assert.equal(await auth.can({ apiKey: mine.key }, "post:read"), true);
  assert.equal(await auth.can({ apiKey: mine.key }, "post:delete"), false);
  assert.equal(await auth.can({ apiKey: "" }, "post:read"), false);
  const info = await auth.verifyApiKey(mine.key);
  assert.equal(info?.userId, user.id);
  assert.equal(typeof info?.expiresAt, "number");

  const org = (await post("/org/create", { name: "Choir" })).organization;
  const orgKey = await post("/api-key/create", { name: "Sync", orgId: org.id, permissions: ["report:read"] });
  assert.equal(await auth.can({ apiKey: orgKey.key }, "report:read"), true);
  assert.equal((await auth.verifyApiKey(orgKey.key))?.orgId, org.id);
  assert.equal((await post("/api-key/revoke", { id: orgKey.apiKey.id })).status, "revoked");
  assert.equal(await auth.can({ apiKey: orgKey.key }, "report:read"), false);
  assert.equal(await auth.verifyApiKey(orgKey.key), null);
}

test("API keys, memory store", () => apiKeys(memoryAdapter()));

test("API keys, Postgres", { skip: skipWithoutPostgres }, async () => {
  const db = await freshDatabase();
  const pool = new pg.Pool({ connectionString: db.url });
  try {
    await apiKeys(pgAdapter(pool));
    const { rows } = await pool.query(`SELECT prefix, key_hash, revoked_at FROM "api_key" ORDER BY created_at`);
    assert.equal(rows.length, 2);
    assert.ok(rows[1].revoked_at instanceof Date);
  } finally {
    await pool.end();
    await db.drop();
  }
});
