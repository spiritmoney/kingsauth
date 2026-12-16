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
| `same_email` | 400 | The new email is the one the person already has. | Ask for a different address. |
| `invalid_type` | 400 | `type` for an email code is not `sign-in` or `email-verification`. | Use one of those two. |
| `invalid_callback_url` | 400 | A redirect target is not on your site or a trusted origin. | Use a path such as `/dashboard`, or add the origin to `trustedOrigins`. |
| `weak_password` | 400 | The password is shorter than the minimum (8, or your `password.minLength`), or longer than 256. | Ask for a longer password. |
| `breached_password` | 400 | The password appears in a known data breach. | Ask for a different password. |
| `invalid_credentials` | 401 | Wrong email or password. KingsAuth does not say which. | Let the person try again, or offer a password reset. |
| `email_not_verified` | 403 | Email verification is required and this address is not verified. A new link was sent. | Ask the person to check their inbox. |
| `origin_not_trusted` | 403 | A `POST` came without an `Origin` header, or from an origin not in `trustedOrigins`. | Add your site's origin to `trustedOrigins`. Scripts must send an `Origin` header. |
| `invalid_otp` | 400 | The code is wrong or has expired. | Let the person try again, or send a new code. |
| `too_many_attempts` | 429 | Too many wrong codes (3 by default). The code, or the sign-in waiting for a second step, no longer works. | Send a new code, or sign in again. |
| `invalid_token` | 400 | A link or reset token was used, has expired, or is not right. | Ask for a new link. |
| `kingschat_bad_callback` | 400 | The reply from KingsChat had no code or no state. | Start the sign-in again. |
| `kingschat_redirect_test` | 400 | The KingsChat portal's Test Redirect URL check reached the callback. The address works; no one was signed in. | Nothing to fix. |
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
| `forbidden` | 403 | An admin route was called by someone whose role is not in `admin.roles`, or a member's role in an organization does not allow the action. | Sign in as an admin, or give the role with `auth.setRole`. In an organization, ask someone with the right role. |
| `user_banned` | 403 | The account is banned. | Tell the person their account is suspended and how to reach you. |
| `cannot_ban_admin` | 400 | The user has an admin role. | Remove the role first with `auth.setRole(userId, null)`. |
| `user_has_no_email` | 400 | An admin-assisted reset was asked for a person with no email address (for example someone who signed in with KingsChat and has none). They could not be told about it or cancel it. | Help them another way; they can still be banned or signed out. |
| `reset_pending` | 409 | An admin-assisted reset is already waiting for this account. | Wait for it, or cancel it first. |
| `no_password` | 400 | Step-up with a password on an account that has none. | Use a code or a passkey. |
| `not_found` | 404 | No route matches, or the method is not on (for example email codes without `email.codes`). | Check the path and your configuration. |
| `storage_error` | 500 | KingsAuth could not reach the database. | Run `npx kingsauth doctor`. |
| `internal_error` | 500 | Something unexpected went wrong. It is logged. | Try again; if it keeps happening, check your server logs. |

## Organization and API key errors

| Code | Status | What happened | What to do |
| --- | --- | --- | --- |
| `org_not_found` | 404 | No organization with this id, or the caller is not a member of it. | Check the id. |
| `unit_not_found` | 404 | No unit with this id in this organization. | Check the id. |
| `member_not_found` | 404 | No membership with this id in this organization. | Check the id. |
| `invitation_not_found` | 404 | The invitation was accepted, revoked or replaced. | Nothing to do, or invite again. |
| `invalid_slug` | 400 | The slug is not 2 to 64 lower-case letters, digits and dashes. | Ask for another. |
| `slug_taken` | 409 | Another organization uses this slug. | Ask for another. |
| `invalid_role` | 400 | The role is not defined. | Use a role from `permissions.roles`, or `owner`, `admin` or `member` when you have not defined your own. |
| `role_too_high` | 403 | The role holds a permission the caller does not hold there. | Ask someone with a stronger role. |
| `last_owner` | 400 | The change would leave the organization with no owner. | Give the owner role to someone else first. |
| `unit_too_deep` | 400 | Units would nest deeper than `organizations.maxDepth`. | Put the unit higher up, or raise `maxDepth`. |
| `unit_limit` | 400 | The organization already has 1000 units. | Remove units you no longer need. |
| `unit_not_empty` | 409 | The unit has units under it. | Move or delete them first. |
| `invalid_parent` | 400 | A unit cannot move under itself or one of its own units. | Pick another place. |
| `invitation_email_mismatch` | 403 | The signed-in person's email is not the invited one. | Sign in with the invited address. |
| `invalid_permissions` | 400 | An API key's permissions are missing, more than 100, or not written as `resource:action`, `resource:*` or `*`. | Fix the list. |
| `owns_organization` | 409 | The person asked to delete their account but is the only owner of an organization with other people in it. | Give the owner role to someone else, or delete the organization, then ask again. |
| `unknown_purpose` | 400 | A consent answer named a purpose that is not in `privacy.consentPurposes`. | Add the purpose to the auth file, or send one that is listed. |
| `sentinel_blocked` | 403 | [Sentinel](config.md#sentinel) stopped a sign-in: too many failures from the address, or a trip too fast to be real. | Wait for the `retry-after` seconds, or sign in from the usual place. |
| `request_not_found` | 404 | A sign-in-with-KingsAuth request has expired (15 minutes) or was already answered. | Start again from the app. |
| `scim_token_limit` | 400 | The organization already has 20 live SCIM tokens. | Revoke tokens no longer used. |
| `api_key_limit` | 400 | The person or organization already has 50 keys. | Revoke keys no longer used. |
| `api_key_not_found` | 404 | No key with this id that the caller can see. | Check the id. |
| `already_member` | 409 | The person already has a membership at that place. | Change their role instead. |

## Wallet errors

From the `/wallet` routes, and from `kingsauth/client` as `KingsAuthError` with the same `code`. See [wallets.md](wallets.md).

| Code | Status | What happened | What to do |
| --- | --- | --- | --- |
| `chain_not_enabled` | 400 | The chain is not in `wallets.chains`. | Use a chain you turned on, or add it. |
| `wallet_exists` | 409 | The person already has a wallet on this chain. One per person, per chain. | Use the one they have. |
| `wallet_not_found` | 404 | No wallet on this chain yet. | Create one first. |
| `wallet_busy` | 409 | Another wallet step for this chain is running for this person. | Let it finish, or cancel it with `/wallet/cancel`. |
| `run_conflict` | 409 | The wallet step moved on in another server and could not be continued here, after several tries. Rare; it means many requests for one step arrived at once. | Start again. |
| `run_not_found` | 404 | The wallet step has ended, took longer than 3 minutes, or belongs to another session. | Start again. |
| `run_not_finished` | 409 | Finish was called before the step was done. | Keep calling `/wallet/run` until it answers `done`. |
| `run_failed` | 400 | A protocol message was refused, so the step ended. Also what an old device gets after a recovery. | Start again. On an old device, recover first. |
| `address_mismatch` | 400 | The device and your server made different wallets. Nothing was saved. | Start again. |
| `invalid_address` | 400 | The recipient is not a valid address, is the zero address, or is the wallet itself. | Ask for the address again. |
| `invalid_amount` | 400 | The amount is not a positive number with at most the token's decimals (18 for the native coin). | Send text such as `"0.01"`. |
| `token_not_allowed` | 403 | The token is not in `wallets.chains.<chain>.tokens`. | Add it, or send a listed one. |
| `contract_not_allowed` | 403 | The contract is not in `wallets.chains.<chain>.contracts`. | Add it with the functions that may be called. |
| `function_not_allowed` | 403 | The function is not in the contract's `functions`, or not written as a plain signature. | Add it, written like `mint(address,uint256)`. |
| `invalid_arguments` | 400 | The arguments do not fit the function: wrong count, or a value of the wrong type or out of range. The message says which. | Send addresses and numbers as text, booleans as true or false. |
| `daily_limit_reached` | 403 | This send would go over `wallets.dailyLimit` for the last 24 hours. `remaining` says how much is left. | Wait, or send less. |
| `insufficient_funds` | 400 | The balance does not cover the amount plus the most the fee can be. `balance` and `needed` say how much. | Add funds from a testnet faucet. |
| `rpc_failed` | 502 | Your RPC did not answer as expected. The message says which mistake it looks like: the address could not be reached, the provider refused the key (401 or 403), it is limiting requests (429), or it serves another chain than the one you named. The RPC address itself is never in the message. | Check `rpcUrl` for that chain, or run `npx kingsauth doctor`; try again. |
| `broadcast_failed` | 502 | The chain refused the signed transaction, or your bundler refused the signed operation. The message says why. | Check the message; try again. |
| `bundler_failed` | 502 | Your bundler did not answer, serves another chain or not the EntryPoint v0.7, could not estimate the operation, or gave a gas estimate above the cap. The message says why. | Check `bundlerUrl` and that it serves EntryPoint v0.7; try again. |
| `sessions_not_enabled` | 403 | Session keys are not on for this chain. | Add `sessionKeys: { enabled: true }` to the chain, with `plan: "pro"`. |
| `account_required` | 400 | Session keys need a smart account, and this wallet was made without one. | Use a chain with `account: "safe"`. |
| `invalid_session` | 400 | The session's `seconds`, `resetMinutes` or limit is out of range. The message says which. | Ask for less. |
| `session_not_found` | 404 | There is no such session key for this person. | List them with `GET /wallet/sessions`. |
| `session_not_ready` | 409 | The session key's setup has not finished. | Finish it with `/wallet/send/finish`. |
| `session_expired` | 403 | The session key expired; its key is deleted. | Start a new one. |
| `session_revoked` | 403 | The session key was revoked; its key is deleted. | Start a new one. |
| `session_not_allowed` | 403 | The session key is for another asset, or the send is a contract call. | Send the session's asset, or use the device. |
| `session_limit_reached` | 403 | This would go over the session key's on-chain limit. `remaining` says how much is left. | Send less, wait for the reset, or start a new one. |
| `quota_reached` | 403 | The project is on the free plan and has sent its 1,000 wallet transactions for the month. | Upgrade the project in the wallet service, or wait for the next month. See [wallet-service/README.md](wallet-service/README.md). |
| `plan_required` | 403 | A Pro feature was asked for and the project has no current Pro entitlement (the plan lapsed, the wallet service could not be reached for too long, or `projectKey` is wrong). | Check the project key, the plan in the wallet service, and `GET /wallets` `plan`. |
| `nothing_to_remove` | 400 | No ended session key is waiting to be taken off this account. | Nothing to do. |
| `session_out_of_gas` | 400 | The session key has used up its gas float. | Start a new session key. |
| `account_unavailable` | 503 | The chain does not have the Safe contracts at their published addresses with their published code, so no smart account is deployed there. It is logged. | Check that `rpcUrl` points at the chain you meant. |
| `signature_mismatch` | 500 | The signature did not recover to the wallet's address, so nothing was sent. It is logged. | Try again; report it if it repeats. |
| `transaction_mismatch` | client | The server's transaction differs from what the person asked to send, so the device signed nothing. | Treat it as a warning sign; check your server. |
| `device_share_missing` | client | This device does not hold the wallet's device piece. | Recover the wallet on this device. |
| `backup_not_opened` | client | The passphrase, file or passkey did not open the backup, or the backup is for another wallet. | Try again with the right one. |
| `weak_passphrase` | client | A file backup passphrase is shorter than 12 characters. | Ask for a longer one. |
| `cancelled` | client | `confirm` returned false. | Nothing to do. |
| `run_timeout` | client | A wallet step took longer than 3 minutes. | Try again. |
| `wallet_wasm_missing`, `wallet_wasm_mismatch` | client | `wallet.wasm` could not be loaded, or is not the file this release shipped. | Check that wallets are on in auth.ts and that `/api/auth/wallet.wasm` reaches your handler. Only if you pass `walletWasm` yourself: serve the file from the same package version. |
| `backup_unavailable` | client | The device cannot keep the backup in a passkey, and no passphrase file is set up, so no wallet is made. | Give `createClient({ backup: { passphrase, saveFile } })`. |
| `chain_required` | client | The call named no chain, and your app has more than one turned on. | Pass `chain`. The message lists the chains. |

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
| `account_exists` | OAuth, KingsChat | An account with this email already exists. KingsAuth does not join accounts by email alone. | Ask the person to sign in the way they did before; they can connect the provider afterwards. |
| `kingschat_code_rejected` | KingsChat | KingsChat did not accept the code (used, expired or wrong). | Offer to try again. |
| `kingschat_token_invalid` | KingsChat | The token from KingsChat failed its checks (signature, issuer, app or expiry). | Offer to try again; the server log has details. |
| `kingschat_reauth_required` | KingsChat | The KingsChat session has ended, so no new access token can be made. | Ask the person to sign in with KingsChat again. |
| `kingschat_invalid_client` | KingsChat | KingsChat does not recognise `kingschat.clientId`. | Check the client ID in the developer portal. |
| `kingschat_bad_response` | KingsChat | KingsChat sent a reply KingsAuth could not read. | Offer to try again. |
| `kingschat_unavailable` | KingsChat | KingsChat could not be reached. | Offer to try again in a moment. |
| `saml_response_invalid` | SAML | The response was not usable: not XML, more than one assertion, encrypted, or missing a part. | Offer to try again; ask the company's administrator to check the provider's settings. |
| `saml_unsigned` | SAML | The assertion carries no signature. KingsAuth only accepts signed assertions. | Ask the administrator to sign the assertion (not only the response). |
| `saml_signature_invalid` | SAML | The signature does not check against the certificate in your auth file, or uses a method we do not accept (RSA with SHA-256 only). | Check `certificates`; the company may have rotated its certificate. |
| `saml_issuer_mismatch` | SAML | The assertion names another issuer than `entityId`. | Check `entityId`. |
| `saml_audience_mismatch` | SAML | The assertion is for another app. | The provider's "audience" must be the `spEntityId`, by default the metadata address. |
| `saml_expired` | SAML | The assertion is outside its time window (a little skew is allowed). | Offer to try again; check the clocks if it repeats. |
| `saml_replayed` | SAML | This assertion was already used. | Start again. |
| `saml_rejected` | SAML | The provider said no, or the answer was for another address or another request. | Start again from your own screen. |
| `saml_domain_not_allowed` | SAML | The email is not in the provider's `domains`. | Tell the person this sign-in is for their company's addresses only. |
| `account_in_use`, `already_linked`, `provider_already_linked` | Connecting an account | See the table above. | As above. |
| `user_banned` | OAuth, KingsChat | The account is banned. | Tell the person their account is suspended. |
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
| `email.provider`, `email.from` | Something sends email (confirming addresses, codes, links, the admin API, organizations) and a provider or sender is missing, or the provider is the console mailer. In development a missing provider only warns. |
| `passkeys` | `domain` is missing, or is not your `baseURL`'s host or a parent domain of it (in production), or `userVerification` is not `"required"` or `"preferred"`. |
| `retention.*` | A number of days is below 0, or `inactiveWarningDays` is below 1 or not fewer than `inactiveAccountDays`. |
| `admin.roles` | A role name is empty. |
| `admin.resetPage`, `admin.passwordResetPage` | Not a path on your site or a trusted origin. |
| `twoStep.page` | Not a path on your site or a trusted origin. |
| `oauthProviders` | An `id` is not lowercase letters, digits and dashes, is repeated, a `clientId` is missing, an endpoint is not `https`, or `tokenAuth` is not supported. |
| `database` | Missing. KingsAuth does not run without a database. |
| `KINGSAUTH_WALLET_KEY` | Wallets are on and it is not set, or it equals `KINGSAUTH_SECRET`. |
| `wallets.walletKey` | Shorter than 32 characters. |
| `wallets.chains.*` | Empty, an unknown chain, a chain that is not a testnet, or an `rpcUrl` that is not `https` (`http` only for `localhost`). |
| `wallets.perTransactionLimit`, `wallets.dailyLimit` | Not a positive amount in native units, or the per-transaction limit is above the daily limit. |
