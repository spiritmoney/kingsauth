// Not a test: takes the screenshots for the pull request. Run by hand:
//   node apps/dashboard/test/screenshots.ts docs/release/screenshots
// Docs home, a docs page, the dashboard sign-in and the projects page, on a
// desktop and a phone, in both themes.
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { toNodeHandler } from "kingsauth";
import { chromium } from "playwright";
import { stack } from "./helpers.ts";
import { serve as serveDocs } from "../../docs/src/serve.ts";

const outDir = resolve(process.argv[2] ?? "screenshots");
mkdirSync(outDir, { recursive: true });
const docsOut = mkdtempSync(join(tmpdir(), "docs-shots-"));
execFileSync("node", [resolve(import.meta.dirname, "../../docs/src/build.ts")], { env: { ...process.env, DOCS_OUT: docsOut } });
process.env.DOCS_OUT = docsOut;

const docs = await serveDocs(0);
const docsURL = `http://127.0.0.1:${(docs.address() as { port: number }).port}`;
let inner: (r: Request) => Promise<Response> = async () => new Response("", { status: 503 });
const dash = createServer(toNodeHandler((r) => inner(r)));
await new Promise<void>((ok) => dash.listen(0, "127.0.0.1", ok));
const dashURL = `http://127.0.0.1:${(dash.address() as { port: number }).port}`;
inner = stack({ baseURL: dashURL, kingschat: true }).handler;

const browser = await chromium.launch();
const sizes = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } } as const;
for (const [device, viewport] of Object.entries(sizes)) {
  for (const theme of ["dark", "light"]) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
    await ctx.addInitScript((t) => localStorage.setItem("ka-theme", t), theme);
    const page = await ctx.newPage();
    const shot = async (name: string) => { await page.evaluate(() => document.fonts.ready); await page.screenshot({ path: join(outDir, `${name}-${device}-${theme}.png`) }); };
    await page.goto(docsURL + "/index.html");
    await shot("docs-home");
    await page.goto(docsURL + "/setup.html");
    await shot("docs-page");
    await page.goto(dashURL + "/");
    await page.getByRole("heading", { name: "Sign in" }).waitFor();
    await shot("dashboard-sign-in");
    await page.getByRole("tab", { name: "Sign up" }).click();
    await page.getByLabel("Your name").fill("Ada Obi");
    await page.getByLabel("Email").fill(`ada-${device}-${theme}@example.com`);
    await page.getByLabel("Password").fill("correct horse battery");
    await page.getByRole("button", { name: "Create account" }).click();
    await page.getByRole("heading", { name: "Your projects" }).waitFor();
    for (const name of ["Notes app", "Church directory"]) {
      await page.getByLabel("Project name").fill(name);
      await page.getByRole("button", { name: "Create a project" }).click();
      await page.getByRole("heading", { name, exact: true }).waitFor();
      await page.getByRole("button", { name: "I have saved it" }).click();
      await page.getByRole("link", { name: "All projects" }).click();
      await page.getByRole("heading", { name: "Your projects" }).waitFor();
    }
    await shot("dashboard-projects");
    await ctx.close();
  }
}
await browser.close();
dash.closeAllConnections(); dash.close(); docs.closeAllConnections(); docs.close();
console.log("screenshots in", outDir);
