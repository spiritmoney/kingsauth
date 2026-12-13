// The three areas as one site, in a real browser (run `npm run build` first):
// the landing page, a docs page, the dashboard's sign-in and projects, on a
// desktop and a phone, in both themes. One top bar, one theme, and a keyboard
// path from the landing page to the docs and to the dashboard's sign-in.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { signOut } from "./journey.ts";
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
    await page.waitForLoadState("networkidle");
    await designRules(page, `the landing page on a ${device}`);
    await keyboardPath(page);
    await bothThemes(page, `the landing page on a ${device}`);
    // Scroll to the end so every section has been revealed, then check them all.
    await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 400) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 40)); } });
    assert.equal(await page.locator(".feature").count(), 9);
    assert.equal(await page.locator(".ka-marquee").count(), 4);
    assert.equal(await page.getByRole("link", { name: "Get started" }).first().getAttribute("href"), "/docs/setup");
    assert.equal(await page.getByRole("link", { name: "Open the dashboard" }).first().getAttribute("href"), "/dashboard");
    const spill = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(spill <= 1, `the page is ${spill}px wider than the screen`);
    // The command box has three tabs and a copy button.
    const tabs = page.getByRole("tablist", { name: "Ways to start" }).first();
    assert.deepEqual(await tabs.getByRole("tab").allInnerTexts(), ["Terminal", "AI prompt", "llms.txt"]);
    await tabs.getByRole("tab", { name: "AI prompt" }).click();
    assert.match(await page.locator(".cmd-panel pre").first().innerText(), /npx kingsauth init --yes/);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  test(`${device}: one top bar and one theme across the landing page, the docs and the dashboard`, { skip }, async () => {
    const ctx = await browser!.newContext({ viewport });
    const page = await ctx.newPage();
    await page.goto(app.baseURL + "/");
    await page.waitForLoadState("networkidle");
    assert.equal(await page.locator(".ka-topbar .ka-logo").getAttribute("href"), "/");
    if (device === "desktop") assert.match((await page.locator("#site-nav").innerText()).replace(/\s+/g, " ").toLowerCase(), /docs features dashboard search/);
    else assert.equal(await page.locator("#site-nav").isVisible(), false, "the links are in the menu on a phone");
    // Choose the light theme here, and it is the light theme in the docs and the dashboard, with no flash.
    if (device === "desktop") await page.locator("#theme").click();
    else { await page.getByRole("button", { name: "Open the menu" }).click(); await page.locator("#theme-drawer").click(); await page.keyboard.press("Escape"); }
    for (const path of ["/docs/setup", "/dashboard", "/"]) {
      await page.goto(app.baseURL + path);
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "light", `${path} is light`);
      assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(250, 250, 250)");
    }
    // Signed in, the bar shows the person; signed out, it does not.
    await page.goto(app.baseURL + "/dashboard");
    await page.getByRole("button", { name: "Continue as demo user" }).click();
    await page.getByRole("heading", { level: 1, name: "Projects" }).waitFor();
    await page.goto(app.baseURL + "/docs");
    if (device === "desktop") await page.getByRole("button", { name: "Sign out" }).waitFor();
    await signOut(page, device);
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
    await page.getByRole("heading", { level: 1, name: "Projects" }).waitFor();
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
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      if (label.test(await focused())) return;
    }
    assert.fail(`Tab never reached ${label}`);
  };
  await page.goto(app.baseURL + "/");
  await page.getByRole("heading", { level: 1 }).waitFor();
  await page.waitForLoadState("networkidle");
  await tabTo(/^a:Get started$/);
  await page.keyboard.press("Enter");
  await page.waitForURL("**/docs/setup");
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
  await page.getByRole("heading", { level: 1, name: "Projects" }).waitFor();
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
