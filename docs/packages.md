# Packages

KingsAuth ships as two npm packages.

| Package | What it holds | Installed size |
| --- | --- | --- |
| `kingsauth` | The core: handler, adapters, command line, the engine (`engine.wasm`) and the wallet module (`wallet.wasm`, loaded only when you set `wallets`) | 13.8 MB. Always under the 15 MB limit, checked on every change |
| `@kingsauth/enterprise` | The optional add-on with the enterprise engine (`engine-enterprise.wasm`): SAML, SCIM, the OpenID Connect provider, log drains and Sentinel | 6.3 MB |

These names are placeholders until the final names are chosen. They live in one file, `packages/names.json`; change them there and run `node scripts/apply-names.mjs`.

Both packages ship compiled JavaScript with type declarations, so they work from `node_modules` in any Node 22.6+ app.

## Install

Most apps need only the core:

```sh
npm install kingsauth
```

## Turning on the enterprise features

Install the add-on next to the core:

```sh
npm install @kingsauth/enterprise
```

Then configure what you need in your auth file (`saml`, `scim`, `oidcProvider`, `logDrains` or `sentinel`). KingsAuth loads the add-on's engine by itself when one of them is set, in place of the core engine, so it adds nothing to memory when it is not used. Both give the same routes; `GET /api/auth/ok` says `"enterprise": true` when the add-on's engine is the one running.

If you configure one of those features and the add-on is not installed, KingsAuth stops at start-up with a message naming the package to install. If it is installed but you configure none of them, it is never loaded. The privacy toolkit (export, deletion, consent) is part of the core.

Install both packages at the same release. Each carries a checksum of its engine file and refuses to load a file that does not match.

## Licences

Each package carries two licence texts: `LICENSE` (Apache-2.0) for its code, and `LICENSE-ENGINE` for the engine files inside it. The engine is free to use but not to copy, change or resell.
