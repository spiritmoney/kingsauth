# Express

Use KingsAuth in an Express app. One line hands every request under `/api/auth` to KingsAuth.

```sh
npx kingsauth init --yes --framework express
```

## What you'll build

An Express app with KingsAuth mounted at `/api/auth`, and a server route that knows who is signed in.

## Before you start

- An Express app and Node 22.6 or later.
- A Postgres database ([Installation](installation.md)).

## Steps

1. Run the setup command. It writes your auth file, mounts KingsAuth and prints the values to put in your environment.

   ```sh
   npx kingsauth init --yes --framework express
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
   import { toNodeHandler } from "kingsauth";
   import { auth } from "./auth.js";

   const app = express();
   // Before express.json(): KingsAuth reads its own request bodies.
   app.all("/api/auth/*splat", toNodeHandler(auth.handler)); // Express 5
   // app.all("/api/auth/*", ...) on Express 4
   app.use(express.json());
   ```

4. Read who is signed in, on your server.

   ```ts
   app.get("/me", async (req, res) => {
     const { user } = await auth.getSession(new Headers(req.headers as Record<string, string>));
     if (!user) return res.status(401).json({ error: "Please sign in" });
     res.json({ name: user.name });
   });
   ```

## Test it

Start your server, then open `http://localhost:3000/api/auth/ok`. Sign up with the `curl` command in the [Quickstart](setup.md), then call `/me` with the session cookie.

## Behind the scenes

`toNodeHandler` turns KingsAuth's web-style handler into a normal Express handler. It must come before `express.json()`, because KingsAuth reads the raw request body itself.

## Next steps

- [Protect pages and API routes](protect-routes.md): keep signed-out people out.
- [Going live checklist](going-live.md): before you launch.
- [Basic usage](basic-usage.md): sign up and sign in from your screens.
