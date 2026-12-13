// Demo mode (KINGSAUTH_DEMO=1): the same /dashboard/api/* API as lib/dash.ts, over data
// kept in memory. No database and no wallet service. Anyone may "continue as
// the demo user", projects, keys and usage are made up, and everything resets
// when the server restarts. Nothing here is real, and the pages say so.
import { randomBytes } from "node:crypto";
import { fail, json } from "./http.ts";
import { teamRoles } from "./roles.ts";

const COOKIE = "ka-demo";
const FREE_QUOTA = 1000;
const PRO_INCLUDED = 1000;
const PRO_MONTHLY_CENTS = 2900;
const DAY = 86_400_000;
const rand = (bytes: number) => randomBytes(bytes).toString("hex");

export const demoUser = { id: "demo-user", name: "Demo user", email: "demo@example.com" };

interface Member { id: string; role: string; name: string; email: string; isYou: boolean }
interface Invitation { id: string; email: string; role: string; expiresAt: number }
interface Key { id: string; name: string; prefix: string; createdAt: number }
interface Project {
  id: string; name: string; plan: "free" | "pro"; paidUntil: number | null; cancelAtEnd: boolean;
  disabled: boolean; disabledBy: "owner" | null; createdAt: number; count: number;
  keys: Key[]; members: Member[]; invitations: Invitation[];
  /** Transactions in each of the last 30 days, oldest first, and in each of the last 6 months. */
  daily: number[]; monthly: number[]; events: Event[];
}
interface Event { at: number; text: string }
interface State { projects: Map<string, Project> }

function team(): Member[] {
  return [
    { id: "mem-" + rand(4), role: "owner", name: demoUser.name, email: demoUser.email, isYou: true },
    { id: "mem-" + rand(4), role: "admin", name: "Ada Obi", email: "ada@example.com", isYou: false },
    { id: "mem-" + rand(4), role: "developer", name: "Tunde Bello", email: "tunde@example.com", isYou: false },
  ];
}
/** The last 30 days of a project, shaped like real use: the part inside this month adds up to `count`. */
function makeDaily(count: number, seedN: number): number[] {
  const today = new Date().getUTCDate();
  const wave = (i: number) => 1 + 0.6 * Math.sin((i + seedN) * 0.9) + ((i * 7 + seedN) % 5) * 0.12;
  const days: number[] = [];
  const inMonth = Math.min(30, today);
  const weights = Array.from({ length: inMonth }, (_, i) => wave(i));
  const total = weights.reduce((a, b) => a + b, 0);
  const part = weights.map((w) => Math.floor((count * w) / total));
  part[part.length - 1] += count - part.reduce((a, b) => a + b, 0);
  for (let i = 0; i < 30 - inMonth; i++) days.push(Math.round((count / Math.max(inMonth, 1)) * wave(i + 3) * 0.8));
  return [...days, ...part];
}
function makeMonthly(count: number, seedN: number): number[] {
  const base = Math.max(count, 120);
  return [0.35, 0.5, 0.62, 0.8, 0.95].map((f, i) => Math.round(base * f * (0.9 + ((i + seedN) % 3) * 0.08))).concat(count);
}
function seed(): State {
  const now = Date.now();
  const projects = new Map<string, Project>();
  const add = (p: Omit<Project, "id" | "keys" | "members" | "invitations" | "daily" | "monthly" | "events"> & { keyNames: string[] }) => {
    const id = "prj" + rand(6);
    const keys = p.keyNames.map((name, i): Key => ({ id: i === 0 ? "default" : rand(8), name, prefix: `kwp_${id}_${rand(2)}`, createdAt: p.createdAt + i * DAY }));
    const { keyNames: _drop, ...rest } = p;
    const events: Event[] = [
      { at: p.createdAt, text: "Project created" },
      ...keys.map((k) => ({ at: k.createdAt, text: `Key "${k.name}" created` })),
      { at: now - 3 * DAY, text: "Ada Obi joined the team as admin" },
      { at: now - 1 * DAY, text: "Invitation sent to grace@example.com" },
    ];
    projects.set(id, { ...rest, id, keys, members: team(), invitations: [{ id: "inv-" + rand(4), email: "grace@example.com", role: "viewer", expiresAt: now + 6 * DAY }],
      daily: makeDaily(p.count, projects.size), monthly: makeMonthly(p.count, projects.size), events });
  };
  add({ name: "Notes app", plan: "free", paidUntil: null, cancelAtEnd: false, disabled: false, disabledBy: null, createdAt: now - 40 * DAY, count: 412, keyNames: ["Default key", "Staging server"] });
  add({ name: "Church directory", plan: "pro", paidUntil: now + 18 * DAY, cancelAtEnd: false, disabled: false, disabledBy: null, createdAt: now - 95 * DAY, count: 1386, keyNames: ["Default key", "Production server"] });
  return { projects };
}

// One state per server process, so a hot reload does not reset it.
const g = globalThis as unknown as { __kingsauthDemo?: State };
const state = () => (g.__kingsauthDemo ??= seed());

const month = () => new Date().toISOString().slice(0, 7);
const view = (p: Project) => ({
  id: p.id, name: p.name, keyPrefix: p.keys[0]?.prefix ?? "", plan: p.plan, paidUntil: p.paidUntil, cancelAtEnd: p.cancelAtEnd,
  disabled: p.disabled, disabledBy: p.disabled ? p.disabledBy : null, createdAt: p.createdAt,
  usage: { month: month(), count: p.count, included: p.plan === "pro" ? PRO_INCLUDED : FREE_QUOTA, overageCents: p.plan === "pro" ? Math.ceil(Math.max(0, p.count - PRO_INCLUDED) * 0.5) : 0 },
  orgId: "org-" + p.id, role: "owner",
});
const entitlement = (p: Project) => {
  const blocked = !p.disabled && p.plan === "free" && p.count >= FREE_QUOTA;
  const t = Date.now();
  return { plan: p.disabled ? "free" : p.plan, features: p.plan === "pro" && !p.disabled ? ["paymaster", "session-keys"] : [], blocked, reason: blocked ? "quota" : p.disabled ? "disabled" : null, issuedAt: t, expiresAt: t + 3 * DAY };
};

const series = (p: Project) => {
  const day = new Date();
  return {
    daily: p.daily.map((count, i) => ({ date: new Date(day.getTime() - (29 - i) * DAY).toISOString().slice(0, 10), count })),
    monthly: p.monthly.map((count, i) => ({ month: new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() - (5 - i), 1)).toISOString().slice(0, 7), count })),
  };
};
const note = (p: Project, text: string) => { p.events.push({ at: Date.now(), text }); };

const signedIn = (req: Request) => (req.headers.get("cookie") ?? "").split(/;\s*/).includes(`${COOKIE}=1`);
const cookie = (value: string, maxAge: number) => `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${process.env.NODE_ENV === "production" ? "; Secure" : ""}`;

export async function handleDemo(req: Request, path: string): Promise<Response> {
  const method = req.method;
  if (method !== "GET" && method !== "HEAD") {
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    let from = "";
    try { from = new URL(req.headers.get("origin") ?? "").host; } catch { /* no origin */ }
    if (!host || from !== host) return fail(403, "origin_not_trusted", "This request did not come from the dashboard.");
  }
  const body = async (): Promise<any> => {
    const text = await req.text();
    if (text.length > 20_000) return {};
    try { return text ? JSON.parse(text) : {}; } catch { return {}; }
  };

  if (method === "POST" && path === "/dashboard/api/demo/sign-in") return json(200, { user: demoUser }, { "set-cookie": cookie("1", 86_400) });
  if (method === "POST" && path === "/dashboard/api/demo/sign-out") return json(200, { ok: true }, { "set-cookie": cookie("", 0) });
  if (!signedIn(req)) return fail(401, "sign_in_required", "Sign in first.");
  const { projects } = state();

  if (method === "GET" && path === "/dashboard/api/projects") return json(200, { projects: [...projects.values()].map(view) });
  if (method === "POST" && path === "/dashboard/api/projects") {
    const name = String((await body()).name ?? "").trim();
    if (!name || name.length > 60) return fail(400, "invalid_name", "Give the project a name of up to 60 characters.");
    const id = "prj" + rand(6);
    const secret = rand(20);
    const p: Project = {
      id, name, plan: "free", paidUntil: null, cancelAtEnd: false, disabled: false, disabledBy: null, createdAt: Date.now(), count: 0,
      keys: [{ id: "default", name: "Default key", prefix: `kwp_${id}_${secret.slice(0, 4)}`, createdAt: Date.now() }],
      members: team().slice(0, 1), invitations: [],
      daily: new Array(30).fill(0), monthly: [0, 0, 0, 0, 0, 0],
      events: [{ at: Date.now(), text: "Project created" }, { at: Date.now(), text: 'Key "Default key" created' }],
    };
    projects.set(id, p);
    return json(201, { project: view(p), apiKey: `kwp_${id}_${secret}` });
  }

  const m = /^\/dashboard\/api\/projects\/(prj[0-9a-f]+)(?:\/([a-z-]+)(?:\/([\w-]+))?)?$/.exec(path);
  if (!m) return fail(404, "not_found", "No such route.");
  const [, id, sub, sub2] = m;
  const p = projects.get(id);
  if (!p) return fail(404, "not_found", "No such project.");

  if (method === "GET" && !sub) {
    return json(200, {
      project: view(p), entitlement: entitlement(p),
      keys: p.keys,
      series: series(p),
      activity: [...p.events].sort((a, b) => b.at - a.at).slice(0, 12),
      can: { write: true, billing: true, delete: true, invite: true, manageMembers: true },
      paymentsLive: false,
    });
  }
  if (method === "PATCH" && !sub) {
    const name = String((await body()).name ?? "").trim();
    if (!name || name.length > 60) return fail(400, "invalid_name", "Give the project a name of up to 60 characters.");
    p.name = name;
    note(p, `Project renamed to "${name}"`);
    return json(200, { project: view(p) });
  }
  if (method === "DELETE" && !sub) {
    projects.delete(id);
    return json(200, { deleted: true, teamRemoved: true });
  }
  if (sub === "keys") {
    if (method === "POST" && !sub2) {
      const name = String((await body()).name ?? "").trim() || "Key";
      if (name.length > 60) return fail(400, "invalid_name", "Give the key a name of up to 60 characters.");
      if (p.keys.length > 20) return fail(400, "too_many_keys", "A project can have up to 20 extra keys. Revoke one first.");
      const secret = rand(20);
      const key: Key = { id: rand(8), name, prefix: `kwp_${id}_${secret.slice(0, 4)}`, createdAt: Date.now() };
      p.keys.push(key);
      note(p, `Key "${name}" created`);
      return json(201, { key: { id: key.id, name }, apiKey: `kwp_${id}_${secret}`, note: "This is the only time the whole key is shown." });
    }
    if (method === "DELETE" && sub2) {
      if (!p.keys.some((k) => k.id === sub2)) return fail(404, "not_found", "No such key.");
      note(p, `Key "${p.keys.find((k) => k.id === sub2)!.name}" revoked`);
      p.keys = p.keys.filter((k) => k.id !== sub2);
      return json(200, { revoked: true });
    }
  }
  if (method === "POST" && sub === "kill") {
    const on = (await body()).on === true;
    p.disabled = on;
    p.disabledBy = on ? "owner" : null;
    note(p, on ? "Project switched off" : "Project switched on");
    return json(200, { project: view(p) });
  }
  if (method === "POST" && sub === "upgrade") {
    // Payments are not live anywhere, and in demo mode there is no service at all: a stand-in checkout, nothing paid.
    return json(200, { payment: { id: "pay_demo_" + rand(5), usdCents: PRO_MONTHLY_CENTS }, paymentsLive: false });
  }

  if (method === "GET" && sub === "team") {
    return json(200, {
      members: p.members.map((x) => ({ id: x.id, role: x.role, user: { id: x.id, name: x.name, email: x.email }, isYou: x.isYou })),
      invitations: p.invitations,
      roles: Object.keys(teamRoles),
    });
  }
  if (method === "POST" && sub === "team" && ["invite", "role", "remove", "revoke"].includes(sub2)) {
    const b = await body();
    if (sub2 === "invite") {
      const email = String(b.email ?? "").trim();
      const role = String(b.role ?? "viewer");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(400, "invalid_email", "Enter an email address.");
      if (!(role in teamRoles) || role === "owner") return fail(400, "invalid_role", "Choose a role.");
      p.invitations.push({ id: "inv-" + rand(4), email, role, expiresAt: Date.now() + 7 * DAY });
      note(p, `Invitation sent to ${email}`);
    } else if (sub2 === "role") {
      const target = p.members.find((x) => x.id === b.memberId);
      if (!target) return fail(404, "not_found", "No such member.");
      if (!(String(b.role) in teamRoles)) return fail(400, "invalid_role", "Choose a role.");
      target.role = String(b.role);
    } else if (sub2 === "remove") {
      const target = p.members.find((x) => x.id === b.memberId);
      if (!target) return fail(404, "not_found", "No such member.");
      p.members = p.members.filter((x) => x !== target);
      if (target.isYou) projects.delete(id); // leaving the project: it is no longer yours
    } else {
      p.invitations = p.invitations.filter((x) => x.id !== b.invitationId);
    }
    return json(200, { ok: true });
  }
  return fail(404, "not_found", "No such route.");
}
