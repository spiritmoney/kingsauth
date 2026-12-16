// Every method of kingsauth/client, against the real engine and Postgres:
// the same { data, error } answers an app gets, with the stable error codes.
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { kingsAuth } from "../src/index.ts";
import { pgAdapter } from "../src/adapters/index.ts";
import { createClient } from "../src/client/index.ts";
import { freshDatabase, skipWithoutPostgres } from "./helpers/pg.ts";
import { deviceFetch, installAuthenticator, origin, outbox, totp } from "./helpers/client.ts";

async function world() {
  const db = await freshDatabase();
  const pool = new pg.Pool({ connectionString: db.url });
  const mail = outbox();
  const auth = kingsAuth({
    baseURL: origin, secret: "c".repeat(32), trustedOrigins: [origin], database: pgAdapter(pool),
    password: { breachCheck: false },
    email: { provider: mail, from: "App <hello@example.com>", codes: true, links: true, verifyOnSignUp: true, appName: "Demo App", logoURL: "https://example.com/logo.png" },
    passkeys: { domain: "localhost" },
    twoStep: { appName: "Demo App" },
  });
  await auth.ready();
  const client = (extra: Record<string, unknown> = {}, device = deviceFetch(auth)) =>
    Object.assign(createClient({ baseURL: origin, fetch: device, ...extra }), { device });
  return { auth, mail, client, close: async () => { await pool.end(); await db.drop(); } };
}

const urlOf = (m: { data?: Record<string, string> }) => new URL(m.data!.url);

describe("client against the real engine", { skip: skipWithoutPostgres }, () => {
  let w: Awaited<ReturnType<typeof world>>;
  const ready = (async () => { w = await world(); })();
  after(async () => { await ready; await w.close(); });

  test("sign up, session, sign out, sign in, and the error codes", async () => {
    await ready;
    const c = w.client();
    const bad = await c.signUp.email({ name: "Ada", email: "not-an-email", password: "correct horse battery" });
    assert.equal(bad.data, null);
    assert.equal(bad.error!.code, "invalid_email");
    assert.equal(bad.error!.status, 400);

    const up = await c.signUp.email({ name: "Ada", email: "ada@example.com", password: "correct horse battery" });
    assert.equal(up.error, null);
    assert.equal(up.data!.user!.email, "ada@example.com");
    assert.equal(up.data!.verificationSent, false);
    // verifyOnSignUp: a link went to the address, in the app's name, with a design and a text version.
    const mailed = w.mail.last("verify-email");
    assert.equal(mailed.from, "App <hello@example.com>");
    assert.match(mailed.html!, /<img src="https:\/\/example\.com\/logo\.png" alt="Demo App"/);
    assert.match(mailed.html!, /Confirm email/);
    assert.match(mailed.text, /Demo App/);

    const me = await c.session();
    assert.equal(me.data!.user!.email, "ada@example.com");
    assert.equal(me.data!.session!.stepUpFresh, true);

    assert.equal((await c.signOut()).data!.status, "signed_out");
    assert.equal((await c.session()).data!.user, null);

    const wrong = await c.signIn.email({ email: "ada@example.com", password: "wrong password here" });
    assert.equal(wrong.error!.code, "invalid_credentials");
    assert.equal(wrong.error!.status, 401);
    const ok = await c.signIn.email({ email: "ada@example.com", password: "correct horse battery" });
    assert.equal(ok.data!.user!.name, "Ada");
    assert.equal(ok.data!.secondStep, undefined);

    const taken = await w.client().signUp.email({ name: "Eve", email: "ada@example.com", password: "another long passphrase" });
    assert.equal(taken.data!.user, null, "a taken address says nothing about the account");
    assert.equal(w.mail.last("existing-account").to, "ada@example.com");
  });

  test("email codes: send, verify, wrong code, and three tries", async () => {
    await ready;
    const c = w.client();
    assert.equal((await c.signIn.code.send("code@example.com")).data!.status, "sent");
    const mailed = w.mail.last("sign-in-otp");
    assert.match(mailed.text, /5 minutes/);
    const code = mailed.data!.otp;
    const wrong = code === "000000" ? "111111" : "000000";
    assert.equal((await c.signIn.code.verify("code@example.com", wrong)).error!.code, "invalid_otp");
    const ok = await c.signIn.code.verify("code@example.com", code, { name: "Cody" });
    assert.equal(ok.data!.user!.email, "code@example.com");
    assert.equal((await c.session()).data!.user!.emailVerified, true);

    await c.signIn.code.send("tries@example.com");
    const t = w.mail.last("sign-in-otp").data!.otp;
    const bad = t === "000000" ? "111111" : "000000";
    for (let i = 0; i < 3; i++) assert.equal((await c.signIn.code.verify("tries@example.com", bad)).error!.code, "invalid_otp");
    assert.equal((await c.signIn.code.verify("tries@example.com", t)).error!.code, "too_many_attempts");
  });

  test("sign-in links: the link signs in and lands on the callback", async () => {
    await ready;
    const c = w.client();
    assert.equal((await c.signIn.link("link@example.com", { callbackURL: "/welcome" })).data!.status, "sent");
    const link = urlOf(w.mail.last("magic-link"));
    assert.equal((await c.signIn.link("x@example.com", { callbackURL: "https://evil.example/" })).error!.code, "invalid_callback_url");
    const landed = await c.device(link.href);
    assert.equal(landed.status, 302);
    assert.equal(landed.headers.get("location"), "/welcome");
    assert.equal((await c.session()).data!.user!.email, "link@example.com");
  });

  test("password reset: forgot, reset, and the old password stops working", async () => {
    await ready;
    const c = w.client();
    await c.signUp.email({ name: "Pat", email: "pat@example.com", password: "first long passphrase" });
    await c.signOut();
    assert.equal((await c.password.forgot("pat@example.com", { redirectTo: "/reset" })).data!.status, "sent");
    assert.equal((await c.password.forgot("nobody@example.com")).data!.status, "sent", "the same answer for strangers");
    const url = urlOf(w.mail.last("password-reset"));
    assert.equal(url.pathname, "/reset");
    const token = url.searchParams.get("token")!;
    assert.equal((await c.password.reset(token, "short")).error!.code, "weak_password");
    assert.equal((await c.password.reset(token, "second long passphrase")).data!.status, "password_reset");
    assert.equal((await c.password.reset(token, "third long passphrase")).error!.code, "invalid_token");
    assert.equal((await c.signIn.email({ email: "pat@example.com", password: "first long passphrase" })).error!.code, "invalid_credentials");
    assert.equal((await c.signIn.email({ email: "pat@example.com", password: "second long passphrase" })).data!.user!.email, "pat@example.com");
  });

  test("verify an email with the token from the link", async () => {
    await ready;
    const c = w.client();
    await c.signUp.email({ name: "Val", email: "val@example.com", password: "a long passphrase here" });
    assert.equal((await c.session()).data!.user!.emailVerified, false);
    const token = urlOf(w.mail.last("verify-email")).searchParams.get("token")!;
    assert.equal((await c.email.verify("nope")).error!.code, "invalid_token");
    assert.equal((await c.email.verify(token)).data!.status, "verified");
    assert.equal((await c.session()).data!.user!.emailVerified, true);
    assert.equal((await c.email.sendVerification("val@example.com")).data!.status, "sent");
  });

  test("change email: a code to the new address, the old one told, other devices signed out", async () => {
    await ready;
    const phone = w.client();
    await phone.signUp.email({ name: "Kim", email: "kim@example.com", password: "a long passphrase here" });
    const laptop = w.client();
    await laptop.signIn.email({ email: "kim@example.com", password: "a long passphrase here" });

    assert.equal((await phone.email.change("kim@example.com")).error!.code, "same_email");
    assert.equal((await phone.email.change("kim@new.example")).data!.status, "sent");
    const code = w.mail.last("email-change-otp");
    assert.equal(code.to, "kim@new.example");
    assert.equal((await phone.email.confirmChange("000000".replace(/0/g, code.data!.otp[0] === "0" ? "1" : "0"))).error!.code, "invalid_otp");
    const done = await phone.email.confirmChange(code.data!.otp);
    assert.equal(done.data!.user.email, "kim@new.example");
    const told = w.mail.last("email-changed");
    assert.equal(told.to, "kim@example.com");
    assert.match(told.text, /kim@new\.example/);
    assert.equal((await phone.session()).data!.user!.email, "kim@new.example");
    assert.equal((await laptop.session()).data!.user, null, "the other device is signed out");
    assert.equal((await laptop.signIn.email({ email: "kim@new.example", password: "a long passphrase here" })).data!.user!.email, "kim@new.example");
  });

  test("passkeys: add, list, sign in, rename, remove; and a cancelled prompt is an error, not an exception", async () => {
    await ready;
    const fake = installAuthenticator("ES256");
    try {
      const c = w.client();
      await c.signUp.email({ name: "Pia", email: "pia@example.com", password: "a long passphrase here" });
      const added = await c.passkey.add({ name: "Laptop" });
      assert.equal(added.error, null, JSON.stringify(added.error));
      assert.equal(added.data!.passkey.name, "Laptop");
      assert.equal(w.mail.last("security-notice").data!.event, "passkey_added");
      assert.match(w.mail.last("security-notice").html!, /A passkey was added/);
      const listed = await c.passkey.list();
      assert.deepEqual(listed.data!.passkeys.map((p) => p.name), ["Laptop"]);

      const other = w.client();
      const signedIn = await other.signIn.passkey();
      assert.equal(signedIn.error, null, JSON.stringify(signedIn.error));
      assert.equal(signedIn.data!.user!.email, "pia@example.com");
      assert.deepEqual(fake.calls, ["create", "get"]);

      const id = listed.data!.passkeys[0].id;
      assert.equal((await c.passkey.rename(id, "Work laptop")).data!.passkey.name, "Work laptop");
      fake.cancelNext();
      const cancelled = await other.signIn.passkey();
      assert.equal(cancelled.error!.code, "passkey_cancelled");
      assert.equal((await c.passkey.remove(id)).data!.status, "deleted");
      assert.deepEqual((await c.passkey.list()).data!.passkeys, []);
    } finally {
      fake.restore();
    }
    // Without WebAuthn the answer says so.
    const none = await w.client().passkey.add();
    assert.ok(["passkey_unsupported", "unauthorized"].includes(none.error!.code));
  });

  test("two-step: enable, confirm, then the second step by hand, by onSecondStep, and with a backup code", async () => {
    await ready;
    const c = w.client();
    await c.signUp.email({ name: "Tia", email: "tia@example.com", password: "a long passphrase here" });
    const started = await c.twoStep.enable();
    assert.match(started.data!.qrCodeUri, /^otpauth:\/\/totp\/Demo%20App:tia@example\.com\?/);
    const { secret } = started.data!;
    assert.equal((await c.twoStep.confirm("000000")).error!.code, "invalid_two_factor_code");
    const confirmed = await c.twoStep.confirm(totp(secret));
    assert.equal(confirmed.data!.backupCodes.length, 10);
    assert.equal(w.mail.last("security-notice").data!.event, "two_factor_enabled");
    assert.match(w.mail.last("security-notice").html!, /Two-step verification is on/);
    assert.equal((await c.twoStep.status()).data!.enabled, true);
    await c.signOut();

    // 1. By hand: the sign-in says a second step is needed, and verify finishes it.
    const first = await c.signIn.email({ email: "tia@example.com", password: "a long passphrase here" });
    assert.equal(first.error, null);
    assert.equal(first.data!.secondStep, true);
    assert.ok((first.data as any).methods.includes("totp"));
    assert.equal((await c.session()).data!.user, null, "no session until the second step");
    assert.equal((await c.twoStep.verify("123456")).error!.code, "invalid_two_factor_code");
    const second = await c.twoStep.verify(totp(secret, 1));
    assert.equal(second.data!.user.email, "tia@example.com");
    assert.equal((await c.session()).data!.user!.email, "tia@example.com");
    await c.signOut();

    // 2. With onSecondStep: sign-in waits, calls it, and finishes when verify succeeds.
    const backup = confirmed.data!.backupCodes;
    const seen: string[][] = [];
    const auto = w.client({
      onSecondStep: ({ methods }: { methods: string[] }) => {
        seen.push(methods);
        setTimeout(() => { void auto.twoStep.verify(backup[0]); }, 5);
      },
    }) as ReturnType<typeof w.client>;
    const viaCallback = await auto.signIn.email({ email: "tia@example.com", password: "a long passphrase here" });
    assert.equal(viaCallback.error, null, JSON.stringify(viaCallback.error));
    assert.equal(viaCallback.data!.user!.email, "tia@example.com");
    assert.equal(seen.length, 1);
    // Backup codes work once.
    await auto.signOut();
    const byHand = w.client();
    await byHand.signIn.email({ email: "tia@example.com", password: "a long passphrase here" });
    assert.equal((await byHand.twoStep.verify(backup[0])).error!.code, "invalid_two_factor_code");

    // 3. A wrong code does not end the wait; the right one does.
    const retry = w.client({ onSecondStep: () => { setTimeout(async () => { await retry.twoStep.verify("123456"); await retry.twoStep.verify(backup[1]); }, 5); } }) as ReturnType<typeof w.client>;
    const patient = await retry.signIn.email({ email: "tia@example.com", password: "a long passphrase here" });
    assert.equal(patient.data!.user!.email, "tia@example.com");

    // Turning it off.
    assert.equal((await retry.twoStep.disable()).data!.status, "disabled");
    assert.equal(w.mail.last("security-notice").data!.event, "two_factor_disabled");
  });

  test("a network failure is an error with a code, never an exception", async () => {
    const c = createClient({ baseURL: origin, fetch: (async () => { throw new TypeError("fetch failed"); }) as typeof fetch });
    const r = await c.signIn.email({ email: "a@b.co", password: "whatever long" });
    assert.equal(r.data, null);
    assert.equal(r.error!.code, "network_error");
  });
});
