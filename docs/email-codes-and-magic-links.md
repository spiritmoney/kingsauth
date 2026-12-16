# Email codes and links

People sign in with a six-digit code or a link sent to their email. They have no password to remember or lose.

```ts
await client.signIn.code.send(email);
const { data, error } = await client.signIn.code.verify(email, code);
```

## What you'll build

A "Send me a code" form and a "Sign in with a link" button.

## Before you start

You need a working app ([Quickstart](setup.md)) and a way to send email:

```sh
npx kingsauth add email --provider resend --with codes,links
```

This writes your `email` settings with codes and links turned on, and prints the two values to fill in (`RESEND_API_KEY=` and `MAIL_FROM=`). Use `--provider smtp` for any SMTP server, or `--provider console` to print emails in your terminal while you build. [Email and password](email-and-password.md#before-you-start) shows what it writes. KingsAuth never sends email itself.

## Steps

1. For codes: ask for a code, then send it back.

   ```ts
   await client.signIn.code.send(email);
   const { data, error } = await client.signIn.code.verify(email, code);
   ```

   The answer is the same whether or not the address has an account, so nobody can use the form to find out who is registered. A code for a new address makes a new account, with the name you pass: `client.signIn.code.verify(email, code, { name })`.

2. For links: ask for a link. The person opens it in their email and lands on your `callbackURL`, signed in.

   ```ts
   await client.signIn.link(email, { callbackURL: "/dashboard" });
   ```

   `callbackURL` must be a path on your site or an address in `trustedOrigins`.

3. Optional: tune them in your auth file.

   ```ts
   email: {
     // ...
     codes: { expiresInSeconds: 300, attempts: 3, signUp: false },
     links: { expiresInSeconds: 900 },
   },
   ```

   `signUp: false` lets only people who already have an account use codes (or links).

## Settings

| Setting | What it does | Default |
| --- | --- | --- |
| `email.codes` | `true` turns codes on. Or an object to tune them. | off |
| `email.codes.expiresInSeconds` | How long a code works. | 300 (5 minutes) |
| `email.codes.attempts` | Wrong tries before a new code is needed. | 3 |
| `email.links` | `true` turns links on. Or an object to tune them. | off |
| `email.links.expiresInSeconds` | How long a link works. | 900 (15 minutes) |
| `signUp: false` | On either: only existing accounts can use it. | new accounts allowed |

## Test it

Ask for a code with your own address. With `--provider console`, read the code from your terminal and send it to `client.signIn.code.verify`. You get a session. A wrong code answers `invalid_otp`, and after the allowed tries `too_many_attempts`: ask for a new code.

## Behind the scenes

A code works for 5 minutes and allows 3 tries, so a guess has a 3 in a million chance. A link works once. Both are stored only as keyed hashes, so a copy of your database holds nothing that can be used. Receiving the code or link proves the person owns the address, so their email counts as verified. Asking for a new code replaces the old one.

The emails use your app's name and, when you give one, your logo (`email.logoURL`). They come as plain HTML with a text version. To change the wording or design of any email, see [Emails](config.md#the-built-in-emails).

## Next steps

- [Email and password](email-and-password.md): the familiar default.
- [Passkeys](passkeys.md): add a faster, safer sign-in.
- [Config](config.md#email): every email setting.
