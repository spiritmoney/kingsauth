# Hono

Use KingsAuth in a Hono app. One line hands every request under `/api/auth` to KingsAuth.

```sh
npx kingsauth init --yes --framework hono
```

## What you'll build

A Hono app with KingsAuth mounted at `/api/auth`, and a server route that knows who is signed in.

## Before you start

- A Hono app and Node 22.6 or later.
- A Postgres database ([Installation](installation.md)).

## Steps

1. Run the setup command. It writes your auth file, mounts KingsAuth and prints the values to put in your environment.

   ```sh
   npx kingsauth init --yes --framework hono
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
   import { Hono } from "hono";
   import { auth } from "./auth";

   const app = new Hono();
   app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));
   ```

4. Read who is signed in, on your server.

   ```ts
   app.get("/me", async (c) => {
     const { user } = await auth.getSession(c.req.raw.headers);
     if (!user) return c.json({ error: "Please sign in" }, 401);
     return c.json({ name: user.name });
   });
   ```

## Test it

Start your server and open `/api/auth/ok`. Sign up with the `curl` command in the [Quickstart](setup.md), then call `/me` with the session cookie.

## Behind the scenes

Hono already works with web `Request` and `Response` objects, so `c.req.raw` goes straight to KingsAuth with no conversion. KingsAuth needs the standard Node.js environment, not an edge or browser worker, to check passwords and reach Postgres, so run Hono on Node.

## Next steps

- [Protect pages and API routes](protect-routes.md): keep signed-out people out.
- [Going live checklist](going-live.md): before you launch.
- [Basic usage](basic-usage.md): sign up and sign in from your screens.
