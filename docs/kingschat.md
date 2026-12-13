# Sign in with KingsChat

People sign in to your app with the KingsChat account they already have. You give KingsAuth your client ID. It handles the redirect, the code exchange and the checks. You build the button.

```js
kingschat: { clientId: process.env.KINGSCHAT_CLIENT_ID },
```

## What you'll build

A "Sign in with KingsChat" button that sends people to KingsChat and brings them back signed in.

## Before you start

- A working app ([Quickstart](setup.md)).
- A project in the KingsChat developer portal. You need its client ID.

## Steps

1. In the KingsChat developer portal, make a project. Note its client ID, and its API key if you want names, pictures and emails.
2. Register this redirect address: `https://your-app.example/api/auth/callback/kingschat` (your `baseURL` plus `/api/auth/callback/kingschat`). It must be `https`, except on localhost.
3. Add it to your auth file:

```js
kingschat: {
  clientId: process.env.KINGSCHAT_CLIENT_ID,
  apiKey: process.env.KINGSCHAT_API_KEY, // optional, server only
},
```

Or let `init` do it: `npx kingsauth init --kingschat-client-id ID --kingschat-api-key KEY` writes the block above and prints the two values to put in your environment. Run `npx kingsauth doctor` to check it.

4. Send people to `/api/auth/sign-in/kingschat?callbackURL=/dashboard`. They sign in at KingsChat and come back signed in.

## Test it

Open `/api/auth/sign-in/kingschat?callbackURL=/` in your browser. After you sign in at KingsChat, you land back on your app, and `GET /api/auth/session` shows your user.

## Behind the scenes

KingsAuth checks the following.

- The state value is single use, lasts 10 minutes and is tied to the browser with a cookie.
- The token KingsChat returns is checked against KingsChat's published signing keys (RS256), its issuer, your client ID and its expiry. The person's id (`sub`) is what identifies them, never their email.
- Access and refresh tokens are encrypted in your database and never sent to browsers.

## Names, pictures and emails

Only with `apiKey`. An email is saved only when KingsChat says it is verified and no one else uses it. KingsAuth never joins a KingsChat sign-in to an existing account by email: that ends with `account_exists`, and the person signs in the way they did before. People without a saved email have none: mail to them is skipped. If KingsChat refuses profile access (`project_cannot_access_profile`), sign-in still works, without a profile.

## Using the person's KingsChat access token

On the server:

```js
const token = await auth.kingschat.getAccessToken(userId);
```

KingsAuth refreshes it when it is about to expire and keeps the new refresh token. If the KingsChat session has ended it throws an error with the code `kingschat_reauth_required`: ask the person to sign in again.

## Testing the redirect address

The portal's "Test Redirect URL" button posts to the callback with no cookies. KingsAuth answers `400 kingschat_redirect_test`. That means the address is registered and reachable.

## Mobile apps

A mobile app that already has a KingsChat code posts `{"code"}` to `/api/auth/kingschat/code` and gets the session cookie back. See [routes.md](routes.md#post-kingschatcode).

## Errors

Web sign-ins that fail after leaving your site return to `errorCallbackURL?error=<code>`. The codes are in [errors.md](errors.md).

## Next steps

- [Email and password](email-and-password.md): offer another way in.
- [Passkeys](passkeys.md): let people sign in with a fingerprint or face.
- [Routes](routes.md#kingschat-sign-in): the KingsChat routes.
