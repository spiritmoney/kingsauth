// Mailers, and every email method end to end through the engine.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import * as net from "node:net";
import * as tls from "node:tls";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { kingsAuth, memoryAdapter } from "../src/index.ts";
import { consoleMailer, resendMailer, smtpMailer, type EmailMessage } from "../src/plugins/index.ts";

const msg: EmailMessage = { to: "ada@example.com", subject: "Your code", text: "Hello\n.\nBye", kind: "sign-in-otp", data: { otp: "123456" } };

describe("mailers", () => {
  test("console prints the email", async () => {
    const lines: string[] = [];
    await consoleMailer({ log: (l) => lines.push(l) }).send(msg);
    assert.match(lines[0], /ada@example\.com: Your code/);
  });

  test("resend posts to the API and reports failures", async () => {
    const calls: any[] = [];
    const ok = resendMailer({
      apiKey: "re_test", from: "App <hi@app.example>",
      fetch: (async (url: string, init: any) => { calls.push({ url, init }); return new Response("{}", { status: 200 }); }) as any,
    });
    await ok.send(msg);
    assert.equal(calls[0].url, "https://api.resend.com/emails");
    assert.equal(calls[0].init.headers.authorization, "Bearer re_test");
    assert.deepEqual(JSON.parse(calls[0].init.body), { from: "App <hi@app.example>", to: ["ada@example.com"], subject: "Your code", text: msg.text });

    const bad = resendMailer({ apiKey: "re_test", from: "hi@app.example", fetch: (async () => new Response("nope", { status: 422 })) as any });
    await assert.rejects(bad.send(msg), /Resend answered 422/);
  });
});

// A small SMTP server that records what it receives.
function fakeSmtp(opts: { starttls?: tls.SecureContextOptions } = {}) {
  const received: { commands: string[]; data: string; tls: boolean }[] = [];
  const server = net.createServer((raw) => {
    const session = { commands: [] as string[], data: "", tls: false };
    received.push(session);
    let socket: net.Socket = raw;
    let inData = false;
    let buf = "";
    const say = (l: string) => socket.write(l + "\r\n");
    const onData = (chunk: Buffer) => {
      buf += chunk.toString("utf8");
      let i;
      while ((i = buf.indexOf("\r\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (inData) {
          if (line === ".") { inData = false; say("250 queued"); } else session.data += line + "\r\n";
          continue;
        }
        session.commands.push(line);
        const verb = line.split(" ")[0].toUpperCase();
        if (verb === "EHLO") {
          const ext = opts.starttls && !session.tls ? ["250-STARTTLS"] : [];
          [...["250-fake.smtp"], ...ext, "250 AUTH PLAIN"].forEach(say);
        } else if (verb === "STARTTLS") {
          say("220 go ahead");
          raw.removeListener("data", onData);
          socket = new tls.TLSSocket(raw, { isServer: true, secureContext: tls.createSecureContext(opts.starttls) });
          socket.on("data", onData);
          session.tls = true;
        } else if (verb === "AUTH") say(line === `AUTH PLAIN ${Buffer.from("\0user\0pass").toString("base64")}` ? "235 ok" : "535 no");
        else if (verb === "MAIL" || verb === "RCPT") say("250 ok");
        else if (verb === "DATA") { inData = true; say("354 send"); }
        else if (verb === "QUIT") { say("221 bye"); socket.end(); }
        else say("500 what");
      }
    };
    raw.on("data", onData);
    say("220 fake.smtp ready");
  });
  return new Promise<{ port: number; received: typeof received; close: () => void }>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve({ port: (server.address() as net.AddressInfo).port, received, close: () => server.close() })));
}

function bodyText(data: string): string {
  const b64 = data.split("\r\n\r\n").slice(1).join("").replace(/\r\n/g, "");
  return Buffer.from(b64, "base64").toString("utf8");
}

describe("smtp", () => {
  test("sends with AUTH PLAIN and safe headers", async () => {
    const s = await fakeSmtp();
    try {
      const m = smtpMailer({ host: "127.0.0.1", port: s.port, requireTLS: false, auth: { user: "user", pass: "pass" }, from: "App <hi@app.example>" });
      await m.send({ ...msg, subject: "Code\r\nBcc: victim@example.com" });
      const [session] = s.received;
      assert.ok(session.commands.includes("MAIL FROM:<hi@app.example>"));
      assert.ok(session.commands.includes("RCPT TO:<ada@example.com>"));
      assert.match(session.data, /^Subject: Code Bcc: victim@example\.com$/m, "line breaks cannot add headers");
      assert.doesNotMatch(session.data, /^Bcc:/m);
      assert.equal(bodyText(session.data), msg.text);
    } finally {
      s.close();
    }
  });

  test("refuses to send in the clear by default", async () => {
    const s = await fakeSmtp();
    try {
      await assert.rejects(smtpMailer({ host: "127.0.0.1", port: s.port, from: "hi@app.example" }).send(msg), /does not offer TLS/);
      assert.ok(!s.received[0].commands.some((c) => c.startsWith("MAIL")));
    } finally {
      s.close();
    }
  });

  test("upgrades with STARTTLS before AUTH", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kingsauth-tls-"));
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=localhost",
      "-addext", "subjectAltName=IP:127.0.0.1", "-days", "1", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")], { stdio: "ignore" });
    const cert = readFileSync(join(dir, "cert.pem"));
    const s = await fakeSmtp({ starttls: { key: readFileSync(join(dir, "key.pem")), cert } });
    try {
      await smtpMailer({ host: "127.0.0.1", port: s.port, auth: { user: "user", pass: "pass" }, from: "hi@app.example", tls: { ca: cert } }).send(msg);
      const [session] = s.received;
      assert.equal(session.tls, true);
      const tlsAt = session.commands.indexOf("STARTTLS");
      const authAt = session.commands.findIndex((c) => c.startsWith("AUTH"));
      assert.ok(tlsAt >= 0 && authAt > tlsAt, "AUTH only after TLS");
    } finally {
      s.close();
    }
  });
});

describe("email methods through the engine", () => {
  const origin = "http://localhost:3000";
  const sent: EmailMessage[] = [];
  const auth = kingsAuth({
    baseURL: origin, secret: "m".repeat(32), trustedOrigins: [origin], database: memoryAdapter(),
    emailAndPassword: { enabled: true }, password: { breachCheck: false },
    email: {
      appName: "Test App",
      mailer: { name: "capture", send: async (m) => { sent.push(m); } },
      templates: { "magic-link": (d) => ({ subject: "Sign in to Test App", html: `<a href="${d.url}">Sign in</a>` }) },
    },
    emailOTP: { enabled: true },
    magicLink: { enabled: true },
  });
  const post = (path: string, body: object) => auth.handler(new Request(origin + path, {
    method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body),
  }));

  test("email code sign-in", async () => {
    assert.equal((await post("/api/auth/email-otp/send", { email: "ada@example.com", type: "sign-in" })).status, 200);
    const mail = sent.at(-1)!;
    assert.equal(mail.kind, "sign-in-otp");
    assert.match(mail.subject, /^\d{6} is your code for Test App$/);
    const res = await post("/api/auth/sign-in/email-otp", { email: "ada@example.com", otp: mail.data!.otp });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("set-cookie")!, /^kingsauth\.session=/);
  });

  test("magic link with a custom template", async () => {
    await post("/api/auth/sign-in/magic-link", { email: "grace@example.com", callbackURL: "/home" });
    const mail = sent.at(-1)!;
    assert.equal(mail.subject, "Sign in to Test App");
    assert.match(mail.html!, /href="http:\/\/localhost:3000\/api\/auth\/magic-link\/verify\?/);
    assert.match(mail.text, /works once, for 15 minutes/, "unchanged parts keep the default");
    const res = await auth.handler(new Request(mail.data!.url, { redirect: "manual" }));
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), "/home");
    assert.ok(res.headers.get("set-cookie"));
  });

  test("password reset", async () => {
    await post("/api/auth/sign-up/email", { email: "lin@example.com", password: "correct horse" });
    await post("/api/auth/request-password-reset", { email: "lin@example.com", redirectTo: "/reset" });
    const url = new URL(sent.at(-1)!.data!.url);
    assert.equal(url.pathname, "/reset");
    const res = await post("/api/auth/reset-password", { token: url.searchParams.get("token"), newPassword: "a new password" });
    assert.equal(res.status, 200);
    assert.equal((await post("/api/auth/sign-in/email", { email: "lin@example.com", password: "a new password" })).status, 200);
  });

  test("email features refuse to start in production without a provider", () => {
    const was = process.env.NODE_ENV;
    const database = memoryAdapter();
    process.env.NODE_ENV = "production";
    try {
      assert.throws(
        () => kingsAuth({ baseURL: origin, secret: "m".repeat(32), trustedOrigins: [origin], database, emailOTP: { enabled: true } }),
        /email\.provider is missing/,
      );
    } finally {
      process.env.NODE_ENV = was;
    }
  });
});

describe("codes and sending, for people who might have no account", () => {
  const origin = "http://localhost:3000";
  const secret = "s".repeat(32);

  test("a slow or failing mailer never slows or changes the answer", async () => {
    const logs: string[] = [];
    let release!: () => void;
    const stuck = new Promise<void>((r) => { release = r; });
    for (const send of [async () => { await stuck; }, async () => { throw new Error("provider down"); }]) {
      const auth = kingsAuth({
        baseURL: origin, secret, trustedOrigins: [origin], database: memoryAdapter(), password: { breachCheck: false },
        emailAndPassword: { enabled: true }, emailOTP: { enabled: true },
        email: { mailer: { name: "slow", send } },
        logger: (level, message) => { logs.push(`${level}: ${message}`); },
      });
      const started = Date.now();
      const res = await auth.handler(new Request(origin + "/api/auth/email-otp/send", {
        method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ email: "ada@example.com", type: "sign-in" }),
      }));
      assert.equal(res.status, 200);
      assert.ok(Date.now() - started < 2000, "the answer does not wait for the mail provider");
    }
    release();
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(logs.some((l) => /mailer could not send/.test(l)), "a failed send is logged: " + logs.join("|"));
  });

  test("codes and links are stored as HMAC-SHA256 with the app secret, never the code itself", async () => {
    const { createHash, createHmac } = await import("node:crypto");
    const db = memoryAdapter();
    const sent: EmailMessage[] = [];
    const auth = kingsAuth({
      baseURL: origin, secret, trustedOrigins: [origin], database: db, password: { breachCheck: false },
      emailAndPassword: { enabled: true }, emailOTP: { enabled: true }, magicLink: { enabled: true },
      email: { mailer: { name: "capture", send: async (m) => { sent.push(m); } } },
    });
    const post = (path: string, body: object) => auth.handler(new Request(origin + path, {
      method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body),
    }));
    await post("/api/auth/email-otp/send", { email: "ada@example.com", type: "sign-in" });
    const code = sent.at(-1)!.data!.otp;
    await post("/api/auth/sign-in/magic-link", { email: "grace@example.com", callbackURL: "/home" });
    const token = new URL(sent.at(-1)!.data!.url).searchParams.get("token")!;
    await post("/api/auth/sign-up/email", { email: "lin@example.com", password: "correct horse" });
    await post("/api/auth/request-password-reset", { email: "lin@example.com", redirectTo: "/reset" });
    const reset = new URL(sent.at(-1)!.data!.url).searchParams.get("token")!;

    const rows = await db.findMany("verification", { limit: 1000 });
    const values = rows.map((r: any) => String(r.value));
    const hmac = (purpose: string, v: string) => createHmac("sha256", secret).update(purpose + "\0" + v).digest("hex");
    const otpRow = rows.find((r: any) => String(r.identifier).includes("ada@example.com")) as any;
    assert.equal(otpRow.value, hmac(otpRow.identifier, code), "the email code is HMAC-SHA256 keyed with the app secret, tied to its purpose");
    for (const secretValue of [code, token, reset]) {
      assert.ok(!values.includes(secretValue), "the plain value is not stored");
      assert.ok(!values.includes(createHash("sha256").update(secretValue).digest("hex")), "a plain SHA-256 is not stored either: it could be guessed from a leaked database");
    }
    assert.ok(values.includes(hmac("magic-link", token)), "the magic link is stored as a keyed hash");
    assert.ok(values.includes(hmac("password-reset", reset)), "the reset link is stored as a keyed hash");
  });
});
