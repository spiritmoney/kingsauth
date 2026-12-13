# Projects and keys

A **project** is one app. Each project has its own key, its own usage and its own plan. Your server uses the key to tell the wallet service which project it is.

```sh
KINGSAUTH_PROJECT_KEY=kwp_...
```

## What you'll build

A project with a key in your server's environment, and a spare key ready for changeovers.

## Before you start

A dashboard account ([The dashboard](dashboard.md)).

## Steps

1. Create a project. The key made with it is shown once.
2. Put the key in your server's environment, and in `wallets.projectKey`.

   ```js
   wallets: {
     projectKey: process.env.KINGSAUTH_PROJECT_KEY,
     entitlementUrl: process.env.KINGSAUTH_WALLET_SERVICE,
     chains: { /* as in the wallets guide */ },
   },
   ```

3. Add more keys when you need them, for example one for staging and one for production. Revoke a key at once if it leaks.
4. Run `npx kingsauth migrate` once. It adds the tables for the plan and for usage waiting to be counted.

## Test it

```sh
npx kingsauth doctor
```

`doctor` warns if the project key reaches a front-end bundle.

## Behind the scenes

Keep the key on the server only. If a key is lost, make a new one. The old one stops working at once. A project can have up to 20 added keys. A project owner can also switch a project off with the kill switch, which stops new wallet sends until it is turned back on.

## Next steps

- [Usage and plans](usage-and-plans.md): see what the key has counted.
- [Give users wallets](wallets.md): use the key.
- [The wallet service](wallet-service/README.md): the routes behind this page.
