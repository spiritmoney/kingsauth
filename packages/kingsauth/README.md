# kingsauth

KingsAuth is a framework-agnostic authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone. It runs on your app's server in any framework, keeps user data in your own Postgres database, and ships no UI components: you build your own screens.

```sh
npx kingsauth init --yes
npm run dev
```

`init` finds your framework, writes your auth file and mounts KingsAuth at `/api/auth/*`. Then sign people up from your own screens:

```ts
import { createClient } from "kingsauth/client";

const client = createClient();
const { data, error } = await client.signUp.email({ name, email, password });
```

Protect a page or route on your server with one line: `const user = await auth.requireUser(request)`.

What is included:

- Email and password, email verification, 6-digit email codes, magic links and password reset, with your own email provider (`npx kingsauth add email --provider resend`)
- Passkeys and two-step verification, one command each (`add passkeys`, `add two-step`)
- A typed client for your screens (`kingsauth/client`) and one-line route protection for Next.js, Express, Hono, NestJS, SvelteKit, Nuxt and Astro
- Sign-in with any OAuth 2.0 provider, with PKCE, and sign-in with KingsChat
- Rate limits and a breach check for passwords
- Adapters for node-postgres, Prisma, Drizzle and TypeORM
- Enterprise features (SAML, SCIM, OpenID Connect provider, log drains, Sentinel) in the optional add-on package `@kingsauth/enterprise` (placeholder name)
- `npx kingsauth init | add email | add passkeys | add two-step | add wallets | migrate | generate | doctor | secret`

The full documentation is in this package's `docs` folder: start with `docs/setup.md`. AI agents can read `docs/llms.txt`.

The SDK is Apache-2.0. The engine is free to use but may not be copied, changed or resold.

Licences: the code is Apache-2.0 (`LICENSE`); the engine files are free to use but not to copy, change or resell (`LICENSE-ENGINE`).
