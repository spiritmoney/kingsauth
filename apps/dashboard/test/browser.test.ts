// The dashboard in a real browser: every page's main path, on a desktop and a
// phone-sized screen. The wallet service runs in-process on its memory store.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { toNodeHandler } from "kingsauth";
import { stack } from "./helpers.ts";
// @ts-ignore plain JavaScript shared with the docs tests
import { bothThemes, designRules, keyboardPath } from "../../../scripts/design-rules.mjs";

let chromium: typeof import("playwright").chromium | undefined;
let launchError = "";
try {
  ({ chromium } = await import("playwright"));
  await (await chromium.launch()).close();
} catch (e) {
  launchError = (e as Error).message.split("\n")[0];
}
const skip = launchError && !process.env.CI ? `no browser here: ${launchError}` : false;

test("sign-in card: KingsChat is the first, primary button, and only when it is set up", { skip }, async () => {
  const off = await serve();
  const on = await (async () => {
    let inner: (r: Request) => Promise<Response> = async () => new Response("", { status: 503 });
    const server = createServer(toNodeHandler((r) => inner(r)));
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const baseURL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    inner = stack({ baseURL, kingschat: true }).handler;
    return { baseURL, close: () => new Promise<void>((ok) => { server.closeAllConnections(); server.close(() => ok()); }) };
  })();
  const browser = await chromium!.launch();
  try {
    const page = await (await browser.newContext({ viewport: { width: 1100, height: 900 } })).newPage();
    await page.goto(off.baseURL + "/");
    await page.getByRole("heading", { name: "Sign in" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Continue with KingsChat" }).count(), 0, "no client ID, no button");

    await page.goto(on.baseURL + "/");
    await page.getByRole("heading", { name: "Sign in" }).waitFor();
    const buttons = page.locator(".ka-card button");
    assert.equal((await buttons.first().textContent()), "Continue with KingsChat", "it is the first button");
    assert.equal(await buttons.first().getAttribute("class"), "ka-btn ka-btn-block", "primary style: filled, no secondary or outline class");
    assert.equal(await page.locator(".ka-card .ka-btn:not(.ka-btn-secondary):not(.ka-btn-outline)").count(), 1, "one primary action on the card");
    await designRules(page, "the sign-in card with KingsChat");
    await keyboardPath(page);
    const [request] = await Promise.all([
      page.waitForRequest((r) => new URL(r.url()).pathname === "/api/auth/sign-in/kingschat"),
      page.getByRole("button", { name: "Continue with KingsChat" }).click(),
    ]);
    assert.equal(new URL(request.url()).searchParams.get("callbackURL"), "/");
  } finally {
    await browser.close();
    await off.close();
    await on.close();
  }
});

async function serve() {
  let inner: (r: Request) => Promise<Response> = async () => new Response("starting", { status: 503 });
  const server = createServer(toNodeHandler((r) => inner(r)));
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as { port: number }).port;
  const baseURL = `http://127.0.0.1:${port}`;
  const s = stack({ baseURL });
  inner = s.handler;
  return { s, baseURL, close: () => new Promise<void>((ok) => { server.closeAllConnections(); server.close(() => ok()); }) };
}

test("a developer's whole visit, in a real browser", { skip }, async () => {
  const { s, baseURL, close } = await serve();
  const browser = await chromium!.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
    await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseURL }).catch(() => {});
    const page = await ctx.newPage();
    const problems: string[] = [];
    page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) problems.push(m.text()); });
    const refused: string[] = [];
    page.on("response", (r) => { if (r.status() >= 400) refused.push(`${r.status()} ${new URL(r.url()).pathname}`); });
    page.on("pageerror", (e) => problems.push(e.message));
    page.on("dialog", (d) => d.accept());

    // Sign up.
    await page.goto(baseURL + "/");
    await page.getByRole("heading", { name: "Sign in" }).waitFor();
    await designRules(page, "the sign-in card");
    await keyboardPath(page);
    await bothThemes(page, "the sign-in card");
    await page.getByRole("tab", { name: "Sign up" }).click();
    await page.getByLabel("Your name").fill("Ada Obi");
    await page.getByLabel("Email").fill("ada@example.com");
    await page.getByLabel("Password").fill("correct horse battery");
    await page.getByRole("button", { name: "Create account" }).click();
    await page.getByRole("heading", { name: "Your projects" }).waitFor();
    assert.match(await page.locator("#nav").innerText(), /Ada Obi/);

    // A wrong password shows an error and stays on the form.
    // Create a project: the key is shown once.
    await page.getByLabel("Project name").fill("Notes app");
    await page.getByRole("button", { name: "Create a project" }).click();
    await page.getByRole("heading", { name: "Notes app" }).waitFor();
    const key = (await page.locator("#revealed-key").innerText()).trim();
    assert.match(key, /^kwp_prj[0-9a-f]+_[0-9a-f]{40}$/);
    await page.getByRole("button", { name: "I have saved it" }).click();
    await page.getByRole("heading", { name: "Copy your key now" }).waitFor({ state: "detached" });
    assert.ok(!(await page.content()).includes(key.split("_")[2]), "the whole key is not on the page any more");

    await designRules(page, "a project page");
    await bothThemes(page, "a project page");

    // Usage against the 1,000 free.
    assert.match(await page.locator("#usage-text").innerText(), /^0 of 1,000$/);
    const projectId = /\/projects\/(prj[0-9a-f]+)/.exec(page.url())![1];
    const month = new Date().toISOString().slice(0, 7);
    for (let i = 0; i < 250; i++) await s.walletStore.put("usage", `${projectId}:e${i}`, { projectId, month, at: Date.now(), kind: "send" });
    await page.reload();
    assert.match(await page.locator("#usage-text").innerText(), /^250 of 1,000$/);
    assert.equal(await page.locator("progress").getAttribute("value"), "250");

    // Keys: make one, see it once, revoke it.
    await page.getByLabel("Name for the new key").fill("CI");
    await page.getByRole("button", { name: "Create a key" }).click();
    await page.locator("#revealed-key").waitFor();
    await page.getByRole("button", { name: "I have saved it" }).click();
    const rows = page.locator("#keys-h ~ div table tbody tr");
    assert.equal(await rows.count(), 2);
    await page.getByRole("button", { name: "Revoke the key CI" }).click();
    await page.waitForFunction(() => document.querySelectorAll("#keys-h ~ div table tbody tr").length === 1);

    // Plan: the upgrade button reaches the stubbed payments and says so.
    assert.equal(await page.locator("#plan-badge").textContent(), "Free");
    assert.match(await page.locator("#entitlement").innerText(), /current/i);
    assert.match(await page.locator("#payments-not-live").innerText(), /Payments not live/i);
    await page.getByRole("button", { name: "Upgrade to Pro" }).click();
    await page.locator("#payment-note").waitFor();
    assert.match(await page.locator("#payment-note").innerText(), /Payments are not live yet/);
    assert.equal(await page.locator("#plan-badge").textContent(), "Free");

    // Kill switch.
    assert.equal(await page.locator("#kill-state").textContent(), "On");
    await page.getByRole("button", { name: "Switch off" }).click();
    await page.getByRole("button", { name: "Switch on" }).waitFor();
    assert.equal(await page.locator("#kill-state").textContent(), "Switched off");
    assert.match(await page.locator("#entitlement").innerText(), /switched off/i);
    await page.getByRole("button", { name: "Switch on" }).click();
    await page.getByRole("button", { name: "Switch off" }).waitFor();

    // Team: invite someone.
    await page.getByLabel("Email to invite").fill("bola@example.com");
    await page.getByLabel("Role").last().selectOption("developer");
    await page.getByRole("button", { name: "Send invitation" }).click();
    await page.getByText("bola@example.com as developer").waitFor();
    assert.match(s.mails.at(-1)!.text, /accept-invitation\?token=/);

    // Rename.
    await page.locator("#settings-h ~ form input").first().fill("Notes");
    await page.getByRole("button", { name: "Rename" }).click();
    await page.getByRole("heading", { name: "Notes", exact: true }).waitFor();

    // Every field has a name, and nothing was blocked by the page's own security rules.
    const unnamed = await page.evaluate(() => [...document.querySelectorAll("input,select,textarea")].filter((el) => !(el as HTMLInputElement).labels?.length && !el.getAttribute("aria-label")).length);
    assert.equal(unnamed, 0, "every field has a label");

    // Delete: the name must be typed.
    await page.getByLabel("Type the project's name to delete it").fill("wrong");
    await page.getByRole("button", { name: "Delete project" }).click();
    await page.getByText("That is not the project's name.").waitFor();
    await page.getByLabel("Type the project's name to delete it").fill("Notes");
    await page.getByRole("button", { name: "Delete project" }).click();
    await page.getByRole("heading", { name: "Your projects" }).waitFor();
    await page.getByText("No projects yet.").waitFor();

    // Sign out and back in.
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.getByRole("tab", { name: "Sign in" }).waitFor();
    await page.getByLabel("Email").fill("ada@example.com");
    await page.getByLabel("Password").fill("wrong password here");
    await page.getByRole("button", { name: "Sign in", exact: true }).last().click();
    await page.locator("#auth-error").waitFor();
    await page.getByLabel("Password").fill("correct horse battery");
    await page.getByRole("button", { name: "Sign in", exact: true }).last().click();
    await page.getByRole("heading", { name: "Your projects" }).waitFor();

    assert.deepEqual(problems, [], "no console errors or blocked resources");
    // The only refusal is the wrong password I typed on purpose.
    assert.deepEqual(refused, ["401 /api/auth/sign-in/email"]);
    await ctx.close();
  } finally {
    await browser.close();
    await close();
  }
});

test("on a phone-sized screen: nothing spills sideways, buttons are big enough", { skip }, async () => {
  const { baseURL, close } = await serve();
  const browser = await chromium!.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 700 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.goto(baseURL + "/");
    await page.getByRole("tab", { name: "Sign up" }).click();
    await page.getByLabel("Your name").fill("Ruth");
    await page.getByLabel("Email").fill("ruth@example.com");
    await page.getByLabel("Password").fill("correct horse battery");
    await page.getByRole("button", { name: "Create account" }).click();
    await page.getByRole("heading", { name: "Your projects" }).waitFor();
    await page.getByLabel("Project name").fill("Phone project");
    await page.getByRole("button", { name: "Create a project" }).click();
    await page.getByRole("heading", { name: "Phone project" }).waitFor();
    const spill = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(spill <= 1, `the page is ${spill}px wider than the screen`);
    await designRules(page, "a project page on a phone");
    const small = await page.evaluate(() => [...document.querySelectorAll("button, .button")].filter((b) => (b as HTMLElement).offsetParent && b.getBoundingClientRect().height < 40).map((b) => b.textContent));
    assert.deepEqual(small, []);
    await ctx.close();
  } finally {
    await browser.close();
    await close();
  }
});
