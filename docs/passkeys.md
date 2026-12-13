# Passkeys

A passkey lets a person sign in with a fingerprint, a face or a device PIN. There is no password to type or steal. The person's phone or laptop makes a secret key tied to your site and unlocks it with their fingerprint, face or PIN. Many devices sync passkeys through the person's own account, so a new phone can use them too.

```js
passkey: { enabled: true },
```

## What you'll build

An "Add a passkey" button on the account page and a "Sign in with a passkey" button on the sign-in page.

## Before you start

- A working app ([Quickstart](setup.md)).
- A site served over HTTPS (or `localhost` while you build). Passkeys need it.
- Decide your `rpId` once. It is the domain passkeys belong to, such as `example.com`. Changing it later makes every existing passkey stop working.

## Steps

The code on this page uses a small `post` helper that sends JSON. It is [shown on the Basic usage page](basic-usage.md#a-small-helper-used-on-these-pages).

1. Turn it on.

   ```js
   passkey: { enabled: true, rpId: "example.com", rpName: "My App" },
   ```

2. Add a passkey, while signed in. Your screen asks KingsAuth for options, asks the browser to make the passkey, then sends the result back.

   ```ts
   const { options } = await post("/api/auth/passkey/register/options", {});
   const credential = await navigator.credentials.create({
     publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options),
   });
   await post("/api/auth/passkey/register/verify", { credential: credential.toJSON() });
   ```

3. Sign in with the passkey.

   ```ts
   const { options } = await post("/api/auth/passkey/authenticate/options", {});
   const credential = await navigator.credentials.get({
     publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options),
   });
   await post("/api/auth/passkey/authenticate/verify", { credential: credential.toJSON() });
   ```

## Test it

Sign in with another method, add a passkey, sign out, then sign in with the passkey. `GET /api/auth/passkeys` lists the passkeys on the account.

## Behind the scenes

The device keeps the private key. KingsAuth keeps the public key and checks a fresh signature each time. It also checks the challenge, the origin and a counter. A counter that goes backwards suggests a copied key, so the sign-in is refused and an audit event is written.

## Next steps

- [Two-step verification](two-step-verification.md): use a passkey as a second step.
- [Security model](security-model.md): why passkeys are safest.
- [Routes](routes.md#passkeys): every passkey route.
