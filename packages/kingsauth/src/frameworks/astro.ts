// kingsauth/astro: middleware that sets `Astro.locals.user` and turns
// signed-out visitors away from protected paths.
//
//   // src/middleware.ts
//   export const onRequest = authMiddleware(auth, { protect: ["/dashboard"] });
//
//   // in a page
//   const user = Astro.locals.user;
import { isProtected, signedOutResponse, type Guard, type ProtectOptions, type User } from "../server.ts";

interface Context {
  request: Request;
  url: URL;
  locals: { user?: User | null; session?: unknown };
}

export function authMiddleware(auth: Guard, options: ProtectOptions = {}) {
  const signInPath = options.signInPath ?? "/sign-in";
  return async (context: Context, next: () => Promise<Response>): Promise<Response> => {
    const { user, session } = await auth.getSession(context.request);
    context.locals.user = user;
    context.locals.session = session;
    if (!user && isProtected(context.url.pathname, options.protect)) {
      return signedOutResponse(context.request.headers, context.request.url, signInPath);
    }
    return next();
  };
}
