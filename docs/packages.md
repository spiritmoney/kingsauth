# Packages

KingsAuth ships as two npm packages.

| Package | What it holds | Installed size |
| --- | --- | --- |
| `kingsauth` | The core: handler, adapters, command line and the core engine (`engine.wasm`) | 4.2 MB. Always under the 15 MB limit, checked on every change |
| `@kingsauth/enterprise` | The optional enterprise add-on and its engine (`engine-enterprise.wasm`) | 4.1 MB |

These names are placeholders until the final names are chosen. They live in one file, `packages/names.json`; change them there and run `node scripts/apply-names.mjs`.

## Install

Most apps need only the core:

```sh
npm install kingsauth
```

## Turning on the enterprise add-on

Install the add-on next to the core, then turn it on in `auth.ts`:

```sh
npm install @kingsauth/enterprise
```

```ts
kingsAuth({
  // ...
  enterprise: { enabled: true },
});
```

The core loads the add-on only when it is both installed and turned on. If it is turned on but not installed, KingsAuth stops at start-up with a message naming the package to install. If it is installed but not turned on, it is never loaded.

The add-on's engine is loaded in place of the core engine, not beside it, so it adds nothing to memory when it is not used. Both give the same routes; `GET /api/auth/ok` reports which edition is running.

## Licences

Each package carries two licence texts: `LICENSE` (Apache-2.0) for its code, and `LICENSE-ENGINE` for the engine file inside it. The engine is free to use but not to copy, change or resell. See [LICENSE.md](../LICENSE.md).
