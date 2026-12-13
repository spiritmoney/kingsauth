# Astro

Use KingsAuth in an Astro app that runs on a server. A catch-all endpoint hands every request under `/api/auth` to KingsAuth.

```sh
npx kingsauth init --yes --framework astro
```

## What you'll build

An Astro app with KingsAuth mounted at `/api/auth`, and a server route that knows who is signed in.

## Before you start

- An Astro app and Node 22.6 or later.
- A Postgres database ([Installation](installation.md)).

## Steps

1. Run the setup command. It writes your auth file, mounts KingsAuth and prints the values to put in your environment.

   ```sh
   npx kingsauth init --yes --framework astro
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
   // src/pages/api/auth/[...all].ts
   import { auth } from "../../../lib/auth";

   export const prerender = false;
   export const ALL = ({ request }: { request: Request }) => auth.handler(request);
   ```

4. Read who is signed in, on your server.

   ```astro
   ---
   import { auth } from "../lib/auth";
   const { user } = await auth.getSession(Astro.request.headers);
   ---
   {user ? <p>Hello, {user.name}</p> : <p>Please sign in.</p>}
   ```

## Test it

Start the app and open `/api/auth/ok`. Open a page that shows the user and sign in to see it change.

## Behind the scenes

Astro needs server output (an adapter such as Node) for this to work, because every request must reach your server. The endpoint sets `prerender = false` so Astro never turns it into a static file.

## Next steps

- [Protect pages and API routes](protect-routes.md): keep signed-out people out.
- [Going live checklist](going-live.md): before you launch.
- [Basic usage](basic-usage.md): sign up and sign in from your screens.
