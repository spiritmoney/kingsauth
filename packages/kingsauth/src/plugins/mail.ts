// Mailers. KingsAuth never sends email itself: it hands each message to
// the mailer you choose here, using your own provider account.
import { randomBytes } from "node:crypto";
import * as net from "node:net";
import * as tls from "node:tls";
import { hostname } from "node:os";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** Which email this is: verify-email, verify-email-otp, sign-in-otp, magic-link, password-reset, existing-account, org-invitation. */
  kind: string;
  /** Its values, such as { url } or { otp }. */
  data?: Record<string, string>;
}

export interface Mailer {
  name: string;
  send(message: EmailMessage): Promise<void>;
}

/** Prints every email to the console. For local development only. */
export function consoleMailer(opts: { log?: (line: string) => void } = {}): Mailer {
  const log = opts.log ?? ((l: string) => console.log(l));
  if (process.env.NODE_ENV === "production") {
    console.warn("[kingsauth] consoleMailer is meant for development; emails are only printed, not sent.");
  }
  return {
    name: "console",
    async send(m) {
      log(`[kingsauth] email to ${m.to}: ${m.subject}\n${m.text}\n`);
    },
  };
}

/** Sends through Resend's HTTP API with your API key. */
export function resendMailer(opts: { apiKey: string; from: string; fetch?: typeof fetch; baseURL?: string }): Mailer {
  if (!opts?.apiKey) throw new Error("kingsauth: resendMailer needs apiKey.");
  if (!opts.from) throw new Error('kingsauth: resendMailer needs from, for example "Your App <hello@your-domain.com>".');
  const doFetch = opts.fetch ?? fetch;
  const base = (opts.baseURL ?? "https://api.resend.com").replace(/\/$/, "");
  return {
    name: "resend",
    async send(m) {
      const res = await doFetch(`${base}/emails`, {
        method: "POST",
        headers: { authorization: `Bearer ${opts.apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ from: opts.from, to: [m.to], subject: m.subject, text: m.text, ...(m.html ? { html: m.html } : {}) }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        const detail = (await res.text().catch(() => "")).slice(0, 300);
        throw new Error(`Resend answered ${res.status}: ${detail}`);
      }
    },
  };
}

export interface SmtpOptions {
  host: string;
  port?: number;
  /** TLS from the first byte (usually port 465). Otherwise STARTTLS is used. */
  secure?: boolean;
  /** Refuse to send without TLS. On by default; turn off only for a local test server. */
  requireTLS?: boolean;
  auth?: { user: string; pass: string };
  from: string;
  /** Extra options for the TLS connection, such as ca for a private certificate. */
  tls?: tls.ConnectionOptions;
  timeoutMs?: number;
}

/** Sends through any SMTP server. No dependencies. */
export function smtpMailer(opts: SmtpOptions): Mailer {
  if (!opts?.host) throw new Error("kingsauth: smtpMailer needs host.");
  if (!opts.from) throw new Error("kingsauth: smtpMailer needs from.");
  return { name: "smtp", send: (m) => smtpSend(opts, m) };
}

// ----- SMTP -----

const noBreaks = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

function address(s: string): string {
  const m = /<([^<>\s]+@[^<>\s]+)>\s*$/.exec(s) ?? /^\s*([^<>\s]+@[^<>\s]+)\s*$/.exec(s);
  if (!m) throw new Error(`kingsauth: "${s}" is not an email address.`);
  return m[1];
}

function encodeHeader(s: string): string {
  const clean = noBreaks(s);
  return /^[\x20-\x7e]*$/.test(clean) ? clean : `=?UTF-8?B?${Buffer.from(clean).toString("base64")}?=`;
}

const wrap76 = (b64: string) => b64.replace(/.{1,76}/g, "$&\r\n");

export function buildMessage(from: string, m: EmailMessage, now = new Date()): string {
  const domain = address(from).split("@")[1];
  const headers = [
    `From: ${encodeHeader(from)}`,
    `To: ${address(m.to)}`,
    `Subject: ${encodeHeader(m.subject)}`,
    `Date: ${now.toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${randomBytes(12).toString("hex")}@${domain}>`,
    "MIME-Version: 1.0",
  ];
  const part = (type: string, body: string) =>
    `Content-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrap76(Buffer.from(body).toString("base64"))}`;
  if (!m.html) return `${headers.join("\r\n")}\r\n${part("text/plain", m.text)}`;
  const boundary = "ka_" + randomBytes(12).toString("hex");
  return `${headers.join("\r\n")}\r\nContent-Type: multipart/alternative; boundary="${boundary}"\r\n\r\n` +
    `--${boundary}\r\n${part("text/plain", m.text)}\r\n--${boundary}\r\n${part("text/html", m.html)}\r\n--${boundary}--\r\n`;
}

class SmtpConnection {
  private buf = "";
  private waiting?: { resolve: (r: { code: number; text: string }) => void; reject: (e: Error) => void };
  private failed?: Error;

  socket!: net.Socket;

  constructor(socket: net.Socket) {
    this.attach(socket);
  }

  attach(socket: net.Socket) {
    this.socket = socket;
    this.buf = "";
    socket.setEncoding("utf8");
    socket.on("data", (d: string) => { this.buf += d; this.flush(); });
    socket.on("error", (e) => this.fail(e));
    socket.on("close", () => this.fail(new Error("SMTP connection closed")));
  }

  private fail(e: Error) {
    this.failed ??= e;
    this.waiting?.reject(e);
    this.waiting = undefined;
  }

  private flush() {
    if (!this.waiting) return;
    // A reply ends at a line "NNN text" (a space, not a dash, after the code).
    const lines = this.buf.split("\r\n");
    for (let i = 0; i < lines.length - 1; i++) {
      if (/^\d{3} /.test(lines[i]) || /^\d{3}$/.test(lines[i])) {
        const reply = lines.slice(0, i + 1);
        this.buf = lines.slice(i + 1).join("\r\n");
        const w = this.waiting;
        this.waiting = undefined;
        w.resolve({ code: Number(reply[i].slice(0, 3)), text: reply.map((l) => l.slice(4)).join("\n") });
        return;
      }
    }
  }

  read(): Promise<{ code: number; text: string }> {
    if (this.failed) return Promise.reject(this.failed);
    return new Promise((resolve, reject) => {
      this.waiting = { resolve, reject };
      this.flush();
    });
  }

  async command(line: string | null, expect: number[]): Promise<{ code: number; text: string }> {
    if (line !== null) this.socket.write(line + "\r\n");
    const r = await this.read();
    if (!expect.includes(r.code)) {
      const shown = line?.startsWith("AUTH") ? "AUTH" : line ?? "connect";
      throw new Error(`SMTP ${shown} failed: ${r.code} ${r.text}`);
    }
    return r;
  }
}

function connect(opts: SmtpOptions, port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = opts.secure
      ? tls.connect({ host: opts.host, port, servername: opts.host, ...opts.tls })
      : net.connect({ host: opts.host, port });
    socket.once(opts.secure ? "secureConnect" : "connect", () => resolve(socket));
    socket.once("error", reject);
  });
}

async function smtpSend(opts: SmtpOptions, m: EmailMessage): Promise<void> {
  const port = opts.port ?? (opts.secure ? 465 : 587);
  const requireTLS = opts.requireTLS ?? true;
  const socket = await connect(opts, port);
  socket.setTimeout(opts.timeoutMs ?? 15_000, () => socket.destroy(new Error("SMTP server did not answer in time")));
  const c = new SmtpConnection(socket);
  const me = hostname() || "localhost";
  try {
    await c.command(null, [220]);
    let ehlo = await c.command(`EHLO ${me}`, [250]);
    let secure = !!opts.secure;
    if (!secure && /^STARTTLS\b/im.test(ehlo.text)) {
      await c.command("STARTTLS", [220]);
      socket.removeAllListeners("data");
      socket.removeAllListeners("close");
      socket.removeAllListeners("error");
      const upgraded = await new Promise<tls.TLSSocket>((resolve, reject) => {
        const t = tls.connect({ socket, servername: opts.host, ...opts.tls }, () => resolve(t));
        t.once("error", reject);
      });
      c.attach(upgraded);
      secure = true;
      ehlo = await c.command(`EHLO ${me}`, [250]);
    }
    if (!secure && requireTLS) {
      throw new Error("SMTP server does not offer TLS; refusing to send passwords and codes in the clear. Set requireTLS: false only for a local test server.");
    }
    if (opts.auth) {
      const plain = Buffer.from(`\0${opts.auth.user}\0${opts.auth.pass}`).toString("base64");
      await c.command(`AUTH PLAIN ${plain}`, [235]);
    }
    await c.command(`MAIL FROM:<${address(opts.from)}>`, [250]);
    await c.command(`RCPT TO:<${address(m.to)}>`, [250, 251]);
    await c.command("DATA", [354]);
    // Lines that start with a dot get a second one (RFC 5321 4.5.2).
    const body = buildMessage(opts.from, m).replace(/\r\n\./g, "\r\n..");
    await c.command(`${body}\r\n.`, [250]);
    await c.command("QUIT", [221]).catch(() => {});
  } finally {
    c.socket.destroy();
  }
}
