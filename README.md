# KingsAuth

A framework-agnostic, universal authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone. KingsAuth runs on the server of any app in any framework. It does not ship UI components: developers build their own screens.

## Repository

| Folder | What it holds |
| --- | --- |
| `engine/` | The engine in Go, compiled to WebAssembly. `hostapi/` is the contract with the host |
| `packages/kingsauth/` | The npm package: loader, handler, adapters, password hashing, tests and benchmarks |
| `mpc/` | Key splitting for wallets, in Rust |
| `docs/` | How to set up and use KingsAuth, plus `llms.txt` for AI agents |
| `docs/phase-0/` | Phase 0 report and threat model |
| `contracts/`, `services/`, `packages/cli/`, `apps/playground/` | Placeholders for later phases |

## Working on it

Needs Go 1.25, Node 22.6 or later, and Rust.

```sh
# engine tests
cd engine && go test -race ./...

# build the engine into the package, then run the package tests
cd packages/kingsauth && ./scripts/build-engine.sh && node --test test/*.test.ts

# Phase 0 measurements
node bench/bench.ts

# key splitting
cd mpc && cargo test
```

## Using it

```sh
npx kingsauth init --yes
npx kingsauth migrate
npx kingsauth doctor
```

The full guide is in [docs/](docs/README.md): [setup](docs/setup.md), [configuration](docs/config.md), [routes](docs/routes.md), [error codes](docs/errors.md) and [the command line](docs/cli.md). AI agents can start from [docs/llms.txt](docs/llms.txt).

## Licence

The engine is free to use but may not be copied, changed or resold. The SDK is Apache-2.0.
