// kingsauth/express: one line to protect Express routes (and anything with
// Node's (req, res, next) shape, such as Connect).
//
//   app.get("/me", requireUser(auth), (req, res) => res.json(req.user));
//   app.use("/dashboard", requireUser(auth, { redirectTo: "/sign-in" }));
//
// `req.user` and `req.session` are set for the routes after it.
import { isAuthRequired, nodeHeaders, signedOutResponse, type Guard } from "../server.ts";

interface Req { headers: Record<string, string | string[] | undefined>; originalUrl?: string; url?: string; user?: unknown; session?: unknown }
interface Res {
  status(code: number): Res;
  setHeader(name: string, value: string): unknown;
  redirect?(status: number, url: string): unknown;
  json?(body: unknown): unknown;
  end(body?: string): unknown;
}

export function requireUser(auth: Guard, options: { redirectTo?: string } = {}) {
  return async (req: Req, res: Res, next: (err?: unknown) => void) => {
    try {
      const { user, session } = await auth.getSession(nodeHeaders(req.headers));
      if (!user) {
        const r = signedOutResponse(nodeHeaders(req.headers), req.originalUrl ?? req.url, options.redirectTo);
        res.status(r.status);
        for (const [k, v] of r.headers) res.setHeader(k, v);
        res.end(r.status === 302 ? undefined : await r.text());
        return;
      }
      req.user = user;
      req.session = session;
      next();
    } catch (e) {
      if (isAuthRequired(e)) return next(e);
      next(e);
    }
  };
}
