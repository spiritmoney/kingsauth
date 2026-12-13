# SvelteKit

Use KingsAuth in a SvelteKit app. A catch-all server route hands every request under `/api/auth` to KingsAuth.

```sh
npx kingsauth init --yes --framework sveltekit
```

## What you'll build

A SvelteKit app with KingsAuth mounted at `/api/auth`, and a server route that knows who is signed in.

## Before you start

- A SvelteKit app and Node 22.6 or later.
- A Postgres database ([Installation](installation.md)).

## Steps

1. Run the setup command. It writes your auth file, mounts KingsAuth and prints the values to put in your environment.

   ```sh
   npx kingsauth init --yes --framework sveltekit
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
   // src/routes/api/auth/[...all]/+server.ts
   import { auth } from "$lib/server/auth";

   export const GET = ({ request }: { request: Request }) => auth.handler(request);
   export const POST = ({ request }: { request: Request }) => auth.handler(request);
   ```

4. Read who is signed in, on your server.

   ```ts
   // src/hooks.server.ts
   import { auth } from "$lib/server/auth";

   export const handle = async ({ event, resolve }) => {
     const { user } = await auth.getSession(event.request.headers);
     event.locals.user = user;
     return resolve(event);
   };
   ```

## Test it

Start the app and open `/api/auth/ok`. Show `locals.user` on a page and check it changes when you sign in.

## Behind the scenes

The auth file lives in `src/lib/server`, so SvelteKit never sends it to the browser. It reads your settings from `$env/dynamic/private`, which only the server can see. The hook runs on every request, so `locals.user` is ready in every page and endpoint.

## Next steps

- [Protect pages and API routes](protect-routes.md): keep signed-out people out.
- [Going live checklist](going-live.md): before you launch.
- [Basic usage](basic-usage.md): sign up and sign in from your screens.
