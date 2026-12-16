# Two-step verification

Two-step verification asks for a second proof after the first one: a code from an authenticator app, a backup code, or a passkey. Each person chooses to turn it on for their own account.

```ts
const { data } = await client.twoStep.enable(); // { qrCodeUri, secret }
```

## What you'll build

A "Turn on two-step verification" screen, and a code box on your sign-in page.

## Before you start

A working app with at least one sign-in method ([Quickstart](setup.md)). Two-step verification emails people when it is turned on or off, so set up [email](email-and-password.md#before-you-start) first.

## Steps

1. Turn it on with one command. It shows you the change and asks before it writes.

   ```sh
   npx kingsauth add two-step
   ```

   It adds this to your auth file and prints no values to fill in:

   ```ts
   twoStep: {},
   ```

   The name in the person's authenticator app is your app's name. Set `twoStep: { appName: "My App" }` to choose it.
2. Let a signed-in person set up an authenticator app. Show `qrCodeUri` as a QR code, or show `secret` to type in, then confirm with the first code.

   ```ts
   const { data } = await client.twoStep.enable();
   // data.qrCodeUri, data.secret

   const { data: done } = await client.twoStep.confirm(code);
   // done.backupCodes: ten codes
   ```

   Show the ten backup codes once. Tell people to save them.

3. Handle the second step on sign-in. The simplest way is one function for the whole app:

   ```ts
   const client = createClient({
     onSecondStep: () => openCodeBox(), // your screen; it calls client.twoStep.verify(code)
   });
   ```

   A `signIn` call that needs the second step then waits, and finishes with the signed-in user once `client.twoStep.verify(code)` succeeds. A wrong code keeps it waiting so the person can try again.

   Without `onSecondStep`, `signIn` answers `{ data: { secondStep: true, methods }, error: null }` and you call `client.twoStep.verify(code)` yourself.

4. Let people turn it off.

   ```ts
   await client.twoStep.disable();
   ```

   Turning it off is a risky action, so the person may need to confirm with their password first: see [step-up](users-and-sessions.md).

`twoStep.verify` accepts a six-digit app code or a backup code. For a passkey as the second step, use `client.twoStep.verifyWithPasskey()`.

## Test it

Turn it on for your own account, sign out and sign in. The sign-in waits for the second step. Send a current code and you get your session. A wrong code answers `invalid_two_factor_code`, and the person may try again.

## Behind the scenes

Codes follow the standard every authenticator app uses: six digits, a new one every 30 seconds. KingsAuth never accepts the same code twice. After the first step, the person has 5 minutes and 5 tries. KingsAuth emails the person whenever two-step verification is turned on or off.

If you ever change `KINGSAUTH_SECRET`, everyone's saved two-step setup stops working. Keep it backed up, and do not change it once people have set up two-step verification. People then use a backup code or a passkey and set up the app again.

## Next steps

- [Passkeys](passkeys.md): use one as the second step.
- [Users and sessions](users-and-sessions.md): how step-up works.
- [Routes](routes.md#two-step-verification): every route.
