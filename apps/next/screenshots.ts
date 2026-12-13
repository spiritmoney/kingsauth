// Not a test: takes the screenshots for the pull request. Run by hand after
// building the app:
//   node apps/next/screenshots.ts docs/release/screenshots/next
// The landing page, a docs page, and the dashboard's sign-in and projects (demo
// mode), on a desktop and a phone, in both themes.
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
    const shot = async (name: string) => { await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(150); await page.screenshot({ path: join(outDir, `${name}-${device}-${theme}.png`) }); };
    await page.goto(app.baseURL + "/");
    await page.waitForLoadState("networkidle");
    await shot("landing");
    await page.goto(app.baseURL + "/docs/setup");
    await page.waitForLoadState("networkidle");
    await shot("docs-page");
    await page.goto(app.baseURL + "/dashboard");
    await page.getByRole("heading", { name: "Sign in" }).waitFor();
    await shot("dashboard-sign-in");
    await page.getByRole("button", { name: "Continue as demo user" }).click();
    await page.getByRole("heading", { name: "Your projects" }).waitFor();
    await page.getByRole("link", { name: /Church directory/ }).waitFor();
    await shot("dashboard-projects");
    await ctx.close();
  }
}
await browser.close();
await app.stop();
console.log("screenshots in", outDir);
