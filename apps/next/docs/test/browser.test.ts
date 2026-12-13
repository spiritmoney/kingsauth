// The built site in a real browser, served as a static host would serve it
// (run `npm run build` first): the design rules in both themes on a desktop
// and a phone, the keyboard path, search, copy buttons, the menu on a phone,
// and no flash of the wrong theme.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { resolve } from "node:path";
import { serve } from "../scripts/serve.ts";
// @ts-ignore plain JavaScript shared with the other apps
import { bothThemes, designRules, keyboardPath } from "../../../../scripts/design-rules.mjs";

let server: Awaited<ReturnType<typeof serve>>;
let browser: import("playwright").Browser | undefined;
let base = "";
let skip: string | false = false;

before(async () => {
  server = await serve(0, resolve(import.meta.dirname, "../out"));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const { chromium } = await import("playwright");
    browser = await chromium.launch();
  } catch (e) {
    if (process.env.CI) throw e;
    skip = "no browser available here: " + String(e).split("\n")[0];
  }
});
after(async () => {
  await browser?.close();
  server?.closeAllConnections();
  server?.close();
});

const sizes = { desktop: { width: 1280, height: 800 }, phone: { width: 375, height: 800 } };

for (const [device, viewport] of Object.entries(sizes)) {
  test(`${device}: the design rules hold on the home page and a docs page, in both themes, with a keyboard path`, { skip }, async () => {
    const ctx = await browser!.newContext({ viewport });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(String(e)));

    await page.goto(base + "/");
    await page.getByRole("heading", { level: 1 }).waitFor();
    await designRules(page, `the docs home on a ${device}`);
    await keyboardPath(page);
    await bothThemes(page, `the docs home on a ${device}`);

    await page.goto(base + "/setup/");
    await page.getByRole("heading", { level: 1 }).waitFor();
    await designRules(page, `a docs page on a ${device}`);
    await bothThemes(page, `a docs page on a ${device}`);
    // One level of numbering in the sidebar, and no prefix on a heading that is already numbered.
    if (device === "phone") await page.getByRole("button", { name: "Menu" }).click();
    const labels = await page.locator(".nav h2").allInnerTexts();
    assert.ok(labels.length >= 4 && labels.every((t, i) => t.replace(/\s+/g, " ").toLowerCase().startsWith(`0${i + 1} / `) && !/^0\d \/ 0\d/.test(t)), `sidebar labels: ${labels}`);
    const numbered = page.locator("article h2.numbered").first();
    assert.match(await numbered.innerText(), /^1\. /);
    assert.equal(await numbered.evaluate((el) => getComputedStyle(el, "::before").content), "none");
    const plain = page.locator("article h2:not(.numbered)").first();
    if (await plain.count()) assert.match(await plain.evaluate((el) => getComputedStyle(el, "::before").content), /^counter\(sec/);
    assert.deepEqual(errors.filter((e) => !/Failed to load resource/.test(e)), []);
    await ctx.close();
  });
}

test("the saved theme is on the page before any script of the app has run", { skip }, async () => {
  const ctx = await browser!.newContext();
  await ctx.addInitScript(() => localStorage.setItem("ka-theme", "light"));
  const page = await ctx.newPage();
  // No app script is allowed to load, so only the inline script in the head can have set the theme.
  await page.route("**/_next/**", (r) => r.abort());
  await page.goto(base + "/setup/");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "light");
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(250, 250, 250)");
  await ctx.close();
});

test("search finds a page with the keyboard, copy puts the code on the clipboard, and a Markdown copy is linked", { skip }, async () => {
  const ctx = await browser!.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage();
  await page.goto(base + "/");
  await page.getByRole("searchbox", { name: "Search the docs" }).waitFor();
  await page.waitForLoadState("networkidle");
  await page.keyboard.press("/");
  await page.getByRole("searchbox", { name: "Search the docs" }).fill("step-up");
  await page.locator("#results li[role=option]").first().waitFor();
  assert.ok((await page.locator("#results li[role=option]").count()) > 1);
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/#|\/[a-z-]+\/#/);
  await page.getByRole("heading", { level: 1 }).waitFor();

  await page.goto(base + "/setup/");
  await page.waitForLoadState("networkidle");
  const first = page.locator(".ka-code").first();
  const shown = await first.locator("code").textContent();
  await first.getByRole("button", { name: "Copy" }).click();
  await first.getByRole("button", { name: "Copied" }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), shown);

  await page.getByRole("searchbox").fill("zzzzqqqq");
  await page.getByText('Nothing found for "zzzzqqqq".').waitFor();

  const md = await page.getByRole("link", { name: "View this page as Markdown" }).getAttribute("href");
  assert.equal(md, "/setup.md");
  const res = await page.request.get(base + md!);
  assert.equal(res.status(), 200);
  assert.match(await res.text(), /^# /m);
  await ctx.close();
});

test("on a phone the menu opens, nothing spills sideways, and wide tables scroll in their own box", { skip }, async () => {
  const ctx = await browser!.newContext({ viewport: sizes.phone });
  const page = await ctx.newPage();
  await page.goto(base + "/routes/");
  await page.waitForLoadState("networkidle");
  const menu = page.getByRole("button", { name: "Menu" });
  assert.equal(await page.locator("#nav").isVisible(), false);
  await menu.click();
  assert.equal(await menu.getAttribute("aria-expanded"), "true");
  await page.getByRole("link", { name: "Error codes" }).click();
  await page.waitForURL(/\/errors\//);
  for (const path of ["/routes/", "/config/", "/wallets/"]) {
    await page.goto(base + path);
    const spill = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(spill <= 1, `${path} spills ${spill}px sideways`);
  }
  await ctx.close();
});

test("a path that is not a page shows the not-found page", { skip }, async () => {
  const ctx = await browser!.newContext();
  const page = await ctx.newPage();
  const res = await page.goto(base + "/no-such-page/");
  assert.equal(res!.status(), 404);
  await page.getByRole("heading", { name: "That page is not here" }).waitFor();
  await ctx.close();
});
