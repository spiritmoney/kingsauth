# kingsauth

KingsAuth is a framework-agnostic authentication and authorization framework, built first for Loveworld Kingdom developers and open to everyone. It runs on the server of your app, in any framework that speaks web `Request` and `Response`. It ships no UI components: you build your own screens.

```sh
npm install kingsauth
npx kingsauth init
```

```ts
import { kingsAuth } from "kingsauth";

export const auth = kingsAuth({
  baseURL: process.env.KINGSAUTH_BASE_URL!,
  secret: process.env.KINGSAUTH_SECRET!,
  trustedOrigins: [process.env.KINGSAUTH_BASE_URL!],
  database,                               // Postgres is required in production
  emailAndPassword: { enabled: true },
  kingschat: { clientId: process.env.KINGSCHAT_CLIENT_ID! },
});

// Any framework that accepts web Requests: route /api/auth/* to auth.handler
```

Read more in the repository: `docs/reference.md` (routes, errors, settings, commands), `docs/kingschat.md` (sign in with KingsChat) and `docs/packages.md` (the optional enterprise add-on).

Licences: the code is Apache-2.0 (`LICENSE`). The engine file inside is free to use but not to copy, change or resell (`LICENSE-ENGINE`).
