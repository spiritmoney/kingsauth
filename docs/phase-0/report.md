# Phase 0 report

Phase 0 sets the foundations for KingsAuth, the framework-agnostic authentication and authorization framework built first for Loveworld Kingdom developers. It answers two questions before any feature work: can the engine run as WebAssembly inside the package fast enough, and can wallet keys be split and used to sign a transaction.

## Gate status

| Gate | Result |
| --- | --- |
| WebAssembly or native add-ons decided | **Passed. WebAssembly.** All three targets met with a wide margin |
| Key splitting signs a testnet transaction | **Almost there.** Split keys now sign transactions that the engine verifies. The last step, broadcasting on Base Sepolia, needs a funded test wallet and is one command away (see below) |

Phase 1 can start on sign-in now. The key-splitting gate stays open until a transaction signed by split keys appears on a testnet explorer, and must pass before Phase 2 starts wallet work.

## What was built

- **Host interface v0.2.** The engine's only path to the outside world: store, outbound HTTP, mail, password hashing, clock, random bytes and logging.
- **Engine skeleton in Go.** Configuration checks that refuse to start when something is missing, and five routes: health check, email sign-up, email sign-in, current session, sign-out.
- **WebAssembly bridge.** The engine runs inside the package and calls back into JavaScript for every piece of I/O.
- **The `kingsauth` package.** `kingsAuth()` returns a standard `(Request) => Response` handler that any framework can mount at `/api/auth/*`, plus `getSession()` for server code, an adapter for Node's built-in HTTP server, and an in-memory store for tests.
- **Engine checksum.** The package refuses to load an engine file that differs from the one released.
- **Key-splitting crate.** (Since removed: `engine/wallet/mpc` replaced it.) The Rust contract for key generation, signing and refresh across the device, app and backup shares.
- **Threat model v0.** See [threat-model.md](threat-model.md).
- **Split-key signing.** `engine/wallet/mpc` creates a wallet as three shares (device, app, backup) with distributed key generation, and any two of them sign. Every signature is checked by recovering its sender with the engine's own code before it can be used. The library choice and its limits are in [key-splitting.md](key-splitting.md).
- **Testnet script.** `engine/cmd/testnet-send` creates a split-key wallet, waits for test funds, signs with two shares, broadcasts and prints the explorer link.

## Measurements

Measured on Node 22 with two CPU cores. Full results are in `packages/kingsauth/bench/results.json`.

| Measure | Target | Result |
| --- | --- | --- |
| Installed size | under 15 MB | **4.1 MB** (engine 4.1 MB, 1.1 MB compressed) |
| Cold start, from import to first response | under 300 ms | **66 ms** median, 79 ms at the 95th percentile |
| Added time per request | under 5 ms | **0.22 ms** for a session lookup (0.24 ms total against 0.02 ms for a bare handler) |
| Sign-in | | **280 ms**, almost all of it deliberate password hashing |

## Decisions made in this phase

**The engine ships as WebAssembly.** It is small, starts fast, and adds a fraction of a millisecond per request. The native add-on fallback is not needed.

**Password hashing runs on the host, not in the engine.** Hashing inside WebAssembly took about 800 ms per sign-in against 80 ms natively for the same work, because WebAssembly runs it on one thread without native speedups. The host interface now has a password call. The Node host uses argon2id where the runtime has it built in, and scrypt at the recommended strength otherwise. Every hash names its algorithm and settings, so older hashes are upgraded after the user's next sign-in.

**Session tokens are stored as keyed hashes.** A copy of the database cannot be used to sign in.

## Not yet done, and why

| Item | Reason | Next step |
| --- | --- | --- |
| Broadcast a split-key transaction on a testnet | The build environment cannot reach testnet nodes, and the new wallet needs test funds from a faucet | Run `testnet-send` as shown below, then record the explorer link here |
| Wallet support inside the WebAssembly engine | Key splitting alone builds to 12.6 MB, which would bring the install close to the 15 MB target | Phase 2: a separate wallet file that loads only when wallets are on, and a slimmer build of the library |
| Outside audit of the key-splitting library | The chosen library has not been audited yet | Required before any wallet holds real value |
| Postgres adapter | Needs a database driver from npm | First task of Phase 1 |
| `npx kingsauth` commands | Planned for Phase 1 with the 5-minute setup gate | Phase 1 |

## Running the key-splitting gate

From the `engine` folder, with the address of a Base Sepolia node:

```sh
go run ./cmd/testnet-send -rpc <Base Sepolia RPC address>
```

The first run creates the wallet, saves its three shares in `.testnet-shares` and prints the wallet address. Send that address a little test ETH from a Base Sepolia faucet, then run the same command again. It signs with the device and app shares, checks the sender, broadcasts and prints the explorer link. Add `-pair app,backup` to prove a different pair of shares can sign for the same wallet. For Ethereum Sepolia, add `-chain ethereum-sepolia` and use a Sepolia node.

Result: *waiting for the first funded run.*

## Needed from Kingsley

1. A GitHub repository for the code.
2. KingsChat developer credentials (client ID and secret) for Phase 1.
3. A run of `testnet-send` on a machine that can reach Base Sepolia, with a little test ETH from a faucet, to close the key-splitting gate.
4. Access to the Espees testnet, with a funded test account, once it is available.
