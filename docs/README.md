# KingsAuth documentation

KingsAuth is a framework-agnostic authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone. It runs on the server of your app, whatever framework you use, and keeps user data in your own Postgres database. It ships no UI components: you build your own screens and call KingsAuth's routes from them.

## Pages

| Page | What it covers |
| --- | --- |
| [setup.md](setup.md) | From an empty app to working sign-in, by hand or with an AI agent |
| [config.md](config.md) | Every option in your auth file |
| [routes.md](routes.md) | Every route under `/api/auth`, with request and response |
| [errors.md](errors.md) | Every error code, what it means and what to do |
| [permissions.md](permissions.md) | Organizations, roles, your own rules and API keys, walked through |
| [wallet-service/README.md](wallet-service/README.md) | The optional hosted service: project keys, plans, counting, paying; [runbook](wallet-service/runbook.md) for operators |
| [wallets.md](wallets.md) | Testnet wallets with the key split three ways, and `kingsauth/client` |
| [kingschat.md](kingschat.md) | Sign in with KingsChat |
| [packages.md](packages.md) | The core package and the optional enterprise add-on |
| [cli.md](cli.md) | `npx kingsauth init`, `migrate`, `generate`, `doctor`, `secret` |
| [llms.txt](llms.txt) | A short map of these pages for AI agents |

## The short version

```sh
npx kingsauth init --yes
npx kingsauth migrate
npx kingsauth doctor
```

`init` finds your framework in `package.json`, writes your auth file and mounts KingsAuth at `/api/auth/*`. `migrate` creates KingsAuth's tables. `doctor` checks that everything is in place.

Then, from your own sign-up screen:

```js
await fetch("/api/auth/sign-up/email", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email, password, name }),
});
```

The browser now holds a session cookie, and `GET /api/auth/session` returns the signed-in user.
