# Nuxt

Use KingsAuth in a Nuxt app. A catch-all server route hands every request under `/api/auth` to KingsAuth.

```sh
npx kingsauth init --yes --framework nuxt
```

## What you'll build

A Nuxt app with KingsAuth mounted at `/api/auth`, and a server route that knows who is signed in.

## Before you start

- A Nuxt app and Node 22.6 or later.
- A Postgres database ([Installation](installation.md)).

## Steps

1. Run the setup command. It writes your auth file, mounts KingsAuth and prints the values to put in your environment.

   ```sh
   npx kingsauth init --yes --framework nuxt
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
   // server/api/auth/[...all].ts
   import { auth } from "../../utils/auth";

   export default defineEventHandler((event) => auth.handler(toWebRequest(event)));
   ```

4. Read who is signed in, on your server.

   ```ts
   // server/api/me.get.ts
   import { auth } from "../utils/auth";

   export default defineEventHandler(async (event) => {
     const { user } = await auth.getSession(toWebRequest(event).headers);
     if (!user) throw createError({ statusCode: 401, statusMessage: "Please sign in" });
     return { name: user.name };
   });
   ```

## Test it

Start the app and open `/api/auth/ok`. Call `/api/me` with and without the session cookie.

## Behind the scenes

`toWebRequest` turns Nuxt's event into a standard `Request`, which is what `auth.handler` takes. The auth file lives in `server/utils`, so it only ever runs on the server.

## Next steps

- [Protect pages and API routes](protect-routes.md): keep signed-out people out.
- [Going live checklist](going-live.md): before you launch.
- [Basic usage](basic-usage.md): sign up and sign in from your screens.
