// The client's passkey methods in a real browser with a virtual
// authenticator: the browser's own WebAuthn, not a stand-in. The page loads
// the built client (lib/) from a small server that also mounts KingsAuth.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { kingsAuth, memoryAdapter, toNodeHandler } from "../src/index.ts";
import { outbox } from "./helpers/client.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const types: Record<string, string> = { ".js": "text/javascript", ".wasm": "application/wasm", ".html": "text/html" };

const page = `<!doctype html><meta charset="utf-8"><title>passkeys</title>
<script type="module">
  import { createClient } from "/lib/client/index.js";
  window.client = createClient();   // no arguments: same origin, /api/auth
  window.ready = true;
</script>`;

async function browser() {
  const { chromium } = await import("playwright");
  try {
    return await chromium.launch();
  } catch (err) {
    if (process.env.CI) throw err;
    return undefined;
  }
}

test("passkeys in a real browser: add, sign out, sign in with it, list, remove", async (t) => {
  if (!existsSync(join(root, "lib", "client", "index.js"))) {
    if (process.env.CI) assert.fail("run `npm run build` first: lib/ is missing");
    return t.skip("run `npm run build` first");
  }
  const b = await browser();
  if (!b) return t.skip("no browser could be started");
  const mail = outbox();
  let handler: (req: any, res: any) => void = () => {};
  const server = createServer((req, res) => {
    const url = new URL(req.url!, "http://x");
    if (url.pathname.startsWith("/api/auth/")) return handler(req, res);
    if (url.pathname === "/") return void res.writeHead(200, { "content-type": "text/html" }).end(page);
    const file = join(root, url.pathname);
    if (/^\/(lib|dist)\//.test(url.pathname) && !url.pathname.includes("..") && existsSync(file)) {
      return void res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "localhost", r));
  const origin = `http://localhost:${(server.address() as { port: number }).port}`;
  const auth = kingsAuth({
    baseURL: origin, secret: "p".repeat(32), trustedOrigins: [origin], database: memoryAdapter(), password: { breachCheck: false },
    email: { provider: mail, from: "a@example.com" }, passkeys: { domain: "localhost" },
  });
  handler = toNodeHandler(auth.handler);
  try {
    const context = await b.newContext();
    const p = await context.newPage();
    const cdp = await context.newCDPSession(p);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    });
    await p.goto(origin + "/");
    await p.waitForFunction(() => (window as any).ready === true);
    const c = (fn: string) => p.evaluate(`(async () => { const client = window.client; return await (${fn}); })()`) as Promise<any>;

    const up = await c(`client.signUp.email({ name: "Ada", email: "ada@example.com", password: "a long passphrase here" })`);
    assert.equal(up.error, null);
    const added = await c(`client.passkey.add({ name: "This laptop" })`);
    assert.equal(added.error, null, JSON.stringify(added.error));
    assert.equal(added.data.passkey.name, "This laptop");
    assert.equal(mail.last("security-notice").data!.event, "passkey_added");

    assert.equal((await c(`client.signOut()`)).data.status, "signed_out");
    assert.equal((await c(`client.session()`)).data.user, null);

    const signedIn = await c(`client.signIn.passkey()`);
    assert.equal(signedIn.error, null, JSON.stringify(signedIn.error));
    assert.equal(signedIn.data.user.email, "ada@example.com");
    assert.equal((await c(`client.session()`)).data.user.email, "ada@example.com");

    const list = await c(`client.passkey.list()`);
    assert.deepEqual(list.data.passkeys.map((x: any) => x.name), ["This laptop"]);
    assert.equal((await c(`client.passkey.remove(${JSON.stringify(list.data.passkeys[0].id)})`)).data.status, "deleted");
    assert.deepEqual((await c(`client.passkey.list()`)).data.passkeys, []);

    // The server forgot the passkey, so the browser offers one it no longer knows: an error with a code, not a thrown exception.
    await c(`client.signOut()`);
    const none = await c(`client.signIn.passkey()`);
    assert.equal(none.data, null);
    assert.ok(["passkey_cancelled", "passkey_failed", "invalid_passkey", "unknown_passkey"].includes(none.error.code), none.error.code);
  } finally {
    await b.close();
    server.close();
  }
});
