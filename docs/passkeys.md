# Passkeys

A passkey lets a person sign in with a fingerprint, a face or a device PIN. There is no password to type or steal. The person's phone or laptop makes a secret key tied to your site and unlocks it with their fingerprint, face or PIN. Many devices sync passkeys through the person's own account, so a new phone can use them too.

```ts
await client.passkey.add();      // while signed in
await client.signIn.passkey();   // on the sign-in page
```

## What you'll build

An "Add a passkey" button on the account page and a "Sign in with a passkey" button on the sign-in page.

## Before you start

- A working app ([Quickstart](setup.md)).
- A site served over HTTPS (or `localhost` while you build). Passkeys need it.
- Decide your domain once. It is the site passkeys belong to, such as `example.com`. Changing it later makes every existing passkey stop working.

## Steps

1. Turn it on with one command. It shows you the change and asks before it writes.

   ```sh
   npx kingsauth add passkeys --domain example.com
   ```

   It adds this to your auth file and prints no values to fill in:

   ```ts
   passkeys: {
     domain: "example.com",
   },
   ```

   Add `--app-name "My App"` to also set the name people see in the passkey prompt. While you build, use `--domain localhost`.

2. Add a passkey, while signed in. The browser asks the person to confirm with their fingerprint, face or PIN.

   ```ts
   const { data, error } = await client.passkey.add();
   ```

3. Sign in with a passkey.

   ```ts
   const { data, error } = await client.signIn.passkey();
   ```

4. Show and remove passkeys on the account page.

   ```ts
   const { data } = await client.passkey.list();       // data.passkeys: [{ id, name, createdAt, lastUsedAt }]
   await client.passkey.remove(id);
   ```

The client talks to the browser for you. These errors are the ones to show a message for:

| `error.code` | Meaning |
| --- | --- |
| `passkey_unsupported` | This browser or device cannot make passkeys. |
| `passkey_cancelled` | The person closed the prompt. Show nothing, or a gentle "Try again". |
| `passkey_exists` | This device already has a passkey for the account. |
| `passkey_failed` | The check failed. Try again or use another sign-in. |

## Settings

| Setting | What it does |
| --- | --- |
| `passkeys.domain` | Required. Your site's host, or a parent domain of it. In production it must match your `baseURL` or KingsAuth refuses to start. |
| `passkeys.appName` | The name shown in the passkey prompt. |
| `passkeys.userVerification` | `"required"` always asks for a fingerprint, face or PIN. `"preferred"` is the default. |

## Test it

Sign in another way, add a passkey, sign out, then sign in with the passkey. `client.passkey.list()` shows it. Adding a passkey also emails the person, so they notice one they did not add.

## Behind the scenes

The device keeps the private key. KingsAuth keeps the public key and checks a fresh signature each time. It also checks the challenge, the origin and a counter. A counter that goes backwards suggests a copied key, so the sign-in is refused and an audit event is written. A passkey cannot be used on a look-alike site, because the browser ties it to your domain.

## Next steps

- [Two-step verification](two-step-verification.md): use a passkey as a second step.
- [Security model](security-model.md): why passkeys are safest.
- [Routes](routes.md#passkeys): every passkey route.
