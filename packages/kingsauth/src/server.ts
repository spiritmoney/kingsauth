// Protecting pages and routes: what `auth.requireUser` throws, and the small
// pieces every framework helper in src/frameworks shares.
import type { User } from "./client/auth.ts";

export type { User };

/**
 * Thrown by `auth.requireUser(request)` when nobody is signed in. `response`
 * is what to send back: a redirect to your sign-in page when a person is
 * opening a page, or a 401 with a JSON body for a program. Frameworks that
 * accept a thrown Response can throw it as it is; the helpers for each
 * framework do the right thing for you.
 */
export class AuthRequired extends Error {
  readonly status: 302 | 401;
  readonly redirectTo?: string;
  readonly response: Response;
  constructor(response: Response, redirectTo?: string) {
    super("Sign in first.");
    this.name = "AuthRequired";
    this.status = response.status === 302 ? 302 : 401;
    this.redirectTo = redirectTo;
    this.response = response;
    // A short message is all there is to say; a stack trace under it is noise.
    this.stack = `AuthRequired: ${this.message}`;
  }
}

export const isAuthRequired = (e: unknown): e is AuthRequired => e instanceof AuthRequired;

/** Is this a person opening a page (so a redirect helps) rather than a program calling for data? */
export function wantsPage(headers: Headers): boolean {
  const mode = headers.get("sec-fetch-mode");
  if (mode) return mode === "navigate";
  const accept = headers.get("accept") ?? "";
  return accept.includes("text/html");
}

/** The answer to someone who is not signed in. */
export function signedOutResponse(headers: Headers, url: string | undefined, redirectTo: string | undefined): Response {
  if (redirectTo && wantsPage(headers)) {
    let target = redirectTo;
    if (url) {
      try {
        const u = new URL(url, "http://localhost");
        const next = u.pathname + u.search;
        if (next && next !== redirectTo) target += (redirectTo.includes("?") ? "&" : "?") + "next=" + encodeURIComponent(next);
      } catch { /* a request with no usable address gets the plain redirect */ }
    }
    return new Response(null, { status: 302, headers: { location: target } });
  }
  return new Response(JSON.stringify({ error: { code: "unauthorized", message: "Sign in first." } }), {
    status: 401, headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/** Does this path need a signed-in person? Strings match the path and everything under it; "/api/*" works too. */
export function isProtected(pathname: string, protect: (string | RegExp)[] | undefined): boolean {
  for (const p of protect ?? []) {
    if (p instanceof RegExp) { if (p.test(pathname)) return true; continue; }
    const base = p.endsWith("/*") ? p.slice(0, -2) : p.replace(/\/$/, "");
    if (base === "" || pathname === base || pathname.startsWith(base + "/")) return true;
  }
  return false;
}

/** Node's header object as Headers, for frameworks that hand you the raw request. */
export function nodeHeaders(raw: Record<string, string | string[] | undefined>): Headers {
  const h = new Headers();
  for (const [k, v] of Object.entries(raw)) {
    if (Array.isArray(v)) for (const x of v) h.append(k, x);
    else if (typeof v === "string") h.set(k, v);
  }
  return h;
}

/** What each framework helper needs from the auth object. */
export interface Guard {
  requireUser(input: Request | Headers, options?: { redirectTo?: string }): Promise<User>;
  getSession(input: Request | Headers): Promise<{ user: User | null; session: unknown }>;
}

export interface ProtectOptions {
  /** Where people who are signed out go. Default "/sign-in". Programs get a 401 instead. */
  signInPath?: string;
  /** Paths that need a signed-in person: "/dashboard" covers the page and everything under it. */
  protect?: (string | RegExp)[];
}
