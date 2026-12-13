# NestJS

Use KingsAuth in a NestJS app. NestJS runs on Express, so you mount the same handler on its underlying server.

```sh
npm install kingsauth pg
```

## What you'll build

A NestJS app with KingsAuth mounted at `/api/auth`, and a server route that knows who is signed in.

## Before you start

- A NestJS app and Node 22.6 or later.
- A Postgres database ([Installation](installation.md)).

## Steps

1. Add the package. `init` does not edit NestJS apps, so you write two small files by hand.

   ```sh
   npm install kingsauth pg
   npx kingsauth secret --write
   npx kingsauth migrate
   ```

2. The auth file makes one `auth` object. Every framework uses the same one.

   ```ts
   import { kingsAuth } from "kingsauth";
   import { pgAdapter } from "kingsauth/adapters";
   import pg from "pg";

   export const auth = kingsAuth({
     baseURL: process.env.KINGSAUTH_URL!,
     secret: process.env.KINGSAUTH_SECRET!,
     trustedOrigins: [process.env.KINGSAUTH_URL!],
     database: pgAdapter(new pg.Pool({ connectionString: process.env.DATABASE_URL })),
     emailAndPassword: { enabled: true },
   });
   ```

3. Hand every request under `/api/auth` to `auth.handler`.

   ```ts
   // main.ts
   import { NestFactory } from "@nestjs/core";
   import { toNodeHandler } from "kingsauth";
   import { auth } from "./auth";
   import { AppModule } from "./app.module";

   async function bootstrap() {
     const app = await NestFactory.create(AppModule);
     // Before listen(): KingsAuth reads its own request bodies.
     app.getHttpAdapter().getInstance().all("/api/auth/*splat", toNodeHandler(auth.handler)); // Nest 11 (Express 5)
     await app.listen(3000);
   }
   bootstrap();
   ```

4. Read who is signed in, on your server.

   ```ts
   // auth.guard.ts
   import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
   import { auth } from "./auth";

   @Injectable()
   export class AuthGuard implements CanActivate {
     async canActivate(context: ExecutionContext) {
       const req = context.switchToHttp().getRequest();
       const { user } = await auth.getSession(new Headers(req.headers));
       req.user = user;
       return !!user;
     }
   }
   ```

## Test it

Start the app and open `http://localhost:3000/api/auth/ok`. Put `@UseGuards(AuthGuard)` on a controller and call it with and without the session cookie.

## Behind the scenes

`init` does not edit NestJS apps, so you write the auth file and the mount by hand: copy the auth file from step 2 into `src/auth.ts`. NestJS adds its own body parser while it starts, so mount KingsAuth before `listen()`. On Nest 10 (Express 4), use `"/api/auth/*"` as the path.

## Next steps

- [Protect pages and API routes](protect-routes.md): keep signed-out people out.
- [Going live checklist](going-live.md): before you launch.
- [Basic usage](basic-usage.md): sign up and sign in from your screens.
