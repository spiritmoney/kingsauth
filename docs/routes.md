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
200 { "ok": true, "engine": "0.1.0-phase1", "hostInterface": "0.10.0", "enterprise": false }
```

## Sessions

### GET /session

Returns the signed-in user, or nulls when nobody is signed in. Reading the session keeps it alive (refreshed at most once a day). `expiresAt` is in milliseconds since the Unix epoch: `new Date(session.expiresAt)` turns it into a date.

```json
200 { "session": { "id": "...", "expiresAt": 1767225600000, "stepUpAt": 1767225000000, "stepUpFresh": true }, "user": { ... } }
200 { "session": null, "user": null }
```

With [Sentinel](config.md#sentinel) on, `session` also has `risk: { "flagged": false, "reasons": [] }`. When `flagged` is true the step-up is not fresh until the person confirms; `reasons` can hold `impossible_travel`, `credential_stuffing_address`, `browser_changed` and `location_jump`.

`stepUpFresh` is true when the person confirmed it was them (by signing in, or with [step-up](#step-up)) within the last 10 minutes, or your `stepUpSeconds`.

### POST /sign-out

Ends the current session and clears the cookie. Works with no session too.

```json
200 { "status": "signed_out" }
```

### GET /sessions

Signed in. Lists the person's sessions that are still live, most recently used first, so they can spot a device that is not theirs.

```json
200 { "sessions": [{ "id": "...", "current": true, "createdAt": 1767225600000, "lastActiveAt": 1767312000000, "expiresAt": 1769817600000, "ipAddress": "203.0.113.7", "userAgent": "Mozilla/5.0 ...", "device": { "browser": "Safari", "os": "macOS", "mobile": false, "label": "Safari on macOS" } }] }
```

`device` is read from the user agent the browser sent. It helps people recognise their devices, but any program can send any user agent, so treat it as a hint.

### POST /sessions/revoke

Signed in. `{ "id": "..." }`. Ends one of the person's sessions: `200 { "status": "revoked" }`. Ending the current session is the same as signing out. Ending any other needs a fresh [step-up](#step-up) (`403 step_up_required`), so someone holding a stolen cookie cannot sign the owner out. `404 not_found` for a session that is not this person's.

### POST /sessions/revoke-others

Signed in, with a fresh step-up. Empty body. Signs out every other device and keeps this one: `200 { "status": "revoked", "count": 2 }`.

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

Needs `emailOTP.enabled` and a mailer. Codes are 6 digits, last 5 minutes and allow 3 tries. Both can be changed with `expiresInSeconds` and `attempts` (see [Email codes and links](email-codes-and-magic-links.md)). Asking for a new code replaces the old one.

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
| `429 too_many_attempts` | Too many wrong tries (3 by default). The code is gone; ask for a new one. |

### POST /email-otp/verify-email

```json
{ "email": "ada@example.com", "otp": "123456" }
```

Marks the email verified. Answers `200 { "status": "verified" }`, or the same errors as sign-in with a code.

## Magic links

Needs `magicLink.enabled` and a mailer. Links last 15 minutes (change it with `expiresInSeconds`) and work once.

### POST /sign-in/magic-link

```json
{ "email": "ada@example.com", "name": "Ada", "callbackURL": "/dashboard" }
```

`name` and `callbackURL` are optional. Always answers `200 { "status": "sent" }`.

### GET /magic-link/verify?token=...&callbackURL=...

The link in the email points here. Signs in (creating the account if it is new, unless `magicLink.disableSignUp` is on), sets the session cookie and redirects to `callbackURL`, or `/`. A used or expired link redirects to `callbackURL?error=invalid_token`.

## Change email

Needs a mailer and a signed-in person who has proven who they are recently (step-up). The address changes only after a code sent to the new address is entered. When it changes, the old address is told and every other session of the person is signed out.

### POST /email/change

```json
{ "newEmail": "ada@new-example.com" }
```

Sends a code to the new address. It lasts as long as other email codes and allows the same number of tries. Always answers `200 { "status": "sent" }`, whether or not another account already has that address. `400 same_email` when it is the address they already have; `403 step_up_required` when the sign-in is not fresh.

### POST /email/change/confirm

```json
{ "code": "123456" }
```

| Answer | When |
| --- | --- |
| `200 { "status": "changed", "user": { ... } }` | The address is changed and counts as verified. Other sessions are signed out. |
| `400 invalid_otp` | Wrong or expired code, or somebody else took the address meanwhile. |
| `429 too_many_attempts` | Too many wrong tries. Ask for a new code. |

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

Signed in, with a fresh [step-up](#step-up). Starts adding a passkey to the signed-in account. Empty body.

```json
200 { "options": { "challenge": "...", "rp": { "id": "app.example.com", "name": "My App" }, "user": { "id": "...", "name": "ada@example.com", "displayName": "Ada" }, "pubKeyCredParams": [ ... ], "excludeCredentials": [ ... ], ... } }
```

The challenge lasts 5 minutes and works once. `401 unauthorized` when nobody is signed in, `403 step_up_required` when the sign-in is older than 10 minutes, `400 passkey_limit` when the account already has 25 passkeys.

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

Signed in, with a fresh [step-up](#step-up). `{ "id": "..." }`. Answers `200 { "status": "deleted" }`, or `404 not_found` for a passkey that is not this account's.

## Two-step verification

Needs `twoFactor.enabled`. Once a person turns it on, signing in with a password, an email code, a magic link or OAuth asks for a second step before any session starts. Signing in with a passkey does not: the passkey is already something the person has and something they are or know.

When a second step is needed, the first step answers without a session cookie:

```json
200 { "twoFactorRequired": true, "methods": ["totp", "backup_code", "passkey"] }
```

and sets a short-lived `kingsauth.two_factor` cookie (5 minutes, 5 tries). Sign-ins that end in a redirect (magic links, OAuth) go to your `twoFactor.page` instead, with `callbackURL` kept in the query string. Your page then calls one of the routes below. `passkey` is listed only when the person has a passkey.

### POST /two-factor/verify

The second step, with a code from the authenticator app or a backup code:

```json
{ "code": "123456" }
{ "backupCode": "k3m9x-q7w2c" }
```

| Answer | When |
| --- | --- |
| `200 { "user": { ... }, "callbackURL": "/dashboard" }` and a session cookie | Signed in. `callbackURL` is there when the sign-in started with one. |
| `400 invalid_two_factor_code` | The code is wrong, was already used, or is too old. |
| `400 two_factor_expired` | No sign-in is waiting in this browser, it is older than 5 minutes, or it was used. |
| `429 too_many_attempts` | Five wrong codes. The person signs in again from the start. |

### POST /two-factor/passkey/options

Starts the second step with a passkey. Empty body; needs the `kingsauth.two_factor` cookie. Answers `200 { "options": { ... } }` listing only this person's passkeys.

### POST /two-factor/passkey/verify

`{ "credential": credential.toJSON() }`. Answers like `/two-factor/verify`, or `400 invalid_passkey` when the passkey is not this person's or does not check out.

### GET /two-factor

Signed in. Where the account stands:

```json
200 { "enabled": true, "backupCodesLeft": 9, "passkeys": 2 }
```

### POST /two-factor/totp/setup

Signed in, with a fresh [step-up](#step-up). Makes a new secret for an authenticator app. Empty body.

```json
200 { "secret": "JBSWY3DPEHPK3PXP...", "uri": "otpauth://totp/My%20App:ada@example.com?algorithm=SHA1&digits=6&issuer=My+App&period=30&secret=..." }
```

Show `uri` as a QR code, and `secret` for people who type it in. Nothing changes until the first code comes back. `409 two_factor_enabled` when it is already on.

### POST /two-factor/totp/enable

Signed in, with a fresh step-up. `{ "code": "123456" }`, the first code from the app. Turns two-step verification on and returns ten backup codes, shown once:

```json
200 { "status": "enabled", "backupCodes": ["k3m9x-q7w2c", "..."] }
```

`400 invalid_two_factor_code` when the code is wrong (often the device clock), `400 two_factor_not_set_up` without `/two-factor/totp/setup` first. The person is emailed that it was turned on.

### POST /two-factor/backup-codes

Signed in, with a fresh step-up. Empty body. Replaces all backup codes with ten new ones: `200 { "backupCodes": [ ... ] }`. The person is emailed.

### POST /two-factor/disable

Signed in, with a fresh step-up. Empty body. Turns two-step verification off and deletes the secret and backup codes: `200 { "status": "disabled" }`. The person is emailed.

## Step-up

Some actions ask the person to show it is still them, even though they are signed in: adding or removing a passkey, and changing two-step verification. Signing in counts as a step-up for the first 10 minutes (`stepUpSeconds`). After that these routes answer `403 step_up_required`, and your screen asks for a password, a code or a passkey with the routes below. `GET /session` says whether the session is fresh (`stepUpFresh`), so your own sensitive actions can check it too.

### POST /step-up

Signed in. One of:

```json
{ "password": "..." }
{ "code": "123456" }
{ "backupCode": "k3m9x-q7w2c" }
```

| Answer | When |
| --- | --- |
| `200 { "status": "verified", "stepUpExpiresAt": 1767225600000 }` | Confirmed. |
| `401 invalid_credentials` | Wrong password. |
| `400 no_password` | The account has no password (it signs in another way). |
| `400 invalid_two_factor_code` | The code is wrong or was already used. |

Wrong tries count towards the same rate limits as signing in.

### POST /step-up/passkey/options

Signed in. Empty body. Answers `200 { "options": { ... } }` with this person's passkeys.

### POST /step-up/passkey/verify

Signed in. `{ "credential": credential.toJSON() }`. Answers like `/step-up`, or `400 invalid_passkey`.

## Account reset

For the person whose account an admin is resetting (see [Admin](#admin)).

### GET /account-reset

Signed in. `200 { "reset": { "executeAt": 1767312000000, "reason": "...", "createdAt": 1767225600000 } }`, or `{ "reset": null }` when none is waiting.

### POST /account-reset/cancel

`{ "token": "..." }` from the emailed link, with nobody signed in, or an empty body while signed in. Cancels the waiting reset: `200 { "status": "cancelled" }`, and the person is emailed. `400 invalid_token` for a link that is wrong or already used; `404 not_found` when a signed-in person has no reset waiting.

## Admin

Needs `admin.enabled`, and a signed-in user whose `role` is one of `admin.roles` (`403 forbidden` otherwise). Every `POST` also needs a fresh [step-up](#step-up) (`403 step_up_required`) and is written to the audit log with the admin's id as `by`.

### GET /admin/users?limit=50&offset=0&email=...&id=...

Newest first. `email` and `id` find one person. `limit` is 1 to 1000.

```json
200 { "users": [{ "id": "...", "email": "ada@example.com", "name": "Ada", "emailVerified": true, "image": null, "role": null, "createdAt": 1767225600000, "updatedAt": 1767225600000, "bannedAt": null, "banReason": null, "banExpiresAt": null, "lastActiveAt": 1767225600000 }], "total": 1 }
```

### POST /admin/users/ban

`{ "userId": "...", "reason": "spam", "durationSeconds": 86400 }`. `reason` (up to 500 characters) and `durationSeconds` are optional; with no duration the ban lasts until unbanned. Ends every session of that user. Answers `200 { "user": { ... } }`. A banned person who tries to sign in gets `403 user_banned`. `400 cannot_ban_admin` for a user with an admin role.

### POST /admin/users/unban

`{ "userId": "..." }`. Answers `200 { "user": { ... } }`.

### POST /admin/users/reset

`{ "userId": "...", "reason": "Lost phone; checked ID on a video call" }`. Starts an admin-assisted reset: nothing changes for 24 hours (`admin.resetWaitSeconds`), and the person is emailed a link to cancel. When the wait is over, their two-step verification and passkeys are removed, every session ends, and they are emailed a link to set a new password.

```json
200 { "reset": { "id": "...", "userId": "...", "executeAt": 1767312000000 } }
```

`409 reset_pending` when one is already waiting. `400 user_has_no_email` when the person has no email address, since they could not be told about the reset or cancel it.

### POST /admin/users/reset/cancel

`{ "userId": "..." }`. Answers `200 { "status": "cancelled" }`, or `404 not_found`.

### GET /admin/sessions?userId=...

The user's live sessions, shaped like [`GET /sessions`](#get-sessions) without `current`.

### POST /admin/sessions/revoke

`{ "sessionId": "..." }` ends one session; `{ "userId": "..." }` ends all of that user's sessions. Answers `200 { "status": "revoked", "count": 1 }`.

### GET /admin/audit?userId=...&type=...&before=...&limit=100

The audit log, newest first. All filters are optional. For the next page, pass the last event's `createdAt` as `before`.

```json
200 { "events": [{ "id": "...", "userId": "...", "type": "admin.user_banned", "ipAddress": null, "metadata": { "by": "...", "reason": "spam" }, "createdAt": 1767225600000 }] }
```

Event types include `user.created`, `sign_in.success`, `sign_in.failure`, `sign_in.two_factor_required`, `sign_in.banned`, `password.reset`, `two_factor.enabled`, `two_factor.disabled`, `two_factor.backup_code_used`, `two_factor.backup_codes_replaced`, `session.revoked`, `session.step_up`, `passkey.added`, `passkey.removed`, `email.change_requested`, `email.changed`, `account.linked`, `account.unlinked`, `admin.user_banned`, `admin.user_unbanned`, `admin.reset_requested`, `admin.reset_cancelled`, `admin.reset_completed`, `wallet.created`, `wallet.sent`, `wallet.recovered`, `wallet.session.created`, `wallet.session.sent`, `wallet.session.revoked`, and `org.create`, `org.update`, `org.delete`, `org.unit.create`, `org.unit.update`, `org.unit.delete`, `org.member.update`, `org.member.remove`, `org.invitation.create`, `org.invitation.revoke`, `org.invitation.accept`, and `api-key.create`, `api-key.revoke`, `oidc.code.issued`, `oidc.token.issued`, `oidc.consent.granted`, `oidc.consent.denied`, `oidc.grant.revoked`, `scim.token.create`, `scim.token.revoke`, `scim.user.provisioned`, `scim.user.deprovisioned`, `scim.group.changed`, `saml.rejected` (a sign-in response was refused; the metadata says why, never the person's data) and `org.member.joined` (someone was added to an organization by a company sign-in), and `privacy.exported`, `privacy.delete_requested`, `privacy.delete_cancelled`, `privacy.delete_postponed` (the person still owns an organization), `privacy.deleted` and `privacy.consent`, `sentinel.credential_stuffing`, `sentinel.impossible_travel` and `sentinel.session_hijack` from [Sentinel](config.md#sentinel), and `policy.allow`, `policy.deny` and `policy.error` from your [policy function](config.md#your-own-rules).

## Permissions

### POST /can

`{ "action": "song:delete", "orgId": "...", "unitId": "..." }`; `orgId` and `unitId` are optional. May the signed-in person do this? Without `orgId`, their app-wide role decides; with it, their roles in that organization. Answers `200 { "allowed": true }`. For showing or hiding parts of your screens; your server still checks with `auth.can`. Roles are set in [config.md](config.md#permissions).

## Organizations

Needs `organizations.enabled` and a signed-in user. Someone with no membership in an organization gets `404 org_not_found` for it, so ids cannot be probed. A member whose role does not allow the action gets `403 forbidden`. Which role allows what is in [config.md](config.md#organizations). Every change is written to the audit log.

An organization, a unit, a membership and an invitation look like this (`unitId: null` means the whole organization):

```json
{ "id": "...", "name": "Lagos Zone", "slug": "lagos-zone", "createdBy": "...", "createdAt": 1767225600000, "updatedAt": 1767225600000 }
{ "id": "...", "orgId": "...", "parentId": null, "name": "Group 1", "createdAt": 1767225600000, "updatedAt": 1767225600000 }
{ "id": "...", "orgId": "...", "userId": "...", "unitId": null, "role": "owner", "createdAt": 1767225600000 }
{ "id": "...", "orgId": "...", "unitId": "...", "email": "ada@example.com", "role": "member", "invitedBy": "...", "expiresAt": 1767830400000, "createdAt": 1767225600000 }
```

### POST /org/create

`{ "name": "Lagos Zone", "slug": "lagos-zone" }`. `slug` is optional: 2 to 64 lower-case letters, digits and dashes, unique (`409 slug_taken`). The caller becomes a member with the `owner` role (or `permissions.creatorRole`). Answers `200 { "organization": { ... }, "member": { ... } }`.

### GET /org/list

The organizations the caller belongs to, each with the caller's `memberships`.

### GET /org/get

`?orgId=...`. Answers `200 { "organization": { ... }, "units": [ ... ], "memberships": [ ... ], "permissions": ["*"] }`. `permissions` is what the caller may do across the whole organization. Needs `org:read`.

### POST /org/update

`{ "orgId": "...", "name": "...", "slug": "..." }`; both fields are optional. Needs `org:update` for the whole organization.

### POST /org/delete

`{ "orgId": "..." }`. Needs `org:delete` for the whole organization and a fresh [step-up](#step-up). Removes its units, memberships and invitations too.

### POST /org/unit/create

`{ "orgId": "...", "parentId": "...", "name": "Group 1" }`. Leave out `parentId` for a unit at the top. Needs `unit:create` where the unit goes. `400 unit_too_deep` past `organizations.maxDepth`.

### POST /org/unit/update

`{ "orgId": "...", "unitId": "...", "name": "...", "parentId": "..." }`. Renames or moves a unit; `parentId: ""` moves it to the top. Moving needs `unit:update` at both places. `400 invalid_parent` when the new place is the unit itself or below it.

### POST /org/unit/delete

`{ "orgId": "...", "unitId": "..." }`. Needs `unit:delete`. Only a unit with no units under it (`409 unit_not_empty`); its memberships and invitations go with it.

### GET /org/members

`?orgId=...&unitId=...&limit=100&offset=0`. Without `unitId`, everyone in the organization and its units, which needs `member:read` for the whole organization. Each member has `user: { id, email, name, image }`.

### POST /org/member/update

`{ "orgId": "...", "memberId": "...", "role": "admin" }`. Needs `member:update` there. The caller must hold every permission of both the old role and the new one (`403 role_too_high`). `400 last_owner` would leave the organization with no owner.

### POST /org/member/remove

`{ "orgId": "...", "memberId": "..." }`. Needs `member:remove` and a role at least as strong, except for your own membership: anyone may leave. `400 last_owner` for the last owner.

### POST /org/invite

`{ "orgId": "...", "unitId": "...", "email": "ada@example.com", "role": "member" }`. Leave out `unitId` to invite to the whole organization. Needs `invitation:create` there, and the caller must hold every permission of the role (`403 role_too_high`; `400 invalid_role` for a role that is not defined). Emails a link to `organizations.invitationPage`. Answers `200 { "invitation": { ... } }`. Counts against the `send-email` rate limit.

### GET /org/invitations

`?orgId=...`. Invitations not yet accepted or expired, where the caller has `invitation:read`. The link itself is never shown again.

### POST /org/invitation/revoke

`{ "orgId": "...", "invitationId": "..." }`. Needs `invitation:revoke`.

### GET /org/invitation

`?token=...`. Needs no session: what the invitation is for, so your page can show it first. Answers `200 { "invitation": { "id", "email", "role", "expiresAt", "organization": { "id", "name", "slug" }, "unit": { "id", "name" } } }`, or `400 invalid_token`.

### POST /org/invitation/accept

`{ "token": "..." }`. The signed-in person's email must be the invited one (`403 invitation_email_mismatch`) and verified (`403 email_not_verified`). Works once. Answers `200 { "member": { ... } }`, or `409 already_member` when they already have a membership at that place.

## Sign in with KingsAuth (OpenID Connect)

Needs `oidcProvider.enabled`. KingsAuth is the sign-in provider for your own apps: one signed-in session here signs a person in to all of them. The issuer is `{baseURL}{basePath}`. Apps use the standard authorization code flow with PKCE (`S256`, always required). ID tokens are signed with ES256. The most an app can learn is the person's id (`sub`, the KingsAuth user id), their name (`profile`) and their email (`email`, with `email_verified`). There are no refresh tokens: an app that needs a longer session starts its own.

### GET /.well-known/openid-configuration

The discovery document. Apps that support OpenID Connect need only the issuer address.

### GET /oidc/jwks

The public signing keys (the current one and any in `previousKeyIds`).

### GET /oidc/authorize

Send the browser here with `client_id`, `redirect_uri` (exactly as registered), `response_type=code`, `scope` (must include `openid`; `profile` and `email` are the others), `state`, `nonce`, `code_challenge` and `code_challenge_method=S256`. Also `prompt=none` (answer with an error instead of asking) or `prompt=consent` (ask again).

- An unknown client or an unregistered `redirect_uri` is answered with `400 invalid_client` or `400 invalid_request` and never redirected.
- Other problems go back to the app as `?error=<code>&state=...`: `invalid_request`, `unsupported_response_type`, `invalid_scope`, `login_required`, `consent_required`, `access_denied`.
- Signed out: redirects to your `loginPage` with `?returnTo=<this address>`. After signing in, send the browser to `returnTo`.
- Signed in, and the person has not said yes to this app before (or asked for more): redirects to your `consentPage` with `?request=<id>`. First party apps skip this.
- Otherwise redirects to the app with `code`, `state` and `iss`. Codes live 60 seconds and work once.

### GET /oidc/consent?request=...

The data for your consent screen, for the signed-in person. `{ "client": { "id", "name", "redirectHost" }, "scopes": [ { "name", "description" } ], "user": { "id", "email", "name" } }`. `404 request_not_found` when the request has expired (15 minutes) or was answered.

### POST /oidc/consent

`{ "request": "...", "approve": true }`. Answers `200 { "redirectTo": "..." }`: send the browser there. Approving remembers the yes for these scopes; denying sends `access_denied` to the app.

### POST /oidc/token

From the app's server, as a form: `grant_type=authorization_code`, `code`, `redirect_uri`, `code_verifier`, and the client's credentials (HTTP Basic, or `client_id` and `client_secret` in the form; public clients send only `client_id`). Answers `{ access_token, token_type: "Bearer", expires_in, id_token, scope }`. Errors follow the standard shape `{ "error", "error_description" }`: `invalid_client` (401), `invalid_grant`, `unsupported_grant_type`, `invalid_request`. There is no origin check on this route and on `/oidc/userinfo`; the credentials and the code stand in for it.

### GET /oidc/userinfo

`Authorization: Bearer <access_token>`. `{ "sub", "name", "email", "email_verified" }`, as far as the scopes allow. A person with no email address (someone who signed in with KingsChat and has none) gets no `email` or `email_verified` claim, in the ID token or here. `401 invalid_token` when the token is unknown, expired or revoked. Also answers `POST`.

### GET /oidc/grants

The apps the signed-in person has allowed: `{ "grants": [ { "clientId", "name", "scope", "since" } ] }`. Use it for a "connected apps" screen.

### POST /oidc/grants/revoke

`{ "clientId": "..." }`. Forgets the person's yes and ends every token that app holds for them.

## Privacy

People's rights over their user data (GDPR, NDPR and laws like them), once [`privacy`](config.md#privacy) is on. All need a signed-in person.

### GET /privacy/export

Needs a fresh [step-up](#step-up). Answers one JSON file, `user-data.json`, with everything held about the person: `user`, `signInMethods`, `sessions`, `passkeys`, `consents`, `wallets`, `walletTransactions`, `auditEvents`, `apps`, `apiKeys`, `memberships` and `twoStepVerification`, plus `format`, `exportedAt` and `deletion` when one is waiting. A list holds at most 1000 entries (the newest); `truncated` names any that were cut. Secrets are never in it: no password hashes, keys, tokens, wallet shares or passkey keys.

### GET /privacy/delete

`{ "scheduled": false }`, or `{ "scheduled": true, "requestedAt": 1767225600000, "deleteAt": 1768435200000 }`.

### POST /privacy/delete

Needs a fresh step-up. Empty body. Asks for the account and all its user data to be deleted when the grace period ends (`deleteGraceDays`, 14 by default). Answers like `GET /privacy/delete`. Asking again does not move the date. The person is emailed when you have a mailer. `409 owns_organization` when they are the only owner of an organization that has other people in it: hand it on, or delete it, first.

Nothing is deleted before the date, and the person can still sign in. When the date passes, [maintenance](config.md#maintenance) deletes the account, its sessions, sign-in methods, passkeys, wallet records, API keys, app approvals, consent records and audit events, and removes organizations nobody is left in. One `privacy.deleted` event stays, naming no one.

### POST /privacy/delete/cancel

Signed in. Empty body. Calls off a waiting deletion: `200 { "scheduled": false }`. No step-up is needed, because cancelling is always safe.

### GET /privacy/consents

`{ "consents": [ { "purpose": "marketing", "granted": true, "version": "2025-terms", "at": 1767225600000 } ] }`, one entry for each of your `consentPurposes`; a purpose never answered shows `granted: false`. Add `?history=1` for every answer, newest first, under `history`.

### POST /privacy/consents

Signed in. `{ "purpose": "marketing", "granted": true, "version": "2025-terms" }`. Records the answer with the time. `version` is optional: use it to name the wording the person saw. Withdrawing is the same call with `granted: false`. Answers are only ever added, so the history stays. `400 unknown_purpose` for a purpose not in `consentPurposes`.

## SCIM tokens

Needs `scim.enabled` and `organizations`. The tokens are for your customer's identity provider; the SCIM address itself is described in [SCIM provisioning](#scim-provisioning).

### POST /org/scim/token/create

`{ "orgId": "...", "name": "Okta" }`. Needs `scim:manage` and a fresh step-up. Answers `200 { "token": { "id", "name", "prefix", "token", ... } }`. The `token` (`ksc_...`) is shown once; only a keyed hash is stored. At most 20 live tokens (`400 scim_token_limit`).

### GET /org/scim/token/list?orgId=...

Needs `scim:manage`. `{ "tokens": [ { "id", "name", "prefix", "createdBy", "lastUsedAt", "revokedAt", "createdAt" } ] }`.

### POST /org/scim/token/revoke

`{ "orgId": "...", "tokenId": "..." }`. Needs `scim:manage` and a fresh step-up. The token stops working at once.

## SCIM provisioning

The base address is `{baseURL}{basePath}/scim/v2`. Every call carries `Authorization: Bearer ksc_...`; the token belongs to one organization and cannot see or change any other. Answers use `application/scim+json` and SCIM error bodies (`schemas`, `status`, `scimType`, `detail`). Wrong tokens are rate limited (`scim-auth`). There is no origin check, since the caller is a server.

| Call | What it does |
| --- | --- |
| `GET /ServiceProviderConfig`, `/ResourceTypes`, `/Schemas` | What is supported: PATCH and filters, no bulk, no sorting. |
| `GET /Users`, `GET /Users/{id}` | Members of the whole organization. A member with no email address (signed in with KingsChat) shows their id as `userName` and has no `emails`. `filter` takes `userName eq "..."`, `externalId eq "..."` or `id eq "..."`. `startIndex` and `count` (at most 200). |
| `POST /Users` | `userName` (an email address), `name`, `displayName`, `externalId`, `active`. Makes a new person or adds an existing one whose email is confirmed, as a member with `scim.defaultRole`. `409 uniqueness` when they are already here or the existing account is unconfirmed; `400 invalidValue` outside `scim.allowedDomains`. A new person's email is not marked confirmed. |
| `PUT`, `PATCH /Users/{id}` | Name, `externalId` and `active`. `active: false` (also as `"False"`) removes the person from the organization and all its units, and ends their sessions when that leaves them in no organization. `true` adds them back with the default role. The email cannot change (`400 mutability`). The organization's last owner cannot be switched off (`409 mutability`). |
| `DELETE /Users/{id}` | The same as switching off, and forgets the provider's `externalId`. The person's account stays. |
| `GET /Groups`, `GET /Groups/{id}` | Units, with their members. `filter` takes `displayName`, `externalId` or `id`. |
| `POST /Groups` | `displayName` and `members`: makes a top-level unit. Members must already be in the organization (`400 invalidValue`). |
| `PUT`, `PATCH /Groups/{id}` | Rename, replace, add or remove members (including `members[value eq "..."]`). |
| `DELETE /Groups/{id}` | Deletes the unit and its memberships; `409` while it has units under it. |

SCIM never gives anyone a role other than `scim.defaultRole`, and never changes the role of someone who is already a member.

## API keys

Needs `apiKeys.enabled` and a signed-in user. Your server checks keys with `auth.can({ apiKey }, action)`; see [config.md](config.md#api-keys). A key looks like this in answers; the key itself appears only once, when it is made:

```json
{ "id": "...", "name": "CI", "prefix": "ka_7hq2mxpa", "permissions": ["post:read"], "userId": "...", "orgId": null, "createdBy": "...", "expiresAt": null, "lastUsedAt": null, "revokedAt": null, "createdAt": 1767225600000 }
```

### POST /api-key/create

`{ "name": "CI", "permissions": ["post:read"], "expiresInSeconds": 7776000, "orgId": "..." }`. Needs a fresh [step-up](#step-up). Leave out `orgId` for a key of your own, which can do what its permissions say and you still may. With `orgId`, the key belongs to the organization: it needs `api-key:create` there, and you must hold every permission you give it (`403 role_too_high`). `expiresInSeconds` is optional (up to two years; none means it does not expire). At most 50 keys per person or organization (`400 api_key_limit`).

```json
200 { "apiKey": { ... }, "key": "ka_7hq2mxpa_..." }
```

Show `key` once and tell the person to keep it safe. KingsAuth stores only a keyed hash and cannot show it again.

### GET /api-key/list

`?orgId=...` lists an organization's keys (needs `api-key:read`); without it, your own. Newest first, revoked ones included.

### POST /api-key/revoke

`{ "id": "..." }`. Your own key, or an organization's with `api-key:revoke`. It stops working at once. Answers `200 { "status": "revoked" }`, or `404 api_key_not_found`.

## Wallets

Needs `wallets` in your auth file, and a signed-in user. Most apps use [`kingsauth/client`](wallets.md) instead of calling these routes by hand: a wallet step is a conversation that the client runs for you. Amounts are text in native units (`"0.01"`); `chain` is a key from [wallets.md](wallets.md#chains).

### GET /wallets

```json
200 { "wallets": [{ "id": "...", "chain": "base-sepolia", "address": "0x...", "account": "safe", "owner": "0x...", "chainId": 84532, "symbol": "ETH", "backupKind": "prf", "createdAt": 1767225600000, "explorerUrl": "https://sepolia.basescan.org/address/0x..." }],
      "chains": [{ "key": "base-sepolia", "name": "Base Sepolia", "id": 84532, "symbol": "ETH", "testnet": true, "account": "safe", "tokens": [], "contracts": [] }],
      "limits": { "perTransaction": "0.1", "daily": "1", "confirmNewRecipients": true } }
```

`address` is where the funds are: the [smart account](wallets.md#smart-accounts) when `account` is `"safe"`, otherwise the key's own address. `owner` is always the key's own address.

### GET /wallet/transactions?chain=...

The wallet's last 50 sends, newest first: `{ "transactions": [{ "id", "kind", "to", "value", "status", "nonce", "hash", "explorerUrl", "createdAt" }] }`. `kind` is `native`, `token` (with `token` and `amount` in place of `value`) or `call` (with `function`). `status` is `signing`, `sent` or `failed`. Sends from a smart account also carry `userOpHash`; listing asks your bundler for the receipts of up to five sends that have no `hash` yet, fills it in, and marks one `failed` if its operation reverted.

### GET /wallet/balance?chain=...

`{ "address": "0x...", "native": "0.42", "tokens": { "USDC": "12.5" } }`: the native balance and each listed token's, in their own units. `502 rpc_failed` when your RPC does not answer.

### POST /wallet/create

`{ "chain": "base-sepolia" }`. Starts making the wallet: answers `200 { "runId": "...", "plan": { "op": "keygen", "base": "..." } }`. `409 wallet_exists` when the person already has one on this chain, `409 wallet_busy` while another step for this chain is running.

### POST /wallet/run

`{ "runId": "...", "messages": [...], "waitMs": 5000 }`. Carries the device's protocol messages to your server's piece and brings back its answers: `200 { "messages": [...], "done": false }`. With `waitMs` (up to 10000) the server waits that long for something to say. `404 run_not_found` when the step has ended, timed out (3 minutes) or belongs to another session; `400 run_failed` when a message is refused, which ends the step; `409 run_conflict` in the rare case the step kept moving on in other servers while this one tried to answer.

### POST /wallet/create/finish

`{ "runId": "...", "address": "0x...", "backup": { "kind": "prf", "blob": "..." } }`, or `"backup": { "kind": "file" }` for a file backup (nothing is stored). Checks that both sides made the same wallet, then saves it: `200 { "wallet": { ... } }`. `409 run_not_finished`, `400 address_mismatch`.

### POST /wallet/send

One of three shapes:

- the chain's own coin: `{ "chain": "base-sepolia", "to": "0x...", "value": "0.01" }`;
- a token from your list: `{ "chain": "base-sepolia", "token": "USDC", "to": "0x...", "amount": "12.5" }`;
- a call to a contract from your list: `{ "chain": "base-sepolia", "contract": "badges", "function": "mint(address,uint256)", "args": ["0x...", "1"], "value": "0" }`.

Applies the limits, builds the transaction through your RPC and starts signing. `intent` is what the client checks the transaction against:

```json
200 { "runId": "...", "transactionId": "...", "plan": { "op": "sign", "digest": "...", "signers": ["device", "app"], "address": "0x..." },
      "tx": { "chainId": "84532", "nonce": 7, "maxPriorityFeePerGas": "100000000", "maxFeePerGas": "2100000000", "gas": 25200, "to": "0x...", "value": "10000000000000000", "data": "" },
      "intent": { "kind": "native", "to": "0x...", "value": "0.01" } }
```

For a [smart account](wallets.md#smart-accounts), `tx` is replaced by `userOp` (an EntryPoint v0.7 user operation in the bundler's JSON form; `signature` holds the validity window and a placeholder until it is signed), with `account` (`{ "kind": "safe", "address", "owner", "deployed" }`), `maxFee`, and with the [Pro features](wallets.md#pro-features) `sponsored` and `fee` (`{ "token", "amount", "spender" }` when fees are paid in a token). The plan's digest is the Safe4337Module's hash of the operation.

`403 step_up_required` with `"reasons"` (`above_limit`, `new_recipient`, `contract_call`), `403 daily_limit_reached` with `"remaining"`, `400 insufficient_funds` with `"balance"` and `"needed"`, `400 invalid_address`, `400 invalid_amount`, `400 invalid_arguments`, `403 token_not_allowed`, `403 contract_not_allowed`, `403 function_not_allowed`, `404 wallet_not_found`, `502 rpc_failed`, `502 bundler_failed`, `503 account_unavailable`.

### POST /wallet/send/finish

`{ "runId": "..." }`. Checks that the signature recovers to the wallet's address, then broadcasts: `200 { "hash": "0x...", "explorerUrl": "...", "transactionId": "..." }`. For a smart account it checks that the signature recovers to the owner and hands the operation to your bundler: `200 { "userOpHash": "0x...", "transactionId": "...", "status": "sent" }`. `502 broadcast_failed` when the chain or the bundler refuses it; the send is then marked `failed` and stops counting toward the daily limit.

### POST /wallet/session/create

Pro, smart accounts, a chain with `sessionKeys` on. `{ "chain": "ethereum-sepolia", "limit": "0.05", "token": "USDC", "resetMinutes": 0, "seconds": 3600 }`; leave `token` out for the native coin. Leave `limit` out for the small allowance: the asset's `perTransactionLimit`. Needs a fresh [step-up](#step-up) (`reasons: ["session_key"]`). The limit may not be above the asset's daily limit; `seconds` is between 60 and `maxSeconds` (default a day). Makes the session key and starts signing its setup operation, as `/wallet/send` does for a smart account:

```json
200 { "runId": "...", "transactionId": "...", "plan": { "op": "sign", ... }, "userOp": { ... }, "maxFee": "0.0004", "fee": null, "sponsored": false,
      "session": { "id": "...", "expiresAt": 1767229200000,
                   "request": { "delegate": "0x...", "limit": "0.05", "resetMinutes": 0, "gasFloat": "0.002" } } }
```

Finish it with `POST /wallet/send/finish`; the session is then `active`. `403 sessions_not_enabled`, `400 account_required`, `400 invalid_session`, and the errors of `/wallet/send`.

### POST /wallet/session/send

`{ "sessionId": "...", "to": "0x...", "value": "0.01" }`, or `{ "sessionId": "...", "token": "USDC", "to": "0x...", "amount": "1" }`. Signed by the session key alone, no device: `200 { "hash": "0x...", "explorerUrl": "...", "transactionId": "..." }`. `403 session_limit_reached` with `"remaining"`, `403 session_expired`, `403 session_revoked`, `409 session_not_ready`, `403 session_not_allowed` (another asset, or a contract call), `400 session_out_of_gas`, `404 session_not_found`, `403 daily_limit_reached`, `502 broadcast_failed`.

### POST /wallet/session/revoke

`{ "sessionId": "..." }`. Deletes the session key at once. `200 { "status": "revoked" }`. The key's delegate stays on the person's account until the device removes it: see [POST /wallet/session/remove](#post-walletsessionremove).

### POST /wallet/session/remove

`{ "chain": "ethereum-sepolia", "sessionId": "..." }`; leave `sessionId` out for every ended session key still on the account (at most 5 at a time). An active session named here is revoked first. Answers like `/wallet/send` for a smart account, with `"removals": ["0x..."]` (the delegates the operation takes off): the device checks the operation does exactly that and nothing else, signs, and the run is finished with `POST /wallet/send/finish`. `400 nothing_to_remove`, `400 sessions_not_enabled`, `400 account_required`, and the errors of `/wallet/send`. You do not have to call it: `POST /wallet/send` for a smart account carries the same removals, listed in its `removals`, in the next operation the device signs.

### GET /wallet/sessions?chain=...

`{ "sessions": [{ "id", "chain", "delegate", "token", "limit", "resetMinutes", "status", "removal", "expiresAt", "createdAt" }] }`, newest first. `status` is `pending`, `active`, `expired` or `revoked`. `removal` is `none`, `queued` (ended, delegate still on the account), `sent` (in an operation with your bundler) or `done`.

### POST /wallet/recover

`{ "chain": "base-sepolia" }`. Needs a fresh [step-up](#step-up). Starts making a fresh set of pieces from your server's piece and the backup: `200 { "runId": "...", "plan": { "op": "reshare", ... }, "backup": { "kind": "prf", "blob": "..." } }`. `blob` is the sealed passkey backup, or `null` for a file backup.

### POST /wallet/recover/finish

`{ "runId": "...", "address": "0x...", "backup": { "kind": "file" } }`, with the new backup as in `/wallet/create/finish`. Saves your server's new piece: `200 { "wallet": { ... } }`. The old device piece and old backup no longer work.

### POST /wallet/cancel

`{ "runId": "..." }`. Ends a step early. A send that was being signed is marked `failed`. Always `200 { "status": "cancelled" }`.

## OAuth

Needs `oauthProviders`. `{id}` is the provider's `id`.

### GET /sign-in/oauth/{id}?callbackURL=...&errorCallbackURL=...

Send the browser here (a link or `window.location`, not `fetch`). KingsAuth sets a short-lived state cookie and redirects to the provider. Both query values are optional: `callbackURL` defaults to `/`, `errorCallbackURL` to `callbackURL`. An unknown `{id}` answers `404 not_found`.

### GET /callback/{id}

The provider sends the browser back here. Register `{baseURL}{basePath}/callback/{id}` with the provider.

- Success: sets the session cookie and redirects to `callbackURL`.
- A problem after the person reached the provider: redirects to `errorCallbackURL?error=<code>`, where the code is one of `access_denied` (or another code from the provider), `oauth_token_failed`, `oauth_profile_failed`, `email_missing`, `account_exists`.
- The sign-in did not start in this browser, has expired (10 minutes), or was already used: `400 state_mismatch`.

## KingsChat sign-in

Needs `kingschat` in your auth file (see [config.md](config.md#kingschat-sign-in) and [kingschat.md](kingschat.md)). The three routes below are fixed; KingsChat is not an `oauthProviders` entry.

### GET /sign-in/kingschat?callbackURL=...&errorCallbackURL=...&forceLogin=true

Send the browser here (a link or `window.location`, not `fetch`). KingsAuth sets a state cookie (`SameSite=None; Secure; HttpOnly`, limited to the callback path) and redirects to the KingsChat login page. `callbackURL` defaults to `/`, `errorCallbackURL` to `callbackURL`. Add `forceLogin=true` to make KingsChat ask for the password again. The state value lasts 10 minutes and works once.

### POST /callback/kingschat

KingsChat sends the browser back here as a form post (`application/x-www-form-urlencoded`) with `code` and `origin`. Register `{baseURL}{basePath}/callback/kingschat` in the KingsChat developer portal. This route skips the `Origin` header check, since the post comes from KingsChat's site; the state cookie and the single-use `origin` value take its place.

- Success: sets the session cookie and redirects to `callbackURL`.
- A problem after the state was accepted: redirects to `errorCallbackURL?error=<code>`, with one of the `kingschat_*` codes, `account_exists` or `user_banned`.
- The sign-in did not start in this browser, has expired, or was already used: `400 state_mismatch`.
- No code or no state: `400 kingschat_bad_callback`.
- The portal's "Test Redirect URL" button posts `origin=kingschat-redirect-url-test` with no cookies. KingsAuth answers `400 kingschat_redirect_test` with a plain message. That means the address is registered and reachable; no one is signed in.

### POST /kingschat/code

For mobile apps that already hold a KingsChat code. Body `{"code"}` as JSON. Success: `200 {"user"}` with the session cookie (or `{"twoFactorRequired": true, ...}` when two-step verification applies). Failures answer JSON errors: `401 kingschat_code_rejected`, `401 kingschat_token_invalid`, `409 account_exists`, `502 kingschat_unavailable`, and the others in [errors.md](errors.md).

## SAML 2.0 sign-in

Needs `saml.providers`. For companies whose people sign in at their own identity provider. `{id}` is the provider's `id`. KingsAuth is the service provider: it asks, and believes only an answer whose assertion is signed by a certificate you wrote in the auth file.

### GET /sign-in/saml/{id}?callbackURL=...&errorCallbackURL=...

Send the browser here, as with OAuth. KingsAuth sets a short-lived state cookie (`SameSite=None; Secure` on https, because the identity provider posts back from its own site) and redirects to the provider's single sign-on address with an `AuthnRequest`. An unknown `{id}` answers `404 not_found`.

### POST /saml/{id}/acs

The identity provider's answer, carried by the person's browser (`SAMLResponse` and `RelayState` in a form). This is the "assertion consumer service" address to give the provider. The usual origin check does not apply here; the signature and the browser-bound state take its place.

- Success: sets the session cookie and redirects to `callbackURL`.
- A response that is refused redirects to `errorCallbackURL?error=<code>`: `saml_response_invalid`, `saml_unsigned`, `saml_signature_invalid`, `saml_issuer_mismatch`, `saml_audience_mismatch`, `saml_expired`, `saml_replayed`, `saml_rejected`, `saml_domain_not_allowed`, `email_missing`, `account_exists`, `user_banned`. The reason is in the server log.
- The sign-in did not start in this browser, has expired (10 minutes), or was already used: `400 state_mismatch`.

### GET /saml/{id}/metadata

The service provider metadata as XML: the entity ID, the address above and `WantAssertionsSigned`. Many identity providers can import it from this address.

## Connected accounts

A signed-in person can connect another OAuth provider to their account, so they can sign in with either. KingsAuth never connects accounts because an email address matches. Connecting takes three things: a fresh [step-up](#step-up), a round trip to the provider that comes back to the same session, and the person saying yes on your screen.

1. Your settings screen calls `POST /link/oauth/{id}` and sends the browser to the `url` it answers with.
2. The provider sends the browser back to `GET /callback/{id}`, which redirects to your `callbackURL` with `?link={id}` added, and sets a short-lived `kingsauth.link` cookie (10 minutes).
3. Your screen reads `GET /link/pending`, asks "Connect this account?", and calls `POST /link/confirm` or `POST /link/cancel`.

Problems at the callback redirect to `errorCallbackURL?error=<code>`: the usual OAuth codes, or `account_in_use` (the provider account belongs to someone else here), `already_linked` (it is already connected to this account), `provider_already_linked` (another account from this provider is connected; remove it first), or `link_session_changed` (the browser came back signed in as someone else, or signed out).

### POST /link/oauth/{id}

Signed in, with a fresh step-up. `{ "callbackURL": "/settings", "errorCallbackURL": "/settings" }`, both optional. Answers `200 { "url": "https://provider.example/authorize?..." }` and sets the state cookie. It is a `POST`, so another site cannot start it for the person.

### GET /link/pending

Signed in, with the `kingsauth.link` cookie. What is waiting, for your confirmation screen:

```json
200 { "link": { "providerId": "acme", "email": "ada@provider.example", "name": "Ada" } }
```

`400 link_expired` when nothing is waiting for this session, or it is older than 10 minutes.

### POST /link/confirm

Signed in, with the `kingsauth.link` cookie. Empty body. Connects the account: `200 { "account": { "providerId": "acme", "createdAt": 1767225600000 } }`. The person is emailed. `400 link_expired` when nothing is waiting, and `409` with `account_in_use`, `already_linked` or `provider_already_linked` if something changed in the meantime.

### POST /link/cancel

Empty body. Throws away what is waiting: `200 { "status": "cancelled" }`.

### GET /accounts

Signed in. The ways this person signs in, oldest first. `credential` is a password.

```json
200 { "accounts": [{ "providerId": "credential", "createdAt": 1767225600000 }, { "providerId": "acme", "createdAt": 1767312000000 }] }
```

### POST /unlink

Signed in, with a fresh step-up. `{ "providerId": "acme" }`. Disconnects that provider: `200 { "status": "unlinked" }`, and the person is emailed. `400 last_sign_in_method` when it is the only way left to sign in (no password, passkey or email sign-in), `404 not_found` when it is not connected. Passwords are not removed here.
