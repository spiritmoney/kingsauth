# Email codes and magic links

People sign in with a six-digit code or a link sent to their email. They have no password to remember or lose.

```js
emailOTP: { enabled: true },
magicLink: { enabled: true },
```

## What you'll build

A "Send me a code" form and a "Sign in with a link" button.

## Before you start

You need a working app ([Quickstart](setup.md)) and a **mailer**, the code that sends email. KingsAuth will not start with codes or links on and no mailer. For development use `consoleMailer()` from `kingsauth/plugins`, which prints each email in your terminal.

## Steps

The code on this page uses a small `post` helper that sends JSON. It is [shown on the Basic usage page](basic-usage.md#a-small-helper-used-on-these-pages).

1. Turn on what you want, with a mailer.

   ```js
   import { consoleMailer } from "kingsauth/plugins";

   emailOTP: { enabled: true },
   magicLink: { enabled: true },
   email: { mailer: consoleMailer() },
   ```

2. For codes: ask for a code, then send it back.

   ```ts
   await post("/api/auth/email-otp/send", { email, type: "sign-in" });
   await post("/api/auth/sign-in/email-otp", { email, otp, name });
   ```

3. For links: ask for a link. The person clicks it in their email and lands on your `callbackURL`, signed in.

   ```ts
   await post("/api/auth/sign-in/magic-link", { email, callbackURL: "/dashboard" });
   ```

## Test it

Ask for a code with your own address. Read the code from your terminal (with `consoleMailer`) and send it to `/api/auth/sign-in/email-otp`. You get a session cookie. A wrong code gets `invalid_otp`.

## Behind the scenes

A code lasts 10 minutes and allows 5 tries. A link lasts 15 minutes and works once. Both are stored only as keyed hashes. Receiving the code or link proves the person owns the address, so their email counts as verified. Set `disableSignUp: true` on either to let only existing people use it.

## Next steps

- [Email and password](email-and-password.md): the familiar default.
- [Passkeys](passkeys.md): add a faster, safer sign-in.
- [Config](config.md#email): choose and write your mailer.
