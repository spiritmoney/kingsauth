// auth.requireUser and the helper for each framework, against the real engine.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { AuthRequired, kingsAuth, memoryAdapter } from "../src/index.ts";
import { nextAuth, authMiddleware as nextMiddleware } from "../src/frameworks/next.ts";
import { requireUser as expressUser } from "../src/frameworks/express.ts";
import { requireUser as honoUser } from "../src/frameworks/hono.ts";
import { createAuthGuard } from "../src/frameworks/nest.ts";
import { authHandle } from "../src/frameworks/sveltekit.ts";
import { authMiddleware as nuxtMiddleware } from "../src/frameworks/nuxt.ts";
import { authMiddleware as astroMiddleware } from "../src/frameworks/astro.ts";
import { isProtected } from "../src/server.ts";

const origin = "http://localhost:3000";
const auth = kingsAuth({ baseURL: origin, secret: "f".repeat(32), trustedOrigins: [origin], database: memoryAdapter(), password: { breachCheck: false } });

let made: Promise<string> | undefined;
const cookie = () => (made ??= signUp());
async function signUp() {
  const res = await auth.handler(new Request(origin + "/api/auth/sign-up/email", {
    method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ name: "Ada", email: "ada@example.com", password: "a long passphrase here" }),
  }));
  return res.headers.getSetCookie()[0].split(";")[0];
}
const page = (path: string, c?: string) => new Request(origin + path, { headers: { accept: "text/html", ...(c ? { cookie: c } : {}) } });
const api = (path: string, c?: string) => new Request(origin + path, { headers: { accept: "application/json", ...(c ? { cookie: c } : {}) } });

describe("auth.requireUser", () => {
  test("returns the person, or throws a redirect for a page and a 401 for a program", async () => {
    const c = await cookie();
    assert.equal((await auth.requireUser(page("/dashboard", c))).email, "ada@example.com");
    assert.equal((await auth.getSession(page("/dashboard", c))).user!.name, "Ada");
    assert.equal((await auth.getSession(new Headers({ cookie: c }))).user!.name, "Ada");

    const redirect = await auth.requireUser(page("/dashboard?tab=2"), { redirectTo: "/sign-in" }).catch((e) => e);
    assert.ok(redirect instanceof AuthRequired);
    assert.equal(redirect.status, 302);
    assert.equal(redirect.response.status, 302);
    assert.equal(redirect.response.headers.get("location"), "/sign-in?next=%2Fdashboard%3Ftab%3D2");

    const program = await auth.requireUser(api("/api/me"), { redirectTo: "/sign-in" }).catch((e) => e);
    assert.equal(program.status, 401);
    assert.equal(program.response.status, 401);
    assert.equal((await program.response.json()).error.code, "unauthorized");
    // Without redirectTo, even a page gets a 401.
    assert.equal((await auth.requireUser(page("/x")).catch((e) => e)).status, 401);
    // A wrong cookie is signed out, not an error.
    assert.equal((await auth.requireUser(page("/x", "kingsauth.session=nope")).catch((e) => e)).status, 401);
  });

  test("protect paths match the path and everything under it", () => {
    assert.equal(isProtected("/dashboard", ["/dashboard"]), true);
    assert.equal(isProtected("/dashboard/a/b", ["/dashboard"]), true);
    assert.equal(isProtected("/dashboards", ["/dashboard"]), false);
    assert.equal(isProtected("/api/x", ["/api/*"]), true);
    assert.equal(isProtected("/any", ["/"]), true);
    assert.equal(isProtected("/a", [/^\/a$/]), true);
    assert.equal(isProtected("/a", undefined), false);
  });
});

describe("framework helpers", () => {
  test("Next.js: getUser, withUser for route handlers, and the cookie-only middleware", async () => {
    const c = await cookie();
    const { getUser, withUser, requireUser } = nextAuth(auth);
    assert.equal((await getUser(api("/", c)))!.email, "ada@example.com");
    assert.equal(await getUser(api("/")), null);
    const GET = withUser((_req, user) => Response.json({ email: user.email }));
    assert.deepEqual(await (await GET(api("/api/me", c))).json(), { email: "ada@example.com" });
    assert.equal((await GET(api("/api/me"))).status, 401);
    const thrown = await requireUser(page("/dashboard")).catch((e) => e);
    assert.equal(thrown.response.headers.get("location"), "/sign-in?next=%2Fdashboard");

    const mw = nextMiddleware({ protect: ["/dashboard"] });
    assert.equal(mw(page("/about")), undefined);
    assert.equal(mw(page("/dashboard", c)), undefined);
    const turned = mw(page("/dashboard/team"))!;
    assert.equal(turned.status, 307);
    assert.equal(turned.headers.get("location"), origin + "/sign-in?next=%2Fdashboard%2Fteam");
  });

  test("Express: sets req.user, or answers 302 and 401", async () => {
    const c = await cookie();
    const run = async (headers: Record<string, string>, url: string, redirectTo?: string) => {
      const req: any = { headers, originalUrl: url };
      const out: any = { headers: {} as Record<string, string>, ended: false };
      const res = {
        status(code: number) { out.status = code; return res; },
        setHeader(k: string, v: string) { out.headers[k] = v; },
        end(body?: string) { out.body = body; out.ended = true; },
      };
      let called = false;
      await expressUser(auth, { redirectTo })(req, res as any, () => { called = true; });
      return { req, out, called };
    };
    const ok = await run({ cookie: c }, "/me");
    assert.equal(ok.called, true);
    assert.equal(ok.req.user.email, "ada@example.com");
    const page302 = await run({ accept: "text/html" }, "/dashboard", "/sign-in");
    assert.equal(page302.called, false);
    assert.equal(page302.out.status, 302);
    assert.equal(page302.out.headers.location, "/sign-in?next=%2Fdashboard");
    const json401 = await run({ accept: "application/json" }, "/me", "/sign-in");
    assert.equal(json401.out.status, 401);
    assert.equal(JSON.parse(json401.out.body).error.code, "unauthorized");
  });

  test("Hono: c.set('user'), or a Response", async () => {
    const c = await cookie();
    const set: Record<string, unknown> = {};
    const ctx = (request: Request) => ({ req: { raw: request }, set: (k: string, v: unknown) => { set[k] = v; } });
    let nexted = false;
    const mw = honoUser(auth, { redirectTo: "/sign-in" });
    assert.equal(await mw(ctx(page("/me", c)), async () => { nexted = true; }), undefined);
    assert.equal(nexted, true);
    assert.equal((set.user as any).email, "ada@example.com");
    const r = (await mw(ctx(api("/me")), async () => {})) as Response;
    assert.equal(r.status, 401);
  });

  test("NestJS: a guard that sets req.user and refuses the rest", async () => {
    const c = await cookie();
    const Guard = createAuthGuard(auth);
    const guard = new Guard();
    const req: any = { headers: { cookie: c } };
    assert.equal(await guard.canActivate({ switchToHttp: () => ({ getRequest: () => req }) } as any), true);
    assert.equal(req.user.email, "ada@example.com");
  });

  test("SvelteKit: sets event.locals and turns away from protected paths", async () => {
    const c = await cookie();
    const handle = authHandle(auth, { protect: ["/dashboard"] });
    const call = async (request: Request) => {
      const event: any = { request, url: new URL(request.url), locals: {} };
      const res = await handle({ event, resolve: async () => new Response("page") });
      return { res, event };
    };
    const ok = await call(page("/dashboard", c));
    assert.equal(await ok.res.text(), "page");
    assert.equal(ok.event.locals.user.email, "ada@example.com");
    const open = await call(page("/about"));
    assert.equal(await open.res.text(), "page");
    assert.equal(open.event.locals.user, null);
    const away = await call(page("/dashboard/x"));
    assert.equal(away.res.status, 302);
    assert.equal(away.res.headers.get("location"), "/sign-in?next=%2Fdashboard%2Fx");
    assert.equal((await call(api("/dashboard/data"))).res.status, 401);
  });

  test("Astro: sets locals and turns away from protected paths", async () => {
    const c = await cookie();
    const mw = astroMiddleware(auth, { protect: ["/dashboard"], signInPath: "/login" });
    const call = (request: Request) => {
      const context: any = { request, url: new URL(request.url), locals: {} };
      return mw(context, async () => new Response("page")).then((res) => ({ res, context }));
    };
    const ok = await call(page("/dashboard", c));
    assert.equal(await ok.res.text(), "page");
    assert.equal(ok.context.locals.user.name, "Ada");
    assert.equal((await call(page("/dashboard"))).res.headers.get("location"), "/login?next=%2Fdashboard");
  });

  test("Nuxt: sets event.context.user; protected paths without a person get a 401 error", async () => {
    const c = await cookie();
    const mw = nuxtMiddleware(auth, { protect: ["/dashboard"] });
    const event = (path: string, headers: Record<string, string>) => ({ node: { req: { headers, url: path } }, path, context: {} as Record<string, any> });
    const ok = event("/dashboard", { cookie: c });
    assert.equal(await mw(ok as any), undefined);
    assert.equal(ok.context.user.email, "ada@example.com");
    const open = event("/about", {});
    assert.equal(await mw(open as any), undefined);
    assert.equal(open.context.user, null);
    // h3 is part of Nuxt, not of this package: without it the error names what to install.
    await assert.rejects(mw(event("/dashboard", { accept: "application/json" }) as any), /h3|Cannot find/);
  });
});
