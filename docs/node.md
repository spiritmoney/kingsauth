# Plain Node

Use KingsAuth with Node's own `http` module, or any server not covered by another page. This is the simplest setup.

```sh
npx kingsauth init --yes --framework node
```

## What you'll build

A plain Node app with KingsAuth mounted at `/api/auth`, and a server route that knows who is signed in.

## Before you start

- A plain Node app and Node 22.6 or later.
- A Postgres database ([Installation](installation.md)).

## Steps

1. Run the setup command. It writes your auth file, mounts KingsAuth and prints the values to put in your environment.

   ```sh
   npx kingsauth init --yes --framework node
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

   ```js
   import { createServer } from "node:http";
   import { toNodeHandler } from "kingsauth";
   import { auth } from "./auth.js";

   const authHandler = toNodeHandler(auth.handler);

   createServer((req, res) => {
     if (req.url?.startsWith("/api/auth/")) return authHandler(req, res);
     res.writeHead(404).end("Not found");
   }).listen(3000);
   ```

4. Read who is signed in, on your server.

   ```js
   const { user } = await auth.getSession(new Headers(req.headers));
   ```

## Test it

Run `npm start` and open `http://localhost:3000/api/auth/ok`.

## Behind the scenes

`auth.handler` takes a web `Request` and returns a `Response`. `toNodeHandler` converts that for Node's `http` module. If your framework is not listed in these docs, call `auth.handler` with a web `Request` and send back the `Response`. That is all any framework needs.

## Next steps

- [Protect pages and API routes](protect-routes.md): keep signed-out people out.
- [Going live checklist](going-live.md): before you launch.
- [Basic usage](basic-usage.md): sign up and sign in from your screens.
