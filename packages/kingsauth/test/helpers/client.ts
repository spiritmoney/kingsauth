// Helpers for testing kingsauth/client against the real engine: a fetch that
// calls the handler directly and keeps cookies like a browser, a mailer that
// keeps what it was asked to send, an authenticator app, and a stand-in for
// the browser's WebAuthn.
import { createHmac } from "node:crypto";
import type { KingsAuth } from "../../src/index.ts";
import type { EmailMessage, Mailer } from "../../src/plugins/mail.ts";
import { SoftAuthenticator } from "./authenticator.ts";

export const origin = "http://localhost:3000";

/** A fetch with its own cookie jar: one per "device". */
export function deviceFetch(auth: KingsAuth, base = origin) {
  const jar = new Map<string, string>();
  const fetcher = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const headers = new Headers(init.headers);
    headers.set("origin", base);
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    if (cookie) headers.set("cookie", cookie);
    const res = await auth.handler(new Request(String(input), { ...init, headers, redirect: "manual" }));
    for (const c of res.headers.getSetCookie()) {
      const eq = c.indexOf("=");
      const name = c.slice(0, eq);
      const value = c.slice(eq + 1).split(";")[0];
      if (!value || /max-age=0/i.test(c)) jar.delete(name); else jar.set(name, value);
    }
    return res;
  };
  return Object.assign(fetcher as typeof fetch, { jar });
}

export interface Outbox extends Mailer {
  sent: EmailMessage[];
  last(kind?: string): EmailMessage;
}

export function outbox(): Outbox {
  const sent: EmailMessage[] = [];
  return {
    name: "outbox",
    sent,
    async send(m) { sent.push(m); },
    last(kind) {
      const m = [...sent].reverse().find((x) => !kind || x.kind === kind);
      if (!m) throw new Error(`no ${kind ?? ""} email was sent; got ${sent.map((x) => x.kind).join(", ") || "none"}`);
      return m;
    },
  };
}

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32(s: string): Buffer {
  let bits = "";
  for (const c of s.replace(/=+$/, "")) bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  return Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
}

/** The 6 digit code an authenticator app shows, `steps` periods from now. */
export function totp(secret: string, steps = 0, now = Date.now()): string {
  const counter = Math.floor(now / 30000) + steps;
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", base32(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000)).padStart(6, "0");
}

const toB64url = (b: ArrayBuffer | Uint8Array) => Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString("base64url");

/**
 * Puts a software authenticator where the browser's navigator.credentials
 * is, the way a browser answers: options in with bytes, credential out with
 * toJSON(). Returns the authenticator and a function that puts things back.
 */
export function installAuthenticator(alg: "ES256" | "RS256" = "ES256", base = origin) {
  const device = new SoftAuthenticator(alg, base);
  const g = globalThis as any;
  const hadNavigator = Object.getOwnPropertyDescriptor(g, "navigator");
  const hadPKC = Object.getOwnPropertyDescriptor(g, "PublicKeyCredential");
  const calls: string[] = [];
  const nav = hadNavigator?.value ?? g.navigator ?? {};
  const credentials = {
    async create({ publicKey }: any) {
      calls.push("create");
      if (!(publicKey.challenge instanceof Uint8Array) || !(publicKey.user.id instanceof Uint8Array)) throw new Error("options were not decoded");
      const json = device.register({ challenge: toB64url(publicKey.challenge), user: { id: toB64url(publicKey.user.id) } });
      return { toJSON: () => json };
    },
    async get({ publicKey }: any) {
      calls.push("get");
      if (!(publicKey.challenge instanceof Uint8Array)) throw new Error("options were not decoded");
      const json = device.authenticate({ challenge: toB64url(publicKey.challenge) });
      return { toJSON: () => json };
    },
  };
  Object.defineProperty(g, "navigator", { value: Object.assign(Object.create(Object.getPrototypeOf(nav)), nav, { credentials }), configurable: true, writable: true });
  Object.defineProperty(g, "PublicKeyCredential", { value: class {}, configurable: true, writable: true });
  return {
    device, calls,
    restore() {
      if (hadNavigator) Object.defineProperty(g, "navigator", hadNavigator); else delete g.navigator;
      if (hadPKC) Object.defineProperty(g, "PublicKeyCredential", hadPKC); else delete g.PublicKeyCredential;
    },
    /** The next prompt is cancelled by the person. */
    cancelNext() {
      const real = credentials.create;
      const realGet = credentials.get;
      const fail = async () => { credentials.create = real; credentials.get = realGet; throw Object.assign(new Error("cancelled"), { name: "NotAllowedError" }); };
      credentials.create = fail as any;
      credentials.get = fail as any;
    },
  };
}
