import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { serve } from "../src/serve.ts";
// @ts-ignore plain JavaScript shared with the dashboard tests
import { bothThemes, designRules, keyboardPath } from "../../../scripts/design-rules.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = mkdtempSync(join(tmpdir(), "docs-browser-"));
process.env.DOCS_OUT = out;
execFileSync("node", [join(root, "src", "build.ts")], { env: { ...process.env, DOCS_OUT: out } });

let server: Awaited<ReturnType<typeof serve>>;
let browser: import("playwright").Browser | undefined;
let base = "";
let skip: string | false = false;

before(async () => {
  server = await serve(0);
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

test("search finds a page by a word, with the keyboard, and copy puts the code on the clipboard", { skip }, async () => {
  const ctx = await browser!.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));

  // The home page and a docs page follow the design system, in both themes, with a keyboard path.
  await page.goto(base + "/index.html");
  await designRules(page, "the docs home");
  await keyboardPath(page);
  await bothThemes(page, "the docs home");
  await page.goto(base + "/setup.html");
  // One level of numbering in the sidebar, and no prefix on a heading that is already numbered.
  const labels = await page.locator(".nav h2").allInnerTexts();
  assert.ok(labels.length >= 4 && labels.every((t, i) => t.replace(/\s+/g, " ").toLowerCase().startsWith(`0${i + 1} / `) && !/^0\d \/ 0\d/.test(t)), `sidebar labels: ${labels}`);
  const numbered = page.locator("article h2.numbered").first();
  assert.match(await numbered.innerText(), /^1\. /);
  assert.equal(await numbered.evaluate((el) => getComputedStyle(el, "::before").content), "none");
  const plain = page.locator("article h2:not(.numbered)").first();
  if (await plain.count()) assert.match(await plain.evaluate((el) => getComputedStyle(el, "::before").content), /^counter\(sec/);
  await designRules(page, "a docs page");
  await bothThemes(page, "a docs page");

  await page.goto(base + "/index.html");
  await page.keyboard.press("/");
  await page.getByRole("searchbox", { name: "Search the docs" }).fill("step-up");
  await page.locator("#results li[role=option]").first().waitFor();
  assert.ok((await page.locator("#results li[role=option]").count()) > 1);
  await page.keyboard.press("Enter");
  await page.waitForURL(/\.html#/);
  await page.getByRole("heading", { level: 1 }).waitFor();

  await page.goto(base + "/setup.html");
  const first = page.locator(".ka-code").first();
  const shown = await first.locator("code").textContent();
  await first.getByRole("button", { name: "Copy" }).click();
  await first.getByRole("button", { name: "Copied" }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), shown);

  await page.getByRole("searchbox").fill("zzzzqqqq");
  await page.getByText('Nothing found for "zzzzqqqq".').waitFor();
  assert.deepEqual(errors.filter((e) => !/Failed to load resource/.test(e)), []);
  await ctx.close();
});

test("on a phone the menu opens, nothing spills sideways, and wide tables scroll in their own box", { skip }, async () => {
  const ctx = await browser!.newContext({ viewport: { width: 375, height: 800 } });
  const page = await ctx.newPage();
  await page.goto(base + "/routes.html");
  const menu = page.getByRole("button", { name: "Menu" });
  assert.equal(await page.locator("#nav").isVisible(), false);
  await menu.click();
  assert.equal(await menu.getAttribute("aria-expanded"), "true");
  await page.getByRole("link", { name: "Error codes" }).click();
  await page.waitForURL(/errors\.html/);
  for (const path of ["/routes.html", "/config.html", "/wallets.html"]) {
    await page.goto(base + path);
    const spill = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(spill <= 1, `${path} spills ${spill}px sideways`);
  }
  await page.goto(base + "/index.html");
  await designRules(page, "the docs home on a phone");
  await page.goto(base + "/setup.html");
  await designRules(page, "a docs page on a phone");
  await ctx.close();
});
