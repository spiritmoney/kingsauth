# Next.js

Use KingsAuth in a Next.js app that uses the App Router (the `app` folder). You need two small files: one that sets up KingsAuth, and one route that passes requests to it. Apps that still use the older Pages Router (the `pages` folder) can use the [Node](node.md) page's handler in an API route.

```sh
npx kingsauth init --yes --framework next
```

## What you'll build

A Next.js app with KingsAuth answering at `/api/auth`, a page that shows who is signed in, a small sign-in form, and settings that work on Vercel.

## Before you start

A Next.js app on version 14 or later, Node 22.6 or later and a Postgres database ([Installation](installation.md)).

## 1. The quick way

```sh
npx kingsauth init --yes --framework next
npx kingsauth migrate
```

This writes `lib/auth.js` (or `.ts`) and `app/api/auth/[...all]/route.js` for you, and `instrumentation.js`, which makes Next.js load the auth file when the server starts so your settings are checked at once, and prints the values to put in your environment. The rest of this page explains what those two files hold.

## 2. The route file

Every request under `/api/auth` goes to `auth.handler`, which takes a web `Request` and returns a `Response`. Next.js route handlers already speak that, so nothing needs wrapping. Next.js can run your code in two environments. KingsAuth needs the standard Node.js one, because it checks passwords there and talks to Postgres, so the file asks for it by name with `runtime`.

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
  // A serverless function has no hour-long timer. Call auth.maintain() from a schedule instead.
  maintenance: false,
});
```

A pool is a set of open database connections. On Vercel many copies of your app run at once and each opens its own pool, so keep each pool to a few connections. Set `KINGSAUTH_URL` to the address people visit, because it is the only origin allowed to post to your routes.

## 4. Who is signed in

On the server, in a server component, a route handler or a server action, ask for the signed-in person. `nextAuth` is a small helper that reads the request for you:

```ts
// lib/session.ts
import { nextAuth } from "kingsauth/next";
import { auth } from "@/lib/auth";

export const { getUser, requireUser, withUser } = nextAuth(auth);
```

```ts
// app/page.tsx
import { getUser } from "@/lib/session";

export default async function Page() {
  const user = await getUser(); // null when nobody is signed in
  return user ? <p>Hello, {user.name}</p> : <p>Please sign in.</p>;
}
```

On a private page, `await requireUser()` sends signed-out visitors to `/sign-in` instead. In a route handler, wrap it with `withUser`, and anyone signed out gets a `401`. More in [Protect pages and API routes](protect-routes.md).

Because this page depends on who is asking, Next.js builds it fresh for each visit instead of saving a copy. You do not need to do anything for that.

## 5. A sign-in form

KingsAuth ships no screens, so you make your own. A form needs to run in the browser, so it goes in a client component (a file that starts with `"use client"`):

```tsx
// app/sign-in/form.tsx
"use client";
import { useState } from "react";
import { createClient } from "kingsauth/client";

const client = createClient();

export function SignInForm() {
  const [error, setError] = useState("");
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const { error } = await client.signIn.email({
      email: String(data.get("email")),
      password: String(data.get("password")),
    });
    if (error) setError(error.message);
    else location.assign("/");
  }
  return (
    <form onSubmit={submit}>
      <input name="email" type="email" autoComplete="email" required />
      <input name="password" type="password" autoComplete="current-password" required />
      <button type="submit">Sign in</button>
      {error ? <p role="alert">{error}</p> : null}
    </form>
  );
}
```

The browser sends the session cookie back on its own, so the page in step 4 now shows the person's name.

## 6. Before you deploy to Vercel

- **Tell Next.js not to bundle `kingsauth`.** Bundling is when Next.js packs your code and its packages into fewer files. KingsAuth must stay a separate package, because it loads its engine file from its own folder. Put this in `next.config.ts`, and keep it for local development too:

  ```ts
  import type { NextConfig } from "next";

  const config: NextConfig = {
    serverExternalPackages: ["kingsauth", "pg"],
  };
  export default config;
  ```
- **If the deployed app says it cannot find `engine.wasm`,** add this setting to the same config. It tells Next.js to ship that file with your route:

  ```ts
  outputFileTracingIncludes: { "/api/auth/[...all]": ["./node_modules/kingsauth/dist/engine.wasm"] },
  ```
- **Wallets cost nothing if unused.** The wallet engine file is large, but it is loaded only when you turn on `wallets`, so a sign-in app has nothing to do here.
- **Run the migrations once.** `npx kingsauth migrate` with your production `DATABASE_URL`, from your own machine or a deploy step.
- **Set the three values.** `DATABASE_URL`, `KINGSAUTH_SECRET` (`npx kingsauth secret` makes one) and `KINGSAUTH_URL`.

## Test it

Start your app and open `/api/auth/ok`. It answers with a small JSON note that KingsAuth is running. Then sign up from the [Quickstart](setup.md#4-sign-someone-up), and sign in with the form above.

## Behind the scenes

Next.js route handlers already take a web `Request` and return a `Response`, which is exactly what `auth.handler` does. Nothing needs wrapping. The `nodejs` setting is needed because KingsAuth checks passwords and talks to Postgres in the standard Node.js environment.

## Next steps

- [Protect pages and API routes](protect-routes.md): keep signed-out people out.
- [Going live checklist](going-live.md): before you launch.
- [Prisma](prisma.md): use your own Prisma client.
