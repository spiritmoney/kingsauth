# @kingsauth/enterprise

The optional enterprise add-on for KingsAuth. It carries one file, the enterprise engine, and does nothing until you install it next to the core package and turn it on:

```sh
npm install @kingsauth/enterprise
```

```ts
kingsAuth({ /* ... */ enterprise: { enabled: true } });
```

If `enterprise` is turned on and this package is not installed, KingsAuth stops at start-up and tells you which package to install. See `docs/packages.md` in the repository.

Licences: the code is Apache-2.0 (`LICENSE`). The engine file is free to use but not to copy, change or resell (`LICENSE-ENGINE`).
