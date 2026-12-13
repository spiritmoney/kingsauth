# KingsAuth

A framework-agnostic, universal authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone. KingsAuth runs on the server of any app in any framework. It does not ship UI components: developers build their own screens.

It signs people in with email and password or with KingsChat, keeps sessions safe, and is built to carry wallets later. Read [docs/reference.md](docs/reference.md) for every route, error and command, [docs/kingschat.md](docs/kingschat.md) to add sign-in with KingsChat, and [docs/packages.md](docs/packages.md) for the two packages. AI agents can start from [llms.txt](llms.txt).

## Repository

| Folder | What it holds |
| --- | --- |
| `engine/` | The engine in Go, compiled to WebAssembly. `hostapi/` is the contract with the host |
| `packages/kingsauth/` | The core npm package: loader, handler, command line, adapters, password hashing, tests and benchmarks |
| `packages/kingsauth-enterprise/` | The optional enterprise add-on, which carries the enterprise engine |
| `packages/names.json` | The one place package names are set. They are placeholders for now |
| `docs/` | Reference, KingsChat guide, packages guide, Phase 0 report and threat model |
| `scripts/` | Name syncing and the installed-size check |

## Working on it

Needs Go 1.24, Node 22.6 or later.

```sh
# engine: vet and race tests
cd engine && go vet ./... && go test -race ./...

# everything else, from the top: install, build both engines and the JavaScript, test
npm install
npm run build
npm test

# measurements and package sizes
node packages/kingsauth/bench/bench.ts
node scripts/size-check.mjs
```

## Using it

```ts
import { kingsAuth } from "kingsauth";

export const auth = kingsAuth({
  baseURL: "https://app.example.com",
  secret: process.env.KINGSAUTH_SECRET!,
  trustedOrigins: ["https://app.example.com"],
  database: postgresAdapter(pool),          // the Postgres adapter is next
  emailAndPassword: { enabled: true },
  kingschat: { clientId: process.env.KINGSCHAT_CLIENT_ID! },
});

// Any framework that accepts web Requests:
//   route /api/auth/* to auth.handler
```

## Licence

The engine is free to use but may not be copied, changed or resold. The SDK is Apache-2.0. See [LICENSE.md](LICENSE.md).
