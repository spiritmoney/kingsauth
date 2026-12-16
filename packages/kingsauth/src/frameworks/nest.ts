// kingsauth/nest: a guard for NestJS (Express or Fastify underneath).
//
//   const AuthGuard = createAuthGuard(auth);
//
//   @UseGuards(AuthGuard)
//   @Get("me")
//   me(@Req() req) { return req.user; }
import { nodeHeaders, type Guard } from "../server.ts";

interface ExecutionContext {
  switchToHttp(): { getRequest<T = any>(): T };
}

export function createAuthGuard(auth: Guard) {
  return class KingsAuthGuard {
    async canActivate(context: ExecutionContext): Promise<boolean> {
      const req = context.switchToHttp().getRequest<{ headers: Record<string, string | string[] | undefined>; user?: unknown; session?: unknown }>();
      const { user, session } = await auth.getSession(nodeHeaders(req.headers));
      if (!user) {
        const { UnauthorizedException } = await import(/* webpackIgnore: true */ /* @vite-ignore */ "@nestjs/common" as string);
        throw new UnauthorizedException({ error: { code: "unauthorized", message: "Sign in first." } });
      }
      req.user = user;
      req.session = session;
      return true;
    }
  };
}
