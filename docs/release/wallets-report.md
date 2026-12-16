# Wallets report: what works, and how it is proven

Wallets can be created, funded, sent from and recovered on six EVM test networks. This report says what is proven where, in plain words, and what is left before real money.

## The short version

- The wallet code works on a local chain that runs the real Safe contract code. Every flow below passes there.
- Nothing has been run on a live test network yet. That needs the owner to add secrets and fund one test key. The workflow and the exact steps are ready ([Run the live test network suite](../hosting/live-testnets.md)).
- Wallets are for test networks only. Real money waits for an outside audit of the key splitting.

## What each network supports

| Network | Plain wallets | Smart wallets (needs a bundler) | Sponsored fees (needs a paymaster and Pro) | Session keys (Pro) |
| --- | --- | --- | --- | --- |
| Ethereum Sepolia | Yes | Yes | Yes | Yes |
| Base Sepolia | Yes | Yes | Yes | No |
| Arbitrum Sepolia | Yes | Yes | Yes | No |
| OP Sepolia | Yes | No | No | No |
| Polygon Amoy | Yes | Yes | Yes | No |
| BNB Chain Testnet | Yes | Yes | Yes | No |

Smart wallets are Safe, at Safe's published addresses with their published code. Session keys need Safe's AllowanceModule, which this release uses on Ethereum Sepolia only.

## Proven how

| Claim | Local chain with real contract code | Live test network |
| --- | --- | --- |
| Create a split-key wallet, send the native coin, send a token | Proven, run by the suite and by the Go tests | Not run yet |
| Deploy a smart wallet on its first send, send again | Proven, with a stand-in bundler | Not run yet |
| Recover with the app piece and the backup, send from the same address, old device refused | Proven | Not run yet |
| Sponsored send, with the balance unchanged by a fee | Proven with a stand-in paymaster | Not run yet |
| Session keys: create, send, over-limit refused, end, removed on chain | Proven on the Ethereum Sepolia chain id | Not run yet |
| The wallet demo app in a real browser: sign in, make a wallet, fund, send, new device | Proven on a local chain | Not run yet |
| Clear errors for a missing, unreachable, wrongly keyed, rate limited or wrong-chain RPC | Proven with a fake provider | Not run yet |
| `doctor` checks per network | Proven with a fake provider | Not run yet |
| A real bundler and a real paymaster | Not covered: the stand-ins follow the standard, but no real provider has been tried | Not run yet |

The Go fork tests (`fork-test.sh`) run only where the network has something they cover: smart accounts on Base Sepolia and session keys on Ethereum Sepolia. On the other four networks the workflow still runs them, and they skip. The live suite is what covers those four.

## What changed in this round

- **The wallet service runs anywhere.** A small image that does not run as an administrator, a Compose file with Postgres, readiness and liveness checks, settings that are checked before start, logs as JSON with secrets removed, a clean stop, and database changes applied on start. Guides for Docker, Fly.io, Railway and Render, including European regions. CI builds the image and runs it. Docker could not run where this was written, so that CI job is the first real test of the image.
- **Bring your own providers.** Every network takes an RPC address, a bundler address and a paymaster address. Mistakes are named: unreachable, refused, rate limited, wrong chain, wrong EntryPoint. Provider addresses are never printed.
- **The live suite.** A workflow that runs every night and on request, only when secrets exist. It refuses main networks, spends tiny amounts, and writes explorer links and gas used to the job summary and to [Test network runs](testnet-runs.md).
- **The wallet demo app.** `examples/next-wallet-demo`, ready for Vercel with environment variables only.
- **Simpler setup (follow-up).** `init` writes the keys and RPC placeholders, start-up checks the wallet settings and the schema, the handler serves `wallet.wasm`, and `ensure()` gives a person their wallet. No built-in RPC addresses.
- **Docs.** A fifteen minute quickstart, a page per topic for networks, bundlers and paymasters, and troubleshooting.

## What is left before real money

1. **The outside audit.** Key splitting, replay safety in signing and the change to the library's randomness need an independent review. The scopes are in `docs/phase-2`, `docs/phase-3` and `docs/phase-4`. Main networks stay refused until then.
2. **A first live run on each network** with the owner's secrets, and the explorer links recorded.
3. **A run with a real bundler and a real paymaster.** The checks and errors are in place. The behaviour with a real provider is not seen yet.
4. **The AllowanceModule's code on Ethereum Sepolia** compared with a build from Safe's source. Safe publishes no hash for it.
5. **The production entitlement key** pinned in release builds, and real payment providers behind the wallet service.
6. **Where the backup party runs** during creation and recovery.

## What the owner does

The full list, with where to get free test coins, is in [Run the live test network suite](../hosting/live-testnets.md). In short: make one test-only key, fund it from the faucets, add its key and the RPC addresses as repository secrets, set the variable `LIVE_TESTNETS_ENABLED` to `true`, and run the workflow.
