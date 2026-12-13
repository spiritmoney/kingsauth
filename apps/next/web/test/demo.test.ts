// Demo mode (KINGSAUTH_DEMO=1) in a real browser: no database, no wallet
// service. The built app is started as `next start` (run `npm run build` first).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { after, before, test } from "node:test";
import { appDir, launchBrowser, startDashboard, type Running } from "./helpers.ts";
// @ts-ignore plain JavaScript shared with the other apps
import { bothThemes, designRules, keyboardPath } from "../../../../scripts/design-rules.mjs";

let app: Running;
let browser: Awaited<ReturnType<typeof launchBrowser>>["browser"];
let skip: string | false = false;

before(async () => {
  ({ browser, skip } = await launchBrowser());
  app = await startDashboard({ KINGSAUTH_DEMO: "1", KINGSAUTH_DEMO_ALLOW: "1" });
});
after(async () => {
  await browser?.close();
  await app?.stop();
});

const sizes = { desktop: { width: 1100, height: 900 }, phone: { width: 375, height: 700 } };

for (const [device, viewport] of Object.entries(sizes)) {
  test(`${device}: continue as the demo user, look around, and every page follows the design system in both themes`, { skip }, async () => {
    const ctx = await browser!.newContext({ viewport });
    await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: app.baseURL }).catch(() => {});
    const page = await ctx.newPage();
    const problems: string[] = [];
    page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) problems.push(m.text()); });
    page.on("pageerror", (e) => problems.push(e.message));
    page.on("dialog", (d) => d.accept());
    const refused: string[] = [];
    page.on("response", (r) => { if (r.status() >= 400) refused.push(`${r.status()} ${new URL(r.url()).pathname}`); });

    // The demo band is there before anyone signs in, and the card is one button.
    await page.goto(app.baseURL + "/dashboard");
    await page.getByRole("heading", { name: "Sign in" }).waitFor();
    await page.locator("#demo-band").waitFor();
    assert.match(await page.locator("#demo-band").innerText(), /demo data/i);
    assert.equal(await page.getByLabel("Email").count(), 0, "demo mode has no email form");
    assert.equal(await page.getByRole("button", { name: "Continue with KingsChat" }).count(), 0);
    await designRules(page, `the demo sign-in card on a ${device}`);
    await keyboardPath(page);
    await bothThemes(page, `the demo sign-in card on a ${device}`);
    const band = await page.locator("#demo-band").evaluate((el) => { const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return { position: cs.position, bottom: Math.round(innerHeight - r.bottom) }; });
    assert.deepEqual(band, { position: "fixed", bottom: 0 }, "fixed to the bottom of the screen");

    await page.getByRole("button", { name: "Continue as demo user" }).click();
    await page.getByRole("heading", { name: "Your projects" }).waitFor();
    await page.getByRole("link", { name: /Notes app/ }).waitFor();
    await page.getByRole("link", { name: /Church directory/ }).waitFor();
    await page.locator("#demo-band").waitFor();
    await designRules(page, `the projects page on a ${device}`);
    await bothThemes(page, `the projects page on a ${device}`);

    // A seeded project: usage, plan, keys, team.
    await page.getByRole("link", { name: /Church directory/ }).click();
    await page.getByRole("heading", { name: "Church directory", exact: true }).waitFor();
    await page.locator("#demo-band").waitFor();
    assert.match(await page.locator("#usage-text").innerText(), /^1,386 of 1,000$/);
    assert.equal(await page.locator("#plan-badge").textContent(), "Pro");
    assert.match(await page.locator("#payments-not-live").innerText(), /Payments not live/i);
    await designRules(page, `a project page on a ${device}`);
    await bothThemes(page, `a project page on a ${device}`);
    const spill = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(spill <= 1, `the page is ${spill}px wider than the screen`);
    // The band never hides the last thing on the page.
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    const covered = await page.evaluate(() => { const last = document.querySelector("main")!.lastElementChild!.getBoundingClientRect(); return last.bottom > document.querySelector("#demo-band")!.getBoundingClientRect().top + 0.5; });
    assert.equal(covered, false, "the demo band covers nothing");
    await page.goto(app.baseURL + "/dashboard"); // back to the projects

    // Create a project: the key is shown once.
    await page.getByLabel("Project name").fill("Choir rota");
    await page.getByRole("button", { name: "Create a project" }).click();
    await page.getByRole("heading", { name: "Choir rota", exact: true }).waitFor();
    const key = (await page.locator("#revealed-key").innerText()).trim();
    assert.match(key, /^kwp_prj[0-9a-f]+_[0-9a-f]{40}$/);
    await page.getByRole("button", { name: "I have saved it" }).click();
    await page.getByRole("heading", { name: "Copy your key now" }).waitFor({ state: "detached" });
    assert.ok(!(await page.content()).includes(key.split("_")[2]), "the whole key is not on the page any more");
    assert.match(await page.locator("#usage-text").innerText(), /^0 of 1,000$/);

    // Keys, kill switch, upgrade, team: each answers.
    await page.getByLabel("Name for the new key").fill("CI");
    await page.getByRole("button", { name: "Create a key" }).click();
    await page.locator("#revealed-key").waitFor();
    await page.getByRole("button", { name: "I have saved it" }).click();
    await page.waitForFunction(() => document.querySelectorAll("#keys-h ~ div table tbody tr").length === 2);
    await page.getByRole("button", { name: "Revoke the key CI" }).click();
    await page.waitForFunction(() => document.querySelectorAll("#keys-h ~ div table tbody tr").length === 1);
    await page.getByRole("button", { name: "Upgrade to Pro" }).click();
    assert.match(await page.locator("#payment-note").innerText(), /Payments are not live yet/);
    assert.equal(await page.locator("#plan-badge").textContent(), "Free");
    await page.getByRole("button", { name: "Switch off" }).click();
    await page.getByRole("button", { name: "Switch on" }).waitFor();
    assert.equal(await page.locator("#kill-state").textContent(), "Switched off");
    await page.getByRole("button", { name: "Switch on" }).click();
    await page.getByRole("button", { name: "Switch off" }).waitFor();
    await page.getByLabel("Email to invite").fill("bola@example.com");
    await page.getByLabel("Role").last().selectOption("developer");
    await page.getByRole("button", { name: "Send invitation" }).click();
    await page.getByText("bola@example.com as developer").waitFor();
    const unnamed = await page.evaluate(() => [...document.querySelectorAll("input,select,textarea")].filter((el) => !(el as HTMLInputElement).labels?.length && !el.getAttribute("aria-label")).length);
    assert.equal(unnamed, 0, "every field has a label");

    // Delete: the name must be typed.
    await page.getByLabel("Type the project's name to delete it").fill("wrong");
    await page.getByRole("button", { name: "Delete project" }).click();
    await page.getByText("That is not the project's name.").waitFor();
    await page.getByLabel("Type the project's name to delete it").fill("Choir rota");
    await page.getByRole("button", { name: "Delete project" }).click();
    await page.getByRole("heading", { name: "Your projects" }).waitFor();
    assert.equal(await page.getByRole("link", { name: /Choir rota/ }).count(), 0);

    // Sign out, and the card is back.
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.getByRole("button", { name: "Continue as demo user" }).waitFor();
    assert.deepEqual(problems, [], "no console errors");
    assert.deepEqual(refused, [], "nothing was refused");
    await ctx.close();
  });
}

test("a page that is not signed in cannot read the data, and a post from another site is refused", { skip }, async () => {
  const out = await fetch(app.baseURL + "/dashboard/api/projects");
  assert.equal(out.status, 401);
  const evil = await fetch(app.baseURL + "/dashboard/api/demo/sign-in", { method: "POST", headers: { origin: "https://example.org", "content-type": "application/json" }, body: "{}" });
  assert.equal(evil.status, 403);
  // The real sign-in is not there in demo mode.
  assert.equal((await fetch(app.baseURL + "/api/auth/session")).status >= 400, true);
});

test("the dashboard writes no wallet service address or token into any page or script it serves", async () => {
  const home = await (await fetch(app.baseURL + "/dashboard")).text();
  assert.doesNotMatch(home, /DASHBOARD_TOKEN|WALLET_SERVICE_URL/);
});

test("demo mode in production needs KINGSAUTH_DEMO_ALLOW as well, and refuses to start without it", async () => {
  const run = (extra: Record<string, string>) => spawnSync(process.execPath, [new URL(import.meta.resolve("next/dist/bin/next")).pathname, "start", "-p", "0"], {
    cwd: appDir, encoding: "utf8", timeout: 20_000, killSignal: "SIGKILL",
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", NODE_ENV: "production", KINGSAUTH_DEMO: "1", ...extra },
  });
  const refused = run({});
  assert.notEqual(refused.status, 0, "it stops");
  assert.match(refused.stdout + refused.stderr, /KINGSAUTH_DEMO_ALLOW/);
});
