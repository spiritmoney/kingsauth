# Email and password

People sign up with an email address and a password, then sign in with the same two things. KingsAuth stores the password in a scrambled form no one can read back, rejects passwords that appeared in public data leaks, and slows down anyone who keeps guessing.

```js
emailAndPassword: { enabled: true },
```

## What you'll build

A sign-up form, a sign-in form and a "forgot password" flow.

## Before you start

- A working app ([Quickstart](setup.md)).
- A mailer, if you want password reset or email verification. A **mailer** is the code that sends your email. For development, `consoleMailer()` prints emails in your terminal.

## Steps

The code on this page uses a small `post` helper that sends JSON. It is [shown on the Basic usage page](basic-usage.md#a-small-helper-used-on-these-pages).

1. Turn it on in your auth file, with a mailer.

   ```js
   import { consoleMailer } from "kingsauth/plugins";

   export const auth = kingsAuth({
     // ...
     emailAndPassword: { enabled: true },
     email: { mailer: consoleMailer() },
   });
   ```

2. Sign people up from your screen.

   ```ts
   await fetch("/api/auth/sign-up/email", {
     method: "POST",
     headers: { "content-type": "application/json" },
     body: JSON.stringify({ email, password, name }),
   });
   ```

3. Sign people in.

   ```ts
   await fetch("/api/auth/sign-in/email", {
     method: "POST",
     headers: { "content-type": "application/json" },
     body: JSON.stringify({ email, password }),
   });
   ```

4. Add "forgot password". Ask for a link, then set the new password on your reset page.

   ```ts
   await post("/api/auth/request-password-reset", { email, redirectTo: "/reset-password" });
   // On /reset-password, read ?token= and then:
   await post("/api/auth/reset-password", { token, newPassword });
   ```

5. Optional: ask people to verify their email. Set `emailVerification: { sendOnSignUp: true, required: true }`.

## Test it

Sign up with `curl`, then read the session:

```sh
curl -i http://localhost:3000/api/auth/sign-up/email \
  -H 'origin: http://localhost:3000' -H 'content-type: application/json' \
  -d '{"email":"ada@example.com","password":"a long passphrase","name":"Ada"}'
```

You get `200` and a session cookie. A password under 8 characters gets `weak_password`. A password found in a known leak gets `breached_password`.

## Behind the scenes

Passwords are hashed with argon2id on the host, not in WebAssembly, because that is much faster. Sign-in answers the same way for a wrong email and a wrong password, so nobody can find out who has an account. Show one message, such as "Wrong email or password", whichever it was. That is on purpose. Resetting a password signs the person out everywhere.

## Next steps

- [Email codes and magic links](email-codes-and-magic-links.md): sign in with no password.
- [Two-step verification](two-step-verification.md): add a second step.
- [Routes](routes.md#email-and-password): every route and answer.
