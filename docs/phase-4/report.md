# Phase 4 report: replay safety, the hosted wallet service and enterprise sign-in

KingsAuth is a framework-agnostic authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone. Phase 4 has three parts: three fixes to wallet signing that came before anything else, the hosted wallet service, and the enterprise features companies ask for. There is still no UI: every feature is routes and data, and developers build their own screens.

## Where things stand

| Item | Status |
| --- | --- |
| Phase 1 gate, person half | Not run; it belongs to the project owner |
| Phase 0 gate 2, funded testnet broadcast | Not run; it belongs to the project owner |
| Fork runs against real Base Sepolia and Ethereum Sepolia state | Not run; they belong to the project owner |
| A1. Replay safety for signing | Built and tested |
| A2. Session keys removed on chain | Built and tested |
| A3. Pro features need a signed entitlement | Built and tested |
| B. Hosted wallet service | Built and tested, with stub payment providers |
| C1. SAML 2.0 service provider | Built and tested |
| C2. SCIM 2.0 server | Built and tested |
| C3. OpenID Connect provider | Built and tested |
| C4. Log drains | Built and tested |
| C5. Sentinel | Built and tested |
| C6. Privacy toolkit | Built and tested |
| C7. Audit scope | [audit-scope.md](audit-scope.md) |

## Part A: fixes to signing and Pro, first

1. **Replay safety.** A wallet step is rebuilt in any process from a stored seed and the client's messages. The seed is now bound to its run, plan, digest and signer set; every inbound message and every answer is hashed and checked on replay; any difference deletes the run and answers nothing, so there is never a second signature. A seed is drawn fresh for each run and deleted when the run finishes or fails. Tests try another digest, another signer set, a changed, dropped or reordered message and a rewritten history; each ends with no answer and no signature. It is the top item of the audit scope.
2. **Session keys come off the account.** When a session key expires or is revoked, a delegate-removal operation is queued. The device signs it on the person's next wallet action, or the developer calls `wallet.session.removeOnChain()`. Default allowances stay small, because a copied key keeps its allowance until the removal lands. The threat model says so.
3. **Pro needs an entitlement.** Plan features unlock only with a signed, expiring entitlement from the wallet service (Ed25519, key pinned in the engine, a short offline grace). Setting `wallets.plan: "pro"` alone does nothing. The development key's seed is public on purpose; **release builds must pin the production key with `KINGSAUTH_ENTITLEMENT_KEYS`**.

## Part B: the hosted wallet service

`services/wallet` (Node and Postgres). It never holds keys or funds.

- **Developers and projects.** Sign-up by email, projects, a project key per project (shown once, stored hashed, replaceable). A plain self-serve page, no component library.
- **Metering.** The package reports counts through host HTTP, signed with the project key, idempotent by event id. A usage endpoint shows the month.
- **Plans.** Free: 1,000 wallet transactions a month per project. Pro: $29 a month per project, 1,000 included, then $0.005 each. The same price for everyone. Payment sits behind a provider interface with USD, naira and Espees adapters. **All three are stubs: there are no real payment keys anywhere.**
- **Entitlements and downgrades.** The service issues the entitlements for A3. When payment lapses, the project falls back to Free cleanly: ordinary sends carry on, Pro features end after the grace.
- **Kill switches** per project and global, a health page, and a [runbook](../wallet-service/runbook.md). Deploy configuration for a European region with a 99.9% target is in `services/wallet/deploy`.
- Docs: [wallet-service/README.md](../wallet-service/README.md).

## Part C: enterprise

All of C runs in the **enterprise build** of the engine. No UI; routes and data only.

1. **SAML 2.0 service provider.** Signed assertions only, with audience, recipient, request and time checks, a replay cache, a strict hand-written XML reader, and tests for signature wrapping, a second assertion, a copied signature, changed values, DOCTYPE and SHA-1. An existing user is joined only for listed email domains.
2. **SCIM 2.0 server.** Users and groups map to organizations and units. One bearer token per organization, stored hashed. Provisioning cannot take over an address, and switching a person off ends their sessions.
3. **OpenID Connect provider.** KingsAuth as the sign-in provider for the developer's own apps. Authorization code with PKCE always, ES256 ID tokens, opaque access tokens, and only name and email by default. Consent screen data comes from the API.
4. **Log drains.** Audit events go to the developer's HTTP endpoint in signed batches, retried with backoff, at least once.
5. **Sentinel.** Credential stuffing, impossible travel and session hijack signals, each answered with step-up or block as configured.
6. **Privacy toolkit** (GDPR, NDPR). A JSON export of a person's user data, deletion after a grace period that the person can cancel, and append-only consent records.
7. **Audit scope** for the full external audit: [audit-scope.md](audit-scope.md).

### The enterprise build: a split, proposed and made

SAML, SCIM and the OIDC provider each added about 250 KB, and SCIM took `engine.wasm` to 5.94 MB, close to the 6 MB line. You asked that a split be proposed before trimming by hand, so this is the proposal, and it is already in place so the rest could go on:

- `engine.wasm` is the same engine without the enterprise code (build tag `enterprise` off). A configuration that uses an enterprise option fails to start with a clear message instead of silently doing nothing.
- `engine-enterprise.wasm` has everything. The package loads it by itself when `saml`, `scim`, `oidcProvider`, `logDrains` or `sentinel` is set, and checks its checksum like the others. `GET /ok` says which one is running.
- The privacy toolkit is small and lives in the main engine.
- It is easy to reverse: drop the build tag and the stubs, and everything is one file again.

The cost is size on disk. Both files ship in the package, so the installed package grew from 13.6 MB to 20.5 MB, and **the Phase 1 gate figure of 15 MB installed is now missed**. The next step I would propose is to publish the enterprise engine as its own optional package, so apps that do not use it do not carry it; that needs your decision about package names, so it is not done.

## Measurements

Same 4-core machine as earlier phases, Node 22.

| What | End of Phase 3 | End of Phase 4 |
| --- | --- | --- |
| `engine.wasm` | 5,254,455 bytes | **5,366,480 bytes** (1.41 MB gzip) |
| `engine-enterprise.wasm` | none | **6,434,581 bytes** (1.69 MB gzip); over 6,000,000 bytes, the 6 MB line applies to the main engine |
| `wallet.wasm` | 8,183,981 bytes | 8,455,974 bytes |
| Engine cold start, median | 100 ms | 86 ms |
| Per request, health route, median | not recorded | 0.13 ms; session overhead 0.29 ms |
| Installed package | 13.6 MB | **20.5 MB** (tarball 5.8 MB) |

`hostapi` went to v0.10.0 for `Signer` (ES256 signing and the public key, for ID tokens).

## Tests

- Go: `go vet ./...`, `go test ./...` and `go test -tags enterprise ./engine` pass. The docs drift test also covers the new options, routes, errors and audit events.
- Package: all 134 tests pass with Postgres, including the adapter suite over the new tables and `test/enterprise.test.ts` through the real host.
- Wallet service: its tests pass (14).

## Still open

1. The person half of the Phase 1 gate (yours), and the setup time with the larger package.
2. Phase 0 gate 2, the funded testnet broadcast (yours).
3. The fork runs with real RPC addresses (yours): Base Sepolia, and Ethereum Sepolia for the session key tests. Record the results in `docs/phase-3/report.md`.
4. A testnet run with a real bundler, a real ERC-7677 paymaster and a funded account.
5. Decide the enterprise package split above, and the 15 MB gate.
6. Real payment providers for the wallet service, and a production entitlement key pinned in release builds.
7. A real identity provider trial for SAML and SCIM (Okta, Entra or similar). The tests use our own signed responses.
8. Hand [this scope](audit-scope.md), with the Phase 2 and Phase 3 scopes, to the external auditors. Mainnets wait for the audit.
9. Where the backup party runs during wallet creation and recovery.
10. KingsChat sign-in once its endpoints and test credentials are available, and wallets that facilitate Espees transactions once the Espees network's testnet is available.
