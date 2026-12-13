// Not a test: takes the screenshots for the pull request. Run by hand after
// building both apps:
//   node apps/next/screenshots.ts docs/release/screenshots/next
// The docs home and a docs page, and the dashboard in demo mode (sign-in,
// projects, one project), on a desktop and a phone, in both themes.
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { serve } from "./docs/scripts/serve.ts";
import { startDashboard } from "./dashboard/test/helpers.ts";

const outDir = resolve(process.argv[2] ?? "screenshots");
mkdirSync(outDir, { recursive: true });

const docs = await serve(0, resolve(import.meta.dirname, "docs/out"));
const docsURL = `http://127.0.0.1:${(docs.address() as { port: number }).port}`;
const dash = await startDashboard({ KINGSAUTH_DEMO: "1", KINGSAUTH_DEMO_ALLOW: "1" });

const browser = await chromium.launch();
const sizes = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } } as const;
for (const [device, viewport] of Object.entries(sizes)) {
  for (const theme of ["dark", "light"]) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
    await ctx.addInitScript((t) => localStorage.setItem("ka-theme", t), theme);
    const page = await ctx.newPage();
    const shot = async (name: string) => { await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(150); await page.screenshot({ path: join(outDir, `${name}-${device}-${theme}.png`) }); };
    await page.goto(docsURL + "/");
    await page.waitForLoadState("networkidle");
    await shot("docs-home");
    await page.goto(docsURL + "/setup/");
    await page.waitForLoadState("networkidle");
    await shot("docs-page");
    await page.goto(dash.baseURL + "/");
    await page.getByRole("heading", { name: "Sign in" }).waitFor();
    await shot("dashboard-sign-in");
    await page.getByRole("button", { name: "Continue as demo user" }).click();
    await page.getByRole("heading", { name: "Your projects" }).waitFor();
    await page.getByRole("link", { name: /Church directory/ }).waitFor();
    await shot("dashboard-projects");
    await page.getByRole("link", { name: /Church directory/ }).click();
    await page.getByRole("heading", { name: "Church directory", exact: true }).waitFor();
    await page.getByRole("heading", { name: "Team" }).waitFor();
    await page.getByText("Ada Obi").first().waitFor();
    await shot("dashboard-project");
    await ctx.close();
  }
}
await browser.close();
await dash.stop();
docs.closeAllConnections();
docs.close();
console.log("screenshots in", outDir);
