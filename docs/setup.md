# Quickstart

You will take an app from nothing to a working sign-in with three steps: run `init`, paste the values it prints into your environment, and start your app. These steps work for you, or for an AI assistant you ask to do them.

```sh
npx kingsauth init --yes
# paste the values it prints into your environment, then:
npm run dev
```

## What you'll build

An app that can sign people up, sign them in and tell your server who they are. You will try it from a small piece of code, so no screens are needed yet.

## Before you start

You need Node 22.6 or later and a Postgres database. KingsAuth will not start without a database: user data lives in your Postgres, never anywhere else. [Installation](installation.md) has the details.

## 1. Add KingsAuth

In the folder that holds your app's `package.json`:

```sh
npx kingsauth init --yes
```

`init` does four things, then prints what it made:

1. Finds your framework in `package.json`: Next.js, SvelteKit, Nuxt, Astro, Hono, Express, or plain Node. You can name it yourself with `--framework`.
2. Writes your auth file where your framework expects it: `lib/auth.ts` for Next.js, `src/lib/server/auth.ts` for SvelteKit, `server/utils/auth.ts` for Nuxt, `src/lib/auth.ts` for Astro, and `auth.ts` for the rest. It uses `.js` (`.mjs` in a plain Node app) when the app does not use TypeScript.
3. Mounts KingsAuth at `/api/auth/*`: a catch-all route file for file-based frameworks, or one line after `express()` or `new Hono()`.
4. Writes a small start-up file for Next.js, SvelteKit, Nuxt and Astro, so KingsAuth checks your settings when the server starts, and prints the values to put in your environment.

With `--yes` it also installs `kingsauth` and `pg`. Add `--no-install` to skip that.

## 2. Paste the values into your environment

`init` ends with the values it made:

```txt
Add to your environment:

KINGSAUTH_SECRET=nZb1cWqY0...
DATABASE_URL=
```

Put them where your app keeps its settings, usually a `.env` file that your framework reads, and fill in `DATABASE_URL` with your Postgres address:

```sh
KINGSAUTH_SECRET=<the value init printed>
DATABASE_URL=postgres://user:password@localhost:5432/myapp
```

Keep `.env` out of git. No `kingsauth` command creates, reads or writes an env file, and none edits `.gitignore`.

## 3. Start your app

```sh
npm run dev
```

KingsAuth checks its own setup when the server starts, so you do not run a separate check. In development it also creates its tables the first time, using your `DATABASE_URL`. You will see one line when all is well, and the reason and the fix when it is not:

```txt
✓ kingsauth ready
```

[Start-up checks](start-up-checks.md) lists every message.

## 4. Sign someone up

Your app now has a `client` for your screens. In a browser:

```ts
import { createClient } from "kingsauth/client";

const client = createClient();

const { data, error } = await client.signUp.email({
  name: "Ada",
  email: "ada@example.com",
  password: "a long passphrase",
});
if (error) console.log(error.code, error.message); // for example "weak_password"
```

`createClient()` takes no arguments when your screens and KingsAuth are on the same address. Every method answers `{ data, error }`, and `error.code` is a stable word you can switch on. [Basic usage](basic-usage.md) shows the rest.

Prefer a terminal? This does the same with `curl`:

```sh
curl -i -c cookies.txt http://localhost:3000/api/auth/sign-up/email \
  -H 'origin: http://localhost:3000' -H 'content-type: application/json' \
  -d '{"email":"ada@example.com","password":"a long passphrase","name":"Ada"}'
```

## 5. Protect a page

On your server, one line asks who is signed in:

```ts
const user = await auth.requireUser(request);
```

It returns the person, or stops the request with a redirect (for a page) or a 401 (for a program). Each framework has a helper that does this for you: [Protect pages and API routes](protect-routes.md).

## Turn on more

Each of these is one command. It shows what it will add to your auth file, asks, and changes only that:

```sh
npx kingsauth add email --provider resend   # codes, links, password reset, verification
npx kingsauth add passkeys --domain localhost
npx kingsauth add two-step
npx kingsauth add wallets --chains base-sepolia
```

See [the command line](cli.md#add) for what each prints.

## Going live

1. Run `npx kingsauth migrate` in your deploy step. In production, KingsAuth never changes your database by itself, and it refuses to start on one that is behind. Pass the address with `--db-url`, or run it where `DATABASE_URL` is set.
2. Set `KINGSAUTH_URL` to your public `https://` address, and list it in `trustedOrigins`. KingsAuth then uses a stricter cookie that only travels over a secure connection (it is named `__Host-kingsauth.session`).
3. Use a fresh secret for production: `npx kingsauth secret`.
4. If anything sends email, set a real `email.provider` and `email.from`. KingsAuth refuses to start in production without them.
5. If your app sits behind a proxy or hosting platform, set `ipAddress.headers` so rate limits see each visitor's real address (see [config.md](config.md#ip-addresses)).
6. Run `npx kingsauth doctor --strict` after your production build. The [going live checklist](going-live.md) has the rest.

If you manage your schema with Prisma, Drizzle or TypeORM, print KingsAuth's tables for your tool instead, and use the matching adapter in your auth file (see [config.md](config.md#database)):

```sh
npx kingsauth generate --orm prisma --out prisma/kingsauth.prisma
```

## For AI agents

Every question `init` and `add` ask can be answered with a flag, and with `--yes`, or when input is not a terminal, they never wait for an answer. `--json` prints the result for a program, new values included:

```sh
npx kingsauth init --yes --framework next --base-url https://app.example.com
npx kingsauth add email --provider resend --json
```

Exit codes: 0 success, 1 a check or command failed, 2 wrong usage. Error responses from the routes always carry a stable `error.code`; [errors.md](errors.md) lists them all with the fix for each.

## Test it

Start the app, sign up with `client.signUp.email` or the `curl` command above, and read the session back:

```ts
const { data } = await client.session();
console.log(data?.user?.email); // "ada@example.com"
```

## Behind the scenes

`init` wrote an auth file that makes one `auth` object, and a route that hands every request under `/api/auth` to `auth.handler`. The handler takes a standard web request and returns a standard response, so it fits any framework. The client calls those routes for you. Your database holds the user, the session and the audit log.

## Next steps

- [Basic usage](basic-usage.md): the client, step by step.
- [Sign in with KingsChat](kingschat.md): add the sign-in your users already have.
- [Going live checklist](going-live.md): what to check before you launch.
