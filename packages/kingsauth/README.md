# kingsauth

KingsAuth is a framework-agnostic authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone. It runs on your app's server in any framework, keeps user data in your own Postgres database, and ships no UI components: you build your own screens.

```sh
npx kingsauth init --yes
npx kingsauth migrate
npx kingsauth doctor
```

`init` finds your framework, writes your auth file and mounts KingsAuth at `/api/auth/*`. Then sign people up from your own screens:

```js
await fetch("/api/auth/sign-up/email", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email, password, name }),
});
```

What is included:

- Email and password, email verification, 6-digit email codes, magic links and password reset, with your own mailer
- Sign-in with any OAuth 2.0 provider, with PKCE
- Rate limits and a breach check for passwords
- Adapters for node-postgres, Prisma, Drizzle and TypeORM
- `npx kingsauth init | migrate | generate | doctor | secret`

The full documentation is in this package's `docs` folder: start with `docs/setup.md`. AI agents can read `docs/llms.txt`.

The SDK is Apache-2.0. The engine is free to use but may not be copied, changed or resold.
