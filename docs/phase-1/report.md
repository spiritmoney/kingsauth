# Phase 1 report: sign-in core

KingsAuth is a framework-agnostic authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone. Phase 1 builds the sign-in core and asks one question:

**Can a person and an AI agent each go from an empty app to working sign-in in under 5 minutes?**

## Gate status

| Part of the gate | Result |
| --- | --- |
| The setup steps themselves, scripted | **2.8 seconds** from an empty folder to a signed-in user (3.3 seconds with an empty npm cache). Far inside 5 minutes |
| A person, following `docs/setup.md` | **Not run yet.** Needs a person new to KingsAuth, timed |
| An AI agent, following `docs/llms.txt` | **Passed: 58 seconds**, with one wrong turn unrelated to KingsAuth. See [The agent trial](#the-agent-trial) |

The script shows the tools leave plenty of room: almost all of a person's 5 minutes is left for reading and typing. The agent half of the gate is closed. The gate closes fully when a person has done it within the limit.

## The agent trial

A fresh AI agent with no knowledge of the KingsAuth source was given only four things: the packed `kingsauth` tarball, its `llms.txt`, an empty folder and a Postgres address. Its task: "add sign-in to a new Node app". It was told it was done when a running server let a person sign up, sign in, see who is signed in and sign out, proven with real HTTP requests.

**Time: 58 seconds** from hand-over to a finished report, with the server stopped. The agent wrote no code by hand: `npm init -y`, install, `init --yes --framework node`, `migrate`, `doctor --json`, `npm start`, then sign-up, session, sign-out, sign-in, a wrong password (401 `invalid_credentials`) and a request without an `Origin` header (403 `origin_not_trusted`), each as documented.

**Wrong turns:** one. Stopping a backgrounded `npm start` left the `node server.js` process running, so the agent found it and stopped it by its process id. That comes from how npm runs scripts, not from KingsAuth, but the docs now say how to stop the server.

**Doc gaps it found, and what changed:**

| Gap | Fix |
| --- | --- |
| `llms.txt` links to setup.md and the other pages by relative path, but they were not next to it; the agent found them only after installing, in `node_modules/kingsauth/docs/` | `llms.txt` now says up front where the docs live after install |
| `llms.txt` started with `npx kingsauth init --yes`, which needs a `package.json` and an installed package; the empty-folder order was only in setup.md | `llms.txt` and setup.md now give the full order from an empty folder, including installing from a `.tgz` file |
| cli.md listed a `config` check that `doctor` printed only on failure | `doctor` now always reports the `config` check |
| `init` set `"type": "module"` in `package.json` without saying so | `init` now prints what it changed in `package.json`; setup.md and `llms.txt` say so too |
| "Every POST needs JSON" was unclear for sign-out, which takes no body | routes.md and `llms.txt` say routes with no fields take an empty body |
| The breach check's host was not named, so its warning looked like a fault in a locked-down network | config.md and `llms.txt` name `api.pwnedpasswords.com` and say the warning is expected offline |
| The session response shape and the unit of `expiresAt` were not spelled out in `llms.txt` | `llms.txt` shows the shape; routes.md and `llms.txt` say `expiresAt` is milliseconds since the Unix epoch |
| Nothing said how to stop the server | setup.md and `llms.txt` say so |

## The setup test

`packages/kingsauth/scripts/setup-test.ts` does exactly what `docs/setup.md` asks of a person:

1. `npm init -y` in an empty folder
2. `npm install kingsauth` (packed from this checkout, standing in for the registry)
3. `npx kingsauth init --yes --framework node --db-url <fresh database>`
4. `npx kingsauth migrate`
5. `npx kingsauth doctor`
6. `npm start`, until `/api/auth/ok` answers
7. Sign up, sign in, read the session, sign out, over real HTTP

Packing the package and creating the throwaway Postgres database are not timed, since people get the package from the registry and bring their own database.

```sh
cd packages/kingsauth
node scripts/setup-test.ts            # starts a throwaway Postgres with scripts/test-db.sh
node scripts/setup-test.ts --db-url postgres://... --json
```

Results on Node 22 with two CPU cores, three runs with a warm npm cache and one with an empty cache:

| Step | Warm cache (median of 3) | Empty cache |
| --- | ---: | ---: |
| `npm init -y` | 186 ms | 192 ms |
| `npm install kingsauth` | 362 ms | 456 ms |
| `npx kingsauth init --yes --framework node` (installs `pg`) | 501 ms | 886 ms |
| `npx kingsauth migrate` | 248 ms | 255 ms |
| `npx kingsauth doctor` | 256 ms | 266 ms |
| `npm start` until the server answers | 231 ms | 242 ms |
| Sign up | 369 ms | 378 ms |
| Sign in | 651 ms | 642 ms |
| Read the session, sign out | 18 ms | 17 ms |
| **Total** | **2.8 s** | **3.3 s** |

Sign-up and sign-in time is mostly password hashing (scrypt in this Node version, argon2id where Node has it). The breach check could not reach its service from the build environment, so sign-up took the fail-open path: the password was allowed and a warning logged, as designed. Where the service is reachable, expect a few hundred milliseconds more at sign-up.

The first run of this test found a real problem: `npm init -y` writes `"main": "index.js"` without creating the file, so `init` treated the app as an existing one and did not write a server or a `start` script. `init` now treats a folder with no code yet as blank, with a test for both cases.

## What was built

Every step was its own commit, with all tests passing before the next.

1. **Postgres store.** One `StoreAdapter` contract with adapters for node-postgres, Prisma, Drizzle and TypeORM (in `kingsauth/adapters`), all passing one shared test suite against real Postgres. Parameterized queries only. Tables for users, accounts, sessions, verification tokens, audit events and rate limits, created by plain, numbered SQL migrations with checksums and a lock so two servers cannot migrate at once.
2. **Command line.** `npx kingsauth init | migrate | generate | doctor | secret`. Every question also has a flag, and `--yes` never waits, so agents can run it. `init` detects Next.js, SvelteKit, Nuxt, Astro, Hono, Express and plain Node, writes the auth file and the `/api/auth/*` mount, and prints the two lines to add by hand for anything else. `generate` prints the tables for Prisma, Drizzle, TypeORM or SQL, checked to match the migrations exactly. `doctor` checks the database, migrations, secret, `trustedOrigins` and client bundles, with exit codes for CI.
3. **Email sign-in.** Email verification, 6-digit email codes (10 minutes, 5 tries), magic links (15 minutes, single use) and password reset. KingsAuth never sends mail itself: `consoleMailer`, `resendMailer` and `smtpMailer` (STARTTLS, no dependencies) are in `kingsauth/plugins`, and any object with `send(message)` works. Only keyed hashes of codes and tokens are stored.
4. **Protection.** Rate limits per IP address and per account, stored in the database, with IPv6 grouped by /64. Breach check through the k-anonymity range API, with padding; if the service is down the password is allowed and a warning logged. Passwords of at least 8 characters.
5. **OAuth core.** Any OAuth 2.0 provider as configuration: authorization code with PKCE (S256) and a state value bound to the browser by an `HttpOnly` cookie. Accounts are never joined by email alone, and provider tokens are not stored. Tested against a fake provider in Go and a real local provider server in Node. KingsChat will be added as configuration once its endpoints are available; none were guessed.
6. **Docs for people and agents.** `docs/` covers setup, every configuration option, every route with request and response, every error code with its fix, and the command line, plus `llms.txt`. The docs ship inside the package. A test fails if a route or error code is missing from them.
7. **Setup test.** This report.

## Engine changes

- The host interface is now **v0.4.0**: the store gained `Consume` (find and delete in one step, so a link works once even under concurrent requests), `Increment` (for rate limits) and `DeleteExpired`, and mail messages carry a `kind` and `data` so mailers and templates know what they are sending. All I/O still goes through the host; the engine does none of its own.
- The engine is `0.1.0-phase1`.

## Measurements

The Phase 0 targets still hold with the larger engine:

| Measure | Target | Phase 0 | Phase 1 |
| --- | --- | ---: | ---: |
| Installed size | under 15 MB | 4.1 MB | 5.1 MB |
| Engine file, gzipped | | 1.1 MB | 1.4 MB |
| Cold start (median) | under 300 ms | 66 ms | 74 ms |
| Added time per request, session lookup (median) | under 5 ms | 0.22 ms | 0.25 ms |

## Tests

- Engine: 39 Go tests, run with the race detector, including the request handler fuzz test.
- Package: 91 Node tests, including every adapter and the email, OAuth and rate limit flows against real Postgres.
- `cd engine && go vet ./... && go test -race ./...`
- `cd packages/kingsauth && export KINGSAUTH_TEST_DATABASE_URL=$(./scripts/test-db.sh) && node --test test/*.test.ts`

## Still open

- **The person trial** for the gate, timed, as above.
- **Phase 0 gate 2**: broadcasting a split-key transaction on a testnet. Unchanged in this phase.
- **KingsChat sign-in**: needs its OAuth endpoints and test credentials.
- **Connecting an OAuth provider to an existing account**: `account_exists` tells the person to sign in the way they did before; a signed-in route to connect another provider comes next.
- **`doctor` and OAuth secrets**: the client bundle check covers the KingsAuth secret, not yet OAuth client secrets.
- **Breach check reachability** was not tested against the live service from the build environment; the fail-open path and the request format are tested.
