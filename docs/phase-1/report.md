# Phase 1 report: sign-in core

KingsAuth is a framework-agnostic authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone. Phase 1 builds the sign-in core and asks one question:

**Can a person and an AI agent each go from an empty app to working sign-in in under 5 minutes?**

## Gate status

| Part of the gate | Result |
| --- | --- |
| The setup steps themselves, scripted | **2.8 seconds** from an empty folder to a signed-in user (3.3 seconds with an empty npm cache). Far inside 5 minutes |
| A person, following `docs/setup.md` | **Not run yet.** Needs a person new to KingsAuth, timed |
| An AI agent, following `docs/llms.txt` | **Not run yet.** Needs a fresh agent session with only the docs, timed |

The script shows the tools leave plenty of room: almost all of a person's 5 minutes is left for reading and typing. The gate closes when a person and a fresh agent have each done it within the limit.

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

- **The gate's two human-and-agent trials**, timed, as above.
- **Phase 0 gate 2**: broadcasting a split-key transaction on a testnet. Unchanged in this phase.
- **KingsChat sign-in**: needs its OAuth endpoints and test credentials.
- **Connecting an OAuth provider to an existing account**: `account_exists` tells the person to sign in the way they did before; a signed-in route to connect another provider comes next.
- **`doctor` and OAuth secrets**: the client bundle check covers the KingsAuth secret, not yet OAuth client secrets.
- **Breach check reachability** was not tested against the live service from the build environment; the fail-open path and the request format are tested.
