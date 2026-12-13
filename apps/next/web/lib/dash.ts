// The dashboard's JSON API under /dashboard/api/*, for the real thing. It
//   - checks the signed-in person (KingsAuth) and their role in the project's
//     team before it speaks to the wallet service,
//   - speaks to the wallet service with DASHBOARD_TOKEN, from the server only:
//     the token and the service's address never reach the browser.
//
// Each project has a team: a KingsAuth organization made with the project.
// The wallet service holds the project under the developer who made it; the
// dashboard speaks for that developer after its own role check.
import { getRuntime } from "./auth.ts";
import { baseURL } from "./env.ts";
import { fail, json } from "./http.ts";
import { teamRoles } from "./roles.ts";

const origin = () => new URL(baseURL()).origin;
const basePath = "/api/auth";

export async function handleReal(req: Request, path: string): Promise<Response> {
  const { auth, links } = await getRuntime();
  const method = req.method;
  const wallet = { url: process.env.WALLET_SERVICE_URL!, token: process.env.DASHBOARD_TOKEN! };
  if (method !== "GET" && method !== "HEAD" && req.headers.get("origin") !== origin()) {
    return fail(403, "origin_not_trusted", "This request did not come from the dashboard.");
  }

  // ----- KingsAuth, for the signed-in person -----
  async function authCall(method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
    const headers: Record<string, string> = { cookie: req.headers.get("cookie") ?? "", origin: origin() };
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await auth.handler(new Request(origin() + basePath + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
    let out: any = null;
    try { out = await res.json(); } catch { /* no body */ }
    return { status: res.status, json: out };
  }

  async function personOf(): Promise<{ id: string; email: string; name: string } | null> {
    const { user } = await auth.getSession(req.headers);
    return user ? { id: String(user.id), email: typeof user.email === "string" ? user.email : "", name: String(user.name ?? "") } : null;
  }

  // ----- the wallet service, speaking for a developer -----
  async function service(developer: string, email: string, method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
    const headers: Record<string, string> = { authorization: `Bearer ${wallet.token}`, "x-kingsauth-developer": developer };
    if (email) headers["x-kingsauth-email"] = email;
    if (body !== undefined) headers["content-type"] = "application/json";
    try {
      const res = await fetch(wallet.url.replace(/\/$/, "") + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(8000), cache: "no-store" });
      let out: any = null;
      try { out = await res.json(); } catch { /* no body */ }
      return { status: res.status, json: out };
    } catch {
      return { status: 503, json: { error: { code: "service_unreachable", message: "The wallet service could not be reached. Try again in a moment." } } };
    }
  }
  const developerId = (userId: string) => "kd_" + userId.replace(/[^\w-]/g, "_").slice(0, 70);
  const passErr = (r: { status: number; json: any }) =>
    fail(r.status >= 400 ? r.status : 502, r.json?.error?.code ?? "service_error", r.json?.error?.message ?? "The wallet service answered with something unexpected.");

  // ----- who may do what in a project -----
  async function access(projectId: string, action: string) {
    const person = await personOf();
    if (!person) return { err: fail(401, "sign_in_required", "Sign in first.") } as const;
    const link = await links.get(projectId);
    // Someone who is not on the team learns nothing, not even that it exists.
    if (!link || !(await auth.can(person.id, "project:read", { orgId: link.orgId }))) return { err: fail(404, "not_found", "No such project.") } as const;
    if (action !== "project:read" && !(await auth.can(person.id, action, { orgId: link.orgId }))) {
      return { err: fail(403, "forbidden", "Your role on this project does not allow that.") } as const;
    }
    return { err: undefined, person, link } as const;
  }

  async function myRoles(): Promise<Map<string, string>> {
    const r = await authCall("GET", "/org/list");
    const roles = new Map<string, string>();
    for (const o of r.json?.organizations ?? []) {
      const own = (o.memberships ?? []).find((m: any) => !m.unitId) ?? o.memberships?.[0];
      if (own) roles.set(o.id, own.role);
    }
    return roles;
  }

  async function capabilities(personId: string, orgId: string) {
    const can = (a: string) => auth.can(personId, a, { orgId });
    const [write, billing, del, invite, manage] = await Promise.all([
      can("project:write"), can("project:billing"), can("project:delete"), can("invitation:create"), can("member:update"),
    ]);
    return { write, billing, delete: del, invite, manageMembers: manage };
  }

  const body = async (): Promise<any> => {
    const text = await req.text();
    if (text.length > 20_000) return {};
    try { return text ? JSON.parse(text) : {}; } catch { return {}; }
  };

  // ----- routes -----
  const person = await personOf();
  if (!person) return fail(401, "sign_in_required", "Sign in first.");

  if (method === "GET" && path === "/dashboard/api/projects") {
    const roles = await myRoles();
    const mine = await links.byOrgs([...roles.keys()]);
    const out = [];
    for (const l of mine) {
      if (!(await auth.can(person.id, "project:read", { orgId: l.orgId }))) continue;
      const r = await service(l.developer, "", "GET", `/v1/projects/${l.projectId}`);
      if (r.status === 200) out.push({ ...r.json.project, orgId: l.orgId, role: roles.get(l.orgId) ?? "" });
    }
    return json(200, { projects: out });
  }
  if (method === "POST" && path === "/dashboard/api/projects") {
    const name = String((await body()).name ?? "").trim();
    if (!name || name.length > 60) return fail(400, "invalid_name", "Give the project a name of up to 60 characters.");
    const org = await authCall("POST", "/org/create", { name });
    if (org.status !== 200) return fail(org.status, org.json?.error?.code ?? "org_failed", org.json?.error?.message ?? "The team could not be made.");
    const dev = developerId(person.id);
    const made = await service(dev, person.email, "POST", "/v1/projects", { name });
    if (made.status !== 201) return passErr(made);
    await links.put({ projectId: made.json.project.id, orgId: org.json.organization.id, developer: dev, createdBy: person.id, createdAt: Date.now() });
    return json(201, { project: { ...made.json.project, orgId: org.json.organization.id, role: "owner" }, apiKey: made.json.apiKey });
  }

  const m = /^\/dashboard\/api\/projects\/(prj[0-9a-f]+)(?:\/([a-z-]+)(?:\/([\w-]+))?)?$/.exec(path);
  if (!m) return fail(404, "not_found", "No such route.");
  const [, id, sub, sub2] = m;
  const svc = (a: { link: { developer: string } }, method: string, p: string, b?: unknown) =>
    service(a.link.developer, "", method, `/v1/projects/${id}${p}`, b);

  // One project.
  if (method === "GET" && !sub) {
    const a = await access(id, "project:read");
    if (a.err) return a.err;
    const months = Array.from({ length: 6 }, (_, i) => {
      const d = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - (5 - i), 1));
      return d.toISOString().slice(0, 7);
    });
    const [p, ent, keys, ...usage] = await Promise.all([
      svc(a, "GET", ""), svc(a, "GET", "/entitlement"), svc(a, "GET", "/keys"),
      ...months.map((mo) => svc(a, "GET", `/usage?month=${mo}`)),
    ]);
    if (p.status !== 200) return passErr(p);
    const roles = await myRoles();
    const monthly = months.map((month, i) => ({ month, count: usage[i].status === 200 ? Number(usage[i].json.count ?? 0) : 0 }));
    // What the service and the team record today: when the project and its keys were made, and who was invited.
    const teamNow = await authCall("GET", `/org/invitations?orgId=${encodeURIComponent(a.link.orgId)}`);
    const activity = [
      { at: p.json.project.createdAt as number, text: "Project created" },
      ...(keys.status === 200 ? (keys.json.keys as any[]).map((k) => ({ at: k.createdAt as number, text: `Key "${k.name}" created` })) : []),
      ...(teamNow.status === 200 ? (teamNow.json.invitations as any[]).map((i) => ({ at: Number(i.createdAt ?? i.expiresAt), text: `Invitation sent to ${i.email}` })) : []),
    ].filter((e) => Number.isFinite(e.at)).sort((x, y) => y.at - x.at).slice(0, 12);
    return json(200, {
      project: { ...p.json.project, orgId: a.link.orgId, role: roles.get(a.link.orgId) ?? "" },
      entitlement: ent.status === 200 ? ent.json.entitlement : null,
      keys: keys.status === 200 ? keys.json.keys : [],
      series: { daily: null, monthly },
      activity,
      can: await capabilities(person.id, a.link.orgId),
      paymentsLive: false,
    });
  }
  if (method === "PATCH" && !sub) {
    const a = await access(id, "project:write");
    if (a.err) return a.err;
    const name = String((await body()).name ?? "").trim();
    const r = await svc(a, "PATCH", "", { name });
    if (r.status !== 200) return passErr(r);
    await authCall("POST", "/org/update", { orgId: a.link.orgId, name }); // the team keeps the project's name; best effort
    return json(200, { project: r.json.project });
  }
  if (method === "DELETE" && !sub) {
    const a = await access(id, "project:delete");
    if (a.err) return a.err;
    const r = await svc(a, "DELETE", "");
    if (r.status !== 200) return passErr(r);
    await links.delete(id);
    // The team goes too. Deleting a team needs a fresh sign-in; if it is not fresh, the empty team stays.
    const gone = await authCall("POST", "/org/delete", { orgId: a.link.orgId });
    return json(200, { deleted: true, teamRemoved: gone.status === 200 });
  }

  if (sub === "keys") {
    if (method === "POST" && !sub2) {
      const a = await access(id, "project:write");
      if (a.err) return a.err;
      const r = await svc(a, "POST", "/keys", { name: String((await body()).name ?? "") });
      return r.status === 201 ? json(201, r.json) : passErr(r);
    }
    if (method === "DELETE" && sub2) {
      const a = await access(id, "project:write");
      if (a.err) return a.err;
      const r = await svc(a, "DELETE", `/keys/${sub2}`);
      return r.status === 200 ? json(200, { revoked: true }) : passErr(r);
    }
  }
  if (method === "POST" && sub === "kill") {
    const a = await access(id, "project:write");
    if (a.err) return a.err;
    const r = await svc(a, "POST", "/kill", { on: (await body()).on === true });
    return r.status === 200 ? json(200, { project: r.json.project }) : passErr(r);
  }
  if (method === "POST" && sub === "upgrade") {
    // Starts a payment through the service's payment interface. Payments are
    // not live: the providers are stand-ins until the owner connects real ones.
    const a = await access(id, "project:billing");
    if (a.err) return a.err;
    const provider = String((await body()).provider ?? "usd");
    const r = await svc(a, "POST", "/plan", { plan: "pro", provider });
    return r.status === 200 ? json(200, { payment: r.json.payment, paymentsLive: false }) : passErr(r);
  }

  // The team.
  if (method === "GET" && sub === "team") {
    const a = await access(id, "member:read");
    if (a.err) return a.err;
    const [members, invites] = await Promise.all([
      authCall("GET", `/org/members?orgId=${encodeURIComponent(a.link.orgId)}`),
      authCall("GET", `/org/invitations?orgId=${encodeURIComponent(a.link.orgId)}`),
    ]);
    return json(200, {
      members: (members.json?.members ?? []).map((x: any) => ({ id: x.id, role: x.role, user: x.user ? { id: x.user.id, name: x.user.name, email: x.user.email ?? "" } : null, isYou: x.userId === person.id })),
      invitations: invites.status === 200 ? (invites.json?.invitations ?? []).map((i: any) => ({ id: i.id, email: i.email, role: i.role, expiresAt: i.expiresAt })) : [],
      roles: Object.keys(teamRoles),
    });
  }
  if (method === "POST" && sub === "team" && ["invite", "role", "remove", "revoke"].includes(sub2)) {
    const need = { invite: "invitation:create", role: "member:update", remove: "project:read", revoke: "invitation:revoke" }[sub2]!;
    const a = await access(id, need);
    if (a.err) return a.err;
    const b = await body();
    const orgId = a.link.orgId;
    const r = sub2 === "invite" ? await authCall("POST", "/org/invite", { orgId, email: String(b.email ?? ""), role: String(b.role ?? "viewer") })
      : sub2 === "role" ? await authCall("POST", "/org/member/update", { orgId, memberId: String(b.memberId ?? ""), role: String(b.role ?? "") })
      : sub2 === "remove" ? await authCall("POST", "/org/member/remove", { orgId, memberId: String(b.memberId ?? "") })
      : await authCall("POST", "/org/invitation/revoke", { orgId, invitationId: String(b.invitationId ?? "") });
    return r.status === 200 ? json(200, { ok: true }) : fail(r.status, r.json?.error?.code ?? "team_failed", r.json?.error?.message ?? "That did not work.");
  }
  return fail(404, "not_found", "No such route.");
}
