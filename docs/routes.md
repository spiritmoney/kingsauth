# Routes

Every route lives under your `basePath`, `/api/auth` unless you changed it. Your screens call them with `fetch`; KingsAuth answers with JSON or, for links people click, a redirect.

## Rules for every route

- `POST` bodies are JSON. Send `content-type: application/json`. Routes with no fields, such as sign-out, take an empty body.
- Every `POST` needs an `Origin` header listed in `trustedOrigins`, or it gets `403 origin_not_trusted`. Browsers send it on their own; scripts and `curl` must add it.
- The session travels in a cookie: `kingsauth.session` over `http`, `__Host-kingsauth.session` over `https`. Send requests with `credentials: "include"` when your screens live on another origin.
- Errors always look like this, with a stable `code` from [errors.md](errors.md) and a `message` you can show to people:

  ```json
  { "error": { "code": "invalid_credentials", "message": "The email or password is not right." } }
  ```

- Any route can answer `429 rate_limited`, with a `retry-after` header in seconds.
- Routes that send email answer the same way whether or not the address has an account, so nobody can use them to find out who is registered.
- `callbackURL`, `errorCallbackURL` and `redirectTo` must be a path on your site (such as `/dashboard`) or a full URL on one of your `trustedOrigins`. Anything else gets `400 invalid_callback_url`.

A user in a response looks like this:

```json
{ "id": "k5x...", "email": "ada@example.com", "name": "Ada", "emailVerified": false }
```

## Status

### GET /ok

Checks that KingsAuth is mounted.

```json
200 { "ok": true, "engine": "0.1.0-phase1", "hostInterface": "0.4.0" }
```

## Sessions

### GET /session

Returns the signed-in user, or nulls when nobody is signed in. Reading the session keeps it alive (refreshed at most once a day). `expiresAt` is in milliseconds since the Unix epoch: `new Date(session.expiresAt)` turns it into a date.

```json
200 { "session": { "id": "...", "expiresAt": 1767225600000 }, "user": { ... } }
200 { "session": null, "user": null }
```

### POST /sign-out

Ends the current session and clears the cookie. Works with no session too.

```json
200 { "status": "signed_out" }
```

## Email and password

Needs `emailAndPassword.enabled`.

### POST /sign-up/email

```json
{ "email": "ada@example.com", "password": "a long passphrase", "name": "Ada" }
```

`name` is optional, up to 200 characters.

| Answer | When |
| --- | --- |
| `200 { "user": { ... } }` and a session cookie | The account was created. |
| `200 { "status": "verification_sent" }` | `emailVerification.required` is on: a link was sent, no session yet. Also the answer when the email already has an account; the owner gets an email telling them someone tried. |
| `400 weak_password`, `400 breached_password` | The password was refused. |
| `400 invalid_email`, `400 invalid_name`, `400 bad_request` | The body was not right. |

### POST /sign-in/email

```json
{ "email": "ada@example.com", "password": "a long passphrase" }
```

| Answer | When |
| --- | --- |
| `200 { "user": { ... } }` and a session cookie | Signed in. |
| `401 invalid_credentials` | Wrong email or password. The answer is the same for both. |
| `403 email_not_verified` | `emailVerification.required` is on and the email is not verified. A fresh link was sent. |

## Email verification

Needs a mailer.

### POST /send-verification-email

```json
{ "email": "ada@example.com", "callbackURL": "/welcome" }
```

Sends a link if the account exists and is not verified yet. `callbackURL` is optional. Always answers `200 { "status": "sent" }`.

### GET /verify-email?token=...&callbackURL=...

The link in the email points here. The link lasts 24 hours and works once.

- With `callbackURL`: redirects there when verified, or to `callbackURL?error=invalid_token`.
- Without: answers `200 { "status": "verified" }` or `400 invalid_token`.

## Email codes

Needs `emailOTP.enabled` and a mailer. Codes are 6 digits, last 10 minutes and allow 5 tries. Asking for a new code replaces the old one.

### POST /email-otp/send

```json
{ "email": "ada@example.com", "type": "sign-in" }
```

`type` is `"sign-in"` or `"email-verification"`. Always answers `200 { "status": "sent" }`. For `sign-in`, a code goes to new addresses too, unless `emailOTP.disableSignUp` is on.

### POST /sign-in/email-otp

```json
{ "email": "ada@example.com", "otp": "123456", "name": "Ada" }
```

Signs in, creating the account if it is new (`name` is used then). Receiving the code proves the address, so the email is marked verified.

| Answer | When |
| --- | --- |
| `200 { "user": { ... } }` and a session cookie | Signed in. |
| `400 invalid_otp` | Wrong or expired code. |
| `429 too_many_attempts` | Five wrong tries. The code is gone; ask for a new one. |

### POST /email-otp/verify-email

```json
{ "email": "ada@example.com", "otp": "123456" }
```

Marks the email verified. Answers `200 { "status": "verified" }`, or the same errors as sign-in with a code.

## Magic links

Needs `magicLink.enabled` and a mailer. Links last 15 minutes and work once.

### POST /sign-in/magic-link

```json
{ "email": "ada@example.com", "name": "Ada", "callbackURL": "/dashboard" }
```

`name` and `callbackURL` are optional. Always answers `200 { "status": "sent" }`.

### GET /magic-link/verify?token=...&callbackURL=...

The link in the email points here. Signs in (creating the account if it is new, unless `magicLink.disableSignUp` is on), sets the session cookie and redirects to `callbackURL`, or `/`. A used or expired link redirects to `callbackURL?error=invalid_token`.

## Password reset

Needs `emailAndPassword.enabled` and a mailer.

### POST /request-password-reset

```json
{ "email": "ada@example.com", "redirectTo": "/reset-password" }
```

Emails a link to `redirectTo?token=...`, a page on your site (`/reset-password` if you leave it out). Your page reads the token and asks for the new password. The link lasts 1 hour. Always answers `200 { "status": "sent" }`.

### POST /reset-password

```json
{ "token": "...", "newPassword": "a new long passphrase" }
```

| Answer | When |
| --- | --- |
| `200 { "status": "password_reset" }` | Done. Every session of this user is signed out. The email counts as verified. People who joined with a code or link can set a first password this way. |
| `400 weak_password`, `400 breached_password` | The password was refused. The token still works, so they can try again. |
| `400 invalid_token` | The link was used, has expired, or is not right. |

## Passkeys

Needs `passkey.enabled`. The `options` these routes return are in the JSON form browsers read with `PublicKeyCredential.parseCreationOptionsFromJSON` and `parseRequestOptionsFromJSON`. Send `credential` back exactly as `credential.toJSON()` gives it. See [config.md](config.md#passkeys) for a short example.

### POST /passkey/register/options

Signed in. Starts adding a passkey to the signed-in account. Empty body.

```json
200 { "options": { "challenge": "...", "rp": { "id": "app.example.com", "name": "My App" }, "user": { "id": "...", "name": "ada@example.com", "displayName": "Ada" }, "pubKeyCredParams": [ ... ], "excludeCredentials": [ ... ], ... } }
```

The challenge lasts 5 minutes and works once. `401 unauthorized` when nobody is signed in, `400 passkey_limit` when the account already has 25 passkeys.

### POST /passkey/register/verify

Signed in.

```json
{ "credential": { "id": "...", "rawId": "...", "type": "public-key", "response": { "clientDataJSON": "...", "attestationObject": "...", "transports": ["internal"] } }, "name": "MacBook" }
```

`name` is optional (up to 100 characters; `Passkey` if left out).

| Answer | When |
| --- | --- |
| `200 { "passkey": { "id", "name", "createdAt", "lastUsedAt", "backedUp", "transports" } }` | Added. |
| `400 invalid_passkey` | The passkey did not check out, or the challenge expired or was used. |
| `409 passkey_exists` | This passkey is already registered. |

### POST /passkey/authenticate/options

Starts a passkey sign-in. Empty body. Nobody needs to be signed in, and no email is needed: the passkey says who it belongs to.

```json
200 { "options": { "challenge": "...", "rpId": "app.example.com", "timeout": 300000, "userVerification": "required", "allowCredentials": [] } }
```

### POST /passkey/authenticate/verify

```json
{ "credential": { "id": "...", "rawId": "...", "type": "public-key", "response": { "clientDataJSON": "...", "authenticatorData": "...", "signature": "...", "userHandle": "..." } } }
```

| Answer | When |
| --- | --- |
| `200 { "user": { ... } }` and a session cookie | Signed in. |
| `400 invalid_passkey` | The signature, origin, challenge, user verification or counter did not check out. The server log says which. |
| `400 unknown_passkey` | This passkey is not registered here, or was removed. |

### GET /passkeys

Signed in. Lists the account's passkeys, oldest first. Public keys are never returned.

```json
200 { "passkeys": [{ "id": "...", "name": "MacBook", "createdAt": 1767225600000, "lastUsedAt": 1767312000000, "backedUp": true, "transports": ["internal", "hybrid"] }] }
```

`backedUp` is true for passkeys the device syncs, for example through the person's cloud account.

### POST /passkey/rename

Signed in. `{ "id": "...", "name": "Work laptop" }`. Answers `200 { "passkey": { ... } }`, or `404 not_found` for a passkey that is not this account's.

### POST /passkey/delete

Signed in. `{ "id": "..." }`. Answers `200 { "status": "deleted" }`, or `404 not_found` for a passkey that is not this account's.

## OAuth

Needs `oauthProviders`. `{id}` is the provider's `id`.

### GET /sign-in/oauth/{id}?callbackURL=...&errorCallbackURL=...

Send the browser here (a link or `window.location`, not `fetch`). KingsAuth sets a short-lived state cookie and redirects to the provider. Both query values are optional: `callbackURL` defaults to `/`, `errorCallbackURL` to `callbackURL`. An unknown `{id}` answers `404 not_found`.

### GET /callback/{id}

The provider sends the browser back here. Register `{baseURL}{basePath}/callback/{id}` with the provider.

- Success: sets the session cookie and redirects to `callbackURL`.
- A problem after the person reached the provider: redirects to `errorCallbackURL?error=<code>`, where the code is one of `access_denied` (or another code from the provider), `oauth_token_failed`, `oauth_profile_failed`, `email_missing`, `account_exists`.
- The sign-in did not start in this browser, has expired (10 minutes), or was already used: `400 state_mismatch`.
