// The three areas as one site, in a real browser (run `npm run build` first):
// the landing page, a docs page, the dashboard's sign-in and projects, on a
// desktop and a phone, in both themes. One top bar, one theme, and a keyboard
// path from the landing page to the docs and to the dashboard's sign-in.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { launchBrowser, startDashboard, type Running } from "./helpers.ts";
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

const sizes = { desktop: { width: 1280, height: 800 }, phone: { width: 375, height: 800 } };

for (const [device, viewport] of Object.entries(sizes)) {
  test(`${device}: the landing page follows the design rules in both themes, and nothing spills sideways`, { skip }, async () => {
    const ctx = await browser!.newContext({ viewport });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && !m.text().startsWith("Failed to load resource") && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(app.baseURL + "/");
    await page.getByRole("heading", { level: 1, name: "Authentication for the kingdom." }).waitFor();
    await designRules(page, `the landing page on a ${device}`);
    await keyboardPath(page);
    await bothThemes(page, `the landing page on a ${device}`);
    assert.equal(await page.locator(".ka-cell").count(), 6);
    assert.equal(await page.getByRole("link", { name: "Read the docs" }).getAttribute("href"), "/docs");
    assert.equal(await page.getByRole("link", { name: "Open the dashboard" }).getAttribute("href"), "/dashboard");
    assert.equal(await page.locator("button.ka-btn:not([hidden]):not(.copy)").count(), 0, "the page's actions are links");
    const spill = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(spill <= 1, `the page is ${spill}px wider than the screen`);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  test(`${device}: one top bar and one theme across the landing page, the docs and the dashboard`, { skip }, async () => {
    const ctx = await browser!.newContext({ viewport });
    const page = await ctx.newPage();
    const bar = async () => (await page.locator(".ka-topbar nav").innerText()).replace(/\s+/g, " ").toLowerCase();
    await page.goto(app.baseURL + "/");
    await page.locator("#theme").waitFor();
    assert.match(await bar(), /docs dashboard light/);
    assert.equal(await page.locator(".ka-topbar .ka-logo").getAttribute("href"), "/");
    // Choose the light theme here, and it is the light theme in the docs and the dashboard, with no flash.
    await page.locator("#theme").click();
    for (const path of ["/docs/setup", "/dashboard", "/"]) {
      await page.goto(app.baseURL + path);
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "light", `${path} is light`);
      assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(250, 250, 250)");
    }
    // Moving inside the app by links keeps the same bar.
    await page.goto(app.baseURL + "/docs/setup");
    await page.getByRole("link", { name: "dashboard", exact: true }).click();
    await page.waitForURL("**/dashboard");
    await page.getByRole("heading", { name: "Sign in" }).waitFor();
    await page.getByRole("link", { name: "docs", exact: true }).click();
    await page.waitForURL("**/docs");
    await page.locator(".ka-topbar .ka-logo").click();
    await page.waitForURL(app.baseURL + "/");
    // Signed in, the same bar grows the dashboard's links, on every page; signed out, they go.
    await page.goto(app.baseURL + "/dashboard");
    await page.getByRole("button", { name: "Continue as demo user" }).click();
    await page.getByRole("heading", { name: "Your projects" }).waitFor();
    assert.match(await bar(), /docs dashboard .*sign out/);
    await page.goto(app.baseURL + "/docs");
    await page.getByRole("button", { name: "sign out" }).waitFor();
    await page.getByRole("button", { name: "sign out" }).click();
    await page.getByRole("button", { name: "sign out" }).waitFor({ state: "detached" });
    await page.goto(app.baseURL + "/dashboard");
    await page.getByRole("heading", { name: "Sign in" }).waitFor();
    await ctx.close();
  });

  test(`${device}: the dashboard's sign-in and projects, and a docs page, follow the design rules in both themes`, { skip }, async () => {
    const ctx = await browser!.newContext({ viewport });
    const page = await ctx.newPage();
    await page.goto(app.baseURL + "/dashboard");
    await page.getByRole("heading", { name: "Sign in" }).waitFor();
    await designRules(page, `the dashboard sign-in on a ${device}`);
    await bothThemes(page, `the dashboard sign-in on a ${device}`);
    await page.getByRole("button", { name: "Continue as demo user" }).click();
    await page.getByRole("heading", { name: "Your projects" }).waitFor();
    await designRules(page, `the dashboard projects on a ${device}`);
    await bothThemes(page, `the dashboard projects on a ${device}`);
    await ctx.close();
  });
}

test("a keyboard alone gets from the landing page to the docs, and to the dashboard's sign-in", { skip }, async () => {
  const ctx = await browser!.newContext({ viewport: sizes.desktop });
  const page = await ctx.newPage();
  const focused = () => page.evaluate(() => { const el = document.activeElement as HTMLElement; return `${el.tagName.toLowerCase()}:${(el.textContent ?? "").trim()}`; });
  const tabTo = async (label: RegExp) => {
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press("Tab");
      if (label.test(await focused())) return;
    }
    assert.fail(`Tab never reached ${label}`);
  };
  await page.goto(app.baseURL + "/");
  await page.getByRole("heading", { level: 1 }).waitFor();
  await page.waitForLoadState("networkidle");
  await tabTo(/^a:Read the docs$/);
  await page.keyboard.press("Enter");
  await page.waitForURL("**/docs");
  await page.getByRole("heading", { level: 1 }).waitFor();
  await page.goBack();
  await page.getByRole("heading", { level: 1, name: /kingdom/ }).waitFor();
  await page.waitForLoadState("networkidle");
  await tabTo(/^a:Open the dashboard$/);
  await page.keyboard.press("Enter");
  await page.waitForURL("**/dashboard");
  await page.getByRole("heading", { name: "Sign in" }).waitFor();
  await tabTo(/^button:Continue as demo user$/);
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { name: "Your projects" }).waitFor();
  await ctx.close();
});

test("the skip link on each area lands on that area's main", { skip }, async () => {
  const ctx = await browser!.newContext({ viewport: sizes.desktop });
  const page = await ctx.newPage();
  for (const path of ["/", "/docs/setup", "/dashboard"]) {
    await page.goto(app.baseURL + path);
    await page.waitForLoadState("networkidle");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "content", `${path}: focus is on the content`);
  }
  await ctx.close();
});
