// The real thing in a real browser: KingsAuth signs people in (mounted at
// app/api/auth/[...all]/route.ts, on Postgres), and the dashboard calls the
// real wallet service from its server. Needs Postgres: set
// KINGSAUTH_TEST_DATABASE_URL (CI does). Run `npm run build` first.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { goTab, journey, newProject, signOut, takeKey } from "./journey.ts";
import { launchBrowser, startDashboard, startWalletService } from "./helpers.ts";
// @ts-ignore plain JavaScript shared with the other apps
import { bothThemes, designRules, keyboardPath } from "../../../../scripts/design-rules.mjs";

const database = process.env.KINGSAUTH_TEST_DATABASE_URL;
if (!database && process.env.CI) throw new Error("KINGSAUTH_TEST_DATABASE_URL is needed in CI");
const noDatabase = database ? false : "no Postgres here: set KINGSAUTH_TEST_DATABASE_URL";

let browser: Awaited<ReturnType<typeof launchBrowser>>["browser"];
let skip: string | false = noDatabase;
let wallet: Awaited<ReturnType<typeof startWalletService>>;

const settings = (extra: Record<string, string> = {}) => ({
  DATABASE_URL: database!, KINGSAUTH_SECRET: "r".repeat(40), WALLET_SERVICE_URL: wallet.url, DASHBOARD_TOKEN: "dash-token", RESEND_API_KEY: "re_test_key", MAIL_FROM: "KingsAuth <test@example.com>", ...extra,
});

before(async () => {
  const b = await launchBrowser();
  browser = b.browser;
  skip = noDatabase || b.skip;
  if (skip) return;
  wallet = await startWalletService();
});
after(async () => {
  await browser?.close();
  await wallet?.stop();
});

const dashboard = (extra: Record<string, string> = {}) => startDashboard(settings(extra));

test("sign-in card: KingsChat is the first, primary button, and only when it is set up", { skip }, async () => {
  const off = await dashboard();
  const on = await dashboard({ KINGSCHAT_CLIENT_ID: "test-client" });
  try {
    const page = await (await browser!.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    await page.goto(off.baseURL + "/dashboard");
    await page.getByRole("heading", { name: "Sign in" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Continue with KingsChat" }).count(), 0, "no client ID, no button");
    assert.equal(await page.locator("#demo-band").count(), 0, "no demo band outside demo mode");

    await page.goto(on.baseURL + "/dashboard");
    await page.getByRole("heading", { name: "Sign in" }).waitFor();
    const buttons = page.locator(".ka-card button");
    assert.equal(await buttons.first().textContent(), "Continue with KingsChat", "it is the first button");
    assert.equal(await buttons.first().getAttribute("class"), "ka-btn ka-btn-block", "primary style: filled, no secondary or outline class");
    assert.equal(await page.locator(".ka-card .ka-btn:not(.ka-btn-secondary):not(.ka-btn-outline)").count(), 1, "one primary action on the card");
    await designRules(page, "the sign-in card with KingsChat");
    await keyboardPath(page);
    const [request] = await Promise.all([
      page.waitForRequest((r) => new URL(r.url()).pathname === "/api/auth/sign-in/kingschat"),
      page.getByRole("button", { name: "Continue with KingsChat" }).click(),
    ]);
    assert.equal(new URL(request.url()).searchParams.get("callbackURL"), "/dashboard");
  } finally {
    await off.stop();
    await on.stop();
  }
});

for (const [device, viewport] of Object.entries({ desktop: { width: 1280, height: 900 }, phone: { width: 375, height: 700 } })) {
  test(`${device}: a developer's whole visit, in a real browser`, { skip }, async () => {
    const app = await dashboard();
    try {
      const ctx = await browser!.newContext({ viewport });
      await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: app.baseURL }).catch(() => {});
      const page = await ctx.newPage();
      const problems: string[] = [];
      page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) problems.push(m.text()); });
      page.on("pageerror", (e) => problems.push(e.message));
      const refused: string[] = [];
      page.on("response", (r) => { if (r.status() >= 400) refused.push(`${r.status()} ${new URL(r.url()).pathname}`); });
      page.on("dialog", (d) => d.accept());
      const email = `ada-${device}-${Date.now()}@example.com`;

      // Sign up.
      await page.goto(app.baseURL + "/dashboard");
      await page.getByRole("heading", { name: "Sign in" }).waitFor();
      await designRules(page, `the sign-in card on a ${device}`);
      await keyboardPath(page);
      await bothThemes(page, `the sign-in card on a ${device}`);
      await page.getByRole("tab", { name: "Sign up" }).click();
      await page.getByLabel("Your name").fill("Ada Obi");
      await page.getByLabel("Email").fill(email);
      await page.getByLabel("Password").fill("correct horse battery");
      await page.getByRole("button", { name: "Create account" }).click();
      await page.getByRole("heading", { level: 1, name: "Projects" }).waitFor();
      await page.getByText("No projects yet").waitFor();
      if (device === "desktop") assert.match(await page.locator("#site-nav").innerText(), /Ada Obi/);
      assert.equal(await page.locator("#demo-band").count(), 0);
      await designRules(page, `the first-run projects page on a ${device}`);

      // The whole walk through the dashboard, against the real wallet service.
      await journey(page, device, { project: "Notes app", renamed: "Notes", onlyProject: true });

      // Usage against the 1,000 free: counted by the wallet service, read from the server.
      await newProject(page, "Usage check");
      await takeKey(page);
      const projectId = /\/projects\/(prj[0-9a-f]+)/.exec(page.url())![1];
      const month = new Date().toISOString().slice(0, 7);
      for (let i = 0; i < 250; i++) await wallet.store.put("usage", `${projectId}:e${i}`, { projectId, month, at: Date.now(), kind: "send" });
      await page.reload();
      await page.locator("#stat-usage").waitFor();
      assert.match(await page.locator("#stat-usage").innerText(), /^250 of 1,000$/);
      assert.ok((await page.locator(".chart-bar").count()) >= 1, "the chart has bars");
      await designRules(page, `a project overview on a ${device}`);
      await bothThemes(page, `a project overview on a ${device}`);
      await goTab(page, device, "Usage");
      assert.equal(await page.locator("progress").getAttribute("value"), "250");

      // Sign out and back in.
      await signOut(page, device);
      await page.getByRole("tab", { name: "Sign in" }).waitFor();
      await page.getByLabel("Email").fill(email);
      await page.getByLabel("Password").fill("wrong password here");
      await page.getByRole("button", { name: "Sign in", exact: true }).last().click();
      await page.locator("#auth-error").waitFor();
      await page.getByLabel("Password").fill("correct horse battery");
      await page.getByRole("button", { name: "Sign in", exact: true }).last().click();
      await page.getByRole("heading", { level: 1, name: "Projects" }).waitFor();

      assert.deepEqual(problems, [], "no console errors or blocked resources");
      // The only refusal is the wrong password typed on purpose.
      assert.deepEqual(refused, ["401 /api/auth/sign-in/email"]);
      await ctx.close();
    } finally {
      await app.stop();
    }
  });
}

test("someone who is not on a project's team learns nothing about it", { skip }, async () => {
  const app = await dashboard();
  try {
    const login = async (email: string) => {
      const jar = new Map<string, string>();
      const call = async (method: string, path: string, body?: unknown) => {
        const res = await fetch(app.baseURL + path, { method, redirect: "manual", headers: { origin: app.baseURL, "content-type": "application/json", cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") }, body: body === undefined ? undefined : JSON.stringify(body) });
        for (const c of res.headers.getSetCookie()) { const [pair] = c.split(";"); const i = pair.indexOf("="); jar.set(pair.slice(0, i), pair.slice(i + 1)); }
        return { status: res.status, json: await res.json().catch(() => null) };
      };
      const r = await call("POST", "/api/auth/sign-up/email", { email, password: "correct horse battery", name: email.split("@")[0] });
      assert.equal(r.status, 200);
      return call;
    };
    const stamp = Date.now();
    const owner = await login(`owner-${stamp}@example.com`);
    const stranger = await login(`stranger-${stamp}@example.com`);
    const made = await owner("POST", "/dashboard/api/projects", { name: "Private" });
    assert.equal(made.status, 201);
    const id = made.json.project.id;
    assert.equal((await owner("GET", `/dashboard/api/projects/${id}`)).status, 200);
    assert.equal((await stranger("GET", `/dashboard/api/projects/${id}`)).status, 404);
    assert.equal((await stranger("POST", `/dashboard/api/projects/${id}/kill`, { on: true })).status, 404);
    assert.deepEqual((await stranger("GET", "/dashboard/api/projects")).json.projects, []);
    // From another site, a post is refused.
    const evil = await fetch(app.baseURL + "/dashboard/api/projects", { method: "POST", headers: { origin: "https://example.org", "content-type": "application/json" }, body: JSON.stringify({ name: "x" }) });
    assert.equal(evil.status, 403);
  } finally {
    await app.stop();
  }
});

test("without its settings the dashboard says what is missing, and nothing breaks", async () => {
  const { browser: b, skip: noBrowser } = await launchBrowser();
  const app = await startDashboard({});
  try {
    if (!noBrowser) {
      const page = await b!.newPage();
      await page.goto(app.baseURL + "/dashboard");
      await page.getByRole("heading", { name: "Not set up yet" }).waitFor();
      assert.match(await page.locator("#missing-settings").innerText(), /DATABASE_URL, KINGSAUTH_SECRET, WALLET_SERVICE_URL, DASHBOARD_TOKEN/);
    }
    assert.equal((await fetch(app.baseURL + "/dashboard/api/projects")).status, 503);
  } finally {
    await b?.close();
    await app.stop();
  }
});
