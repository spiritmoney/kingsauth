# Changelog

All notable changes are listed here, newest first. Versions follow semantic versioning once 1.0 is out; until then, a minor version can change things.

## Unreleased

### Added

- **Wallets are simpler to turn on, with nothing dropped.**
  - `npx kingsauth init` writes `KINGSAUTH_SECRET` and `KINGSAUTH_WALLET_KEY` (different random values, never over existing ones) and adds `.env` to `.gitignore`. `--wallet-chains base-sepolia,ethereum-sepolia` also adds an empty `<CHAIN>_RPC_URL` line per chain and a commented `wallets` block to the auth file.
  - Start-up checks. A missing or short `wallets.walletKey`, a key equal to the secret, no chains, an unsupported chain key (the message lists them), a missing `rpcUrl`, and an `rpcUrl` that does not answer or serves another chain id each stop start-up with the setting and the fix. The doctor's checks that need no files run at start-up too: errors stop it, warnings print once. `auth.ready()` resolves when they have passed. `npx kingsauth doctor` stays for CI.
  - In development the tables are made at start-up (pg adapter), using the same lock as `kingsauth migrate`. In production KingsAuth never migrates: a database that is behind stops start-up and the message says to run `npx kingsauth migrate` in the deploy step.
  - The handler serves `wallet.wasm` at `/api/auth/wallet.wasm` (long cache, a version in the address). The client loads it from there by default, so `createClient()` needs no arguments on the same origin, and there is no copy step.
  - `client.wallet.ensure(chain)` returns the person's wallet, made on the first call, with `send`, `sendToken`, `call`, `balance` and `recover` aimed at its chain. `chain` is needed unless exactly one chain is turned on (`chain_required`). Backup follows `createClient({ backup })`: a passkey (WebAuthn PRF) when the device has one, else a passphrase file through your `passphrase`, `saveFile` and `loadFile` callbacks, else `backup_unavailable`. A backup is never skipped. Recovery uses the same defaults.
  - New error codes in the client: `backup_unavailable`, `chain_required`.
  - Docs: the quickstart and the wallets guide are rewritten around the wallets block and `ensure()`, and explain what an RPC address is and where to get one, without recommending one. Optional settings are in an Options section.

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
