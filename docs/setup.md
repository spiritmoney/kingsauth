# Quickstart

You will take an app from nothing to a working sign-in. These steps work for you, or for an AI assistant you ask to do them.

```sh
npx kingsauth init --yes
npx kingsauth migrate
npx kingsauth doctor
```

## What you'll build

An app that can sign people up, sign them in and tell your server who they are. You will check it with a `curl` command, so no screens are needed yet.

## Before you start

You need Node 22.6 or later and a Postgres database. KingsAuth will not start without a database: user data lives in your Postgres, never anywhere else. [Installation](installation.md) has the details.

## 1. Add KingsAuth

In the folder that holds your app's `package.json`:

```sh
npx kingsauth init --yes
```

`init` does four things, then prints what it made:

1. Finds your framework in `package.json`: Next.js, SvelteKit, Nuxt, Astro, Hono, Express, or plain Node. You can name it yourself with `--framework`.
2. Writes your auth file where your framework expects it: `lib/auth.js` for Next.js, `src/lib/server/auth.js` for SvelteKit, `server/utils/auth.js` for Nuxt, `src/lib/auth.js` for Astro, and `auth.mjs` (or `auth.js` in an ES module app) for the rest. It uses `.ts` when the app uses TypeScript.
3. Mounts KingsAuth at `/api/auth/*`: a catch-all route file for file-based frameworks, or one line after `express()` or `new Hono()`.
4. Prints the values to put in your environment: a new `KINGSAUTH_SECRET` and an empty `DATABASE_URL=`. It never reads or writes an env file, and never edits `.gitignore`. For Next.js, SvelteKit, Nuxt and Astro it also writes a small start-up file, so KingsAuth checks your settings when the server starts.

With `--yes` it also installs `kingsauth` and `pg`. Add `--no-install` to skip that.

Starting from an empty folder? Run `npm init -y` first, then `npm install kingsauth pg` (or the path to a `.tgz` file if you were given one), then `npx kingsauth init --yes --framework node`. It creates a small Node server (`server.js`) with KingsAuth mounted, sets `"type": "module"` in `package.json` and adds a `start` script, so `npm start` runs it.

If your framework is not one of these, `init` writes the auth file and prints the two lines to add by hand:

```js
import { auth } from "./auth.mjs";
// Send every GET and POST under /api/auth/* to: (request) => auth.handler(request)
```

`auth.handler` takes a standard web `Request` and returns a `Response`. For a server built on Node's `http` module, wrap it: `toNodeHandler(auth.handler)` from `kingsauth`.

## 2. Connect Postgres

Put the values `init` printed, and your database address, where your app keeps its settings, usually a `.env` file that your framework reads:

```sh
KINGSAUTH_SECRET=<the value init printed>
DATABASE_URL=postgres://user:password@localhost:5432/myapp
```

Keep `.env` out of git. The `kingsauth` commands below never read it. They read the environment of your shell, so pass the address with a flag, or let Node load the file:

```sh
node --env-file=.env node_modules/kingsauth/lib/cli/main.js migrate
```

Both `migrate` and `doctor` accept `--db-url`.

## 3. Create the tables

```sh
npx kingsauth migrate
```

This creates the tables KingsAuth needs in your database, and it is safe to run again. They are: `user`, `account`, `session`, `verification`, `audit_event`, `rate_limit`, `passkey`, `two_factor`, `backup_code` and `account_reset`. Migrations are plain SQL files in `node_modules/kingsauth/migrations`, applied in order, each in its own transaction, and recorded in `kingsauth_migrations`. Running it again does nothing when everything is applied.

If you manage your schema with Prisma, Drizzle or TypeORM, print KingsAuth's tables for your tool instead, and use the matching adapter in your auth file (see [config.md](config.md#database)):

```sh
npx kingsauth generate --orm prisma --out prisma/kingsauth.prisma
```

## 4. Check it

```sh
npx kingsauth doctor
```

`doctor` checks the secret, the database connection, the migrations, `trustedOrigins`, and that neither your secret, your wallet key nor any OAuth client secret appears in a client bundle. It exits with 1 when a check fails, so you can run it in CI. Add `--json` for machine-readable output.

## 5. Test it: sign up and sign in

Start your app (`npm start` for the Node server `init` writes; stop it with Ctrl+C). From your own screens, or with `curl`:

```sh
curl -i -c cookies.txt http://localhost:3000/api/auth/sign-up/email \
  -H 'origin: http://localhost:3000' -H 'content-type: application/json' \
  -d '{"email":"ada@example.com","password":"a long passphrase","name":"Ada"}'
```

The response sets a `kingsauth.session` cookie and returns the user. The `-c cookies.txt` part tells `curl` to save that cookie in a file, because `curl` otherwise forgets it. Use `-b cookies.txt` on later calls to send it back. Over plain `http` on your own computer the cookie is named `kingsauth.session`. Sign in later with `POST /api/auth/sign-in/email`, read the session with `GET /api/auth/session`, and sign out with `POST /api/auth/sign-out`. Every route is in [routes.md](routes.md).

Every `POST` needs an `Origin` header listed in `trustedOrigins`. Browsers send it on their own; for `curl` and scripts, add it yourself.

## 6. Read the session on the server

```js
import { auth } from "./lib/auth.js";

const { user } = await auth.getSession(request.headers);
if (!user) return new Response("Please sign in", { status: 401 });
```

## Going live

- Set `KINGSAUTH_URL` to your public `https://` address, and list it in `trustedOrigins`. In production, use an `https` address. KingsAuth then uses a stricter cookie that only travels over a secure connection (it is named `__Host-kingsauth.session`).
- Use a fresh secret for production: `npx kingsauth secret`.
- If your app sits behind a proxy or hosting platform, set `ipAddress.headers` so rate limits see each visitor's real address (see [config.md](config.md#ip-addresses)).
- Run `npx kingsauth doctor --strict` after your production build.

## For AI agents

Every question `init` asks can be answered with a flag, and with `--yes`, or when input is not a terminal, it never waits for an answer:

```sh
npx kingsauth init --yes --framework next --db-url "$DATABASE_URL" --base-url https://app.example.com
npx kingsauth migrate --db-url "$DATABASE_URL"
npx kingsauth doctor --json
```

Exit codes: 0 success, 1 a check or command failed, 2 wrong usage. Error responses from the routes always carry a stable `error.code`; [errors.md](errors.md) lists them all with the fix for each.

## Behind the scenes

`init` wrote an auth file that makes one `auth` object, and a route that hands every request under `/api/auth` to `auth.handler`. The handler takes a standard web request and returns a standard response, so it fits any framework. Your database holds the user, the session and the audit log.

## Next steps

- [Basic usage](basic-usage.md): read the session, protect a page and sign out.
- [Sign in with KingsChat](kingschat.md): add the sign-in your users already have.
- [Going live checklist](going-live.md): what to check before you launch.
