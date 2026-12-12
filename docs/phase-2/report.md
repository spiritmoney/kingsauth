# Phase 2 report: account protection and testnet wallets

KingsAuth is a framework-agnostic authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone. Phase 2 has two parts: protecting accounts once people can sign in, and wallets on testnets with the key split three ways.

## Where things stand

| Item | Status |
| --- | --- |
| Phase 1 gate, agent half | **Passed in 58 seconds.** Recorded with its wrong turn and doc fixes in [../phase-1/report.md](../phase-1/report.md#the-agent-trial) |
| Phase 1 gate, person half | Not run yet; it belongs to the project owner |
| Phase 0 gate 2, funded testnet broadcast | Not run yet; it belongs to the project owner |
| Passkeys | Built and tested |
| Two-step verification | Built and tested |
| Sessions and devices | Built and tested |
| Connecting another OAuth provider | Built and tested |
| Admin API | Built and tested |
| Retention defaults | Built and tested |
| `doctor` checks for OAuth client secrets | Built and tested |
| Separate `wallet.wasm`, main engine under 6 MB | Done: 5.85 MB and 7.45 MB |
| `wallet.create`, `wallet.send`, recovery | Built and tested in Node and in Chromium, on a fake chain |
| Audit scope | [audit-scope.md](audit-scope.md) |

## Part 1: account protection

1. **Passkeys.** WebAuthn registration and sign-in, checked entirely in the engine: single-use challenge, origin, rpId hash, user presence and verification, signature counter, and ES256 or RS256 signatures. No UI. ES256 and RS256 are verified with small hand-written code over `crypto/elliptic` and `math/big` instead of `crypto/ecdsa` and `crypto/rsa`, which saved 1.2 MB of WebAssembly. Both are cross-checked against the standard library in tests.
2. **Two-step verification.** Authenticator app codes (RFC 6238, 30 seconds, one step either side, each step accepted once even under concurrent requests), 10 backup codes stored as keyed hashes and usable once, and a passkey as the second step. Secrets are sealed with a key derived from the app secret. A step-up time on the session guards sensitive actions (`stepUpSeconds`, 10 minutes by default).
3. **Sessions.** People list their own sessions with a device name (browser and system), end one, or end all others (step-up needed).
4. **Connecting accounts.** A signed-in person connects another OAuth provider only with a fresh step-up, the same session at the callback, and an explicit confirmation. Never by email. The last way to sign in cannot be disconnected.
5. **Admin API.** Admin is a role the developer gives on the server (`auth.setRole`). Admins list, ban and unban users, end sessions, read the audit log, and start an admin-assisted reset: it waits 24 hours, emails the person straight away, and the person can cancel it. Every admin change needs step-up and is audit-logged with the admin's id.
6. **Defaults for keeping user data.** Sessions end after 7 days idle and 30 days at most; audit events go after 1 year; accounts unused for 2 years are deleted, with an email 30 days before. All can be changed. Maintenance runs hourly, or from a scheduled job with `auth.maintain()`.
7. **`doctor`** now flags OAuth client secrets, and the wallet key, in client bundles and in env names meant for the browser. The docs say that changing the app secret breaks OAuth sign-ins that are in progress.

## Part 2: testnet wallets

- **Separate `wallet.wasm`**, loaded only when `wallets` is set. The key-splitting library is copied into `engine/third_party/tss-lib`, trimmed to what DKLs23 needs, with logging and protobuf removed (see its `KINGSAUTH.md`). The protocol code is unchanged.
- **`wallet.create({ chain })`** through `kingsauth/client`: one wallet per person, per chain, per app, enforced in the database. Testnet chains only; a mainnet in the configuration stops KingsAuth with a message.
- **Shares.**
  - Device: runs in `kingsauth/client` (browser and Node) and talks to the server through `POST /wallet/run`. In browsers it is kept in IndexedDB under a non-extractable key.
  - App: sealed at rest with AES-256-GCM under `KINGSAUTH_WALLET_KEY`. KingsAuth refuses to start without that key, or with one equal to the app secret.
  - Backup: sealed on the device with a passkey's PRF output, or into a passphrase file. The server cannot open either.
- **`wallet.send()`.** The server builds an EIP-1559 transfer from the developer's RPC (through host HTTP), the client checks it before signing, two shares sign, the server checks that `tx.Sender()` is the wallet, then broadcasts. A fresh step-up is needed above `perTransactionLimit` (default 0.1) and for a new recipient. A daily limit (default 1, in native units) counts every send that did not fail.
- **Lost device.** App and backup reshare into three fresh shares; the address does not change and the old device share stops working. Tested by signing with the new device share and being refused with the old one.
- **Rate limits.** Starting a wallet step is limited to 20 a minute per IP address and 30 an hour per account.

## Measurements

On the same 4-core machine as earlier phases, Node 22.

| What | End of Phase 1 | End of Phase 2 |
| --- | --- | --- |
| `engine.wasm` | 4,994,714 bytes | **5,850,379 bytes** (1.59 MB gzip) |
| Engine cold start, median | 74 ms | 79 ms |
| Per request (session read), median | 0.25 ms | 0.26 ms |
| Installed package | 5.1 MB | 13.5 MB (includes `wallet.wasm`) |
| `wallet.wasm` | not built | **7,453,026 bytes** (2.35 MB gzip) |
| `wallet.wasm` cold start | | 52 ms |
| Key splitting alone, upstream library | 12,204,109 bytes | 6,318,958 bytes trimmed |

Before trimming, Part 1 had taken `engine.wasm` to 6,976,374 bytes. What brought it back under 6 MB: our own P-256 and RS256 checks instead of `crypto/ecdsa` and `crypto/rsa` (about 1.2 MB), a small email parser instead of `net/mail` (580 KB), no `regexp` (400 KB), and `net/netip` instead of `net`.

Wallet timings, on a fake chain:

| What | Time |
| --- | --- |
| Create in Chromium, including loading `wallet.wasm` | 2.3 s |
| Send in Chromium | 0.23 s plus the RPC |
| Create in Node, server and client in one process, Postgres | 3.0 s |

## Two bugs worth knowing about

- **A Go timer kept Node running.** Each protocol run had a 3-minute timeout context. Under WebAssembly, Go keeps a pending timer alive even after the run is closed, so Node waited 3 minutes before it could exit. Runs now check their deadline whenever they are used, with no long timer.
- **The client could starve its own network replies.** When the device finished before the server, the client's sending loop kept asking an already-finished run for messages. Each answer came back as a promise microtask, so the event loop never got back to I/O and the server's reply never arrived. It passed with the in-memory store and hung with Postgres, which is how it was found. The loop now stops once its side is done. A Chromium run confirms the fix in a browser.

## Tests

- Go: `go vet ./...` and `go test -race ./...` pass, including the distributed key generation, signing and reshare tests, refused impersonation, the wallet service end to end on a fake chain, limits, sealed shares and configuration checks.
- TypeScript: 113 tests pass with Postgres, including wallets end to end on the memory store and on Postgres (create, send, a tampered transaction refused, recovery from a file and from a passkey backup, the old device refused), limits and step-up, and the start-up checks.
- Chromium: `kingsauth/client` built from `lib/`, against a Node server: create, send, and the device share still in IndexedDB after a reload.

## Still open

1. The person half of the Phase 1 gate.
2. Phase 0 gate 2: the funded testnet broadcast.
3. The external audit of key splitting ([audit-scope.md](audit-scope.md)). Mainnets wait for it.
4. KingsChat sign-in, once its endpoints and test credentials are available.
5. Wallet steps live in one server process's memory: sticky sessions are needed with several processes, and serverless functions cannot run them yet.
6. Rotating `KINGSAUTH_WALLET_KEY`.
7. Where the backup party runs during creation and recovery (today the device holds both pieces for a moment).
8. Contract calls (today only plain transfers), and wallets that facilitate Espees transactions once the Espees network's testnet is available.
