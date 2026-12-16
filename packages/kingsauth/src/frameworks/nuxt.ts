// kingsauth/nuxt: server helpers for Nuxt (Nitro, built on h3).
//
//   // server/middleware/auth.ts: turns signed-out visitors away and sets event.context.user
//   export default authMiddleware(auth, { protect: ["/dashboard"] });
//
//   // server/api/me.get.ts
//   export default defineEventHandler((event) => requireUser(auth, event));
import { isProtected, nodeHeaders, signedOutResponse, type Guard, type ProtectOptions, type User } from "../server.ts";

interface H3Event {
  node: { req: { headers: Record<string, string | string[] | undefined>; url?: string } };
  path?: string;
  context: Record<string, unknown>;
}

const h3 = () => import(/* webpackIgnore: true */ /* @vite-ignore */ "h3" as string) as Promise<{
  createError(input: { statusCode: number; statusMessage?: string; data?: unknown }): Error;
  sendRedirect(event: H3Event, location: string, code?: number): unknown;
}>;

/** The signed-in person, or a 401 error. Sets event.context.user. */
export async function requireUser(auth: Guard, event: H3Event): Promise<User> {
  const { user, session } = await auth.getSession(nodeHeaders(event.node.req.headers));
  if (!user) {
    const { createError } = await h3();
    throw createError({ statusCode: 401, statusMessage: "Sign in first.", data: { error: { code: "unauthorized", message: "Sign in first." } } });
  }
  event.context.user = user;
  event.context.session = session;
  return user;
}

/** A server middleware: sets `event.context.user` when someone is signed in, and turns visitors away from protected paths. */
export function authMiddleware(auth: Guard, options: ProtectOptions = {}) {
  const signInPath = options.signInPath ?? "/sign-in";
  return async (event: H3Event) => {
    const headers = nodeHeaders(event.node.req.headers);
    const path = (event.path ?? event.node.req.url ?? "/").split("?")[0];
    const { user, session } = await auth.getSession(headers);
    event.context.user = user;
    event.context.session = session;
    if (user || !isProtected(path, options.protect)) return;
    const r = signedOutResponse(headers, `http://localhost${event.path ?? event.node.req.url ?? "/"}`, signInPath);
    const { createError, sendRedirect } = await h3();
    if (r.status === 302) return sendRedirect(event, r.headers.get("location")!, 302);
    throw createError({ statusCode: 401, statusMessage: "Sign in first.", data: { error: { code: "unauthorized", message: "Sign in first." } } });
  };
}
