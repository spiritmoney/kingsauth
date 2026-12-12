# Error codes

Every error from a route has this shape:

```json
{ "error": { "code": "weak_password", "message": "Use a password of at least 8 characters." } }
```

The `code` never changes, so your code and AI agents can rely on it. The `message` is plain and kind, written to be shown to people as it is, and may be reworded over time.

Redirects (email links and OAuth) carry the code as `?error=<code>` on your `callbackURL` or `errorCallbackURL` instead.

## Route errors

| Code | Status | What happened | What to do |
| --- | --- | --- | --- |
| `bad_request` | 400 | The body is not JSON, or a field is missing. | Send JSON with the fields listed in [routes.md](routes.md). |
| `invalid_email` | 400 | The email address is not valid. | Ask for the address again. |
| `invalid_name` | 400 | The name is longer than 200 characters. | Shorten it. |
| `invalid_type` | 400 | `type` for an email code is not `sign-in` or `email-verification`. | Use one of those two. |
| `invalid_callback_url` | 400 | A redirect target is not on your site or a trusted origin. | Use a path such as `/dashboard`, or add the origin to `trustedOrigins`. |
| `weak_password` | 400 | The password is shorter than the minimum (8, or your `password.minLength`), or longer than 256. | Ask for a longer password. |
| `breached_password` | 400 | The password appears in a known data breach. | Ask for a different password. |
| `invalid_credentials` | 401 | Wrong email or password. KingsAuth does not say which. | Let the person try again, or offer a password reset. |
| `email_not_verified` | 403 | Email verification is required and this address is not verified. A new link was sent. | Ask the person to check their inbox. |
| `origin_not_trusted` | 403 | A `POST` came without an `Origin` header, or from an origin not in `trustedOrigins`. | Add your site's origin to `trustedOrigins`. Scripts must send an `Origin` header. |
| `invalid_otp` | 400 | The code is wrong or has expired. | Let the person try again, or send a new code. |
| `too_many_attempts` | 429 | Five wrong codes. The code, or the sign-in waiting for a second step, no longer works. | Send a new code, or sign in again. |
| `invalid_token` | 400 | A link or reset token was used, has expired, or is not right. | Ask for a new link. |
| `state_mismatch` | 400 | An OAuth sign-in did not start in this browser, has expired, or was already used. | Start the sign-in again from your site. |
| `rate_limited` | 429 | Too many requests from this address or for this account. The `retry-after` header says how many seconds to wait. | Wait, then try again. To change the limits, see `rateLimit` in [config.md](config.md#rate-limits). |
| `unauthorized` | 401 | The route needs a signed-in user and there is no valid session. | Send the session cookie, or sign in first. |
| `invalid_passkey` | 400 | The passkey's signature, origin, challenge, user verification or counter did not check out, or the request expired (5 minutes) or was used. The server log says which. | Start again from the options route. If it keeps failing, check `passkey.rpId` and `trustedOrigins`. |
| `unknown_passkey` | 400 | The passkey is not registered here, or was removed. | Sign in another way, then add the passkey again. |
| `passkey_exists` | 409 | This passkey is already registered. | Nothing to do; it can already sign in. |
| `passkey_limit` | 400 | The account has 25 passkeys, the most allowed. | Remove one first. |
| `invalid_two_factor_code` | 400 | The authenticator code or backup code is wrong, was already used, or is too old. | Let the person try again with the newest code. If every code fails, the device clock is often off. |
| `two_factor_expired` | 400 | No sign-in is waiting for a second step in this browser, it is older than 5 minutes, or it was used. | Sign in again from the start. |
| `two_factor_enabled` | 409 | Two-step verification is already on. | To move to a new app, turn it off first, then set it up again. |
| `two_factor_not_set_up` | 400 | Two-step verification has not been set up for this account. | Call `/two-factor/totp/setup` first. |
| `step_up_required` | 403 | This action needs the person to confirm it is them, and the last confirmation is older than `stepUpSeconds` (10 minutes). | Ask for a password, a code or a passkey with the [step-up routes](routes.md#step-up), then try again. |
| `link_expired` | 400 | No account is waiting to be connected for this session, it is older than 10 minutes, or it was confirmed or cancelled. | Start connecting again from your settings screen. |
| `account_in_use` | 409 | The provider account is already connected to someone else here. | Ask the person to sign in with that account instead. |
| `already_linked` | 409 | The provider account is already connected to this account. | Nothing to do. |
| `provider_already_linked` | 409 | Another account from this provider is already connected. | Disconnect it first with `/unlink`. |
| `last_sign_in_method` | 400 | Disconnecting would leave no way to sign in. | Add a password, a passkey or another provider first. |
| `forbidden` | 403 | An admin route was called by someone whose role is not in `admin.roles`. | Sign in as an admin, or give the role with `auth.setRole`. |
| `user_banned` | 403 | The account is banned. | Tell the person their account is suspended and how to reach you. |
| `cannot_ban_admin` | 400 | The user has an admin role. | Remove the role first with `auth.setRole(userId, null)`. |
| `reset_pending` | 409 | An admin-assisted reset is already waiting for this account. | Wait for it, or cancel it first. |
| `no_password` | 400 | Step-up with a password on an account that has none. | Use a code or a passkey. |
| `not_found` | 404 | No route matches, or the method is not on (for example email codes without `emailOTP.enabled`). | Check the path and your configuration. |
| `storage_error` | 500 | KingsAuth could not reach the database. | Run `npx kingsauth doctor`. |
| `internal_error` | 500 | Something unexpected went wrong. It is logged. | Try again; if it keeps happening, check your server logs. |

## Redirect errors

These arrive as `?error=<code>` on your page.

| Code | Where | What happened | What to show |
| --- | --- | --- | --- |
| `invalid_token` | Email links | The link was used, has expired, or is not right. | Offer to send a new link. |
| `access_denied` | OAuth | The person said no at the provider. Other codes from the provider are passed on as they are, or as `oauth_error`. | Offer to try again or use another way to sign in. |
| `oauth_error` | OAuth | The provider sent back something KingsAuth could not use. | Offer to try again. |
| `oauth_token_failed` | OAuth | The provider refused to exchange the code. Often a wrong client secret or redirect address. | Check the provider settings; the server log has details. |
| `oauth_profile_failed` | OAuth | The provider's user info could not be read, or had no account id. | Check `userInfoURL` and the `profile` field paths. |
| `email_missing` | OAuth | The provider did not share an email address. | Ask for the email scope, or offer another way to sign in. |
| `account_exists` | OAuth | An account with this email already exists. KingsAuth does not join accounts by email alone. | Ask the person to sign in the way they did before; they can connect the provider afterwards. |
| `account_in_use`, `already_linked`, `provider_already_linked` | Connecting an account | See the table above. | As above. |
| `user_banned` | OAuth | The account is banned. | Tell the person their account is suspended. |
| `link_session_changed` | Connecting an account | The browser came back from the provider signed out, or signed in as someone else. | Sign in and start again. |

## Start-up errors

KingsAuth refuses to start when the configuration is incomplete, with a message such as:

```
kingsauth: secret is not set correctly. Set secret to at least 32 random characters. Run `npx kingsauth secret` to make one.
```

| Setting | Why |
| --- | --- |
| `baseURL` | Missing, or not a full URL. |
| `secret` | Shorter than 32 characters. |
| `trustedOrigins` | Empty. |
| `email.mailer` | Email codes, magic links or email verification are on without a mailer. |
| `passkey` | `rpId` is not your `baseURL`'s host or a parent domain of it, or `userVerification` is not `"required"` or `"preferred"`. |
| `retention.*` | A number of days is below 0, or `inactiveWarningDays` is below 1 or not fewer than `inactiveAccountDays`. |
| `email.mailer` (admin) | `admin.enabled` is on without a mailer. People are emailed before an admin resets their account. |
| `admin.roles` | A role name is empty. |
| `admin.resetPage`, `admin.passwordResetPage` | Not a path on your site or a trusted origin. |
| `twoFactor.page` | Not a path on your site or a trusted origin. |
| `oauthProviders` | An `id` is not lowercase letters, digits and dashes, is repeated, a `clientId` is missing, an endpoint is not `https`, or `tokenAuth` is not supported. |
| `database` | Missing. KingsAuth does not run without a database. |
