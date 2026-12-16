# Email and password

People sign up with an email address and a password, then sign in with the same two things. KingsAuth stores the password in a scrambled form no one can read back, rejects passwords that appeared in public data leaks, and slows down anyone who keeps guessing.

```ts
const { data, error } = await client.signUp.email({ name, email, password });
```

It is on by default. You only need email for the extras: password reset and confirming addresses.

## What you'll build

A sign-up form, a sign-in form and a "forgot password" flow.

## Before you start

- A working app ([Quickstart](setup.md)).
- For password reset and email confirmation, a way to send email. Run one command:

  ```sh
  npx kingsauth add email --provider resend
  ```

  It adds this to your auth file, after showing you and asking:

  ```ts
  email: {
    provider: resend({ apiKey: process.env.RESEND_API_KEY }),
    from: process.env.MAIL_FROM,
  },
  ```

  and prints `RESEND_API_KEY=` and `MAIL_FROM=` for you to fill in. For SMTP use `--provider smtp` (it prints `SMTP_URL=` and `MAIL_FROM=`). While you build, `--provider console` prints each email in your terminal and needs nothing. KingsAuth never sends email itself: the provider is your own account with a sending service.

## Steps

1. Sign people up from your screen.

   ```ts
   const { data, error } = await client.signUp.email({ name, email, password });
   ```

2. Sign people in.

   ```ts
   const { data, error } = await client.signIn.email({ email, password });
   ```

3. Add "forgot password". Ask for a link, then set the new password on your reset page.

   ```ts
   await client.password.forgot(email, { redirectTo: "/reset-password" });

   // On /reset-password, read ?token= from the address, then:
   await client.password.reset(token, newPassword);
   ```

4. Optional: confirm addresses. Add `verifyOnSignUp` to `email` in your auth file. Use `true` to send a link, or `"required"` to also block sign-in until the link is used.

   ```ts
   email: { /* ... */ verifyOnSignUp: "required" },
   ```

   The link opens `/api/auth/verify-email`. If you would rather show your own page, read the `token` from the link and call `client.email.verify(token)`.

5. Optional: let people change their email. They get a code at the new address, and nothing changes until they enter it.

   ```ts
   await client.email.change("ada@new-address.com");
   await client.email.confirmChange(code); // the code from the new address
   ```

   The old address is told about the change, and every other device is signed out. Changing an email counts as a risky action, so the person needs to have signed in recently. When they have not, you get `step_up_required`: ask for their password and try again with `client.stepUp({ password })`.

## Settings

| Setting | What it does | Default |
| --- | --- | --- |
| `email.password` | Turns email and password sign-in on or off. | `true` |
| `email.verifyOnSignUp` | `true` sends a confirmation link. `"required"` also blocks sign-in until it is used. | off |
| `password.minLength` | The shortest password. Never below 8. | 8 |
| `password.breachCheck` | Checks passwords against known leaks. | on |

## Test it

Sign up with the client, then read the session:

```ts
await client.signUp.email({ name: "Ada", email: "ada@example.com", password: "a long passphrase" });
console.log((await client.session()).data?.user?.email);
```

A password under 8 characters answers `error.code === "weak_password"`. A password found in a known leak answers `breached_password`.

## Behind the scenes

Passwords are hashed with argon2id on the host, not in WebAssembly, because that is much faster. Sign-in answers the same way for a wrong email and a wrong password, so nobody can find out who has an account. Show one message, such as "Wrong email or password", whichever it was. That is on purpose. Resetting a password signs the person out everywhere. Email never makes you wait: KingsAuth answers before the email provider does, so a slow answer cannot reveal who has an account.

## Next steps

- [Email codes and links](email-codes-and-magic-links.md): sign in with no password.
- [Two-step verification](two-step-verification.md): add a second step.
- [Routes](routes.md#email-and-password): every route and answer.
