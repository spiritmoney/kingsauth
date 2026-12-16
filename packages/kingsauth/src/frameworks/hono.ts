// kingsauth/hono: one line to protect Hono routes.
//
//   app.use("/dashboard/*", requireUser(auth, { redirectTo: "/sign-in" }));
//   app.get("/me", requireUser(auth), (c) => c.json(c.get("user")));
import type { Guard } from "../server.ts";
import { signedOutResponse } from "../server.ts";

interface Context {
  req: { raw: Request };
  set(key: string, value: unknown): void;
}

export function requireUser(auth: Guard, options: { redirectTo?: string } = {}) {
  return async (c: Context, next: () => Promise<void>): Promise<Response | void> => {
    const { user, session } = await auth.getSession(c.req.raw);
    if (!user) return signedOutResponse(c.req.raw.headers, c.req.raw.url, options.redirectTo);
    c.set("user", user);
    c.set("session", session);
    await next();
  };
}
