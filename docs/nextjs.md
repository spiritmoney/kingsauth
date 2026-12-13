# Next.js

Use KingsAuth in a Next.js app with the App Router. You need one file that makes `auth`, and one route file that hands every request under `/api/auth` to it.

```sh
npx kingsauth init --yes --framework next
```

## What you'll build

A Next.js app with KingsAuth mounted at `/api/auth`, a page that shows who is signed in, and settings that work on Vercel.

A complete app that does all of this is in the repository: `apps/next/web`. It holds KingsAuth's own landing page, docs and developer dashboard as one Next.js app, and the dashboard signs its people in with KingsAuth itself. Read `apps/next/web/lib/auth.ts` and `apps/next/web/app/api/auth/[...all]/route.ts` first; together they are short.

## Before you start

A Next.js app on version 14 or later, Node 22.6 or later and a Postgres database ([Installation](installation.md)).

## 1. The quick way

```sh
npx kingsauth init --yes --framework next
npx kingsauth migrate
```

This writes `lib/auth.js` (or `.ts`) and `app/api/auth/[...all]/route.js` for you, and fills `.env`. The rest of this page explains what those two files hold.

## 2. The route file

Every request under `/api/auth` goes to `auth.handler`, which takes a web `Request` and returns a `Response`. Next.js route handlers already speak that, so nothing needs wrapping. Use the Node.js runtime: KingsAuth hashes passwords on the host and talks to Postgres.

```ts
// app/api/auth/[...all]/route.ts
import { auth } from "@/lib/auth";

export const runtime = "nodejs";

export const GET = (request: Request) => auth.handler(request);
export const POST = (request: Request) => auth.handler(request);
```

## 3. The auth file

```ts
// lib/auth.ts
import { kingsAuth } from "kingsauth";
import { pgAdapter } from "kingsauth/adapters";
import pg from "pg";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 3 });

export const auth = kingsAuth({
  baseURL: process.env.KINGSAUTH_URL!,
  secret: process.env.KINGSAUTH_SECRET!,
  trustedOrigins: [new URL(process.env.KINGSAUTH_URL!).origin],
  database: pgAdapter(pool),
  emailAndPassword: { enabled: true },
  // A serverless function has no hour-long timer. Call auth.maintain() from a schedule instead.
  maintenance: false,
});
```

Keep the pool small: each serverless function instance opens its own. Set `KINGSAUTH_URL` to the address people visit, because it is the only origin allowed to post to your routes.

The dashboard builds `auth` the first time a request needs it, rather than when the file is loaded. That way `next build` needs no database, which is handy when the build runs on a machine that cannot reach it.

## 4. Who is signed in

On the server, in a server component, a route handler or a server action, read the session from the request headers:

```ts
import { headers } from "next/headers";
import { auth } from "@/lib/auth";

export default async function Page() {
  const { user } = await auth.getSession(await headers());
  return user ? <p>Hello, {user.name}</p> : <p>Please sign in.</p>;
}
```

A page that reads the session is rendered for each request. Next.js does that by itself once you call `headers()`.

## 5. Before you deploy to Vercel

- **Keep `kingsauth` out of the bundle.** The package loads its WebAssembly engine from its own folder, so list it in `next.config.ts`: `serverExternalPackages: ["kingsauth", "pg"]`.
- **Check the engine is in the function.** Next.js finds `engine.wasm` by following the package's files. After a build, `.next/server/app/api/auth/[...all]/route.js.nft.json` should list `kingsauth/dist/engine.wasm`. If it does not, add it with `outputFileTracingIncludes`.
- **Leave out what you do not use.** `wallet.wasm` is 8 MB and only needed when you turn on `wallets`. A sign-in only app does not need it in its function.
- **Run the migrations once.** `npx kingsauth migrate` with your production `DATABASE_URL`, from your own machine or a deploy step.
- **Set the three values.** `DATABASE_URL`, `KINGSAUTH_SECRET` (`npx kingsauth secret` makes one) and `KINGSAUTH_URL`.

The example app lives inside this repository, where `kingsauth` is a linked workspace package rather than an installed one. Its `next.config.ts` has one extra step for that case, with a comment saying why. An app that installs `kingsauth` from npm does not need it.

## Test it

Start your app and open `/api/auth/ok`. It answers with a small JSON note that KingsAuth is running. Then sign up with the `curl` command in the [Quickstart](setup.md#5-test-it-sign-up-and-sign-in).

## Behind the scenes

Next.js route handlers already take a web `Request` and return a `Response`, which is exactly what `auth.handler` does. Nothing needs wrapping. The `nodejs` runtime is needed because KingsAuth hashes passwords on the host and talks to Postgres.

## Next steps

- [Protect pages and API routes](protect-routes.md): keep signed-out people out.
- [Going live checklist](going-live.md): before you launch.
- [Prisma](prisma.md): use your own Prisma client.
