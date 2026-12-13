# Sign in with KingsChat

KingsAuth lets people sign in to your app with their KingsChat account. You give it a client ID from the KingsChat developer portal. It does the rest on your server: the redirect, the checks, the account and the session. You build the button.

## Set it up

1. In the KingsChat developer portal, create your app and copy its **client ID**. If you want names, emails and pictures, also copy the **API key**.
2. Register this exact address as the app's redirect URL, using your own domain:

   ```
   https://app.example.com/api/auth/callback/kingschat
   ```

   KingsChat sends every sign-in back to that one address, and it cannot be changed per request. The path must match exactly.
3. Run `npx kingsauth init --kingschat-client-id YOUR_ID`, or add this to `auth.ts` yourself:

   ```ts
   kingsAuth({
     // ...
     kingschat: {
       clientId: process.env.KINGSCHAT_CLIENT_ID!,
       apiKey: process.env.KINGSCHAT_API_KEY, // optional: unlocks the profile
     },
   });
   ```

4. Run `npx kingsauth doctor`. It checks the client ID is set and the callback address is https, or localhost for local work.
5. In the portal, press **Test Redirect URL**. It posts `origin=kingschat-redirect-url-test` with no cookies. KingsAuth answers with the error code `kingschat_redirect_test` and a message saying the address is reachable. That means it is registered correctly. Nobody is signed in by this check.

KingsChat must reach your callback, so for local work use `http://localhost` (browsers accept the sign-in cookie there) or a tunnel with https.

## On the web

Send the browser to the start route. It redirects to KingsChat and, when the person is done, KingsChat sends them back and KingsAuth signs them in.

```html
<a href="/api/auth/sign-in/kingschat?callbackURL=/dashboard">Continue with KingsChat</a>
```

- `callbackURL` is where to land afterwards. It must be a path on your app, or an address on one of your `trustedOrigins`. Anything else lands on `/`.
- `forceLogin=true` makes KingsChat ask for a login even if the person is already signed in there.

If something goes wrong, the browser lands on a JSON error with a code from [reference.md](reference.md). Show your own page for the codes you care about.

## In a mobile app

The native KingsChat SDKs give your app a code. Send it to your server:

```
POST /api/auth/kingschat/code
{ "code": "..." }
```

KingsAuth exchanges it and checks it exactly as on the web, then returns `{ user }` and sets the session cookie. Native apps send no `Origin` header, which is fine. A browser from a site that is not in `trustedOrigins` is refused.

## What KingsAuth does for you

- **State.** Each sign-in carries a random, single-use `origin` value (KingsChat's name for state) that lasts 10 minutes. It is kept in a cookie and checked when KingsChat calls back. KingsChat has no PKCE and no client secret, so this check is what stops a forged callback. The cookie is `SameSite=None; Secure; HttpOnly` and limited to the callback path, because KingsChat's callback is a cross-site post.
- **One-hour codes, used at once.** The code is exchanged the moment it arrives, and never stored.
- **Token checks.** The access token is an RS256 token. KingsAuth checks its signature against KingsChat's published certificates (cached for 24 hours, and fetched once more if a new key id appears), that the issuer is `kingschat`, that it was issued to your client ID, and that it has not expired. The expiry is in milliseconds. The `aud` field holds scopes and is ignored.
- **The user.** The token's `sub` is the stable KingsChat user id. It is the only thing used to find a user again.
- **The profile**, only if you set `apiKey`: name, email and picture are saved. If KingsChat says your project cannot read profiles (`project_cannot_access_profile`), KingsAuth logs a warning and signs the person in without it.
- **Email is never enough.** A KingsChat email is kept only when KingsChat marks it verified and no one else in your user data has it. A KingsChat sign-in never joins an existing account just because the emails match.
- **Tokens stay private.** KingsChat access and refresh tokens are encrypted in your database with a key made from your `secret`. They are never sent to the browser and never logged. Changing `secret` makes saved tokens unreadable, so people would sign in with KingsChat again.

## Using the user's KingsChat token on your server

```ts
const token = await auth.kingschat.getAccessToken(user.id);
```

It returns a working access token, refreshing it first if it is about to expire. KingsChat may replace the refresh token when it refreshes; KingsAuth always saves the new one. If the person's KingsChat session has ended, it throws an error with the code `kingschat_reauth_required` and they need to sign in again. Never send this token to the browser.

## If something fails

| You see | What it means |
| --- | --- |
| `kingschat_redirect_test` | The portal's test button reached you. This is the good outcome of that test |
| `kingschat_state_mismatch` | The sign-in started in another browser, the cookie was blocked, or it was already used. Make sure your site is https and the cookie is not being stripped by a proxy |
| `kingschat_invalid_client` | Check `clientId` against the portal |
| `kingschat_code_rejected` | The code was old or already used. Start again |
| `kingschat_token_invalid` | The token failed a check. The log says which one |
| `kingschat_unavailable` | KingsChat could not be reached. Try again |

## Settings you will rarely need

`kingschat` also accepts `loginPath` (defaults to `/login`; KingsChat's docs also show `/log-in`), `accountsURL` and `connectURL`, for tests or if KingsChat changes its addresses.
