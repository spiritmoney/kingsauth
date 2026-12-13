// Not a test: takes the screenshots for the pull request. Run by hand after
// building the app:
//   node apps/next/screenshots.ts docs/release/screenshots/next
// Both themes: the landing page (full page, desktop and phone), a docs page,
// the docs on a phone with the menu open, the search dialog, the dashboard
// overview, API keys, an empty state and the sign-in screen (demo mode).
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { startDashboard } from "./web/test/helpers.ts";

const outDir = resolve(process.argv[2] ?? "screenshots");
mkdirSync(outDir, { recursive: true });
const app = await startDashboard({ KINGSAUTH_DEMO: "1", KINGSAUTH_DEMO_ALLOW: "1" });
const browser = await chromium.launch();
const sizes = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } } as const;
for (const [device, viewport] of Object.entries(sizes)) {
  for (const theme of ["dark", "light"]) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
    await ctx.addInitScript((t) => localStorage.setItem("ka-theme", t), theme);
    const page = await ctx.newPage();
    const shot = async (name: string, fullPage = false) => {
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(250);
      await page.screenshot({ path: join(outDir, `${name}-${device}-${theme}.png`), fullPage });
    };
    const go = async (path: string) => { await page.goto(app.baseURL + path); await page.waitForLoadState("networkidle"); };

    await go("/");
    await page.evaluate(() => document.querySelectorAll("[data-reveal]").forEach((e) => e.setAttribute("data-reveal", "in")));
    await shot("landing", true);

    await go("/docs/setup");
    await shot("docs-page");
    if (device === "phone") {
      await page.getByRole("button", { name: /docs menu|menu/i }).first().click().catch(() => {});
      await shot("docs-phone-drawer");
      await page.keyboard.press("Escape");
    }
    await go("/docs");
    await page.keyboard.press("Control+k");
    await page.getByRole("dialog").waitFor().catch(() => {});
    await page.keyboard.type("passkeys");
    await page.waitForTimeout(300);
    await shot("search-dialog");

    await go("/dashboard");
    await shot("dashboard-sign-in");
    await page.getByRole("button", { name: "Continue as demo user" }).click();
    await page.getByRole("heading", { level: 1, name: "Projects" }).waitFor();
    await page.getByRole("link", { name: "Church directory" }).click();
    await page.getByRole("heading", { level: 1, name: "Church directory", exact: true }).waitFor();
    await page.waitForLoadState("networkidle");
    await shot("dashboard-overview");
    const keys = page.url() + "/keys";
    await page.goto(keys); await page.waitForLoadState("networkidle"); await page.getByRole("heading", { level: 2 }).first().waitFor();
    await shot("dashboard-api-keys");
    // An empty state: a project made just now has no usage and no activity.
    await go("/dashboard?new=1");
    await page.getByLabel("Project name").fill("New choir app");
    await page.getByRole("button", { name: "Create a project" }).click();
    await page.getByRole("heading", { level: 1, name: "New choir app", exact: true }).waitFor();
    await page.getByRole("button", { name: "I have saved it" }).click().catch(() => {});
    await page.waitForTimeout(300);
    await shot("dashboard-empty-state");
    await ctx.close();
  }
}
await browser.close();
await app.stop();
