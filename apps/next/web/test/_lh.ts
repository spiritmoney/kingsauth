import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { startDashboard } from "./helpers.ts";
const S = process.argv[2];
const app = await startDashboard({ KINGSAUTH_DEMO: "1", KINGSAUTH_DEMO_ALLOW: "1" });
const b = await chromium.launch({ args: ["--remote-debugging-port=9333"] });
const page = await (await b.newContext()).newPage();
await page.goto(app.baseURL + "/dashboard");
await page.getByRole("button", { name: "Continue as demo user" }).click();
await page.getByRole("link", { name: "Church directory" }).click();
await page.getByRole("heading", { level: 1, name: "Church directory", exact: true }).waitFor();
const dash = page.url();
const targets: Record<string, string> = { landing: app.baseURL + "/", docs: app.baseURL + "/docs/setup", dashboard: dash, signin: "" };
for (const [n, u] of Object.entries(targets)) {
  if (!u) continue;
  try {
    execFileSync(S + "/lh/node_modules/.bin/lighthouse", [u, "--port=9333", "--preset=desktop", "--only-categories=accessibility,best-practices,performance,seo", "--output=json", "--output-path=" + S + "/lh/" + n + ".json", "--disable-storage-reset", "--quiet"], { stdio: "inherit" });
  } catch (e) { console.log(n, "failed", String(e).slice(0, 200)); }
}
await b.close(); await app.stop();
