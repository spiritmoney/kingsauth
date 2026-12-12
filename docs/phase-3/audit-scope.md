# Audit scope: smart accounts, session keys and wallet hardening

KingsAuth is a framework-agnostic authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone. This page adds what Phase 3 built on top of the key-splitting scope in [../phase-2/audit-scope.md](../phase-2/audit-scope.md): wallet steps kept in the database, the wallet key rotation, tokens and contract calls, smart accounts, the bundler and paymaster, and session keys. Wallets run on testnets only until both scopes are reviewed.

## In one paragraph

The split key from Phase 2 can now own a smart account: a Safe v1.4.1 (`SafeL2`) with the Safe4337Module v0.3.0, made through Safe's proxy factory at an address computed in advance, and driven by ERC-4337 user operations through the EntryPoint v0.7 and the developer's own bundler. KingsAuth writes no contracts and owns none. Our code builds user operations, checks them on the device before the split key signs the module's hash, sends them to the bundler, and, on the Pro plan, asks the developer's paymaster for sponsorship or a token fee and sets up session keys as delegates in Safe's AllowanceModule v0.1.0, with the key held on the developer's server.

## What to review

In order of priority.

### 1. Replay safety for signing (top item)

A wallet step can be continued by any server process, so the app party is rebuilt from a stored seed and the client's messages. If the same seed ever answered two different histories, the app's piece of the key could leak, and a second signature on another digest could follow. The rules, in `engine/wallet/service/runs.go`:

- **The seed is bound to its run.** The stored 32 bytes are never used directly. The party's randomness comes from `runSeed`: HMAC-SHA256 of the stored seed over the run id, user, kind, chain, wallet, operation, digest, base, address and the sorted set of signers. A check value of the result (`Bind`) is stored and compared before any replay begins, so a run whose plan, digest or signers changed never starts.
- **Every inbound message is hashed.** Each client message is stored with its SHA-256 and a running chain hash. A replay checks every hash, the count and the chain before it feeds the party; any difference aborts.
- **Answers are checked too.** The hash of every answer already sent is stored; a replay that answers differently aborts.
- **An abort ends the run.** The record, seed and all, is deleted, the send stops counting toward the daily limit, `wallet.run.aborted` goes to the audit log, and nothing is answered or signed. The step must be started again with a fresh seed.
- **A seed is never reused.** It is drawn fresh for each run and deleted when the run finishes, fails, is cancelled or expires; the in-memory copy is zeroed.
- **One answer per step** by the version check (Phase 3 hardening), unchanged.

Questions: is the derived seed enough to rule out any reuse across runs, including a restored database backup that brings a deleted run back (we cannot defend against that: the run would then answer the same messages again, which is the same answers, but a different client message at the same step would be answered with the same seed)? Is the 3-minute lifetime short enough to make a restored backup of a finished run useless?

Tests: `TestReplayAbortsOnAnotherDigest`, `TestReplayAbortsOnAnotherSignerSet`, `TestReplayAbortsOnChangedMessage`, `TestReplayAbortsOnRewrittenHistory`, `TestReplayAbortsOnDroppedOrReorderedMessages`, `TestSeedIsBoundToItsRun`, `TestSeedIsGoneWhenARunEnds`. Each must end with no answer, no signature and no run in the store.

### 2. The device's check of a user operation (largest risk)

The device is the person's last line: whatever it signs, the account does.

| Path | What |
| --- | --- |
| `engine/wallet/service/account.go` | `CheckUserOp` and `checkOp`: the sender is this key's own Safe; the factory and its data deploy only that Safe; the call data is exactly the calls the person asked for (rebuilt from the intent) and nothing else; gas limits capped; the validity window at most an hour; a fee approval exactly as shown. Returns the module's hash, which the device then signs |
| `engine/wallet/service/sessions.go` | `CheckSessionOp`: the same for setting up a session key (enable the module if needed, add the delegate, set the allowance, send the gas float) |
| `engine/wallet/service/intent.go` | Building the calls from what the person asked for: native send, ERC-20 transfer, allow-listed contract call |
| `engine/cmd/wallet-wasm/main.go` | `checkUserOp`, `checkSessionOp`: the WebAssembly boundary the client calls |
| `packages/kingsauth/src/client/index.ts` | `signSend` and `signSession`: the client calls the check, compares its digest with the plan's, and only then lets its share sign |

Questions we most want answered:

- Can a server that controls the operation get the device to sign anything the person did not ask for: another call, a delegatecall, a module or owner change, a different paymaster or fee token, a larger approval, a longer validity, a much higher fee?
- Is the SafeOp hash (`engine/wallet/safe/userop.go`, `SafeOpHash`) exactly the module's `getOperationHash`, for every field? Our tests compare it with the deployed module's own answer, but only for the values the tests use.
- Is checking `paymasterAndData` by the paymaster address enough, given the paymaster's own data is opaque to us?

### 3. The Safe integration

| Path | What |
| --- | --- |
| `engine/wallet/safe/safe.go` | Addresses and published code hashes; `Initializer`, `Address` (CREATE2), `FactoryData`, `CallData` (one call through `executeUserOp`, or a batch through MultiSendCallOnly by delegatecall), `Reserved` |
| `engine/wallet/safe/userop.go` | The v0.7 user operation, its JSON form, packing, `SafeOpHash`, the signature field (valid after, valid until, r, s, v) and signer recovery |
| `engine/wallet/safe/allowance.go` | AllowanceModule calls: enable, add delegate, set allowance, `executeAllowanceTransfer`, `getTokenAllowance` |
| `engine/wallet/service/account.go` | `checkContracts` (code hashes once per chain), `buildUserOp`, `finishUserOp` (signer is the owner before sending), `refreshOps` |

Things to check:

- The counterfactual address cannot be taken by someone else with a different setup (the initializer is part of the salt).
- The only delegatecall is to MultiSendCallOnly, which cannot itself delegatecall.
- A Safe cannot be pointed at itself or at any contract in the table: `Reserved` refuses them in configuration and sends.
- The AllowanceModule has no published code hash; we check only that code is there on Ethereum Sepolia. Our local copy is compiled from Safe's source with solc 0.7.6.

### 4. Session keys

| Path | What |
| --- | --- |
| `engine/wallet/service/sessions.go` | Creating a session (step-up, limits, expiry, gas float counted against the daily limit), sealing the key with `KINGSAUTH_WALLET_KEY`, sending with it (asset, daily limit, on-chain allowance left), revoking, and deleting expired keys |
| `engine/wallet/service/seal.go` | Sealing and rotation; session keys use their own purpose label |

Things to check: the key never leaves the server unsealed and is never logged; an expired or revoked key cannot sign (the sealed key is deleted); the key's gas float is the only native coin it holds. Ended keys are queued for removal from the account (`engine/wallet/service/removal.go`): the next operation the device signs carries `removeDelegate(delegate, true)` for each, and `CheckUserOp` and `CheckRemovalOp` accept those calls and no others. Expiry and revoking happen on the server, by deleting the sealed key: the delegate and its allowance stay in the Safe, held by a key nobody has any more, and what is left of the gas float stays at the key's address.

### 5. Bundler and paymaster

| Path | What |
| --- | --- |
| `engine/wallet/service/account.go` | `jsonRPC`, `checkBundler`, `estimateOp` (20% margin, 5,000,000 cap per gas field), `eth_sendUserOperation`, receipts |
| `engine/wallet/service/pro.go` | ERC-7677 paymaster calls, applying the answer, fees in tokens (approve exactly `maxFee` to the paymaster the operation names) |

Both services are chosen by the developer and reached through the host's `fetch`. We treat them as able to refuse or delay service but not to change what is signed.

### 6. Pro entitlement

`engine/wallet/service/entitlement.go`: the signed entitlement (Ed25519 over a domain-separated payload), pinned keys with ids (`pinnedKeys`, replaced at build with `KINGSAUTH_ENTITLEMENT_KEYS`), project binding, expiry plus a 24-hour grace, the store copy, and where the features are gated (`entitled`). Check that no path reaches a Pro feature without it, that a development-key build cannot be mistaken for a release (`DevelopmentKey`, `plan.developmentKey`), and that a downgrade leaves sends working. The service that issues entitlements is in `services/wallet` (see its audit scope in Phase 4). Tests: `TestEntitlementVerification`, `TestEntitlementVector` (checked against what the TypeScript issuer makes), `TestProNeedsAnEntitlement`, `TestEntitlementOfflineGrace`, `TestPlanFlagAloneUnlocksNothing`.

### 7. Wallet hardening

| Path | What |
| --- | --- |
| `engine/wallet/service/runs.go` | Steps in the `wallet_run` table: sealed seed and client messages, deterministic replay in another process, one answer per step by a version check, 3-minute expiry |
| `engine/third_party/tss-lib` (`KINGSAUTH.md`, `kingsauth.patch`) | The library's randomness routed through the party's own source, so a step can be replayed. This is the one change beyond trimming; please confirm a seeded source cannot repeat randomness across two different message sequences |
| `engine/wallet/service/seal.go`, `packages/kingsauth/src/cli/rotate.ts` | Versioned sealing (`v2:<key id>:...`), `KINGSAUTH_WALLET_KEY_PREVIOUS`, resealing on use, `rotate-wallet-key` |

## What we claim

Please try to break each of these.

1. **The device signs only what the person asked for**, for smart accounts as for plain transactions: the calls, the account, the deployment, the fee approval and the validity window.
2. **Nothing reaches the bundler unless the operation's signature recovers to the account's owner.**
3. **No app setting can change a Safe's owners, modules or singleton.** Sends to the account and to the contracts in the table are refused.
4. **A session key cannot move more than its on-chain allowance**, nor anything after it expires or is revoked on the server, nor any asset other than its own.
5. **A wallet step answers once**, wherever it runs, and the same seed never answers two different message sequences.
6. **After rotation** every live sealed value opens with the new key, and nothing opens with a key that is neither the current nor the previous one.
7. **Limits hold** for tokens, calls and session sends: per-transaction step-up, new recipients, and daily limits per asset.

## What we already know

- **Session keys are held by the developer's server.** Within its allowance and expiry, a compromised server can spend with a session key. That is the trade the person accepts when they create one; the limit is enforced on chain, but the expiry is not: the AllowanceModule has no expiry of its own, so a key copied from the server before it was deleted keeps its allowance until the delegate is removed, which the next operation the person's device signs does (or `removeOnChain` at once).
- **Bundlers and paymasters can refuse or delay.** A paymaster that refuses sponsorship stops sends that rely on it. A token-fee paymaster can always take up to `maxFee` per operation.
- **Fork run not done here.** Tests ran on a local chain with the real runtime code. The run against Base Sepolia's own state needs an RPC (`engine/wallet/scripts/fork-test.sh`).
- **Pre-audit library.** Phase 2's notes on the key-splitting library still apply.

## Out of scope

- The contracts themselves (Safe, Safe4337Module, EntryPoint, AllowanceModule): audited by others, used unchanged at their published addresses.
- The developer's bundler, paymaster and RPC.
- Permissions (organizations, roles, policies, API keys), reviewed with sign-in.
- Mainnets: refused by configuration until the audit is done.

## How to build and test

```sh
curl -L https://foundry.paradigm.xyz | bash && foundryup   # anvil, for the smart-account tests
cd engine && go vet ./... && go test ./...
engine/wallet/scripts/fork-test.sh <Base Sepolia RPC>      # the same tests on a fork
cd packages/kingsauth && ./scripts/build-engine.sh
export KINGSAUTH_TEST_DATABASE_URL=$(./scripts/test-db.sh)
node --test test/wallet.test.ts
```

| Claim | Tests |
| --- | --- |
| 1 | `TestCheckUserOp`, `TestFeesInTokens`, `TestSessionKeys`; `test/wallet.test.ts` (a tampered operation refused) |
| 2 | `TestDeployOnFirstSendThenSendAgain` (a stranger's signature refused), `TestSmartAccountSends` |
| 3 | `TestReservedContracts` |
| 4 | `TestSessionKeyThroughAllowanceModule`, `TestSessionKeys`, `TestSessionRevoke` |
| 5 | `TestStepsMoveBetweenProcesses`, `TestOneAnswerPerStep`, `TestRunStateIsSealed` |
| 6 | `TestWalletKeyRotation`, `TestPreviousKeyIsChecked`, `TestLegacySealsOpen` |
| 7 | `TestTokensAndCalls`, `TestDailyLimit`, `TestSessionKeys` |

## Versions

- Safe v1.4.1, Safe4337Module and SafeModuleSetup v0.3.0, EntryPoint v0.7, MultiSendCallOnly v1.4.1, AllowanceModule v0.1.0, at Safe's published addresses (in `engine/wallet/safe/safe.go`).
- Local contract code: `engine/wallet/internal/anviltest/testdata/contracts.json`, made by `contracts.sh` from Safe's npm packages.
- `wallet.wasm`: 8,183,981 bytes (2.53 MB gzip).
