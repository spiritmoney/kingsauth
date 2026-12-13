# Changelog

All notable changes are listed here, newest first. Versions follow semantic versioning once 1.0 is out; until then, a minor version can change things.

## 0.1.0

### Added

- **Sign in with KingsChat.** Give `kingschat: { clientId }` in `auth.ts`, and optionally `apiKey` to also read each user's name, email and picture.
  - `GET /api/auth/sign-in/kingschat` starts it. KingsChat posts back to the fixed address `/api/auth/callback/kingschat`, which is what you register in the KingsChat developer portal.
  - `POST /api/auth/kingschat/code` lets a mobile app finish a sign-in with a code from the native KingsChat SDK.
  - Tokens from KingsChat are encrypted in your database and never sent to the browser. `auth.kingschat.getAccessToken(userId)` gives your own server code a working token, refreshed when needed.
  - A KingsChat account is never linked to an existing user by email alone.
  - The portal's Test Redirect URL check gets a clear `kingschat_redirect_test` answer.
- **Command line.** `npx kingsauth init`, `doctor` and `secret`. `init` takes `--kingschat-client-id` and `--kingschat-api-key`; `doctor` checks the client ID and that the callback address is https or localhost.
- **Optional enterprise add-on** as its own package. The core package loads it only when `enterprise: { enabled: true }` is set, and says which package to install if it is missing.
- Host interface 0.3.0: signature checks (`Signatures`) and outbound HTTP are now provided to the engine.
- Documentation in `docs/`, an `llms.txt` for AI agents, and tests that fail when the docs and the code disagree.
- Continuous checks: Go vet and race tests, package tests against a Postgres service, the docs drift test, and an installed-size check.

### Changed

- The package is now split in two: `kingsauth` (core) and the optional enterprise add-on. Install size of the core package stays well under 15 MB.
- The package now ships compiled JavaScript with type declarations, so it works from `node_modules`.
- Responses can carry more than one cookie.
- The engine and the SDK are licensed separately; each package carries both licence texts.

### Removed

- The unused Rust key-splitting folder (`mpc/`). Key splitting will be started afresh once the library is chosen (see CLAUDE.md).

## 0.0.1-phase0

First foundations: the engine in WebAssembly, email and password sign-in, sessions, EVM transaction code, and the threat model.
