// The grouped settings (email, passkeys, twoStep): what they turn on, the
// mistakes that stop start-up, and the older keys that still work.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { kingsAuth, memoryAdapter, StartupError } from "../src/index.ts";
import { consoleMailer, resend, smtp } from "../src/plugins/index.ts";
import { domainCovers, resolveConfig } from "../src/config.ts";
import { outbox } from "./helpers/client.ts";

const base = { baseURL: "https://app.example.com", secret: "g".repeat(32), trustedOrigins: ["https://app.example.com"] };

/** Makes the app the way production does: the adapter first (it refuses production), then NODE_ENV. */
function inProduction<T>(fn: () => T): T {
  const was = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try { return fn(); } finally { process.env.NODE_ENV = was; }
}
const production = (config: Record<string, unknown>) => {
  const database = memoryAdapter();
  return inProduction(() => kingsAuth({ ...base, database, ...config } as any));
};
const failures = (e: unknown) => (e as StartupError).failures.map((f) => f.message);

describe("start-up refusals in production", () => {
  test("anything that sends email needs email.provider and email.from", () => {
    for (const email of [{ codes: true }, { links: true }, { verifyOnSignUp: true }]) {
      assert.throws(() => production({ email }), (e: any) => {
        assert.ok(e instanceof StartupError);
        assert.match(e.message, /^✗ kingsauth can't start\n\n {2}email\.provider is missing, and something in auth\.ts sends email\.\n {2}Run `npx kingsauth add email --provider resend`/);
        return true;
      });
    }
    assert.throws(() => production({ admin: { enabled: true } }), /email\.provider is missing/);
    assert.throws(() => production({ organizations: { enabled: true } }), /email\.provider is missing/);
    // Password sign-in alone sends nothing, so it needs no provider.
    production({});
    const out = outbox();
    assert.throws(() => production({ email: { provider: out, codes: true } }), (e: any) => failures(e).includes("email.from is missing."));
    production({ email: { provider: out, from: "App <a@example.com>", codes: true } });
  });

  test("the console mailer is for development only", () => {
    assert.throws(() => production({ email: { provider: consoleMailer({ log() {} }), codes: true } }), /email\.provider is the console mailer/);
    // In development it is fine, and so is leaving the provider out (emails are printed).
    const logs: string[] = [];
    kingsAuth({ ...base, database: memoryAdapter(), logger: (_l, m) => logs.push(m), email: { codes: true } });
    assert.match(logs.join("\n"), /Emails are printed here, not sent: email\.provider is not set/);
  });

  test("a provider with an empty key or address says which value to set", () => {
    assert.throws(() => production({ email: { provider: resend({ apiKey: undefined }), from: "a@example.com", codes: true } }), (e: any) => {
      assert.deepEqual(e.failures, [{ message: "email.provider is resend(...) but its apiKey is empty.", fix: "Set RESEND_API_KEY in your environment." }]);
      return true;
    });
    assert.throws(() => production({ email: { provider: smtp({ url: undefined }), from: "a@example.com", codes: true } }), /smtp\(\.\.\.\) but its url is empty/);
    assert.throws(() => production({ email: { provider: smtp({ url: "http://nope" }), from: "a@example.com", codes: true } }), /SMTP_URL must start with smtp:\/\//);
  });

  test("passkeys.domain is required, and must match baseURL's host in production", () => {
    assert.throws(() => production({ passkeys: {} }), (e: any) => {
      assert.deepEqual(failures(e), ["passkeys.domain is missing."]);
      assert.match(e.failures[0].fix, /domain: "app\.example\.com"/);
      return true;
    });
    assert.throws(() => production({ passkeys: { domain: "other.example.org" } }), (e: any) => {
      assert.deepEqual(failures(e), ['passkeys.domain is "other.example.org" but baseURL\'s host is "app.example.com".']);
      return true;
    });
    production({ passkeys: { domain: "app.example.com" } });
    production({ passkeys: { domain: "example.com" } }); // a parent domain works across subdomains
    assert.equal(domainCovers("com", "app.example.com"), false);
    assert.equal(domainCovers("example.com", "badexample.com"), false);
    // In development a mismatch is a warning, not a stop.
    const logs: string[] = [];
    kingsAuth({ ...base, baseURL: "http://localhost:3000", trustedOrigins: ["http://localhost:3000"], database: memoryAdapter(), logger: (_l, m) => logs.push(m), passkeys: { domain: "example.com" } });
    assert.match(logs.join("\n"), /passkeys\.domain is "example\.com" but baseURL's host is "localhost"/);
    // But a missing domain stops everywhere.
    assert.throws(() => kingsAuth({ ...base, database: memoryAdapter(), passkeys: {} as any }), /passkeys\.domain is missing/);
  });

  test("every mistake is listed at once", () => {
    assert.throws(() => production({ email: { codes: true }, passkeys: { domain: "nope.example.org" } }), (e: any) => failures(e).length === 2);
  });
});

describe("what the grouped settings turn on", () => {
  const mail = outbox();
  const r = resolveConfig({ ...base, database: memoryAdapter(), email: { provider: mail, from: "a@example.com", password: false, verifyOnSignUp: "required", codes: { expiresInSeconds: 120, attempts: 2, signUp: false }, links: { expiresInSeconds: 600 }, appName: "Demo" }, passkeys: { domain: "app.example.com", appName: "Demo" }, twoStep: { appName: "Demo" } } as any, true);

  test("email, passkeys and twoStep become the engine's settings", () => {
    assert.equal(r.emailPassword, false);
    assert.deepEqual(r.emailVerification, { sendOnSignUp: true, required: true });
    assert.deepEqual(r.emailOTP, { enabled: true, disableSignUp: true, expiresInSeconds: 120, attempts: 2 });
    assert.deepEqual(r.magicLink, { enabled: true, disableSignUp: false, expiresInSeconds: 600 });
    assert.deepEqual(r.passkey, { enabled: true, rpId: "app.example.com", rpName: "Demo", userVerification: undefined });
    assert.deepEqual(r.twoFactor, { enabled: true, issuer: "Demo", page: undefined });
    assert.deepEqual(r.failures, []);
    // Password sign-in is on unless turned off.
    assert.equal(resolveConfig({ ...base, database: memoryAdapter() } as any, true).emailPassword, true);
  });
});

describe("older keys still work and say what replaces them", () => {
  test("each older key does what it did, with one warning each", async () => {
    const logs: string[] = [];
    const out = outbox();
    const auth = kingsAuth({
      ...base, baseURL: "http://localhost:3000", trustedOrigins: ["http://localhost:3000"], database: memoryAdapter(),
      logger: (_l, m) => logs.push(m), password: { breachCheck: false },
      emailAndPassword: { enabled: true },
      emailVerification: { sendOnSignUp: true },
      emailOTP: { enabled: true },
      magicLink: { enabled: true },
      passkey: { enabled: true, rpId: "localhost" },
      twoFactor: { enabled: true, issuer: "Old App" },
      email: { mailer: out, appName: "Old App" },
    });
    const warnings = logs.filter((l) => l.startsWith("Deprecated:"));
    assert.equal(warnings.length, 7);
    for (const [key, use] of [["emailAndPassword", "email.password"], ["emailVerification", "email.verifyOnSignUp"], ["emailOTP", "email.codes"], ["magicLink", "email.links"], ["passkey", "passkeys"], ["twoFactor", "twoStep"], ["email.mailer", "email.provider"]]) {
      assert.ok(warnings.some((w) => w.includes(`${key} is the older way to write this. Use ${use}`)), key);
    }
    // They work: password sign-up sends the verification link; codes, passkey and two-step routes exist.
    const origin = "http://localhost:3000";
    const post = (path: string, body: object) => auth.handler(new Request(origin + "/api/auth" + path, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) }));
    assert.equal((await post("/sign-up/email", { email: "old@example.com", password: "a long passphrase here" })).status, 200);
    assert.equal(out.last("verify-email").to, "old@example.com");
    assert.equal((await post("/email-otp/send", { email: "old@example.com", type: "sign-in" })).status, 200);
    assert.equal((await post("/passkey/authenticate/options", {})).status, 200);
    assert.equal((await post("/two-factor/verify", { code: "123456" })).status, 400);
    // The older mailer keeps its own sender: no email.from is asked for, even in production.
    assert.deepEqual(resolveConfig({ ...base, database: memoryAdapter(), email: { mailer: out }, emailOTP: { enabled: true } } as any, true).failures, []);
  });

  test("the new key wins when both are given", () => {
    const r = resolveConfig({ ...base, database: memoryAdapter(), emailAndPassword: { enabled: true }, email: { password: false } } as any);
    assert.equal(r.emailPassword, false);
  });
});

describe("the built-in emails", () => {
  test("every kind has a text and an HTML version, in the app's name, and can be replaced", async () => {
    const out = outbox();
    const auth = kingsAuth({
      ...base, baseURL: "http://localhost:3000", trustedOrigins: ["http://localhost:3000"], database: memoryAdapter(), password: { breachCheck: false },
      email: {
        provider: out, from: "A <a@example.com>", codes: true, appName: "Demo <App>",
        templates: { "sign-in-otp": (data) => ({ subject: `Code ${data.otp}`, html: `<b>${data.otp}</b>` }) },
      },
    });
    const origin = "http://localhost:3000";
    await auth.handler(new Request(origin + "/api/auth/sign-up/email", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ email: "t@example.com", password: "a long passphrase here" }) }));
    await auth.handler(new Request(origin + "/api/auth/request-password-reset", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ email: "t@example.com" }) }));
    await auth.handler(new Request(origin + "/api/auth/email-otp/send", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ email: "t@example.com", type: "sign-in" }) }));
    const reset = out.last("password-reset");
    assert.match(reset.html!, /<h1[^>]*>Choose a new password<\/h1>/);
    assert.match(reset.html!, /Demo &lt;App&gt;/, "the app's name is escaped");
    assert.match(reset.html!, new RegExp(`href="${reset.data!.url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/&/g, "&amp;")}"`));
    assert.match(reset.text, /Reset|new password/);
    const code = out.last("sign-in-otp");
    assert.equal(code.subject, `Code ${code.data!.otp}`, "a template replaces the subject");
    assert.equal(code.html, `<b>${code.data!.otp}</b>`, "and the design");
    assert.match(code.text, /Use this code/, "and what it does not replace stays");
    assert.equal(code.from, "A <a@example.com>");
  });
});
