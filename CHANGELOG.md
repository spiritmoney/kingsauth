# Changelog

All notable changes are listed here, newest first. Versions follow semantic versioning once 1.0 is out; until then, a minor version can change things.

## Unreleased

### Added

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

### Changed

- The core package no longer carries `engine-enterprise.wasm`. It stays under 15 MB installed; its size and the add-on's are reported by `node scripts/size-check.mjs`.
- Mail to a person with no email address is skipped instead of failing.

### Removed

- The unused Rust key-splitting folder (`mpc/`), superseded by `engine/wallet/mpc`.
