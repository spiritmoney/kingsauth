// A whole stack in one process: KingsAuth on the in-memory store, the real
// wallet service on its in-memory store, and the dashboard in front.
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { memoryAdapter, type StoreAdapter } from "kingsauth";
import type { Mailer } from "kingsauth/plugins";
import { createApp } from "../../../services/wallet/src/app.ts";
import { developmentKey } from "../../../services/wallet/src/entitlement.ts";
import { memoryStore } from "../../../services/wallet/src/store.ts";
import { stubProvider } from "../../../services/wallet/src/payments.ts";
import { makeAuth } from "../src/auth.ts";
import { createDashboard } from "../src/dashboard.ts";
import { memoryLinks } from "../src/links.ts";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const fontDir = (name: string) => join(dirname(require.resolve(`${name}/package.json`)), "files");

export const defaultBaseURL = "http://localhost:3100";
export const baseURL = defaultBaseURL;

export function stack(opts: { kingschat?: boolean; baseURL?: string } = {}) {
  const baseURL = opts.baseURL ?? defaultBaseURL;
  const mails: { to: string; subject: string; text: string }[] = [];
  const mailer: Mailer = { name: "test", async send(m) { mails.push({ to: m.to, subject: m.subject, text: m.text }); } };
  const database: StoreAdapter = memoryAdapter();
  const auth = makeAuth({ baseURL, secret: "d".repeat(40), database, mailer, maintenance: false });
  const walletStore = memoryStore();
  const wallet = createApp({
    store: walletStore, signer: developmentKey(), dashboardToken: "dash-token", adminToken: "admin-token",
    mailer: { async send() {} }, providers: [stubProvider("usd", "hook"), stubProvider("ngn", "hook"), stubProvider("espees", "hook")],
    rates: { ngn: 1500, espees: 1 },
  });
  const links = memoryLinks();
  const handler = createDashboard({
    auth, links, baseURL,
    wallet: { url: "http://wallet.test", token: "dash-token", fetch: (url, init) => wallet(new Request(url as string, init)) },
    publicDir: join(here, "..", "public"),
    fontsDir: [fontDir("@fontsource/inter"), fontDir("@fontsource/jetbrains-mono")],
    features: { kingschat: !!opts.kingschat },
  });
  return { handler, auth, database, mails, walletStore, wallet, links };
}

/** One person's browser: a cookie jar over the handler. */
export function browser(handler: (r: Request) => Promise<Response>) {
  const jar = new Map<string, string>();
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const h: Record<string, string> = { origin: baseURL, ...headers };
    if (jar.size) h.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    if (body !== undefined) h["content-type"] = "application/json";
    const res = await handler(new Request(baseURL + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }));
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const i = pair.indexOf("=");
      if (/max-age=0/i.test(c) || pair.slice(i + 1) === "") jar.delete(pair.slice(0, i)); else jar.set(pair.slice(0, i), pair.slice(i + 1));
    }
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json, text, headers: res.headers };
  };
  const signUp = async (email: string, name = email.split("@")[0]) => {
    const r = await call("POST", "/api/auth/sign-up/email", { email, password: "correct horse battery", name });
    if (r.status !== 200) throw new Error("sign-up failed: " + r.text);
    return r.json.user.id as string;
  };
  const signIn = (email: string) => call("POST", "/api/auth/sign-in/email", { email, password: "correct horse battery" });
  return { call, signUp, signIn, jar };
}
