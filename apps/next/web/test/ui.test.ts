// The shared pieces in a real browser: the phone drawer (focus trap, Escape,
// scroll lock), the search dialog, code tabs that remember their choice, the
// dashboard's sidebar and project switcher, dialogs, toasts, empty states and
// the first-run checklist. Run `npm run build` first.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { launchBrowser, startDashboard, type Running } from "./helpers.ts";
import { goTab, journey } from "./journey.ts";
// @ts-ignore plain JavaScript shared with the other apps
import { designRules } from "../../../../scripts/design-rules.mjs";

let app: Running;
let browser: Awaited<ReturnType<typeof launchBrowser>>["browser"];
let skip: string | false = false;
before(async () => {
  ({ browser, skip } = await launchBrowser());
  app = await startDashboard({ KINGSAUTH_DEMO: "1", KINGSAUTH_DEMO_ALLOW: "1" });
});
after(async () => { await browser?.close(); await app?.stop(); });

test("phone: the drawer opens, traps focus, closes on Escape and locks the scroll", { skip }, async () => {
  const ctx = await browser!.newContext({ viewport: { width: 375, height: 700 } });
  const page = await ctx.newPage();
  await page.goto(app.baseURL + "/docs/setup");
  await page.waitForLoadState("networkidle");
  const open = page.getByRole("button", { name: "Open the menu" });
  await open.click();
  const drawer = page.getByRole("dialog", { name: "Menu" });
  await drawer.waitFor();
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).overflow), "hidden", "the page behind does not scroll");
  assert.ok(await drawer.evaluate((el) => el.contains(document.activeElement)), "focus moved into the drawer");
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press("Tab");
    assert.ok(await drawer.evaluate((el) => el.contains(document.activeElement)), "Tab never leaves the drawer");
  }
  assert.ok((await drawer.getByRole("link", { name: "Quickstart" }).count()) > 0, "the docs menu is in the drawer");
  await page.keyboard.press("Escape");
  await drawer.waitFor({ state: "detached" });
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.body).overflow), "hidden");
  assert.ok(await open.evaluate((el) => el === document.activeElement), "focus returns to the button");
  await ctx.close();
});

test("the search dialog opens with Ctrl+K, finds, moves with the arrows and closes with Escape", { skip }, async () => {
  const ctx = await browser!.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await page.goto(app.baseURL + "/");
  await page.waitForLoadState("networkidle");
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Search the docs" });
  await dialog.waitFor();
  await page.keyboard.type("passkey");
  await dialog.getByRole("option").first().waitFor();
  await designRules(page, "the search dialog");
  await page.keyboard.press("ArrowDown");
  assert.equal(await dialog.getByRole("option").nth(1).getAttribute("aria-selected"), "true");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await page.getByRole("button", { name: /search/i }).first().click();
  await dialog.waitFor();
  await ctx.close();
});

test("code tabs remember the choice on this page and on the next", { skip }, async () => {
  const ctx = await browser!.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await page.goto(app.baseURL + "/docs/installation");
  await page.waitForLoadState("networkidle");
  const group = page.locator("[data-tabgroup]").first();
  await group.getByRole("tab", { name: "pnpm" }).click();
  assert.equal(await group.getByRole("tab", { name: "pnpm" }).getAttribute("aria-selected"), "true");
  assert.equal(await group.getByRole("tabpanel").filter({ visible: true }).count(), 1);
  assert.match(await group.getByRole("tabpanel").filter({ visible: true }).innerText(), /pnpm add kingsauth/);
  await page.reload();
  await page.waitForLoadState("networkidle");
  assert.equal(await page.locator("[data-tabgroup]").first().getByRole("tab", { name: "pnpm" }).getAttribute("aria-selected"), "true", "remembered after a reload");
  await ctx.close();
});

test("docs pages have breadcrumbs, a current section in 'On this page', previous and next, and page tools", { skip }, async () => {
  const ctx = await browser!.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await page.goto(app.baseURL + "/docs/passkeys");
  await page.waitForLoadState("networkidle");
  assert.match(await page.locator(".ka-crumbs").innerText(), /Docs\s+Authentication\s+Passkeys/);
  assert.equal(await page.locator(".toc a[aria-current='true']").count(), 1);
  await page.getByRole("link", { name: "Behind the scenes" }).last().click();
  await page.waitForFunction(() => document.querySelector(".toc a[aria-current='true']")?.textContent === "Behind the scenes");
  assert.ok(await page.locator(".ka-prevnext").count());
  await page.getByRole("button", { name: "Open in…" }).click();
  assert.match((await page.getByRole("menuitem", { name: "Claude" }).getAttribute("href")) ?? "", /^https:\/\/claude\.ai\//);
  assert.match((await page.getByRole("link", { name: "Edit on GitHub" }).getAttribute("href")) ?? "", /github\.com\/spiritmoney\/kingsauth\/edit\/main\/docs\/passkeys\.md$/);
  await page.getByRole("button", { name: /ask ai/i }).click();
  await page.getByRole("dialog").getByRole("link", { name: /llms-full\.txt/ }).waitFor();
  await ctx.close();
});

for (const device of ["desktop", "phone"] as const) {
  test(`${device}: the dashboard's sidebar, project switcher, dialogs, toasts, empty states and checklist`, { skip }, async () => {
    const ctx = await browser!.newContext({ viewport: device === "desktop" ? { width: 1280, height: 800 } : { width: 375, height: 800 } });
    const page = await ctx.newPage();
    page.on("dialog", (d) => d.accept());
    await page.goto(app.baseURL + "/dashboard");
    await page.getByRole("button", { name: "Continue as demo user" }).click();
    await page.getByRole("heading", { level: 1, name: "Projects" }).waitFor();
    if (device === "desktop") {
      await page.locator("#project-switcher").click();
      assert.equal(await page.getByRole("option").count() >= 1, true, "projects and the new-project link");
      await page.keyboard.press("Escape");
    }
    // A new project has an empty chart and an unfinished checklist; the dialog closes with Escape.
    await journey(page, device, { project: "Women's choir", renamed: "Choir", onlyProject: false });
    await ctx.close();
  });
}

test("a project that does not exist shows an empty state, not a broken page", { skip }, async () => {
  const ctx = await browser!.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await page.goto(app.baseURL + "/dashboard");
  await page.getByRole("button", { name: "Continue as demo user" }).click();
  await page.getByRole("heading", { level: 1, name: "Projects" }).waitFor();
  await page.goto(app.baseURL + "/dashboard/projects/prjffffffffffff");
  await page.getByText("Project not found").waitFor();
  assert.equal((await page.goto(app.baseURL + "/dashboard/projects/prjffffffffffff/nothing"))!.status(), 404);
  await ctx.close();
});
