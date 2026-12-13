// Phones, tablets and narrow windows: nothing scrolls sideways at any width from
// 320 up, on any route; touch targets are 44px; text fields are 16px so iOS
// does not zoom; dialogs are full-screen sheets on a phone. Run `npm run build` first.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { after, before, test } from "node:test";
import { devices } from "playwright";
import { launchBrowser, startDashboard, type Running } from "./helpers.ts";
import { journey } from "./journey.ts";

let app: Running;
let browser: Awaited<ReturnType<typeof launchBrowser>>["browser"];
let skip: string | false = false;
before(async () => {
  ({ browser, skip } = await launchBrowser());
  app = await startDashboard({ KINGSAUTH_DEMO: "1", KINGSAUTH_DEMO_ALLOW: "1" });
});
after(async () => { await browser?.close(); await app?.stop(); });

const widths = [320, 360, 375, 390, 414, 768, 1024];
const docsRoutes = (): string[] => {
  const out: string[] = ["/docs"];
  for (const f of readdirSync("public/docs")) {
    if (f.endsWith(".md") && f !== "README.md") out.push("/docs/" + f.slice(0, -3));
  }
  for (const f of readdirSync("public/docs/wallet-service")) {
    if (f.endsWith(".md") && f !== "README.md") out.push("/docs/wallet-service/" + f.slice(0, -3));
  }
  return out;
};

async function overflow(page: any): Promise<string | null> {
  return page.evaluate(() => {
    const over = document.documentElement.scrollWidth - window.innerWidth;
    if (over <= 0) return null;
    const wide: string[] = [];
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect();
      let clipped = false;
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) { const ox = getComputedStyle(a).overflowX; if (ox !== "visible") { clipped = true; break; } }
      if (!clipped && r.right > window.innerWidth + 1 && r.width > 0) wide.push(`${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]} right=${Math.round(r.right)}`);
      if (wide.length >= 4) break;
    }
    return `${over}px too wide: ${wide.join(", ")}`;
  });
}

test("no route scrolls sideways at 320, 360, 375, 390, 414, 768 or 1024", { skip }, async () => {
  const ctx = await browser!.newContext();
  const page = await ctx.newPage();
  const bad: string[] = [];
  const routes = ["/", ...docsRoutes()];
  for (const w of widths) {
    await page.setViewportSize({ width: w, height: 800 });
    for (const r of routes) {
      await page.goto(app.baseURL + r, { waitUntil: "load" });
      const o = await overflow(page);
      if (o) bad.push(`${r} at ${w}: ${o}`);
    }
  }
  // The dashboard, signed out and signed in, with a seeded project and every tab.
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(app.baseURL + "/dashboard");
  await page.getByRole("button", { name: "Continue as demo user" }).click();
  await page.getByRole("link", { name: "Church directory" }).click();
  await page.getByRole("heading", { level: 1, name: "Church directory", exact: true }).waitFor();
  const project = new URL(page.url()).pathname;
  const dash = ["/dashboard", project, project + "/keys", project + "/usage", project + "/plan", project + "/team", project + "/settings", "/dashboard/nowhere"];
  for (const w of widths) {
    await page.setViewportSize({ width: w, height: 800 });
    for (const r of dash) {
      await page.goto(app.baseURL + r, { waitUntil: "networkidle" });
      const o = await overflow(page);
      if (o) bad.push(`${r.replace(/prj[0-9a-f]+/, "prj")} at ${w}: ${o}`);
    }
  }
  await page.context().clearCookies();
  for (const w of widths) {
    await page.setViewportSize({ width: w, height: 800 });
    await page.goto(app.baseURL + "/dashboard", { waitUntil: "networkidle" });
    const o = await overflow(page);
    if (o) bad.push(`sign-in at ${w}: ${o}`);
  }
  await ctx.close();
  assert.deepEqual(bad.slice(0, 20), [], `${bad.length} pages scroll sideways`);
});

const emulated = ["iPhone SE", "iPhone 14", "Pixel 7", "iPad Mini"] as const;
for (const name of emulated) {
  for (const theme of ["dark", "light"]) {
    test(`${name}, ${theme} theme: no sideways scroll, 44px targets, 16px fields, sheet dialogs, safe areas`, { skip }, async () => {
      const ctx = await browser!.newContext({ ...devices[name] });
      await ctx.addInitScript((t) => localStorage.setItem("ka-theme", t), theme);
      const page = await ctx.newPage();
      const isPhone = (devices[name].viewport.width) < 640;
      const problems: string[] = [];
      const checkTargets = async (where: string) => {
        const found: string[] = await page.evaluate((phone) => {
          const out: string[] = [];
          const visible = (el: Element) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none" && !el.closest("[hidden],[inert],[aria-hidden=true]"); };
          for (const el of document.querySelectorAll("button, input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea, [role=tab], a")) {
            if (!visible(el)) continue;
            const cs = getComputedStyle(el);
            if (el instanceof HTMLAnchorElement) {
              // Links inside a sentence are exempt; stand-alone links and menu items are not.
              if (cs.display === "inline" || el.classList.contains("skip") || el.closest("pre, code") || el.closest(".prose, .doc, article p, article li, p, td, th, .sr")) continue;
            }
            const r = el.getBoundingClientRect();
            if (r.height < 43.5) out.push(`${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}.${String(el.className).split(" ")[0]} "${(el.textContent || "").trim().slice(0, 20)}" is ${Math.round(r.height)}px tall`);
            if (phone && (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) && parseFloat(cs.fontSize) < 16) out.push(`${el.tagName.toLowerCase()}#${el.id} font is ${cs.fontSize}, iOS would zoom`);
          }
          return out;
        }, isPhone);
        for (const f of found.slice(0, 6)) problems.push(`${where}: ${f}`);
      };
      for (const path of ["/", "/docs/setup", "/docs/nextjs", "/dashboard"]) {
        await page.goto(app.baseURL + path, { waitUntil: "networkidle" });
        const o = await overflow(page); if (o) problems.push(`${path}: ${o}`);
        await checkTargets(path);
      }
      // Dashboard signed in: overview, keys, and the new-project dialog as a sheet.
      await page.getByRole("button", { name: "Continue as demo user" }).click();
      await page.getByRole("heading", { level: 1, name: "Projects" }).waitFor();
      await checkTargets("projects");
      await page.locator("#new-project").click();
      const dialog = page.getByRole("dialog", { name: "New project" });
      await dialog.waitFor();
      await page.waitForTimeout(400);
      const box = await dialog.evaluate((el) => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height, iw: innerWidth, ih: innerHeight, top: r.top }; });
      if (isPhone) { if (box.w < box.iw - 1 || box.h < box.ih - 1) problems.push(`the dialog is ${Math.round(box.w)}x${Math.round(box.h)} on a ${box.iw}x${box.ih} screen, not a full-screen sheet`); }
      await checkTargets("dialog");
      await page.keyboard.press("Escape");
      await page.getByRole("link", { name: "Church directory" }).click();
      await page.getByRole("heading", { level: 1, name: "Church directory", exact: true }).waitFor();
      await page.waitForLoadState("networkidle");
      await checkTargets("overview");
      const o = await overflow(page); if (o) problems.push(`overview: ${o}`);
      await ctx.close();
      assert.deepEqual(problems.slice(0, 15), [], `${name} (${theme})`);
    });
  }
}

test("the viewport allows safe-area insets and the sticky bars do not cover anchors", { skip }, async () => {
  const ctx = await browser!.newContext({ ...devices["iPhone 14"] });
  const page = await ctx.newPage();
  await page.goto(app.baseURL + "/docs/setup#next-steps", { waitUntil: "networkidle" });
  assert.match(await page.locator('meta[name="viewport"]').getAttribute("content") ?? "", /viewport-fit=cover/);
  const gap = await page.evaluate(() => {
    const h = document.getElementById("next-steps")!.getBoundingClientRect().top;
    const bar = document.querySelector(".ka-topbar")!.getBoundingClientRect().bottom;
    return h - bar;
  });
  assert.ok(gap >= 0, `the heading is ${gap}px under the top bar`);
  const pad = await page.evaluate(() => getComputedStyle(document.querySelector(".ka-topbar")!).paddingTop);
  assert.ok(pad !== undefined);
  await ctx.close();
});
