// Not a test: every main page at 375px wide, in both themes, for the pull request.
//   node apps/next/screenshots-mobile.ts docs/release/screenshots/next/mobile
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium, devices } from "playwright";
import { startDashboard } from "./web/test/helpers.ts";

const outDir = resolve(process.argv[2] ?? "screenshots-mobile");
mkdirSync(outDir, { recursive: true });
const app = await startDashboard({ KINGSAUTH_DEMO: "1", KINGSAUTH_DEMO_ALLOW: "1" });
const browser = await chromium.launch();
for (const theme of ["dark", "light"]) {
  const ctx = await browser.newContext({ ...devices["iPhone 14"], viewport: { width: 375, height: 812 }, deviceScaleFactor: 2 });
  await ctx.addInitScript((t) => localStorage.setItem("ka-theme", t), theme);
  const page = await ctx.newPage();
  const shot = async (name: string, fullPage = true) => {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(outDir, `${name}-${theme}.png`), fullPage });
  };
  const go = async (path: string) => { await page.goto(app.baseURL + path); await page.waitForLoadState("networkidle"); };

  await go("/");
  await page.evaluate(() => document.querySelectorAll("[data-reveal]").forEach((e) => e.setAttribute("data-reveal", "in")));
  await shot("landing");
  await go("/docs");
  await shot("docs-introduction");
  await go("/docs/setup");
  await shot("docs-quickstart");
  await go("/docs/nextjs");
  await shot("docs-framework-page");
  await page.getByRole("button", { name: "Open the menu" }).click();
  await shot("docs-menu-open", false);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /search/i }).first().click().catch(() => {});
  await page.keyboard.type("passkeys");
  await shot("search-sheet", false);
  await page.keyboard.press("Escape");

  await go("/dashboard");
  await shot("dashboard-sign-in");
  await page.getByRole("button", { name: "Continue as demo user" }).click();
  await page.getByRole("heading", { level: 1, name: "Projects" }).waitFor();
  await page.waitForTimeout(300);
  await shot("dashboard-projects");
  await page.locator("#new-project").click();
  await page.waitForTimeout(400);
  await shot("dashboard-new-project-sheet", false);
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Church directory" }).click();
  await page.getByRole("heading", { level: 1, name: "Church directory", exact: true }).waitFor();
  const base = new URL(page.url()).pathname;
  await page.waitForLoadState("networkidle");
  await shot("dashboard-overview");
  await page.locator("#dash-menu").click();
  await shot("dashboard-menu-open", false);
  await page.keyboard.press("Escape");
  for (const tab of ["keys", "usage", "plan", "team", "settings"]) {
    await go(base + "/" + tab);
    await page.waitForTimeout(300);
    await shot(`dashboard-${tab}`);
  }
  await ctx.close();
}
await browser.close();
await app.stop();
