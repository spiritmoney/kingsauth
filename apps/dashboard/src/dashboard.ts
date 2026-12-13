// The dashboard's server: a (Request) => Response handler. It
//   - hands /api/auth/* to KingsAuth (sign-up, sign-in, passkeys, KingsChat),
//   - answers /dash/* for the screens, checking the signed-in person and
//     their role in the project's team before it speaks to the wallet service,
//   - serves the screens (plain HTML, CSS and JavaScript, no build step).
//
// Each project has a team: a KingsAuth organization made with the project.
// The wallet service holds the project under the developer who made it; the
// dashboard speaks for that developer after its own role check.
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { extname, join, normalize, sep } from "node:path";
import type { KingsAuth } from "kingsauth";
import type { Links } from "./links.ts";

export interface DashboardOptions {
  auth: KingsAuth;
  links: Links;
  /** The wallet service, and the DASHBOARD_TOKEN it was started with. */
  wallet: { url: string; token: string; fetch?: typeof fetch };
  /** This dashboard's own address; also the only origin allowed to post. */
  baseURL: string;
  basePath?: string;
  publicDir: string;
  fontsDir: string[];
  features: { kingschat: boolean };
}

/** Roles of a project's team, and what each may do. Given to kingsAuth({ permissions }). */
export const teamRoles: Record<string, string[]> = {
  owner: ["*"],
  admin: [
    "project:read", "project:write", "project:billing",
    "org:read", "org:update", "member:read", "member:update", "member:remove",
    "invitation:create", "invitation:read", "invitation:revoke",
  ],
  developer: ["project:read", "project:write", "org:read", "member:read"],
  viewer: ["project:read", "org:read", "member:read"],
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
const fail = (status: number, code: string, message: string) => json(status, { error: { code, message } });

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2", ".woff": "font/woff", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
};

// What the screens may load: themselves and the fonts; nothing from outside.
const csp = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

export function createDashboard(opts: DashboardOptions) {
  const { auth, links } = opts;
  const basePath = opts.basePath ?? "/api/auth";
  const origin = new URL(opts.baseURL).origin;
  const walletFetch = opts.wallet.fetch ?? fetch;

  // ----- KingsAuth, for the signed-in person -----
  async function authCall(req: Request, method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
    const headers: Record<string, string> = { cookie: req.headers.get("cookie") ?? "", origin };
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await auth.handler(new Request(origin + basePath + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
    let out: any = null;
    try { out = await res.json(); } catch { /* no body */ }
    return { status: res.status, json: out };
  }

  async function personOf(req: Request): Promise<{ id: string; email: string; name: string } | null> {
    const { user } = await auth.getSession(req.headers);
    return user ? { id: String(user.id), email: typeof user.email === "string" ? user.email : "", name: String(user.name ?? "") } : null;
  }

  // ----- the wallet service, speaking for a developer -----
  async function service(developer: string, email: string, method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
    const headers: Record<string, string> = { authorization: `Bearer ${opts.wallet.token}`, "x-kingsauth-developer": developer };
    if (email) headers["x-kingsauth-email"] = email;
    if (body !== undefined) headers["content-type"] = "application/json";
    try {
      const res = await walletFetch(opts.wallet.url.replace(/\/$/, "") + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(8000) });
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
  async function access(req: Request, projectId: string, action: string) {
    const person = await personOf(req);
    if (!person) return { err: fail(401, "sign_in_required", "Sign in first.") } as const;
    const link = await links.get(projectId);
    // Someone who is not on the team learns nothing, not even that it exists.
    if (!link || !(await auth.can(person.id, "project:read", { orgId: link.orgId }))) return { err: fail(404, "not_found", "No such project.") } as const;
    if (action !== "project:read" && !(await auth.can(person.id, action, { orgId: link.orgId }))) {
      return { err: fail(403, "forbidden", "Your role on this project does not allow that.") } as const;
    }
    return { err: undefined, person, link } as const;
  }

  async function myRoles(req: Request): Promise<Map<string, string>> {
    const r = await authCall(req, "GET", "/org/list");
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

  // ----- routes -----
  async function dash(req: Request, path: string): Promise<Response> {
    const method = req.method;
    if (method !== "GET" && method !== "HEAD" && req.headers.get("origin") !== origin) {
      return fail(403, "origin_not_trusted", "This request did not come from the dashboard.");
    }
    const body = async (): Promise<any> => {
      const text = await req.text();
      if (text.length > 20_000) return {};
      try { return text ? JSON.parse(text) : {}; } catch { return {}; }
    };

    if (method === "GET" && path === "/dash/config") {
      return json(200, { kingschat: opts.features.kingschat, passkeys: true, paymentsLive: false, invitationPage: "/accept-invitation" });
    }
    if (method === "GET" && path === "/dash/me") {
      const p = await personOf(req);
      return json(200, { user: p }); // user is null when signed out; not an error
    }
    const person = await personOf(req);
    if (!person) return fail(401, "sign_in_required", "Sign in first.");

    if (method === "GET" && path === "/dash/projects") {
      const roles = await myRoles(req);
      const mine = await links.byOrgs([...roles.keys()]);
      const out = [];
      for (const l of mine) {
        if (!(await auth.can(person.id, "project:read", { orgId: l.orgId }))) continue;
        const r = await service(l.developer, "", "GET", `/v1/projects/${l.projectId}`);
        if (r.status === 200) out.push({ ...r.json.project, orgId: l.orgId, role: roles.get(l.orgId) ?? "" });
      }
      return json(200, { projects: out });
    }
    if (method === "POST" && path === "/dash/projects") {
      const name = String((await body()).name ?? "").trim();
      if (!name || name.length > 60) return fail(400, "invalid_name", "Give the project a name of up to 60 characters.");
      const org = await authCall(req, "POST", "/org/create", { name });
      if (org.status !== 200) return fail(org.status, org.json?.error?.code ?? "org_failed", org.json?.error?.message ?? "The team could not be made.");
      const dev = developerId(person.id);
      const made = await service(dev, person.email, "POST", "/v1/projects", { name });
      if (made.status !== 201) return passErr(made);
      await links.put({ projectId: made.json.project.id, orgId: org.json.organization.id, developer: dev, createdBy: person.id, createdAt: Date.now() });
      return json(201, { project: { ...made.json.project, orgId: org.json.organization.id, role: "owner" }, apiKey: made.json.apiKey });
    }

    const m = /^\/dash\/projects\/(prj[0-9a-f]+)(?:\/([a-z-]+)(?:\/([\w-]+))?)?$/.exec(path);
    if (!m) return fail(404, "not_found", "No such route.");
    const [, id, sub, sub2] = m;
    const svc = (a: { link: { developer: string } }, method: string, p: string, b?: unknown) =>
      service(a.link.developer, "", method, `/v1/projects/${id}${p}`, b);

    // One project.
    if (method === "GET" && !sub) {
      const a = await access(req, id, "project:read");
      if (a.err) return a.err;
      const [p, ent, keys] = await Promise.all([svc(a, "GET", ""), svc(a, "GET", "/entitlement"), svc(a, "GET", "/keys")]);
      if (p.status !== 200) return passErr(p);
      const roles = await myRoles(req);
      return json(200, {
        project: { ...p.json.project, orgId: a.link.orgId, role: roles.get(a.link.orgId) ?? "" },
        entitlement: ent.status === 200 ? ent.json.entitlement : null,
        keys: keys.status === 200 ? keys.json.keys : [],
        can: await capabilities(person.id, a.link.orgId),
        paymentsLive: false,
      });
    }
    if (method === "PATCH" && !sub) {
      const a = await access(req, id, "project:write");
      if (a.err) return a.err;
      const name = String((await body()).name ?? "").trim();
      const r = await svc(a, "PATCH", "", { name });
      if (r.status !== 200) return passErr(r);
      await authCall(req, "POST", "/org/update", { orgId: a.link.orgId, name }); // the team keeps the project's name; best effort
      return json(200, { project: r.json.project });
    }
    if (method === "DELETE" && !sub) {
      const a = await access(req, id, "project:delete");
      if (a.err) return a.err;
      const r = await svc(a, "DELETE", "");
      if (r.status !== 200) return passErr(r);
      await links.delete(id);
      // The team goes too. Deleting a team needs a fresh sign-in; if it is not fresh, the empty team stays.
      const gone = await authCall(req, "POST", "/org/delete", { orgId: a.link.orgId });
      return json(200, { deleted: true, teamRemoved: gone.status === 200 });
    }

    if (sub === "keys") {
      if (method === "POST" && !sub2) {
        const a = await access(req, id, "project:write");
        if (a.err) return a.err;
        const r = await svc(a, "POST", "/keys", { name: String((await body()).name ?? "") });
        return r.status === 201 ? json(201, r.json) : passErr(r);
      }
      if (method === "DELETE" && sub2) {
        const a = await access(req, id, "project:write");
        if (a.err) return a.err;
        const r = await svc(a, "DELETE", `/keys/${sub2}`);
        return r.status === 200 ? json(200, { revoked: true }) : passErr(r);
      }
    }
    if (method === "POST" && sub === "kill") {
      const a = await access(req, id, "project:write");
      if (a.err) return a.err;
      const r = await svc(a, "POST", "/kill", { on: (await body()).on === true });
      return r.status === 200 ? json(200, { project: r.json.project }) : passErr(r);
    }
    if (method === "POST" && sub === "upgrade") {
      // Starts a payment through the service's payment interface. Payments are
      // not live: the providers are stand-ins until the owner connects real ones.
      const a = await access(req, id, "project:billing");
      if (a.err) return a.err;
      const provider = String((await body()).provider ?? "usd");
      const r = await svc(a, "POST", "/plan", { plan: "pro", provider });
      return r.status === 200 ? json(200, { payment: r.json.payment, paymentsLive: false }) : passErr(r);
    }

    // The team.
    if (method === "GET" && sub === "team") {
      const a = await access(req, id, "member:read");
      if (a.err) return a.err;
      const [members, invites] = await Promise.all([
        authCall(req, "GET", `/org/members?orgId=${encodeURIComponent(a.link.orgId)}`),
        authCall(req, "GET", `/org/invitations?orgId=${encodeURIComponent(a.link.orgId)}`),
      ]);
      return json(200, {
        members: (members.json?.members ?? []).map((x: any) => ({ id: x.id, role: x.role, user: x.user ? { id: x.user.id, name: x.user.name, email: x.user.email ?? "" } : null, isYou: x.userId === person.id })),
        invitations: invites.status === 200 ? (invites.json?.invitations ?? []).map((i: any) => ({ id: i.id, email: i.email, role: i.role, expiresAt: i.expiresAt })) : [],
        roles: Object.keys(teamRoles),
      });
    }
    if (method === "POST" && sub === "team" && ["invite", "role", "remove", "revoke"].includes(sub2)) {
      const need = { invite: "invitation:create", role: "member:update", remove: "project:read", revoke: "invitation:revoke" }[sub2]!;
      const a = await access(req, id, need);
      if (a.err) return a.err;
      const b = await body();
      const orgId = a.link.orgId;
      const r = sub2 === "invite" ? await authCall(req, "POST", "/org/invite", { orgId, email: String(b.email ?? ""), role: String(b.role ?? "viewer") })
        : sub2 === "role" ? await authCall(req, "POST", "/org/member/update", { orgId, memberId: String(b.memberId ?? ""), role: String(b.role ?? "") })
        : sub2 === "remove" ? await authCall(req, "POST", "/org/member/remove", { orgId, memberId: String(b.memberId ?? "") })
        : await authCall(req, "POST", "/org/invitation/revoke", { orgId, invitationId: String(b.invitationId ?? "") });
      return r.status === 200 ? json(200, { ok: true }) : fail(r.status, r.json?.error?.code ?? "team_failed", r.json?.error?.message ?? "That did not work.");
    }
    return fail(404, "not_found", "No such route.");
  }

  // ----- the screens -----
  async function asset(path: string): Promise<Response | null> {
    const clean = normalize(decodeURIComponent(path)).replace(/^([/\\])+/, "");
    if (clean.split(sep).includes("..")) return null;
    const roots = clean.startsWith("fonts" + sep) || clean.startsWith("fonts/") ? opts.fontsDir.map((d) => join(d, clean.slice(6))) : [join(opts.publicDir, clean || "index.html")];
    for (const file of roots) {
      try {
        const bytes = await readFile(file);
        const cache = file.endsWith(".woff2") ? "public, max-age=31536000, immutable" : "no-cache";
        return new Response(bytes, { headers: { "content-type": types[extname(file)] ?? "application/octet-stream", "cache-control": cache, "content-security-policy": csp, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
      } catch { /* try the next one */ }
    }
    return null;
  }

  return async function handler(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    try {
      if (path === basePath || path.startsWith(basePath + "/")) return await auth.handler(req);
      if (path.startsWith("/dash/")) return await dash(req, path);
      if (path === "/health") return json(200, { ok: true });
      if (req.method !== "GET" && req.method !== "HEAD") return fail(405, "method_not_allowed", "Use GET.");
      const file = await asset(path === "/" ? "/index.html" : path);
      if (file) return file;
      // The screens are one page; a path without a file name (/projects/..., /accept-invitation) is one of its routes.
      if (!/\.[a-z0-9]+$/i.test(path)) return (await asset("/index.html")) ?? fail(404, "not_found", "No such page.");
      return fail(404, "not_found", "No such page.");
    } catch (err) {
      console.error("[dashboard] error", err instanceof Error ? err.message : err);
      return fail(500, "internal_error", "Something went wrong. Try again.");
    }
  };
}

/** A short stable id for logs, never the address itself. */
export const shortId = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 8);
