# KingsAuth

A framework-agnostic, universal authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone. KingsAuth runs on the server of any app in any framework. It does not ship UI components: developers build their own screens.

## Repository

| Folder | What it holds |
| --- | --- |
| `engine/` | The engine in Go, compiled to WebAssembly. `hostapi/` is the contract with the host |
| `packages/kingsauth/` | The npm package: loader, handler, adapters, password hashing, tests and benchmarks |
| `packages/kingsauth-enterprise/` | The optional add-on that carries the enterprise engine (SAML, SCIM and more) |
| `services/wallet/` | The hosted wallet service |
| `apps/dashboard/`, `apps/docs/` | The developer dashboard and the docs website. `npm run dev` runs them with the wallet service on your machine |
| `docs/` | How to set up and use KingsAuth, plus `llms.txt` for AI agents |
| `docs/phase-0/` | Phase 0 report and threat model |

## Working on it

Needs Go 1.25 and Node 22.6 or later.

```sh
# engine tests
cd engine && go test -race ./...

# build both packages (the engines too), then run all package tests
npm install && npm run build && npm test

# installed size of each package, and the package names check
node scripts/size-check.mjs && node scripts/apply-names.mjs --check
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
