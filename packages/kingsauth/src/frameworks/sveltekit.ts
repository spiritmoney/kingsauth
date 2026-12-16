// kingsauth/sveltekit: a hook that sets `event.locals.user` and turns away
// signed-out visitors from protected paths.
//
//   // src/hooks.server.ts
//   export const handle = authHandle(auth, { protect: ["/dashboard"] });
//
//   // in a +page.server.ts or +server.ts
//   const user = event.locals.user;
import { isProtected, signedOutResponse, type Guard, type ProtectOptions, type User } from "../server.ts";

interface Event {
  request: Request;
  url: URL;
  locals: { user?: User | null; session?: unknown };
}

export function authHandle(auth: Guard, options: ProtectOptions = {}) {
  const signInPath = options.signInPath ?? "/sign-in";
  return async ({ event, resolve }: { event: Event; resolve: (event: Event) => Response | Promise<Response> }): Promise<Response> => {
    const { user, session } = await auth.getSession(event.request);
    event.locals.user = user;
    event.locals.session = session;
    if (!user && isProtected(event.url.pathname, options.protect)) {
      return signedOutResponse(event.request.headers, event.request.url, signInPath);
    }
    return resolve(event);
  };
}
