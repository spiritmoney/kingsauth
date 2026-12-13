// The demo in a real browser, against a local Anvil chain posing as Base Sepolia (chain id 84532).
// Needs Anvil (Foundry) on the PATH, Postgres (KINGSAUTH_TEST_DATABASE_URL) and a built app.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { chromium, type Browser } from "playwright";

const DB = process.env.KINGSAUTH_TEST_DATABASE_URL;

const APP = 3311, CHAIN = 18545;
const base = `http://127.0.0.1:${APP}`;
const procs: ChildProcess[] = [];
let browser: Browser;

async function waitFor(url: string, init?: RequestInit, ms = 60_000) {
  const end = Date.now() + ms;
  for (;;) {
    try { const r = await fetch(url, init); if (r.status < 500) return; } catch { /* not up yet */ }
    if (Date.now() > end) throw new Error(`${url} did not come up`);
    await new Promise((r) => setTimeout(r, 300));
  }
}
const rpc = (method: string, params: unknown[]) =>
  fetch(`http://127.0.0.1:${CHAIN}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((r) => r.json());

before(async () => {
  if (!DB) return;
  procs.push(spawn("anvil", ["--chain-id", "84532", "--port", String(CHAIN), "--silent"], { stdio: "ignore" }));
  await waitFor(`http://127.0.0.1:${CHAIN}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }) });
  // The deploy step: production never changes the database by itself.
  await new Promise<void>((done, fail) => {
    const m = spawn("node", ["scripts/migrate.mjs"], { stdio: "ignore", env: { ...process.env, DATABASE_URL: DB } });
    m.on("exit", (c) => (c === 0 ? done() : fail(new Error("migrate failed"))));
  });
  const next = spawn("node", ["../../node_modules/next/dist/bin/next", "start", "--port", String(APP)], {
    stdio: "ignore",
    env: {
      ...process.env, NODE_ENV: "production", DATABASE_URL: process.env.KINGSAUTH_TEST_DATABASE_URL!, KINGSAUTH_DEMO_NO_BREACH_CHECK: "1",
      KINGSAUTH_SECRET: "a".repeat(48), KINGSAUTH_WALLET_KEY: Buffer.alloc(32, 7).toString("base64"),
      KINGSAUTH_URL: base, BASE_SEPOLIA_RPC_URL: `http://127.0.0.1:${CHAIN}`,
    },
  });
  procs.push(next);
  await waitFor(`${base}/api/chains`);
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  for (const p of procs) p.kill();
});

test("sign in, make a wallet, get funded, send, then recover on a new device", { timeout: 240_000, skip: DB ? false : "needs KINGSAUTH_TEST_DATABASE_URL (scripts/test-db.sh)" }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
  const page = await ctx.newPage();
  await page.goto(base);

  // 1. Sign in. The email is new, so an account is made.
  await page.fill("input[name=email]", `person${Date.now()}@example.com`);
  await page.fill("input[name=password]", "a-long-test-password-1");
  await page.click("text=Continue");
  await page.waitForSelector("#who");

  // 2 and 3. The network, then a wallet.
  assert.equal(await page.locator("#network option").count(), 1);
  await page.fill("input[name=passphrase]", "backup passphrase for tests");
  await page.click("#create");
  await page.waitForSelector("#address", { timeout: 120_000 });
  const address = (await page.textContent("#address"))!.trim();
  assert.match(address, /^0x[0-9a-fA-F]{40}$/);
  await page.waitForSelector("#qr");
  assert.ok(await page.locator("a[href^='https://']", { hasText: /\w/ }).count() > 0, "a faucet link is shown");

  // The backup file.
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#download-backup")]);
  const backup = readFileSync((await download.path())!, "utf8");
  assert.ok(backup.length > 100);

  // No sideways scroll on a phone.
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no horizontal scroll");

  // 4. Fund it the way a faucet would, then see the balance.
  await rpc("anvil_setBalance", [address, "0x" + (10n ** 18n).toString(16)]);
  await page.click("#refresh");
  await page.waitForFunction(() => document.querySelector("#balance")?.textContent?.startsWith("1"), null, { timeout: 30_000 });

  // 5. Send to any address.
  const to = "0x000000000000000000000000000000000000dEaD";
  await page.fill("input[name=to]", to);
  await page.fill("input[name=amount]", "0.25");
  await page.click("#send");
  await page.waitForSelector("#explorer-link", { timeout: 120_000 });
  assert.match((await page.getAttribute("#explorer-link", "href"))!, /\/tx\/0x[0-9a-f]{64}$/);
  const got = BigInt((await rpc("eth_getBalance", [to, "latest"])).result);
  assert.equal(got, 25n * 10n ** 16n);

  // 6. A new device: the old piece is set aside, sending is not offered, recovery is.
  await page.click("#new-device");
  await page.waitForSelector("#rec-h", { timeout: 30_000 });
  assert.equal(await page.locator("#send").count(), 0);
  await page.fill("textarea[name=file]", backup);
  await page.fill("input[name=passphrase]", "backup passphrase for tests");
  await page.fill("input[name=next]", "another backup passphrase");
  await page.click("#recover");
  await page.waitForSelector("#send", { timeout: 180_000 });
  assert.equal((await page.textContent("#address"))!.trim(), address, "the address is the same after recovery");

  // And it can send again from the same address.
  await page.fill("input[name=to]", to);
  await page.fill("input[name=amount]", "0.01");
  await page.click("#send");
  await page.waitForSelector("#explorer-link", { timeout: 120_000 });
  await ctx.close();
});
