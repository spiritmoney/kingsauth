# Changelog

All notable changes are listed here, newest first. Versions follow semantic versioning once 1.0 is out; until then, a minor version can change things.

## Unreleased

### Fixed

- **The package tests no longer fail now and then.** The Node test runner talks to each test file over its standard output, and plain text printed there (such as the "kingsauth ready" line) sometimes broke the runner's reading, which failed the whole file with "Unable to deserialize cloned data". The tests now load `test/helpers/keep-stdout-clean.mjs`, which sends plain text to standard error. Tests also use free ports instead of fixed ones, the wallet test waits for a receipt before it reads a balance, and the start-up test no longer cuts its own database connections. CI runs the package suite three times in a row on pull requests that touch `packages/`. See `docs/release/flaky-tests.md`.
- **The live test network workflow no longer reports a green tick when it tested nothing.** Nightly runs start only when the repository variable `LIVE_TESTNETS_ENABLED` is `true`. A run (nightly or manual) in which no chain has its secrets fails with "Nothing was tested: add TESTNET_FUNDER_KEY and at least one <CHAIN>_RPC_URL secret." When some chains ran and others were skipped, the run passes and the summary lists the skipped chains first. The `testnet-runs` branch records only runs that tested at least one chain. The decisions are in `scripts/live-testnets/gate.sh` and `summary.sh`, tested in CI.

### Added

- **Email, codes, links, passkeys and two-step verification are as simple to turn on as wallets, with nothing dropped.** No new sign-in methods.
  - `npx kingsauth add email --provider resend|smtp|console [--with codes,links,verify]`, `npx kingsauth add passkeys --domain <host> [--app-name]` and `npx kingsauth add two-step`. They use the same code transform, diff, `Apply this change? (y/n)`, `--yes`, `--dry-run` and `--json` as `add wallets`, never touch an env file, and print only the values to add (`RESEND_API_KEY=` and `MAIL_FROM=`, or `SMTP_URL=` and `MAIL_FROM=`). Passkeys and two-step print none. When the file cannot be changed safely, they print the block to paste, imports first, and exit 1.
  - Grouped settings: `email: { provider, from, logoURL, appName, verifyOnSignUp, password, codes, links }`, `passkeys: { domain, appName }` and `twoStep: { appName }`. The older keys (`emailAndPassword`, `emailVerification`, `emailOTP`, `magicLink`, `passkey`, `twoFactor`, `email.mailer`) still work and log one deprecation line each. When both are set, the new key wins.
  - `resend({ apiKey })` and `smtp({ url })` in `kingsauth/plugins`; `smtp` takes one URL (`smtps://user:password@host:465`).
  - Start-up refusals: `email.provider` and `email.from` are required whenever something sends email (sign-up confirmation, codes, links, the admin API, organizations); the console mailer is refused in production; `passkeys.domain` is required and must cover the host of `baseURL` in production. In development a missing provider prints emails in the terminal and warns once. Messages are in `docs/start-up-checks.md`.
  - A typed client in `kingsauth/client`, `createClient()` with no arguments on the same origin: `signUp.email`, `signIn.email`, `signIn.code.send` and `.verify`, `signIn.link`, `passkey.add`, `signIn.passkey`, `passkey.list`, `passkey.remove`, `twoStep.enable`, `.confirm`, `.disable`, `.verify`, `password.forgot` and `.reset`, `email.verify`, `.change` and `.confirmChange`, `stepUp`, `session` and `signOut`. Every method answers `{ data, error }` with a stable `error.code` and never throws. Passkey calls wrap WebAuthn. `createClient({ onSecondStep })` lets one function handle the second step for every sign-in.
  - `auth.requireUser(request)` returns the user or throws `AuthRequired` (a redirect for page requests, a 401 for the rest). `auth.getSession` takes a `Request` or `Headers`. Helpers per framework: `kingsauth/next` (`nextAuth`, `authMiddleware`), `kingsauth/express`, `kingsauth/hono`, `kingsauth/nest`, `kingsauth/sveltekit`, `kingsauth/nuxt`, `kingsauth/astro`.
  - Change email: `POST /email/change` and `POST /email/change/confirm`. A code goes to the new address; the old address is told, and other sessions are signed out. New audit events `email.change_requested` and `email.changed`, new error code `same_email`.
  - Built-in emails for verify, reset, code, link, email changed, two-step on or off and a new passkey, as HTML and text, with the app name and an optional `email.logoURL`. Any of them can be replaced with `email.templates`.
  - A notice email is sent when a passkey is added.
  - Docs: the quickstart, basic usage, email and password, codes and links, passkeys, two-step verification, protect routes, the command line, config and start-up checks pages are rewritten around the commands and the client.

### Changed (read before upgrading)

- **Email and password sign-in is now on by default.** Set `email: { password: false }` to turn it off.
- **Codes last 5 minutes with 3 tries** (before: 10 minutes, 5 tries). Set `email.codes: { expiresInSeconds, attempts }` to change them.
- **Production refuses to start** when something sends email and `email.provider` or `email.from` is missing, when the provider is the console mailer, or when `passkeys.domain` does not cover `baseURL`'s host. In development a missing provider prints emails in the terminal.
- `init` no longer writes `emailAndPassword: { enabled: true }`.

### Also added in this release

- **Wallets are simpler to turn on, with nothing dropped.**
  - `npx kingsauth add wallets --chains base-sepolia` adds the `wallets` block to your auth file (see the next entry). `npx kingsauth init --wallet-chains a,b` writes the same block into a new auth file.
  - Start-up checks. A missing or short `wallets.walletKey`, a key equal to the secret, no chains, an unsupported chain key (the message lists them), a missing `rpcUrl`, and an `rpcUrl` that does not answer or serves another chain id each stop start-up with the setting and the fix. The doctor's checks that need no files run at start-up too: errors stop it, warnings print once. `auth.ready()` resolves when they have passed. `npx kingsauth doctor` stays for CI.
  - In development the tables are made at start-up (pg adapter), using the same lock as `kingsauth migrate`. In production KingsAuth never migrates: a database that is behind stops start-up and the message says to run `npx kingsauth migrate` in the deploy step.
  - The handler serves `wallet.wasm` at `/api/auth/wallet.wasm` (long cache, a version in the address). The client loads it from there by default, so `createClient()` needs no arguments on the same origin, and there is no copy step.
  - `client.wallet.ensure(chain)` returns the person's wallet, made on the first call, with `send`, `sendToken`, `call`, `balance` and `recover` aimed at its chain. `chain` is needed unless exactly one chain is turned on (`chain_required`). Backup follows `createClient({ backup })`: a passkey (WebAuthn PRF) when the device has one, else a passphrase file through your `passphrase`, `saveFile` and `loadFile` callbacks, else `backup_unavailable`. A backup is never skipped. Recovery uses the same defaults.
  - New error codes in the client: `backup_unavailable`, `chain_required`.
  - Docs: the quickstart and the wallets guide are rewritten around the wallets block and `ensure()`, and explain what an RPC address is and where to get one, without recommending one. Optional settings are in an Options section.

- **`npx kingsauth add wallets --chains <keys>`**, the first of a small `add` command family. It finds your auth file and edits it with a code parser (`@babel/parser`), never with string edits, so formatting and comments stay. It adds the `wallets` block, or only the chains that are missing when one exists (existing entries are never changed or duplicated), shows the added lines, asks, and prints the values to add to your environment (a new `KINGSAUTH_WALLET_KEY`, unless the file already refers to one, and an empty `<CHAIN>_RPC_URL=` per new chain). When the file cannot be read as code or the settings are not an object written in place, it changes nothing, says why in one line and prints the block to paste (exit 1). Flags: `--yes`, `--dry-run` (the change only), `--json` (everything, including the new key), `--config`. Main networks and unknown chains are refused.
- **Start-up files.** `init` and `add wallets` make sure your framework loads the auth file when the server starts: `instrumentation.ts` for Next.js, `src/hooks.server.ts` for SvelteKit, `server/plugins/kingsauth.ts` for Nuxt, `src/middleware.ts` for Astro. An existing file gets one import added, by the same parser. Express, NestJS, Hono and plain Node load the auth file when the server starts and need none.
- **Start-up messages.** A failure prints `✗ kingsauth can't start`, then one reason and one fix for each problem; success prints `✓ kingsauth ready`. Docs: a new "Start-up checks" page lists every message and its fix; a test fails when a settings message is missing from it.
- **Sign in with KingsChat.** Give `kingschat: { clientId }` in your auth file, and optionally `apiKey` to also read each person's name, picture and verified email.
  - `GET /api/auth/sign-in/kingschat` starts it. KingsChat posts back to the fixed address `/api/auth/callback/kingschat`, which is what you register in the KingsChat developer portal.
  - `POST /api/auth/kingschat/code` lets a mobile app finish a sign-in with a code.
  - Tokens from KingsChat are encrypted in your database and never sent to the browser. `auth.kingschat.getAccessToken(userId)` gives your own server code a working token, refreshed when needed.
  - A KingsChat account is never joined to an existing person by email.
  - The portal's Test Redirect URL check gets a clear `kingschat_redirect_test` answer.
  - `npx kingsauth init` takes `--kingschat-client-id` and `--kingschat-api-key`; `npx kingsauth doctor` checks the client ID and that the redirect address is https or localhost.
  - Migration `0021_kingschat.sql`: a person can have no email, and accounts keep sealed KingsChat tokens. Run `npx kingsauth migrate`.
- **The enterprise engine is its own optional package** (`@kingsauth/enterprise`, a placeholder name). See `docs/packages.md`.
- Package names live in `packages/names.json`, with a check that every place agrees.
- Continuous checks (GitHub Actions): Go vet and race tests, package tests against Postgres, wallet service tests, docs drift, installed size and `npm pack`.
- Licence files: Apache-2.0 for the code, the engine licence for the engine files.
- **Developer dashboard** (`apps/dashboard`) for what KingsAuth hosts: projects, API keys, usage against the free 1,000 transactions, plan and entitlement status, a kill switch per project and a team per project. Signs people in with KingsAuth itself. Payments are marked "not live".
- **Docs website** (`apps/docs`), built from `docs/` as static files: search, copy buttons, a Markdown copy of every page, `llms.txt` and `llms-full.txt`, and a broken-link check in CI.
- `npm run dev` starts Postgres, the wallet service, the dashboard and the docs website on your machine.
- Wallet service routes for the dashboard: rename and delete a project, several keys per project, an owner kill switch, entitlement status, and a trusted-dashboard door (`DASHBOARD_TOKEN`).
- Error code `user_has_no_email`: an admin-assisted reset is refused for a person who has no email.
- `docs/release/mvp-report.md`: what is done and what waits on the project owner.

### Changed

- **No command reads or writes an env file.** `init` no longer writes `.env` or edits `.gitignore`: it prints the values to add (`KINGSAUTH_SECRET=<new>`, `DATABASE_URL=`) and, only when git does not ignore `.env`, `! Add .env to .gitignore`. `migrate`, `doctor` and `rotate-wallet-key` read `DATABASE_URL` and the other settings from the environment of the command (or `--db-url`); to use a `.env` file run them with `node --env-file=.env node_modules/kingsauth/lib/cli/main.js <command>`. `secret --write` is gone. `doctor` no longer scans `.env*` files for public-prefixed secrets; it checks the environment and the built client files. A test runs every command with a guard that fails on any file call naming `.env*`.
- `init` output is trimmed to the files made, the values to add, and nothing else; its prompts for the app URL and database URL are gone (use `--base-url` and `--db-url`, which are printed back).
- `wallets.chains.<chain>.rpcUrl` is optional in the types, so `process.env.X` type-checks and a missing value is reported at start-up with its variable name.
- While `next build` collects pages (`NEXT_PHASE=phase-production-build`), nothing is checked or started until the server runs.
- Failures from start-up and from the database are one reason and one fix each. The development migration no longer prints a line.

- **`wallets.walletKey` must be written in the auth file.** It no longer defaults to `process.env.KINGSAUTH_WALLET_KEY`. Add `walletKey: process.env.KINGSAUTH_WALLET_KEY` to the `wallets` block.
- **Wallet settings are checked when the app starts**, not on the first wallet request, and a wallet RPC address that does not serve the chain you named is refused then.
- The wallet demo and the live test network suite follow the same rules (the demo's build runs the migration as its deploy step).
- `wallets` and the provider addresses are no longer listed in `auth.options`; `npx kingsauth doctor` reads them in the same process. This also fixes the doctor's wallet checks, which could not see the wallet settings before.

- The core package no longer carries `engine-enterprise.wasm`. It stays under 15 MB installed; its size and the add-on's are reported by `node scripts/size-check.mjs`.
- Mail to a person with no email address is skipped instead of failing.
- People with no email address now work everywhere: the OpenID Connect provider leaves out the email claims, SCIM leaves out `emails`, passkey and two-step labels fall back to the name, and the retention warning is skipped.
- CI installs Foundry, so the smart account tests run instead of skipping. The test chain pins its hardfork on non-Base chain ids, because current Anvil picks one too old for the Safe contracts on Ethereum Sepolia's id.

### Removed

- The unused Rust key-splitting folder (`mpc/`), superseded by `engine/wallet/mpc`.
