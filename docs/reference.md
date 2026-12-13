# Reference

KingsAuth is a framework-agnostic authentication and authorization framework, built first for Loveworld Kingdom developers and open to everyone. It runs on the server of your app, in any framework that speaks web `Request` and `Response`. It has no screens: you build your own and call the routes below.

This page lists every route, every error code and every command-line option. A test fails when it drifts from the code.

## Routes

All routes sit under the base path, `/api/auth` unless you change `basePath`. Replies are JSON unless noted. Anything that changes data must come from a trusted origin (see `trustedOrigins`), except where noted.

| Method | Path | What it does | Turned on by |
| --- | --- | --- | --- |
| GET | `/ok` | Health check. Returns the engine version and edition | Always |
| GET | `/session` | The signed-in user and session, or `null` for both | Always |
| POST | `/sign-up/email` | Makes an account from `email`, `password` and `name`, and signs the user in | `emailAndPassword` |
| POST | `/sign-in/email` | Signs in with `email` and `password` | `emailAndPassword` |
| POST | `/sign-out` | Ends the session and clears the cookie | Always |
| GET | `/sign-in/kingschat` | Starts KingsChat sign-in. Redirects to KingsChat. Optional `callbackURL` (a path on your app) and `forceLogin=true` | `kingschat` |
| POST | `/callback/kingschat` | Where KingsChat sends the browser back. A form post of `code` and `origin`. Redirects on success. Not for you to call | `kingschat` |
| POST | `/kingschat/code` | Finishes a sign-in for a mobile app. Body `{ "code": "..." }`. Returns the user and sets the session cookie | `kingschat` |

Details for the KingsChat routes are in [kingschat.md](kingschat.md).

## Errors

Every failure is JSON: `{ "error": { "code": "...", "message": "..." } }`. The code is stable and safe to branch on. The message is plain language and safe to show.

| Code | Status | When |
| --- | --- | --- |
| `bad_request` | 400 | The body could not be read |
| `invalid_email` | 400 | The email address is not valid |
| `weak_password` | 400 | The password is shorter than 8 characters |
| `invalid_credentials` | 401 | Wrong email or password. The same reply is used for an unknown email |
| `origin_not_trusted` | 403 | A request that changes data came from an origin not in `trustedOrigins` |
| `not_found` | 404 | No route matches, or the route is not turned on |
| `internal_error` | 500 | Something unexpected went wrong. Nothing was changed |
| `storage_error` | 500 | The database could not be reached. Run `npx kingsauth doctor` |
| `kingschat_redirect_test` | 400 | The KingsChat portal's "Test Redirect URL" button reached the callback. The address is right; nobody was signed in |
| `kingschat_bad_callback` | 400 | KingsChat's reply was missing its `code` or `origin`, or could not be read |
| `kingschat_state_mismatch` | 400 | The sign-in did not start in this browser, or was already used |
| `kingschat_state_expired` | 400 | More than 10 minutes passed between starting and finishing |
| `kingschat_code_rejected` | 401 | KingsChat did not accept the code. It may be expired or used. The message comes from KingsChat |
| `kingschat_token_invalid` | 401 | The token from KingsChat failed its signature, issuer, app or expiry check |
| `kingschat_reauth_required` | 401 | The saved KingsChat session has ended. The user must sign in with KingsChat again |
| `kingschat_invalid_client` | 500 | KingsChat does not recognise `clientId`. This is a setup problem, not the user's |
| `kingschat_bad_response` | 502 | KingsChat answered with something KingsAuth could not read |
| `kingschat_unavailable` | 502 | KingsChat could not be reached, or answered with a server error. Try again |

## Settings

Passed to `kingsAuth()` in `auth.ts`.

| Setting | Required | Meaning |
| --- | --- | --- |
| `baseURL` | Yes | The public address of your app |
| `secret` | Yes | At least 32 random characters. Run `npx kingsauth secret` |
| `trustedOrigins` | Yes | Addresses allowed to call KingsAuth from a browser |
| `database` | Yes | A storage adapter. KingsAuth will not start without one, and the in-memory adapter refuses to run in production |
| `emailAndPassword` | No | `{ enabled: true }` turns on email routes |
| `kingschat` | No | `{ clientId, apiKey? }`. See [kingschat.md](kingschat.md) |
| `enterprise` | No | `{ enabled: true }` loads the enterprise add-on. See [packages.md](packages.md) |
| `session` | No | `{ idleSeconds, absoluteSeconds }`. Defaults: 7 days idle, 30 days in total |
| `basePath` | No | Defaults to `/api/auth` |
| `logger` | No | Receives warnings and errors. Tokens and secrets are never passed to it |

## Command line

Run with `npx kingsauth <command>`.

| Option | Commands | Meaning |
| --- | --- | --- |
| `--base-url URL` | init | The public address of your app. Defaults to `http://localhost:3000` |
| `--kingschat-client-id ID` | init | Adds KingsChat sign-in to `auth.ts` and saves the client ID in `.env` |
| `--kingschat-api-key KEY` | init | Saves the KingsChat API key in `.env` so profiles are read. Needs `--kingschat-client-id` |
| `--dir DIR` | init, doctor | The project folder. Defaults to the current folder |
| `--force` | init | Replace `auth.ts` if it exists. `.env` is never overwritten; missing settings are added |
| `--kingschat` | doctor | Run the KingsChat checks even if no KingsChat setting is found |

`secret` prints a new random secret and takes no options.

`init` writes `auth.ts` and adds settings to `.env`. If you pass `--kingschat-client-id`, it also prints the exact redirect address to register in the KingsChat developer portal.

`doctor` reads `.env` and the environment and checks:

- the secret is set and long enough
- the base URL is a real address, and https outside local development
- a database is set (a failure when `NODE_ENV` is `production`)
- KingsChat, when any KingsChat setting is present or `--kingschat` is passed: the client ID is set, the callback address is https or localhost, and no KingsChat key has a public prefix such as `NEXT_PUBLIC_` that would send it to the browser

It exits with a non-zero code when a check fails, so you can use it in a build.

## For server code

| Call | Returns |
| --- | --- |
| `auth.handler(request)` | A web `Response`. Mount it at `/api/auth/*` |
| `auth.getSession(headers)` | `{ user, session }`, both `null` when signed out |
| `auth.kingschat.getAccessToken(userId)` | A working KingsChat access token for that user, refreshed first if it is about to expire. Keep it on the server |
