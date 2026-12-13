# Phase 0 report

Phase 0 sets the foundations for KingsAuth, the framework-agnostic authentication and authorization framework built first for Loveworld Kingdom developers. It answers two questions before any feature work: can the engine run as WebAssembly inside the package fast enough, and can wallet keys be split and used to sign a transaction.

## Gate status

| Gate | Result |
| --- | --- |
| WebAssembly or native add-ons decided | **Passed. WebAssembly.** All three targets met with a wide margin |
| Key splitting signs a testnet transaction | **Not yet.** The library choice is open (see CLAUDE.md). The first Rust contract was unused and has been removed; key splitting starts afresh once the library is chosen |

Phase 1 can start on sign-in now. The key-splitting gate stays open and must pass before Phase 2 starts wallet work.

## What was built

- **Host interface v0.2.** The engine's only path to the outside world: store, outbound HTTP, mail, password hashing, clock, random bytes and logging.
- **Engine skeleton in Go.** Configuration checks that refuse to start when something is missing, and five routes: health check, email sign-up, email sign-in, current session, sign-out.
- **WebAssembly bridge.** The engine runs inside the package and calls back into JavaScript for every piece of I/O.
- **The `kingsauth` package.** `kingsAuth()` returns a standard `(Request) => Response` handler that any framework can mount at `/api/auth/*`, plus `getSession()` for server code, an adapter for Node's built-in HTTP server, and an in-memory store for tests.
- **Engine checksum.** The package refuses to load an engine file that differs from the one released.
- **Threat model v0.** See [threat-model.md](threat-model.md).

## Measurements

Measured on Node 22 with two CPU cores. Full results are in `packages/kingsauth/bench/results.json`.

| Measure | Target | Result |
| --- | --- | --- |
| Installed size | under 15 MB | **4.2 MB** (engine 4.3 MB, 1.2 MB compressed) |
| Cold start, from import to first response | under 300 ms | **63 ms** median, 78 ms at the 95th percentile |
| Added time per request | under 5 ms | **0.23 ms** for a session lookup (0.26 ms total against 0.02 ms for a bare handler) |
| Sign-in | | **about 340 ms**, almost all of it deliberate password hashing |

These were re-measured after sign-in with KingsChat and the package split were added.

## Decisions made in this phase

**The engine ships as WebAssembly.** It is small, starts fast, and adds a fraction of a millisecond per request. The native add-on fallback is not needed.

**Password hashing runs on the host, not in the engine.** Hashing inside WebAssembly took about 800 ms per sign-in against 80 ms natively for the same work, because WebAssembly runs it on one thread without native speedups. The host interface now has a password call. The Node host uses argon2id where the runtime has it built in, and scrypt at the recommended strength otherwise. Every hash names its algorithm and settings, so older hashes are upgraded after the user's next sign-in.

**Session tokens are stored as keyed hashes.** A copy of the database cannot be used to sign in.

## Not yet done, and why

| Item | Reason | Next step |
| --- | --- | --- |
| Key splitting signs a testnet transaction | The library choice (DKLs23 and FROST) is not made yet | Choose and record the library, wire it into `engine/wallet`, sign on an EVM testnet first |
| Postgres adapter | Needs a database driver from npm | First task of the rest of Phase 1 |
| `npx kingsauth init` and `doctor` | Started: both exist with the KingsChat options. `migrate` and `generate` wait for the Postgres adapter | Rest of Phase 1 |

## Needed from Kingsley

1. A GitHub repository for the code.
2. KingsChat developer credentials (a client ID and, for profiles, an API key) to try sign-in against the real KingsChat. The tests use a fake KingsChat that covers every success and error case.
3. Access to the Espees testnet, with a funded test account, for the key-splitting gate.

## Since this report

Sign in with KingsChat, the `init`, `doctor` and `secret` commands, and the split into a core package and an optional enterprise add-on are built. See [../kingschat.md](../kingschat.md), [../packages.md](../packages.md) and the [changelog](../../CHANGELOG.md). The threat model's KingsChat section is now filled in with what was built.
