# Audit scope: everything since Phase 2, for the full external audit

KingsAuth is a framework-agnostic authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone. This page is the scope for the full external audit. It gathers what was built after the key-splitting work reviewed under [Phase 2](../phase-2/audit-scope.md), adds the enterprise features of Phase 4, and points to the [Phase 3](../phase-3/audit-scope.md) scope for the smart-account detail. Read the [threat model](../phase-0/threat-model.md) with it: each row there names the code and the test that backs it.

## How to read it

Items are in order of priority, highest first. For each: what it protects, where the code is, what we claim, and the tests to run. Everything runs from a clean checkout:

```sh
cd engine && go vet ./... && go test -race ./...
cd engine && go test -race -tags enterprise ./engine       # SAML, SCIM, OIDC provider, log drains, Sentinel
cd packages/kingsauth && ./scripts/build-engine.sh          # engine.wasm, engine-enterprise.wasm, wallet.wasm
export KINGSAUTH_TEST_DATABASE_URL=$(./scripts/test-db.sh)
node --test test/*.test.ts
cd services/wallet && npm test
```

Smart-account tests need `anvil` (Foundry) in the path and skip without it.

## 1. Replay safety for signing (top item)

A wallet step can be continued by any server process, so the app party is rebuilt from a stored seed and the client's messages. If one seed ever answered two different histories, the app's piece of the key could leak. The full description, claims and tests are item 1 of the [Phase 3 scope](../phase-3/audit-scope.md). In short: the seed is bound to its run, plan, digest and signer set; every inbound message and every answer is hashed and checked before and during a replay; any difference deletes the run and answers nothing; a seed is never reused and is gone when its run ends. Files: `engine/wallet/service/runs.go`, `engine/wallet/mpc/party.go`, and the randomness change in `engine/third_party/tss-lib` (`KINGSAUTH.md`, `kingsauth.patch`).

Please look hardest at: whether the derived randomness can repeat across two different message sequences; the tss-lib randomness change, the one change beyond trimming; and what a restored database backup (which brings a deleted run back) can do.

## 2. Key splitting and smart accounts

Unchanged scopes, still in force:

- Key splitting, 2-of-3 DKLs23: [Phase 2 scope](../phase-2/audit-scope.md), `engine/wallet/mpc`, `engine/third_party/tss-lib`.
- Smart accounts, the device's check of every operation, session keys, bundler and paymaster: [Phase 3 scope](../phase-3/audit-scope.md), items 2 to 5, `engine/wallet/service`, `engine/wallet/safe`.

Added since the Phase 3 scope was written:

- **Session keys are removed on chain.** On expiry or revoke a delegate-removal operation is queued; the device signs it on its next wallet action, or the person calls `wallet.session.removeOnChain()`. A copied key keeps its allowance until then, so default allowances stay small. Files: `engine/wallet/service/removal.go`, `sessions.go` (`removal`, `removalTx` on `wallet_session`), `CheckSessionOp`. Claim: the device signs only a removal of the delegate it queued, and nothing marks a key removed until the receipt says so. Tests: `TestSessionKeys`, `TestSessionRevoke`, `TestSessionKeyThroughAllowanceModule`.
- **Pro entitlement.** Plan features unlock only with an entitlement signed by the wallet service (Ed25519, domain-separated, pinned in `engine/wallet/service/entitlement.go`, replaced at build by `KINGSAUTH_ENTITLEMENT_KEYS`). It expires, is bound to the project, and has a short offline grace. The config flag alone does nothing. Tests: `TestEntitlementVerification`, `TestEntitlementVector`, `TestDevelopmentKeyIsPinnedByDefault`, `TestProNeedsAnEntitlement`, `TestEntitlementOfflineGrace`, `TestPlanFlagAloneUnlocksNothing`. Note for the auditors: the development key's seed is public on purpose; release builds must pin the production key.

## 3. SAML 2.0 service provider

Sign-in through a company's identity provider. The classic failures are signature wrapping and replay, so the parser is strict and hand-written.

| Path | What |
| --- | --- |
| `engine/engine/samlxml.go` | XML reading with `encoding/xml` raw tokens: no DOCTYPE, no processing instructions, no entities, a depth and size limit, exclusive canonicalization written to match the bytes that were signed |
| `engine/engine/samlcert.go` | The smallest DER reader that pulls the RSA key out of the certificate pinned in the auth file |
| `engine/engine/saml.go` | Routes, request building, browser binding (cookie plus state), response checks, replay memory, account rules |

Claims:

1. Only an assertion carrying its own valid RSA-SHA256 signature, against a certificate named in the auth file, is believed. Keys inside the response are never read.
2. Exactly one assertion, directly inside the response, with unique IDs; the signature's single reference names that assertion; only the enveloped-signature and exclusive-canonicalization transforms are allowed.
3. A response works once, for the browser that started it, for our address (`Recipient`, `Destination`), our app (audience), the request (`InResponseTo`), the issuer, and inside its time window; the assertion ID is remembered until it ends.
4. An existing user is joined only when the provider's `domains` list the email's domain and the email is confirmed; a sign-in never joins accounts by email alone otherwise.

Tests: `TestSAMLRefusals` (wrapping variants, a second assertion, a copied signature, changed values, DOCTYPE, other keys, SHA-1), `TestSAMLBrowserBindingAndSingleUse`, `TestSAMLNeverJoinsExistingUsersByEmailAlone`, `TestSAMLDomainsAreEnforced`, `TestSAMLConfigFailsClosed`, `TestExclusiveCanonicalization`; `packages/kingsauth/test/enterprise.test.ts` through the real host check.

Please also try: a signature over a different but equivalent canonical form, namespace tricks around the reference, and comments inside text nodes. We read names and values only after the signature check.

## 4. SCIM 2.0 server

Lets a company's directory keep an organization's people and units in step. Code: `engine/engine/scim.go`. A token (`ksc_...`) belongs to one organization, is stored as a keyed hash, shown once, and revocable. Claims: no lookup crosses organizations; SCIM creates people with an unconfirmed email and joins an existing account only when its email is confirmed and the domain is allowed; switching off a person removes memberships and ends sessions; the last owner cannot be removed; only `scim.defaultRole` is ever granted. Tests: `TestSCIMTokens`, `TestSCIMUsersAndGroups`, `TestSCIMDeprovisioningEndsSessions`, `TestSCIMCannotTouchOtherOrganizationsOrTheLastOwner`, `TestSCIMConfig`.

## 5. OpenID Connect provider

KingsAuth as the sign-in provider for the developer's own apps. Code: `engine/engine/oidc.go`, the signing functions in `engine/hostapi` (`Signer`, version 0.10.0) and `packages/kingsauth/src/signatures.ts`. Claims: authorization code with PKCE (S256) always; redirect addresses match exactly; codes work once for 60 seconds and are bound to client, redirect, nonce and challenge; ID tokens are ES256 signed by a key derived on the host from the app secret and a key name (nothing stored); access tokens are opaque and stored as keyed hashes; only `openid`, `profile` and `email` exist; apps need the person's yes unless first party; consent data comes from the API and no page is served. Tests: `TestOIDCFullFlow`, `TestOIDCClientsAndRequests`, `TestOIDCConfigAndDefaults`; `enterprise.test.ts` verifies a token against the published key.

## 6. Log drains

Audit events delivered to the developer's endpoint. Code: `engine/engine/log_drain.go`. Claims: an event is queued in the same step as the audit record; batches are signed with HMAC-SHA256 over `t.body`; delivery is at least once with doubling backoff to an hour; nothing is lost while the endpoint is down, up to `keepDays`; only one server sends at a time (a lease by atomic counter). Tests: `TestLogDrainBatchesSignsAndRemoves`, `TestLogDrainRetriesWithBackoffAndLosesNothing`, `TestLogDrainDropsOldEventsAndNeedsGoodConfig`.

## 7. Sentinel

Credential stuffing, impossible travel and session hijack signals, each answered with step-up or block. Code: `engine/engine/sentinel.go` and the hook points in `session.go` and `twofactor.go`. Claims: a failing store never locks people out; addresses and accounts are stored as keyed hashes; trusted addresses are never flagged; a browser update does not look like a thief; confirming with step-up clears a flag. Known limits are in the threat model: a VPN defeats travel checks, and the position headers are only as trustworthy as the developer's proxy. Tests: the `TestSentinel*` set.

## 8. Privacy toolkit

Export, deletion with a grace period, consent records. Code: `engine/engine/privacy.go` and `deleteUser` in `maintain.go`. Claims: export and deletion need a fresh step-up; the export lists fields by name and never holds hashes, keys, tokens or shares; deletion removes the person from every table that names them, including audit events and Sentinel records; an organization with other people in it is never left without an owner. Tests: the `TestPrivacy*` set.

## 9. Hosted wallet service

Developer sign-up, projects, metering, plans and entitlements. It never holds keys or funds. Code: `services/wallet`, and the engine side in `engine/wallet/service/usage.go`. Claims: usage reports are signed with the project key and checked in constant time within a short window, and each event counts once; project keys are stored hashed; entitlements are signed and expire; kill switches work per project and globally; payment providers are behind an interface and the shipped adapters are stubs. Tests: `services/wallet/test/*.test.ts`, `TestSendsAreMeteredOnce`, `TestUsageSignature`, `TestOverQuotaStopsSendsAndNotAnythingElse`, `TestUnreachableServiceKeepsEventsAndNeverBlocks`.

## 10. The enterprise build and the host contract

- `engine.wasm` has stubs for the enterprise features and refuses a configuration that uses them (`needsEnterprise`); `engine-enterprise.wasm` is the same code with build tag `enterprise`. The package loads the second only when an enterprise option is set, and checks both files against their checksums. Please confirm the stubs cannot be driven into acting as if a feature were on.
- The host contract is `engine/hostapi` v0.10.0. The latest change adds `Signer` (ES256 signing and the public key, in `src/signatures.ts` with `node:crypto`). Signature checks for passkeys and SAML go through `Signatures`; password hashing is on the host.

## What we already know

- **Fork runs, the funded testnet broadcast and the person trial for setup are not done.** They belong to the project owner (see the Phase 4 report).
- **Pre-audit key-splitting library.** Testnets only until this audit is done; mainnets are refused by configuration.
- **Payment providers are stubs.** No real payment keys exist in the code.
- **Backups of the database** can bring back deleted runs and sessions; this is for the operator to handle and is in the threat model.
- **The AllowanceModule has no published code hash;** we compare against a build from Safe's source.
- **SAML has no encrypted assertions and no signed requests** by design: an encrypted assertion is refused.

## Out of scope

- The contracts (Safe, Safe4337Module, EntryPoint, AllowanceModule), audited by others.
- The developer's bundler, paymaster, RPC, mailer, log store and identity provider.
- The hosting platform that runs the wallet service.

## Versions and sizes

`engine.wasm`, `engine-enterprise.wasm` and `wallet.wasm` sizes are in the [Phase 4 report](report.md). Go 1.25, Node 22.6, Safe v1.4.1, Safe4337Module v0.3.0, EntryPoint v0.7, `KarpelesLab/tss-lib/v2` v2.5.0 (trimmed).
