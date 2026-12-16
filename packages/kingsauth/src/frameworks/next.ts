// kingsauth/next: protecting pages, route handlers and middleware in Next.js.
//
//   // lib/auth-server.ts
//   export const { requireUser, getUser, withUser } = nextAuth(auth);
//
//   // app/dashboard/page.tsx (a server component)
//   const user = await requireUser();
//
//   // app/api/me/route.ts
//   export const GET = withUser((request, user) => Response.json({ user }));
//
// Middleware cannot ask the database on the Edge runtime, so `authMiddleware`
// only checks that a session cookie is there (a quick first turn-away). The
// real check is `requireUser` in the page or route.
import { AuthRequired, isAuthRequired, isProtected, type Guard, type ProtectOptions, type User } from "../server.ts";

const nextModule = async <T>(name: string): Promise<T> => {
  // Loaded by name at run time, so this file needs no Next.js at build time and works wherever Next is installed.
  const spec = name;
  return import(/* webpackIgnore: true */ /* @vite-ignore */ spec) as Promise<T>;
};

export function nextAuth(auth: Guard, options: { signInPath?: string } = {}) {
  const signInPath = options.signInPath ?? "/sign-in";

  /** The signed-in person, or null. In a server component, route handler or server action. */
  async function getUser(request?: Request): Promise<User | null> {
    const headers = request ? request.headers : await (await nextModule<{ headers(): Promise<Headers> | Headers }>("next/headers")).headers();
    return (await auth.getSession(headers)).user;
  }

  /**
   * The signed-in person. With no argument (server components, server
   * actions) a signed-out visitor is redirected to your sign-in page. With
   * the request (route handlers) it throws AuthRequired: use `withUser`.
   */
  async function requireUser(request?: Request): Promise<User> {
    if (request) return auth.requireUser(request, { redirectTo: signInPath });
    const user = await getUser();
    if (user) return user;
    const { redirect } = await nextModule<{ redirect(path: string): never }>("next/navigation");
    return redirect(signInPath);
  }

  /** A route handler that runs only for a signed-in person; anyone else gets a 401. */
  function withUser<A extends unknown[]>(handler: (request: Request, user: User, ...rest: A) => Response | Promise<Response>) {
    return async (request: Request, ...rest: A): Promise<Response> => {
      try {
        return await handler(request, await auth.requireUser(request), ...rest);
      } catch (e) {
        if (isAuthRequired(e)) return e.response;
        throw e;
      }
    };
  }

  return { getUser, requireUser, withUser };
}

/**
 * Next.js middleware that sends signed-out visitors away from `protect`ed
 * paths. It looks only for the session cookie, so a cookie that is expired
 * still passes: keep `requireUser` in the page.
 *
 *   export default authMiddleware({ protect: ["/dashboard"] });
 *   export const config = { matcher: ["/dashboard/:path*"] };
 */
export function authMiddleware(options: ProtectOptions & { cookieName?: string } = {}) {
  const signInPath = options.signInPath ?? "/sign-in";
  return (request: Request & { nextUrl?: { pathname: string; search: string } }): Response | undefined => {
    const url = new URL(request.url);
    if (!isProtected(url.pathname, options.protect ?? ["/"])) return undefined;
    const cookie = request.headers.get("cookie") ?? "";
    const names = options.cookieName ? [options.cookieName] : ["__Host-kingsauth.session", "kingsauth.session"];
    if (names.some((n) => cookie.split(";").some((p) => p.trim().startsWith(n + "=")))) return undefined;
    const target = signInPath + "?next=" + encodeURIComponent(url.pathname + url.search);
    return new Response(null, { status: 307, headers: { location: new URL(target, url).toString() } });
  };
}

export { AuthRequired };
