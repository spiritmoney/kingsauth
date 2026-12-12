# Phase 3 report: hardening, permissions and smart accounts

KingsAuth is a framework-agnostic authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone. Phase 3 has three parts: hardening wallets before real funds, permissions (organizations, roles, policies and API keys), and smart accounts on EVM testnets.

## Where things stand

| Item | Status |
| --- | --- |
| Phase 1 gate, person half | Not run yet; it belongs to the project owner |
| Phase 0 gate 2, funded testnet broadcast | Not run yet; it belongs to the project owner |
| A1. Signature checks on the host | Built and tested |
| A2. Wallet steps kept in the store | Built and tested |
| A3. Wallet key rotation | Built and tested |
| A4. Shorter window with two pieces on the device | Narrowed; what is left is in the threat model |
| A5. The key-splitting library tracked against upstream | Done |
| B1. Organizations, units, members, invitations | Built and tested |
| B2. Roles and permissions, `auth.can` | Built and tested |
| B3. Policy hooks | Built and tested |
| B4. API keys | Built and tested |
| B5. Docs and the drift test | Done |
| C1. ERC-20 tokens and allow-listed contract calls | Built and tested |
| C2. Smart accounts (Safe v1.4.1 with the Safe4337Module) | Built and tested against the real contracts on a local chain |
| C3. The developer's bundler | Built and tested |
| C4. Pro features: paymaster, fees in tokens, session keys | Built and tested against stand-in paymaster services |
| C5. Contract governance | Documented; KingsAuth owns no contract |
| C6. Fork tests | Script ready; the run against Base Sepolia needs an RPC address (see below) |
| Audit scope for this phase | [audit-scope.md](audit-scope.md) |

## Part A: hardening before real funds

1. **Signature checks on the host.** Passkey signatures (ES256 and RS256) are now checked by the host with Node's native `crypto` through `hostapi.Signatures` (v0.9.0). The hand-written verifiers are gone. The test vectors in `engine/engine/testdata/signatures.json` are checked against the Go standard library and against the host, so both sides agree on every case, including the ones that must fail. `engine.wasm` went from 5,850,379 to 4,872,311 bytes.
2. **Wallet steps in the store.** A step in progress (create, send, recover) is kept in the `wallet_run` table, sealed with `KINGSAUTH_WALLET_KEY`, for the same 3 minutes. Any process or serverless call can continue it: it rebuilds the step from a sealed seed and the client's messages so far, and checks that the replay gives the same answers. Each answer is released only after a versioned update, so one step never answers twice.
3. **Wallet key rotation.** Sealed values name the key that sealed them (`v2:<key id>:...`). Set a new `KINGSAUTH_WALLET_KEY` and keep the old one as `KINGSAUTH_WALLET_KEY_PREVIOUS`: pieces are sealed again on use, and `npx kingsauth rotate-wallet-key` does the rest, including live session keys. Steps in progress last only 3 minutes and open with either key.
4. **Shorter window.** The passkey is asked and the passphrase key derived before the run starts; the backup piece leaves `wallet.wasm` as bytes, is sealed at once and wiped; closing a run zeroizes every share it made or was given. What is left is in the threat model.
5. **Tracking upstream.** `engine/third_party/tss-lib` records its upstream commit (`UPSTREAM`), every change as one patch (`kingsauth.patch`) and a script that rebuilds the copy from a newer release (`reapply.sh`). One change goes beyond trimming: the library's randomness now comes from the party's own source, which is what lets a step be replayed in another process. The protocol arithmetic and messages are unchanged. Auditors should look at this change in particular.

## Part B: permissions

1. **Organizations** with units nested inside each other (8 deep by default), members with a role on the whole organization or one unit, and invitations by email: single use, for the invited address only once it is verified, 7 days by default, stored as a keyed hash.
2. **Roles and permissions** are written by the developer in the auth file as `resource:action` lists. The engine checks them on its own routes and answers `auth.can(user, action, resource)` for the developer's server. A role on a unit counts in every unit below it. Nobody can give a role stronger than their own.
3. **Policy hooks.** The developer's `policy` function is asked after roles on every check and can allow or deny. Its reason goes to the audit log. If it throws, the answer is no. It cannot let in a banned user or reach past an API key's list.
4. **API keys** for a person or an organization, with a list of permissions, an optional expiry (up to two years) and revocation. Shown once, stored as a keyed hash; lists show only the first part.
5. **Docs.** [permissions.md](../permissions.md) walks through a church app; the config, routes, errors and `llms.txt` cover every option. The drift test now also fails when a built-in permission or role, an option of organizations, permissions or API keys, or an audit event type is missing from the docs.

## Part C: smart accounts on EVM testnets

1. **Tokens and calls.** ERC-20 balance and transfer for tokens the developer lists per chain, each with its own daily and per-transaction limits. Contract calls only to listed contracts and functions, with a step-up by default. The client rebuilds the exact call and signs nothing else.
2. **Smart accounts.** With `account: "safe"` a new wallet gets a Safe v1.4.1 (`SafeL2`) owned by the split key, with the Safe4337Module v0.3.0, through Safe's own proxy factory and the EntryPoint v0.7. All are audited contracts at the addresses Safe publishes; KingsAuth deploys none and owns none. The address is computed from the key (CREATE2), so it is known at once; the first send deploys the Safe in the same operation. Before the first deployment on a chain the server checks each contract's code against Safe's published code hashes.
3. **Bundler.** `bundlerUrl` per chain, through the host's `fetch` like the RPC. Checked once per chain (`eth_chainId`, `eth_supportedEntryPoints`); estimates and sends user operations; receipts are fetched when transactions are listed, and reverted operations are marked failed.
4. **Pro features**, behind `wallets.plan: "pro"`:
   - **Paymaster sponsorship** through the developer's own ERC-7677 paymaster.
   - **Fees in tokens**: the operation approves the paymaster for exactly `maxFee` of a listed token, then sends, in one batch. The client checks the approval is exactly what the person is shown.
   - **Session keys** with an on-chain limit and expiry, through Safe's AllowanceModule v0.1.0. The key is made on the server, sealed with the wallet key and deleted when the session ends. Safe publishes that module on Ethereum Sepolia among the supported testnets, so session keys work there only for now.
5. **Governance.** KingsAuth owns no contract. A Safe changes only through an operation its owner's device checks and signs, so people can always decline an upgrade. Sends to the account itself and listing any of these contracts in `contracts` are refused. If KingsAuth ever owns a contract, it goes behind a KingsAuth multisig with a timelock of at least seven days, as [wallets.md](../wallets.md#contracts-and-upgrades) says.
6. **Fork tests.** Every smart-account test runs on a local Anvil chain loaded with the real runtime code of the Safe contracts, the EntryPoint and the module (from Safe's npm packages, checked against Safe's published code hashes). `engine/wallet/scripts/fork-test.sh <RPC>` runs the same tests on a fork of Base Sepolia, against the contracts already deployed there. The Espees network joins through the same chain table when its testnet is available.

## Measurements

On the same 4-core machine as earlier phases, Node 22.

| What | End of Phase 2 | End of Phase 3 |
| --- | --- | --- |
| `engine.wasm` | 5,850,379 bytes | **5,254,455 bytes** (1.39 MB gzip) |
| Engine cold start, median | 79 ms | 100 ms |
| Per request (session read), median | 0.26 ms | 0.37 ms |
| Installed package | 13.5 MB | 13.6 MB |
| `wallet.wasm` | 7,453,026 bytes | **8,183,981 bytes** (2.53 MB gzip) |

`engine.wasm` fell by about 1 MB when signature checks moved to the host, then grew by about 380 KB with organizations, permissions and API keys. It stays under the 6 MB line. Cold start and per-request time are higher on this run; both are far inside the gates (300 ms and 5 ms), and part of the difference is the machine.

## Tests

- Go: `go vet ./...` and `go test ./...` pass. The smart-account tests start a local Anvil chain with the real contract code: deploy on first send, a second send, batches, a stranger's signature and a changed fee refused, hashes checked against the EntryPoint and the module's own answers, a session key sending through the AllowanceModule and being stopped at its limit, the paymaster and token fee paths.
- TypeScript: all package tests pass with Postgres, including smart accounts end to end through `kingsauth/client`, a tampered operation refused before signing, session keys, and wallet key rotation.
- The docs drift test passes.

## Still open

1. The person half of the Phase 1 gate.
2. Phase 0 gate 2: the funded testnet broadcast.
3. The fork run against Base Sepolia: `engine/wallet/scripts/fork-test.sh <Base Sepolia RPC>`. It was run here only against a local fork, since no public Base Sepolia RPC was reachable from the build machine. Session key tests skip on that fork (no AllowanceModule there); run them against an Ethereum Sepolia RPC.
4. A real paymaster and a real bundler on a testnet, with a funded account.
5. The AllowanceModule's code is not in Safe's published code hashes; our local copy is compiled from Safe's source. Check the deployed code on Ethereum Sepolia against that build before relying on it.
6. The external audit ([../phase-2/audit-scope.md](../phase-2/audit-scope.md) and [audit-scope.md](audit-scope.md)). Mainnets wait for it.
7. Where the backup party runs during creation and recovery.
8. KingsChat sign-in, once its endpoints and test credentials are available.
9. Wallets that facilitate Espees transactions, once the Espees network's testnet is available.
