# Two-step verification

Two-step verification asks for a second proof after the first one: a code from an authenticator app, a backup code, or a passkey. Each person chooses to turn it on for their own account.

```js
twoFactor: { enabled: true },
```

## What you'll build

A "Turn on two-step verification" screen, and a code box on your sign-in page.

## Before you start

A working app with at least one sign-in method ([Quickstart](setup.md)).

## Steps

The code on this page uses a small `post` helper that sends JSON. It is [shown on the Basic usage page](basic-usage.md#a-small-helper-used-on-these-pages).

1. Turn it on in your auth file.

   ```js
   twoFactor: { enabled: true, issuer: "My App" },
   ```

2. Let a signed-in person set up an authenticator app. Show them the secret or a QR code made from `uri`, then confirm with the first code.

   ```ts
   const { secret, uri } = await post("/api/auth/two-factor/totp/setup", {});
   const { backupCodes } = await post("/api/auth/two-factor/totp/enable", { code });
   ```

   Show the ten backup codes once. Tell people to save them.

3. On sign-in, check for the second step.

   ```ts
   const body = await (await post("/api/auth/sign-in/email", { email, password })).json();
   if (body.twoFactorRequired) {
     await post("/api/auth/two-factor/verify", { code });
   }
   ```

## Test it

Turn it on for your own account, sign out and sign in. The first step answers `twoFactorRequired`. Send a current code and you get your session.

## Behind the scenes

Codes follow the standard every authenticator app uses: six digits, a new one every 30 seconds. KingsAuth never accepts the same code twice. After the first step, the person has 5 minutes and 5 tries. KingsAuth emails the person whenever two-step verification is turned on or off.

If you ever change `KINGSAUTH_SECRET`, everyone's saved two-step setup stops working. Keep it backed up, and do not change it once people have set up two-step verification. People then use a backup code or a passkey and set up the app again.

## Next steps

- [Passkeys](passkeys.md): use one as the second step.
- [Users and sessions](users-and-sessions.md): how step-up works.
- [Routes](routes.md#two-step-verification): every route.
