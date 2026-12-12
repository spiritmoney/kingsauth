# Audit scope: key splitting for wallets

KingsAuth is a framework-agnostic authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone. Its wallets split each key three ways so that no single party can move funds. Wallets run on testnets only until this audit is done. This page tells the external auditors what to review, where it lives, what we claim, and what we already know is weak.

## In one paragraph

Each wallet is an ECDSA (secp256k1) key made by distributed key generation between three parties: **device** (the person's browser or app), **app** (the developer's server, through KingsAuth) and **backup** (sealed by the person with a passkey's PRF output or a passphrase). Any two parties sign together with DKLs23; the whole key is never formed. Sending uses device and app. A lost device is replaced by a reshare between app and backup, which deals three fresh shares for the same public key. The protocol library is `github.com/KarpelesLab/tss-lib/v2` v2.5.0 (MIT, pure Go), trimmed and compiled to WebAssembly. The server half runs inside `wallet.wasm` on the developer's Node server; the client half runs inside the same `wallet.wasm` in the browser or in Node, through the `kingsauth/client` package. Protocol messages travel over HTTPS between the two, inside the person's signed-in session.

## What to review

In order of priority.

### 1. The protocol library (largest risk)

| Path | What | Lines |
| --- | --- | --- |
| `engine/third_party/tss-lib/dklstss/` | DKLs23: key generation (`keygen_party.go`, `keygen.go`), signing (`signing*.go`, `presign*.go`), resharing (`resharing_party.go`, `resharing.go`), key format (`key.go`), echo broadcast (`echo.go`) | about 12,100 for the whole copy |
| `engine/third_party/tss-lib/crypto/ot/` | Base OT, OT extension and OLE used by DKLs23 | |
| `engine/third_party/tss-lib/crypto/` | Commitments, Schnorr proofs, VSS, constant-time helpers (`ctmul`) | |
| `engine/third_party/tss-lib/tss/` | Party IDs, parameters, JSON messages | |
| `engine/third_party/tss-lib/KINGSAUTH.md` | Every change we made to upstream | |

Our changes to upstream are limited to logging (now discarded), removing protobuf types DKLs23 does not use, and rewriting `tss/message.go` without protobuf while keeping the same JSON field names. To compare: `diff -r` against the module cache copy of v2.5.0 (`go mod download -json github.com/KarpelesLab/tss-lib/v2@v2.5.0`). The protocol code itself is unchanged, and upstream is itself not yet audited, so this part needs a full review, not a diff review.

Questions we most want answered:

- Is DKLs23 implemented with security against a **malicious** counterparty, including the OT extension consistency checks and the checks that stop selective-failure attacks across many signatures? The server is the counterparty in every signature the device makes, and the device in every signature the server makes.
- Does a party that aborts or sends bad messages learn anything it should not?
- Does resharing leave old shares unable to combine with new ones (as our tests show for the honest case), and can a malicious party in a reshare bias or learn the new shares?
- Is `Key.Save` / `Load` safe for untrusted input (we call `ValidateBasic` and check 2-of-3 after loading)?
- Are secret values handled in constant time where it matters, under Go compiled to WebAssembly?

### 2. Our distributed run

| Path | What |
| --- | --- |
| `engine/wallet/mpc/party.go` | `Plan` (what both sides agree to run), `Run` (one side's parties, the outbox, `Deliver`, `Wait`, deadlines), `StartKeygen`, `StartSign`, `StartReshare` |
| `engine/wallet/mpc/relay.go` | Per-party links: ordered delivery, handlers by message type, outbound messages only from the link's own party |
| `engine/wallet/mpc/mpc.go` | `Share` (party, key, address), binary encoding, the in-process `GenerateKey`, `Sign` and `SignTx` used by the testnet tool |

Things to check:

- `Deliver` refuses a message whose sender is not in the run, or claims to be a party held on this side. Messages addressed to a party not held here are refused. Is that enough to stop one side speaking for another, given that sender identity is a party ID inside the JSON?
- The **server makes the `Plan`**, including the random base that seeds party IDs, and the client accepts it after checking `op`. Can a malicious server choose a base, signer set or digest that hurts the client beyond refusing service? (The client checks the digest of a send itself; see section 4.)
- Signing returns a signature only after checking that it recovers to the wallet's address and that both local signers agree.
- A run fails after `RunTimeout` (3 minutes), checked whenever it is used rather than by a timer.

### 3. The server side

| Path | What |
| --- | --- |
| `engine/wallet/service/seal.go` | App share at rest: AES-256-GCM, key = HMAC-SHA256(`KINGSAUTH_WALLET_KEY`, label), 96-bit random nonce from the host (Node `crypto.randomBytes`), additional data binding wallet id, user id, chain and address |
| `engine/wallet/service/service.go` | Routes; runs bound to the user **and** session that started them; one run per user and chain at a time; per-transaction limit, new-recipient check and daily limit; `tx.Sender()` check before broadcast; reshare on recovery |
| `engine/wallet/service/tx.go` | Amount parsing, building EIP-1559 transfers from RPC answers (nonce, base fee, tip, gas estimate, balance) |
| `engine/wallet/evm/` | Keccak-256, RLP, EIP-1559 signing hash and encoding, EIP-55, signature recovery, low-S |
| `engine/engine/authorize.go` | How a wallet request gets its user: trusted origin for every `POST`, a live session, not banned, step-up freshness, and the `wallet` rate limit |
| `engine/cmd/wallet-wasm/main.go`, `engine/internal/jsbridge/` | The WebAssembly boundary. Shares cross it as base64 text |
| `packages/kingsauth/src/index.ts` | Routing `/wallet*` through authorize to `wallet.wasm`; refusing to start without `KINGSAUTH_WALLET_KEY` or with one equal to the app secret |
| `packages/kingsauth/migrations/0006_wallet.sql` | Tables: one wallet per user and chain, unique address per chain |

### 4. The client side

| Path | What |
| --- | --- |
| `packages/kingsauth/src/client/index.ts` | Running the device and backup parties; the message loop; **checking the server's transaction** (chain id, recipient, amount, empty data, and that the plan's digest equals the signing hash rebuilt from the transaction) before signing |
| `packages/kingsauth/src/client/backup.ts` | Backup sealing: passphrase file (PBKDF2-SHA256, 600,000 rounds, AES-256-GCM, minimum 12 characters) or passkey PRF (HKDF-SHA256, AES-256-GCM); additional data binds chain and address |
| `packages/kingsauth/src/client/storage.ts` | Device share in IndexedDB, sealed with a non-extractable AES-GCM key |
| `packages/kingsauth/src/go.ts`, `src/engine.ts` | Loading `wallet.wasm` and checking its SHA-256 against the value shipped with the release |

## What we claim

Please try to break each of these.

1. **No single party can sign.** Not the developer's server with its database and `KINGSAUTH_WALLET_KEY`, not the device, not whoever holds the backup.
2. **The whole key is never formed**, during key generation, signing or reshare.
3. **The server cannot open the backup.** It stores only a passkey-sealed blob, or nothing for a file backup; it never sees the passphrase or PRF output.
4. **After recovery, the old device share is useless**, alone or with any new share, and the address is unchanged.
5. **One side cannot speak for a party of the other side** or inject messages from outside the run.
6. **A run belongs to one session**: another user, or another session of the same user, cannot drive or finish it.
7. **Nothing is broadcast unless it recovers to the wallet's own address.**
8. **The device signs only what the person asked for**: a plain transfer of that amount, to that address, on that chain.
9. **App shares at rest** are sealed so that a database copy without `KINGSAUTH_WALLET_KEY` reveals nothing, and a sealed share copied to another wallet or user does not open.
10. **Limits hold**: sends above `perTransactionLimit` or to a new recipient need a step-up within `stepUpSeconds`; no wallet sends more than `dailyLimit` in 24 hours (but see the multi-process limitation below).

## What we already know

- **The device briefly holds two shares.** During key generation and recovery the device runs both the device and backup parties, then seals the backup. For that moment, malware in the page or app could take both and sign without the server. Running the backup party elsewhere (another device of the person's, or a separate service) would close this; we chose simplicity for testnets and want the auditors' view.
- **Transport authentication is the session.** Protocol messages are not signed end to end; they travel over HTTPS in the person's session (cookie, trusted origin). A stolen session cookie lets an attacker drive the server's half of a signing run, but the attacker still needs the device share.
- **XSS on the developer's site** can call the client in the page, which uses the device share without reading it. The server's limits and step-up checks still apply. Same-origin script is in the trust boundary of any browser wallet; developers should use a strict CSP.
- **Randomness**: Go's `crypto/rand` under WebAssembly calls `crypto.getRandomValues` (browser) or Node's Web Crypto. The host's `randomBytes` seeds ids and nonces on the server.
- **Runs in the store** (Phase 3, `engine/wallet/service/runs.go`). Runs are rebuilt in any process from a sealed seed and the client's messages so far (deterministic replay, `mpc.WithSeed`); each answer is released only after a versioned update in the store. One run per user and chain is now a unique key in the database, so it holds across processes: of two sends started at once on one wallet, the second is refused with `wallet_busy` and its `wallet_tx` row is marked failed, so it never counts toward the daily limit. See `docs/phase-3/audit-scope.md`.
- **Wallet key rotation** was built in Phase 3 (`KINGSAUTH_WALLET_KEY_PREVIOUS` and `rotate-wallet-key`); see `docs/phase-3/audit-scope.md`.
- **Plain transfers only** in this scope. Tokens, contract calls and smart accounts came in Phase 3 and are in `docs/phase-3/audit-scope.md`.
- **CPU cost**: a key generation takes two to three seconds of computing, shared between the device and the server. Starting steps is rate limited (20 a minute per IP address, 30 an hour per account), and one step per user and chain runs at a time.
- **The backup file** can be attacked offline by anyone who gets it; the passphrase minimum is 12 characters and PBKDF2 uses 600,000 rounds.

## Out of scope

- Sign-in, sessions, passkeys, two-step verification and the admin API (reviewed separately).
- FROST and Solana: not built yet.
- Smart accounts and the wallet service of Phase 3.
- Mainnets: refused by configuration until this audit is done.
- The developer's own RPC endpoint and node.

## How to build and test

```sh
cd engine && go vet ./... && go test -race ./...           # Go: library, mpc, service, engine
cd engine/third_party/tss-lib && go test -short ./dklstss  # the trimmed library's own tests
cd packages/kingsauth && ./scripts/build-engine.sh          # builds engine.wasm and wallet.wasm
export KINGSAUTH_TEST_DATABASE_URL=$(./scripts/test-db.sh)
node --test test/wallet.test.ts                             # end to end: server and client in one process
```

Tests that bear on the claims:

| Claim | Tests |
| --- | --- |
| 1, 2, 4 | `wallet/mpc`: `TestEveryPairSignsATransaction`, `TestDistributedKeygenSignAndReshare`; `wallet/service`: `TestCreateSendAndRecover` (the old device share is refused after recovery); `test/wallet.test.ts` |
| 5 | `TestRunRefusesImpersonation`, `TestRelayRejectsSpoofedSender`, `TestPlansAreChecked`; `TestRunsBelongToTheirSession` (forged message) |
| 6 | `TestRunsBelongToTheirSession`; `test/wallet.test.ts` (another user) |
| 7 | `TestTxSignRecover`, `TestRejectsHighS`; the `signature_mismatch` path in `sendFinish` |
| 8 | `test/wallet.test.ts` (a tampered recipient is refused, nothing signed) |
| 9 | `TestSealedShares` |
| 10 | `TestDailyLimit`, `TestCreateSendAndRecover`; `test/wallet.test.ts` (limits and step-up) |

## Versions

- Go 1.25 (`GOOS=js GOARCH=wasm` for both WebAssembly files), Node 22.6 or later.
- `github.com/KarpelesLab/tss-lib/v2` v2.5.0, trimmed in `engine/third_party/tss-lib`; its dependencies `KarpelesLab/secp256k1` v0.2.8, `KarpelesLab/edwards25519` v1.1.7, `KarpelesLab/base58` v1.1.1, `golang.org/x/crypto` v0.49.0 (pinned in `go.sum`).
- `wallet.wasm`: 7,453,026 bytes (2.35 MB gzip). Its SHA-256 is written to `dist/wallet.wasm.sha256` and `dist/checksums.js` at build time and checked before every load.
