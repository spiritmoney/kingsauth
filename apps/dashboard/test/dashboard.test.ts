import { test } from "node:test";
import assert from "node:assert/strict";
import { baseURL, browser, stack } from "./helpers.ts";

async function owner(s = stack(), email = "ada@example.com") {
  const b = browser(s.handler);
  await b.signUp(email, "Ada");
  return { s, b };
}
const newProject = async (b: ReturnType<typeof browser>, name = "Notes app") => {
  const r = await b.call("POST", "/dash/projects", { name });
  assert.equal(r.status, 201, r.text);
  return { id: r.json.project.id as string, key: r.json.apiKey as string, orgId: r.json.project.orgId as string };
};

test("every dashboard route needs a signed-in person; the screens and fonts are served", async () => {
  const s = stack();
  const b = browser(s.handler);
  assert.equal((await b.call("GET", "/dash/projects")).status, 401);
  assert.equal((await b.call("POST", "/dash/projects", { name: "x" })).status, 401);
  assert.deepEqual((await b.call("GET", "/dash/me")).json, { user: null });
  const cfg = await b.call("GET", "/dash/config");
  assert.deepEqual([cfg.json.kingschat, cfg.json.paymentsLive], [false, false]);
  const page = await b.call("GET", "/");
  assert.equal(page.status, 200);
  assert.match(page.text, /<html lang="en"/);
  assert.match(page.headers.get("content-security-policy")!, /default-src 'self'/);
  assert.equal((await b.call("GET", "/projects/prj1234")).status, 200, "a route of the screens answers with the page");
  const font = await b.call("GET", "/ds/fonts/Inter-Latin.woff2");
  assert.equal(font.status, 200);
  assert.equal(font.headers.get("content-type"), "font/woff2");
  const tokens = await b.call("GET", "/ds/tokens.css");
  assert.equal(tokens.status, 200);
  assert.match(tokens.text, /--bg:#0a0a0a/);
  assert.equal((await b.call("GET", "/tokens.css")).status, 404, "there is one copy of the tokens, under /ds");
  assert.equal((await b.call("GET", "/ds/logos/kingsauth-mark-white.svg")).headers.get("content-type"), "image/svg+xml");
  assert.equal((await b.call("GET", "/../package.json")).status, 404);
  assert.equal((await b.call("GET", "/ds/../../package.json")).status, 404);
});

test("posts must come from the dashboard's own origin", async () => {
  const { b } = await owner();
  const r = await b.call("POST", "/dash/projects", { name: "x" }, { origin: "https://evil.example" });
  assert.equal(r.status, 403);
  assert.equal(r.json.error.code, "origin_not_trusted");
});

test("projects: create, list with usage, rename, delete", async () => {
  const { s, b } = await owner();
  assert.deepEqual((await b.call("GET", "/dash/projects")).json.projects, []);
  assert.equal((await b.call("POST", "/dash/projects", { name: "" })).status, 400);
  const p = await newProject(b);
  assert.match(p.key, /^kwp_prj[0-9a-f]+_[0-9a-f]{40}$/);

  const list = (await b.call("GET", "/dash/projects")).json.projects;
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].name, list[0].plan, list[0].usage.count, list[0].usage.included, list[0].role], ["Notes app", "free", 0, 1000, "owner"]);
  assert.ok(!JSON.stringify(list).includes(p.key.split("_")[2]), "the key is never listed");

  const renamed = await b.call("PATCH", `/dash/projects/${p.id}`, { name: "Notes" });
  assert.equal(renamed.json.project.name, "Notes");
  assert.equal((await b.call("PATCH", `/dash/projects/${p.id}`, { name: " " })).status, 400);

  const gone = await b.call("DELETE", `/dash/projects/${p.id}`);
  assert.equal(gone.status, 200);
  assert.deepEqual((await b.call("GET", "/dash/projects")).json.projects, []);
  assert.equal((await b.call("GET", `/dash/projects/${p.id}`)).status, 404);
  assert.equal(await s.walletStore.count("project", {}), 0);
  assert.equal((await s.wallet(new Request("http://w/v1/entitlement", { method: "POST", headers: { authorization: `Bearer ${p.key}` } }))).status, 401);
});

test("API keys: made on demand, shown once, revoked", async () => {
  const { b } = await owner();
  const p = await newProject(b);
  const made = await b.call("POST", `/dash/projects/${p.id}/keys`, { name: "CI" });
  assert.equal(made.status, 201);
  assert.match(made.json.apiKey, /^kwp_/);
  const detail = (await b.call("GET", `/dash/projects/${p.id}`)).json;
  assert.deepEqual(detail.keys.map((k: any) => k.name), ["Default key", "CI"]);
  assert.ok(!JSON.stringify(detail).includes(made.json.apiKey.split("_")[2]));
  const revoked = await b.call("DELETE", `/dash/projects/${p.id}/keys/${made.json.key.id}`);
  assert.equal(revoked.status, 200);
  assert.deepEqual((await b.call("GET", `/dash/projects/${p.id}`)).json.keys.map((k: any) => k.name), ["Default key"]);
  assert.equal((await b.call("DELETE", `/dash/projects/${p.id}/keys/nope`)).status, 404);
});

test("usage this month against the 1,000 free, and the plan and entitlement", async () => {
  const { s, b } = await owner();
  const p = await newProject(b);
  const month = new Date().toISOString().slice(0, 7);
  for (let i = 0; i < 250; i++) await s.walletStore.put("usage", `${p.id}:e${i}`, { projectId: p.id, month, at: Date.now(), kind: "send" });
  const d = (await b.call("GET", `/dash/projects/${p.id}`)).json;
  assert.deepEqual([d.project.usage.count, d.project.usage.included, d.project.usage.month], [250, 1000, month]);
  assert.deepEqual([d.project.plan, d.entitlement.plan, d.entitlement.blocked], ["free", "free", false]);
  for (let i = 250; i < 1000; i++) await s.walletStore.put("usage", `${p.id}:e${i}`, { projectId: p.id, month, at: Date.now(), kind: "send" });
  const full = (await b.call("GET", `/dash/projects/${p.id}`)).json;
  assert.deepEqual([full.entitlement.blocked, full.entitlement.reason], [true, "quota"]);
});

test("upgrade goes to the payment interface, which is marked not live", async () => {
  const { b } = await owner();
  const p = await newProject(b);
  const r = await b.call("POST", `/dash/projects/${p.id}/upgrade`, { provider: "usd" });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.paymentsLive, false);
  assert.equal(r.json.payment.usdCents, 2900);
  assert.equal(r.json.payment.provider, "usd");
  assert.equal((await b.call("GET", `/dash/projects/${p.id}`)).json.paymentsLive, false);
});

test("the kill switch: off and on, and the operator's switch cannot be undone from here", async () => {
  const { s, b } = await owner();
  const p = await newProject(b);
  const off = await b.call("POST", `/dash/projects/${p.id}/kill`, { on: true });
  assert.deepEqual([off.json.project.disabled, off.json.project.disabledBy], [true, "owner"]);
  assert.equal((await b.call("GET", `/dash/projects/${p.id}`)).json.entitlement.reason, "disabled");
  assert.equal((await b.call("POST", `/dash/projects/${p.id}/kill`, { on: false })).json.project.disabled, false);
  await s.wallet(new Request("http://w/v1/admin/kill", { method: "POST", headers: { authorization: "Bearer admin-token" }, body: JSON.stringify({ scope: p.id, on: true }) }));
  const refused = await b.call("POST", `/dash/projects/${p.id}/kill`, { on: false });
  assert.equal(refused.status, 403);
  assert.equal(refused.json.error.code, "operator_switch");
});

test("a team: strangers see nothing, roles decide what each person may do", async () => {
  const { s, b: ada } = await owner();
  const p = await newProject(ada);
  const bola = browser(s.handler);
  await bola.signUp("bola@example.com", "Bola");
  // A stranger learns nothing, not even that the project exists.
  for (const [m, path] of [["GET", `/dash/projects/${p.id}`], ["PATCH", `/dash/projects/${p.id}`], ["DELETE", `/dash/projects/${p.id}`], ["GET", `/dash/projects/${p.id}/team`]]) {
    assert.equal((await bola.call(m, path, m === "PATCH" ? { name: "x" } : undefined)).status, 404, `${m} ${path}`);
  }
  assert.deepEqual((await bola.call("GET", "/dash/projects")).json.projects, []);

  // Ada invites Bola as a viewer; Bola signs up first, confirms the email, then accepts.
  const inv = await ada.call("POST", `/dash/projects/${p.id}/team/invite`, { email: "bola@example.com", role: "viewer" });
  assert.equal(inv.status, 200, inv.text);
  const link = /https?:\/\/\S+accept-invitation\?token=[\w-]+/.exec(s.mails.at(-1)!.text)![0];
  const token = new URL(link).searchParams.get("token")!;
  assert.equal((await bola.call("GET", `/api/auth/org/invitation?token=${token}`)).json.invitation.role, "viewer");
  await s.database.update("user", { email: "bola@example.com" }, { emailVerified: true });
  assert.equal((await bola.call("POST", "/api/auth/org/invitation/accept", { token })).status, 200);

  // A viewer reads, and cannot change anything.
  assert.equal((await bola.call("GET", `/dash/projects/${p.id}`)).json.can.write, false);
  assert.equal((await bola.call("GET", "/dash/projects")).json.projects.length, 1);
  for (const [m, path, body] of [["PATCH", `/dash/projects/${p.id}`, { name: "x" }], ["POST", `/dash/projects/${p.id}/keys`, { name: "k" }], ["POST", `/dash/projects/${p.id}/kill`, { on: true }],
    ["POST", `/dash/projects/${p.id}/upgrade`, {}], ["DELETE", `/dash/projects/${p.id}`, undefined], ["POST", `/dash/projects/${p.id}/team/invite`, { email: "c@example.com", role: "viewer" }]] as const) {
    assert.equal((await bola.call(m, path, body)).status, 403, `${m} ${path}`);
  }
  const team = (await ada.call("GET", `/dash/projects/${p.id}/team`)).json;
  assert.deepEqual(team.members.map((x: any) => x.role).sort(), ["owner", "viewer"]);
  const bolaMember = team.members.find((x: any) => x.role === "viewer");

  // Promoted to developer: may write, still not bill or delete.
  assert.equal((await ada.call("POST", `/dash/projects/${p.id}/team/role`, { memberId: bolaMember.id, role: "developer" })).status, 200);
  assert.equal((await bola.call("POST", `/dash/projects/${p.id}/keys`, { name: "bola's" })).status, 201);
  assert.equal((await bola.call("PATCH", `/dash/projects/${p.id}`, { name: "Renamed by Bola" })).status, 200);
  assert.equal((await bola.call("POST", `/dash/projects/${p.id}/upgrade`, {})).status, 403);
  assert.equal((await bola.call("DELETE", `/dash/projects/${p.id}`)).status, 403);

  // Removed: gone again.
  assert.equal((await ada.call("POST", `/dash/projects/${p.id}/team/remove`, { memberId: bolaMember.id })).status, 200);
  assert.equal((await bola.call("GET", `/dash/projects/${p.id}`)).status, 404);
  // The last owner stays.
  const owners = (await ada.call("GET", `/dash/projects/${p.id}/team`)).json.members;
  assert.equal((await ada.call("POST", `/dash/projects/${p.id}/team/remove`, { memberId: owners[0].id })).status, 400);
});

test("invitations can be revoked", async () => {
  const { s, b } = await owner();
  const p = await newProject(b);
  await b.call("POST", `/dash/projects/${p.id}/team/invite`, { email: "c@example.com", role: "developer" });
  const inv = (await b.call("GET", `/dash/projects/${p.id}/team`)).json.invitations;
  assert.deepEqual(inv.map((i: any) => [i.email, i.role]), [["c@example.com", "developer"]]);
  assert.equal((await b.call("POST", `/dash/projects/${p.id}/team/revoke`, { invitationId: inv[0].id })).status, 200);
  assert.deepEqual((await b.call("GET", `/dash/projects/${p.id}/team`)).json.invitations, []);
  assert.ok(s.mails.length >= 1);
});

test("a person with no email (signed in with KingsChat) can use the dashboard", async () => {
  const { s, b } = await owner();
  await s.database.update("user", { email: "ada@example.com" }, { email: null, emailVerified: false });
  const me = await b.call("GET", "/dash/me");
  assert.equal(me.status, 200);
  assert.equal(me.json.user.email, "");
  const p = await newProject(b, "No email");
  assert.equal((await b.call("GET", "/dash/projects")).json.projects[0].id, p.id);
  assert.equal((await b.call("POST", `/dash/projects/${p.id}/keys`, { name: "k" })).status, 201);
});

test("signed out, everything closes again", async () => {
  const { b } = await owner();
  assert.equal((await b.call("GET", "/dash/me")).status, 200);
  await b.call("POST", "/api/auth/sign-out");
  assert.equal((await b.call("GET", "/dash/me")).json.user, null);
  assert.equal((await b.signIn("ada@example.com")).status, 200);
  assert.equal((await b.call("GET", "/dash/me")).status, 200);
});
export { baseURL };
