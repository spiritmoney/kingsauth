# Configuration

Your auth file creates one KingsAuth instance with `kingsAuth({ ... })`. This page lists every option. KingsAuth checks the configuration when it starts and refuses to run half-configured: a missing or weak setting stops it with a message naming the setting and the fix.

```js
import { kingsAuth } from "kingsauth";
import { pgAdapter } from "kingsauth/adapters";
import { consoleMailer } from "kingsauth/plugins";
import pg from "pg";

export const auth = kingsAuth({
  baseURL: process.env.KINGSAUTH_URL,
  secret: process.env.KINGSAUTH_SECRET,
  trustedOrigins: [process.env.KINGSAUTH_URL],
  database: pgAdapter(new pg.Pool({ connectionString: process.env.DATABASE_URL })),
  emailAndPassword: { enabled: true },
  email: { mailer: consoleMailer() },
  emailVerification: { sendOnSignUp: true },
});
```

## Required

| Option | Type | What it does |
| --- | --- | --- |
| `baseURL` | string | The public address of your app, such as `https://app.example.com`. Links in emails and OAuth redirect addresses are built from it. With `https`, the session cookie is `__Host-kingsauth.session` and marked `Secure`. |
| `secret` | string | At least 32 random characters. Run `npx kingsauth secret` to make one. It signs nothing you can see: it keys the hashes of session tokens, codes and links, so keep it stable and private. Changing it has side effects: see [Changing the secret](#changing-the-secret). |
| `trustedOrigins` | string[] | Exact origins allowed to send `POST` requests, such as `["https://app.example.com"]`. Requests from any other origin get `403 origin_not_trusted`. Redirect targets (`callbackURL`, `redirectTo`) must be a path on your site or a URL on one of these origins. |
| `database` | StoreAdapter | Where user data lives. See [Database](#database). |

### Changing the secret

Change `secret` when it may have leaked, and otherwise leave it alone. Changing it:

- signs everyone out, since sessions are looked up by a hash keyed with it;
- makes codes and links already sent stop working (email codes, magic links, password reset and verification links), so people ask for new ones;
- breaks OAuth sign-ins that are in progress: someone who is at the provider's consent screen when you change it comes back to `state_mismatch` and starts again;
- makes saved authenticator app secrets unreadable, so people with two-step verification sign in with a backup code or a passkey and set up their app again (see [Two-step verification](#two-step-verification)).

Pick a quiet moment, and tell people with two-step verification beforehand.

Changing an OAuth provider's client secret (in the provider's console) has a smaller effect: sign-ins that are in progress at that moment fail with `oauth_token_failed` and the person tries again. Update `clientSecret` in your server's settings as soon as you make the new one.

## Sign-in methods

The grouped keys below are the current way to write settings. `npx kingsauth add email`, `add passkeys` and `add two-step` write them for you.

| Option | Default | What it does |
| --- | --- | --- |
| `email.password` | `true` | Email and password: `sign-up/email`, `sign-in/email`, and, with a provider, password reset. |
| `email.verifyOnSignUp` | `false` | `true` emails a verification link after sign-up. `"required"` also gives no session until the email is verified: sign-up answers `verification_sent`, and password sign-in answers `403 email_not_verified` and sends a fresh link. |
| `email.codes` | `false` | Sign-in and email verification with a 6-digit code. `true`, or an object: `expiresInSeconds` (default 300), `attempts` (default 3), `signUp: false` (codes only sign in people who already have an account). |
| `email.links` | `false` | Sign-in with a link sent by email. `true`, or an object: `expiresInSeconds` (default 900), `signUp: false`. A link works once. |
| `saml` | none | Sign-in through a company's SAML 2.0 identity provider. See [SAML](#saml). |
| `oauthProviders` | `[]` | Sign-in with OAuth 2.0 providers. See [OAuth providers](#oauth-providers). |
| `passkeys` | off | Sign-in with passkeys: a fingerprint, face or device PIN instead of a password. Needs `domain`. See [Passkeys](#passkeys). |
| `admin.enabled` | `false` | The admin API. See [Admin](#admin). |
| `twoStep` | off | Lets people add a second step to signing in. See [Two-step verification](#two-step-verification). |

Anything that sends email (confirming addresses, codes, links, the admin API, organizations) needs `email.provider` and `email.from`. In production KingsAuth refuses to start without them. In development it prints emails in your terminal and warns once.

### Older keys

Earlier versions used other names. They still work, and KingsAuth logs one line for each that you use: `Deprecated: <key> is the older way to write this. Use <new key>.` When both are set, the new key wins.

| Older key | Use instead |
| --- | --- |
| `emailAndPassword.enabled` | `email.password` (now on by default) |
| `emailVerification.sendOnSignUp`, `.required` | `email.verifyOnSignUp: true` or `"required"` |
| `emailOTP` (`enabled`, `disableSignUp`, `expiresInSeconds`, `attempts`) | `email.codes` |
| `magicLink` (`enabled`, `disableSignUp`, `expiresInSeconds`) | `email.links` |
| `passkey` (`enabled`, `rpId`, `rpName`, `userVerification`) | `passkeys` (`domain`, `appName`, `userVerification`) |
| `twoFactor` (`enabled`, `issuer`, `page`) | `twoStep` (`appName`, `page`) |
| `email.mailer`, `email.appName` | `email.provider`, `email.appName` |

## Email

KingsAuth never sends email itself. You bring a provider, and KingsAuth hands it each message.

```ts
import { resend } from "kingsauth/plugins";

email: {
  provider: resend({ apiKey: process.env.RESEND_API_KEY }),
  from: process.env.MAIL_FROM,
},
```

| Option | What it does |
| --- | --- |
| `email.provider` | Where emails go: `resend(...)`, `smtp(...)` or `consoleMailer()` (development only), or your own object. Required whenever anything sends email. |
| `email.from` | The sender, such as `"My App <hello@example.com>"`. Required with `resend` and `smtp`. |
| `email.appName` | The name used in emails. Defaults to the host of `baseURL`. |
| `email.logoURL` | An `https` address of a logo to show at the top of each email. Optional. |
| `email.templates` | Your own wording or design, by email kind. |
| `email.waitUntil` | Optional. For hosts that stop work when the answer is sent, pass the host's `waitUntil` so a send can finish. |

KingsAuth does not wait for your provider before it answers. If it did, people with an account would get a slower answer than people without one, and that would show who has an account. A send that fails is written to your log, and the person can ask for a new code.

The included providers:

```js
import { consoleMailer, resend, smtp } from "kingsauth/plugins";

consoleMailer();                              // prints emails; for development, refused in production
resend({ apiKey: process.env.RESEND_API_KEY });
smtp({ url: process.env.SMTP_URL });          // smtps://user:password@smtp.example.com:465, or smtp://...:587 (starts TLS)
```

An empty `apiKey` or `url` stops the app at start-up with the fix (see [start-up checks](start-up-checks.md#email-and-passkey-settings)). The SMTP provider refuses to send without TLS unless you pass `requireTLS: false`, which is only for a local test server. It also takes `tls` (extra TLS options, such as `ca`) and `timeoutMs`. The older `resendMailer` and `smtpMailer` still work.

### The built-in emails

Every email has a plain HTML version and a text version, made from the same words. Each has a heading, a button when it carries a link, and the code in a large box when it carries a code. The app name comes from `email.appName` and the logo from `email.logoURL`. The kinds: verify your email, reset your password, sign-in code, sign-in link, email changed, two-step turned on or off, a new passkey, and the others in the table below.

To write your own mailer, implement this:

```ts
interface EmailMessage {
  to: string;
  from?: string;                   // email.from
  subject: string;
  text: string;
  html?: string;
  kind: string;                    // see the table below
  data?: Record<string, string>;   // { url } or { otp }
}
interface Mailer { name: string; send(message: EmailMessage): Promise<void> }
```

If `send` throws, KingsAuth logs the error and answers the request as usual, so the response never reveals whether an email went out.

Email kinds and their data:

| `kind` | When | `data` |
| --- | --- | --- |
| `verify-email` | Verification link | `url` |
| `verify-email-otp` | Verification code | `otp`, `expires` (minutes) |
| `sign-in-otp` | Sign-in code | `otp`, `expires` (minutes) |
| `magic-link` | Sign-in link | `url`, `expires` (minutes) |
| `password-reset` | Reset link | `url` |
| `email-change-otp` | A code sent to the new address to confirm a change of email | `otp`, `expires` (minutes) |
| `email-changed` | Sent to the old address after the email changed | none |
| `existing-account` | Someone tried to sign up with an email that already has an account | none |
| `security-notice` | Two-step verification was turned on or off, backup codes were replaced, a passkey was added, a sign-in account was connected or disconnected, or an account reset was cancelled | `event`: `two_factor_enabled`, `two_factor_disabled`, `backup_codes_replaced`, `passkey_added`, `account_linked`, `account_unlinked` or `account_reset_cancelled` |
| `account-inactive` | The account will be deleted for not being used | `deleteAt` (milliseconds), `url` (your site) |
| `account-reset` | An admin started a reset of the account | `url` (to cancel), `executeAt` (milliseconds) |
| `account-reset-done` | The reset happened | `url` (to choose a new password, when passwords are on) |
| `org-invitation` | Someone was invited to an organization | `url`, `organization`, `unit` (empty for the whole organization), `role`, `inviter` (their name, or empty) |

Templates replace any of `subject`, `text` and `html`, for one kind:

```js
email: {
  provider,
  from: process.env.MAIL_FROM,
  templates: {
    "sign-in-otp": (data) => ({ subject: `Your code is ${data.otp}`, text: `Your code is ${data.otp}. It works for ${data.expires} minutes.` }),
  },
},
```

### Changing an email

`client.email.change(newEmail)` sends a code to the new address, and `client.email.confirmChange(code)` finishes. Both need a fresh sign-in ([step-up](routes.md#step-up)). Nothing changes until the code is entered. The old address then gets an `email-changed` email, and every other session is signed out. The code lasts as long as a sign-in code (`email.codes.expiresInSeconds`, 5 minutes) and allows `email.codes.attempts` tries (3). A new address that already has an account gets the same answer as any other, with no email, so the form cannot be used to find out who has an account.

## Passwords

| Option | Default | What it does |
| --- | --- | --- |
| `password.minLength` | `8` | Raise the minimum length. It never goes below 8. The maximum is 256. |
| `password.breachCheck` | `true` | Refuses passwords that appear in known data breaches. Only the first 5 characters of the password's SHA-1 hash leave your server, with padding so the answer size reveals nothing. The service is `api.pwnedpasswords.com`; allow it in locked-down networks. If it cannot be reached, the password is allowed and `breach check unavailable` is logged as a warning. |

Passwords are hashed on your server with argon2id (scrypt where argon2 is not available).

## Rate limits

On by default and stored in your database, so they hold across server restarts and many instances.

| Option | What it does |
| --- | --- |
| `rateLimit.enabled` | Set to `false` to turn every limit off. |
| `rateLimit.rules` | Replace the rule for an action. |

| Action | Per IP address | Per account |
| --- | --- | --- |
| `sign-in` | 10 a minute | 10 failed tries in 15 minutes |
| `sign-up` | 5 a minute | none |
| `send-email` | 5 a minute | 5 in 15 minutes |
| `oauth` | 20 a minute | none |
| `wallet` | 20 a minute | 30 an hour |

`sign-in` covers password and code sign-in; its account limit counts only failed tries. `send-email` covers codes, links, password resets and verification emails. `wallet` covers starting a wallet create, send or recovery (the messages in between are not counted). A rule looks like this (seconds; a `max` of 0 turns that half off):

```js
rateLimit: { rules: { "sign-in": { window: 60, max: 20, accountWindow: 900, accountMax: 10 } } },
```

IPv6 addresses are grouped by /64. IP addresses and emails are stored only as keyed hashes.

## IP addresses

| Option | What it does |
| --- | --- |
| `ipAddress.headers` | Headers to read the visitor's address from, in order, such as `["x-forwarded-for"]` or `["cf-connecting-ip"]`. For `x-forwarded-for`, the last address is used: the one your own proxy added. |

With `toNodeHandler`, KingsAuth uses the socket address when no header is set. Only name a header your proxy always sets, since visitors can send any header they like.

## OAuth providers

Any provider that supports the OAuth 2.0 authorization code flow can be added as configuration. KingsAuth always uses PKCE and a state value tied to the browser with a cookie.

```js
oauthProviders: [{
  id: "example",                                   // lowercase letters, digits, dashes
  name: "Example",
  clientId: process.env.EXAMPLE_CLIENT_ID,
  clientSecret: process.env.EXAMPLE_CLIENT_SECRET,
  authorizationURL: "https://accounts.example.com/oauth/authorize",
  tokenURL: "https://accounts.example.com/oauth/token",
  userInfoURL: "https://accounts.example.com/oauth/userinfo",
  scopes: ["openid", "email", "profile"],
}],
```

| Field | Default | What it does |
| --- | --- | --- |
| `id` | required | Used in the routes: `/sign-in/oauth/{id}` and `/callback/{id}`. |
| `name` | | A display name, for your own screens. |
| `clientId` | required | From the provider. |
| `clientSecret` | | From the provider. |
| `authorizationURL`, `tokenURL`, `userInfoURL` | required | The provider's endpoints. Must be `https`, except `http://localhost` and `http://127.0.0.1` for testing. |
| `scopes` | none | Sent space-separated. |
| `tokenAuth` | `client_secret_post` | Or `client_secret_basic`, if the provider wants the secret in an `Authorization` header. |
| `authorizationParams` | | Extra query parameters for the authorization URL, such as `{ prompt: "consent" }`. |
| `profile` | `{ id: "sub", email: "email", emailVerified: "email_verified", name: "name", image: "picture" }` | Where each field sits in the user info response. Dotted paths reach nested fields, such as `"data.email"`. |

Register this redirect address with the provider: `{baseURL}/api/auth/callback/{id}`.

How accounts are matched:

- A returning person is found by the provider's account id, never by email.
- A new person needs an email from the provider (`email_missing` otherwise).
- If the email already belongs to an account, KingsAuth does not join them, since the provider might not have checked that the person owns that address. The sign-in ends with `account_exists`, and the person signs in the way they did before. Once signed in, they can [connect the provider](routes.md#connected-accounts) themselves, after confirming.
- The provider's access token is used once to read the profile and is not stored.

## KingsChat sign-in

```js
kingschat: {
  clientId: process.env.KINGSCHAT_CLIENT_ID,   // from the KingsChat developer portal
  apiKey: process.env.KINGSCHAT_API_KEY,       // optional: unlocks the person's name, picture and email
},
```

Setting `kingschat` turns it on (the engine option `enabled` is set for you). Walkthrough: [kingschat.md](kingschat.md).

| Field | Default | What it does |
| --- | --- | --- |
| `enabled` | on when `kingschat` is set | Turns the routes on. |
| `clientId` | required | Your app's client ID. |
| `apiKey` | none | Your project's API key, server only. Without it people sign in with their KingsChat id only (no name or email). Never give it a public env prefix. |
| `accountsURL` | `https://accounts.kingschat.online` | Where people are sent to sign in. Must be `https` (or localhost for testing). |
| `loginPath` | `/login` | The login page path on `accountsURL`. Some KingsChat pages show `/log-in`; set this if yours does. |
| `connectURL` | `https://connect.kingsch.at` | Where KingsAuth exchanges codes, reads signing keys and the profile. Must be `https` (or localhost). |

Register `{baseURL}/api/auth/callback/kingschat` as the redirect address in the portal.

## Enterprise features

SAML, SCIM and the other enterprise features (listed below as they arrive) live in a second build of the engine, `engine-enterprise.wasm`, which comes in its own add-on package (`npm install @kingsauth/enterprise`; see [packages.md](packages.md)). KingsAuth loads it on its own, instead of `engine.wasm`, when you set one of them; apps that do not use them keep the smaller main engine. If you set one without installing the add-on, start-up stops and names the package. Nothing else changes: same routes, same database. `GET /ok` says `"enterprise": true` when it is the one running.

## Sign in with KingsAuth

Makes KingsAuth the sign-in provider (OpenID Connect) for your own apps. Needs the [enterprise build](#enterprise-features). The flow is in [routes.md](routes.md#sign-in-with-kingsauth-openid-connect).

```js
oidcProvider: {
  enabled: true,
  loginPage: "/sign-in",
  consentPage: "/consent",
  clients: [{
    id: "notes", name: "Notes", secret: process.env.NOTES_CLIENT_SECRET,
    redirectUris: ["https://notes.example.com/callback"],
  }],
},
```

| Option | Default | What it does |
| --- | --- | --- |
| `enabled` | `false` | Turns on the routes. |
| `loginPage` | required | Your page where signed-out people sign in. It gets `?returnTo=`. |
| `consentPage` | required | Your screen that asks "allow this app?". It gets `?request=`. |
| `clients` | required | Your apps, below. |
| `keyId` | `"1"` | Names the signing key. The key itself comes from your app secret, so every server has the same one and nothing is stored. Change the name to rotate. |
| `previousKeyIds` | none | Old key names still listed at `/oidc/jwks`, while tokens signed with them are alive. |
| `codeSeconds`, `tokenSeconds` | `60`, `3600` | How long a code lives (at most 600) and an access or ID token (at most a day). |

| Client option | Default | What it does |
| --- | --- | --- |
| `id` | required | Lowercase letters, digits and dashes. The app's `client_id`. |
| `name` | `id` | Shown on the consent screen. |
| `secret` | none | At least 32 random characters. Leave it out for an app that cannot keep one (single-page or mobile); PKCE protects it. |
| `redirectUris` | required | The exact addresses the app may be sent back to. https, or http for localhost. |
| `scopes` | `openid profile email` | What this app may ask for. |
| `firstParty` | `false` | Skips the consent screen. For your own apps only. |

Changing the app secret changes the signing keys. Apps that cache the keys pick up the new ones from `/oidc/jwks`.

## Log drains

Sends the audit log (every [event type](routes.md#get-adminaudituseridtypebeforelimit100) KingsAuth records) to your own HTTP endpoint, so it can live in your log store. Needs the [enterprise build](#enterprise-features).

```js
logDrains: { enabled: true, url: "https://logs.example.com/kingsauth", secret: process.env.LOG_DRAIN_SECRET },
```

| Option | Default | What it does |
| --- | --- | --- |
| `enabled` | `false` | Turns it on. |
| `url` | required | The address that receives the batches. https, or http for localhost. |
| `secret` | required | At least 32 random characters. Signs every batch. |
| `batchSize` | `100` | Events in one POST, at most 500. A full batch goes at once. |
| `maxDelaySeconds` | `30` | A smaller batch is sent when its oldest event has waited this long. |
| `keepDays` | `7` | How long events wait while your endpoint is down. After that they are dropped, with an error in the server log. |

Each batch is a `POST` of JSON: `{ "batchId": "...", "events": [ { "id", "type", "userId", "metadata", "at" } ] }`. Headers: `x-kingsauth-signature` (`t=<unix seconds>,v1=<hex>`), `x-kingsauth-batch` (the same as `batchId`) and `x-kingsauth-delivery-attempt`. Answer with any 2xx to say you have it.

- **Check the signature.** The `v1` value is the hex HMAC-SHA256, with your `secret`, of `t + "." + the raw body`. Refuse a batch whose `t` is more than a few minutes old.
- **Expect repeats.** Delivery is at least once. Drop events you already have by `id`, or batches by `batchId`. Events from the same millisecond arrive in no fixed order; sort by `at`.
- **Failures back off:** 30 seconds, doubling, up to an hour. Nothing is lost while the endpoint is down, up to `keepDays`.

```js
import { createHmac, timingSafeEqual } from "node:crypto";
function checkBatch(rawBody, header, secret) {
  const t = /t=(\d+)/.exec(header)?.[1], v1 = /v1=([0-9a-f]+)/.exec(header)?.[1];
  if (!t || !v1 || Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${rawBody}`).digest();
  const given = Buffer.from(v1, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
```

The package sends every 15 seconds. Where servers do not run for long, call `auth.drainLogs()` from a scheduled job. Events carry the same details as the audit log, such as IP addresses, so your endpoint should be as private as your database.

## Sentinel

Watches for three attacks and answers each one the way you choose. Needs the [enterprise build](#enterprise-features), which loads by itself when Sentinel is on.

```js
sentinel: {
  enabled: true,
  geo: { latitudeHeader: "x-vercel-ip-latitude", longitudeHeader: "x-vercel-ip-longitude" },
},
```

| Option | Default | What it does |
| --- | --- | --- |
| `enabled` | `false` | Turns it on. Off, nothing is recorded. |
| `credentialStuffing`: `action` | `"block"` | What to do when one address fails against many accounts: `"off"`, `"step_up"` or `"block"`. |
| `accounts` | `10` | Different accounts failed from one address inside the window. 2 to 200. |
| `failures` | `50` | Or this many failures in all, even against one account. At most 5000. |
| `windowMinutes` | `15` | How far back to count. At most a day. |
| `blockMinutes` | `30` | How long the address stays flagged. At most a week. |
| `impossibleTravel`: `action` | `"step_up"` | A sign-in too far from the person's last one for the time that passed. |
| `maxSpeedKmh` | `900` | The fastest anyone could get there. |
| `minDistanceKm` | `200` | Shorter trips are never flagged. |
| `sessionHijack`: `action` | `"block"` | A session cookie that turns up in a different browser, or in a place the person could not have reached. |
| `geo`: `latitudeHeader`, `longitudeHeader` | none | The headers your CDN or proxy sets with the caller's position. Without them, travel is not checked. |
| `trustedIps` | none | Addresses that are never flagged, such as your office. |

What each action means:

- **`"block"`** refuses the sign-in with `403 sentinel_blocked` (for stuffing, with a `retry-after`), or ends the hijacked session.
- **`"step_up"`** lets the sign-in through, but the session must confirm itself again with [`POST /step-up`](routes.md#step-up) before anything sensitive. `GET /session` shows `session.risk` with `flagged` and the `reasons`, so your screens can ask. Confirming makes the session's browser and place the new normal.
- **`"off"`** switches that signal off.

Every signal is an [audit event](routes.md#get-adminaudituseridtypebeforelimit100): `sentinel.credential_stuffing`, `sentinel.impossible_travel`, `sentinel.session_hijack`.

- **Set the position headers only from your own proxy.** Make sure it overwrites them, so a caller cannot send their own. Without that, the travel checks can be dodged.
- **Addresses and accounts are stored as keyed hashes.** The records expire with the window; sessions keep a browser type (without version numbers) and a rounded position for 90 days.
- A store that fails never locks people out: Sentinel lets the sign-in through and logs a warning.

## SCIM

Lets a company's identity provider keep an organization's people and units in step with its own directory. Needs [organizations](#organizations).

```js
scim: { enabled: true, defaultRole: "member", allowedDomains: ["acme.example"] },
```

| Option | Default | What it does |
| --- | --- | --- |
| `enabled` | `false` | Turns on the SCIM address and the token routes. |
| `defaultRole` | `"member"` | The role people provisioned through SCIM start with. SCIM can give no other. |
| `allowedDomains` | any | The email domains SCIM may create or add. Set it: it stops a customer's token from creating accounts on addresses it does not own. |

An organization's owner makes a token with `POST /org/scim/token/create` (permission `scim:manage`) and gives it, with the address `{baseURL}{basePath}/scim/v2`, to the identity provider. See [SCIM provisioning](routes.md#scim-provisioning). Users become members of the organization and groups become units, so the roles in your auth file apply as for anyone else.

## SAML

For a company that signs its people in at its own identity provider. KingsAuth is the service provider.

```js
saml: {
  providers: [{
    id: "acme",
    entityId: "https://idp.acme.example/entity",
    ssoUrl: "https://idp.acme.example/sso",
    certificates: [process.env.ACME_IDP_CERT],
    domains: ["acme.example"],
    organization: "acme",
    role: "member",
  }],
},
```

| `providers[]` option | Default | What it does |
| --- | --- | --- |
| `id` | required | Names the provider in routes. Lowercase letters, digits and dashes. |
| `name` | `id` | Shown by your own screens. |
| `entityId` | required | The identity provider's name (its Issuer). |
| `ssoUrl` | required | Its single sign-on address, https. |
| `certificates` | required | Its signing certificates, PEM or plain base64. Give two while it rotates. Dates are not checked: the certificate is pinned here. RSA only. |
| `spEntityId` | `{baseURL}{basePath}/saml/{id}/metadata` | Your name at the provider (the audience). |
| `emailAttribute`, `nameAttribute` | common names | Which attributes hold the email and the name. |
| `domains` | none | The email domains this provider speaks for. Emails outside them are refused. Only with `domains` is an existing user with the same email joined to the provider on first sign-in. |
| `organization`, `role` | none, `member` | People who sign in join this organization (by slug) with this role. Needs `organizations`. |
| `clockSkewSeconds` | `120` | How far clocks may differ, at most 600. |

Give the company the metadata address `{baseURL}{basePath}/saml/{id}/metadata`, or the sign-in address `{baseURL}{basePath}/saml/{id}/acs`.

What KingsAuth checks, in order: the form is bound to the browser that started it and used once; the response holds exactly one assertion, directly inside it, and nothing encrypted; that assertion has its own signature (RSA with SHA-256, exclusive canonicalization, one reference to the assertion itself, unique IDs) that checks against your certificates, never against keys inside the response; then the issuer, the bearer confirmation (address, request, time), the audience and the time window; and last that this assertion was not used before. Everything the person is told comes from inside the signed assertion. Accounts are matched by the provider's name for the person (`NameID`), never by email alone; a transient name is refused.

## Passkeys

A passkey is a key pair made by the person's device. The private key never leaves the device; KingsAuth keeps only the public key and checks a fresh signature at every sign-in, so there is nothing to steal from your database or to type into a fake site.

```ts
passkeys: { domain: "example.com", appName: "My App" },
```

`npx kingsauth add passkeys --domain example.com` writes it.

| Field | Default | What it does |
| --- | --- | --- |
| `domain` | none, required | The site passkeys belong to: your `baseURL`'s host, or a parent domain of it (`example.com` for `app.example.com`) so one passkey works across your subdomains. In production KingsAuth refuses to start when it does not cover the host of `baseURL`. Choose it once: changing it later means every existing passkey stops working. |
| `appName` | `email.appName` | The name the browser shows when someone creates a passkey. |
| `userVerification` | `"required"` | `"required"` asks for a fingerprint, face or PIN every time. `"preferred"` lets devices without one sign in with a tap. |

People add a passkey while signed in, then sign in with it later, and they get an email when one is added. KingsAuth checks the challenge (single use, 5 minutes), the origin (your site or a trusted origin, over `https` outside localhost), the domain, the signature, user verification and the signature counter. A counter that goes backwards suggests a copied key: the sign-in is refused and a `passkey.counter_mismatch` audit event is written. ES256 and RS256 keys are supported, which covers the passkeys made by phones, computers and security keys in use today. Attestation (which device made the passkey) is not requested or checked.

Your screens use the client, which talks to the browser for you:

```ts
await client.passkey.add();
await client.signIn.passkey();
```

Every route is in [routes.md](routes.md#passkeys). The older `passkey: { enabled, rpId, rpName }` still works.

## Two-step verification

With two-step verification, signing in takes two things: the usual password, email code, link or OAuth account, and then a code from an authenticator app on the person's phone, a backup code, or a passkey. Each person chooses to turn it on for their own account.

```ts
twoStep: {},
```

`npx kingsauth add two-step` writes it.

| Field | Default | What it does |
| --- | --- | --- |
| `appName` | `email.appName` | The name authenticator apps show next to the code. |
| `page` | `/two-factor` | Where sign-ins that end in a redirect (magic links, OAuth) send the person for their second step. |
| `stepUpSeconds` | 600 | Top-level option. How long a sign-in or [step-up](routes.md#step-up) counts as fresh for sensitive actions. |

How it works:

- Authenticator app codes follow the standard used by every common app: 6 digits, a new one every 30 seconds. KingsAuth accepts the code before and after the current one, for clocks that drift a little, and never accepts the same code, or an older one, twice.
- Turning it on gives ten backup codes, shown once. Each works once. KingsAuth keeps only keyed hashes of them.
- A person with a passkey can use it as the second step.
- After a password, code or link, the person has 5 minutes and 5 tries for the second step.
- The person is emailed (`security-notice`) whenever two-step verification is turned on or off or backup codes are replaced.

The authenticator app's secret is stored encrypted with a key made from your `secret`. If you change your `secret`, saved app secrets can no longer be read: people with two-step verification sign in with a backup code or passkey, then set up their app again. Plan a change of `secret` with this in mind.

Your sign-in screen checks for the second step. Give `createClient` an `onSecondStep` function and every sign-in handles it, or call `client.twoStep.verify(code)` yourself. See [Two-step verification](two-step-verification.md). The older `twoFactor: { enabled, issuer, page }` still works.

Every route is in [routes.md](routes.md#two-step-verification).

## Admin

KingsAuth has an admin API and no admin screens: you build those. Who is an admin is up to you. Give a user a role on your server, and list the roles that count as admin:

```js
admin: { enabled: true },             // roles: ["admin"] by default
// later, in a script or your own protected route:
await auth.setRole(userId, "admin");  // null removes it
```

`role` is also on the user that `/session` returns, so your screens can show or hide admin pages. Admin routes check it on every request.

| Field | Default | What it does |
| --- | --- | --- |
| `enabled` | `false` | Turns on the admin routes. Needs `email.mailer`. |
| `roles` | `["admin"]` | The roles that count as admin. |
| `resetWaitSeconds` | 86400 | How long an admin-assisted reset waits for the person to cancel it. It cannot be shorter than 24 hours. |
| `resetPage` | `/account-reset` | Your page for cancelling a reset. The emailed link is `resetPage?token=...`, and your page sends the token to `POST /account-reset/cancel`. |
| `passwordResetPage` | `/reset-password` | Where the new-password link points once a reset is done. |

What admins can do:

- List and find users, ban them (for a while or until unbanned) and unban them. A ban ends every session at once. Admins cannot be banned, so one admin cannot lock out the others.
- See and end any user's sessions.
- Read the audit log, newest first.
- Reset an account for someone who lost their second step or their passkeys and has proved who they are to you some other way. Nothing happens for 24 hours. The person is emailed straight away and can cancel from that email or while signed in. When the wait is over, their two-step verification and passkeys are removed, every device is signed out, and they are emailed a link to choose a new password (or to sign in their usual way, when passwords are off).

Reading needs an admin session. Every change also needs a fresh [step-up](routes.md#step-up) and is written to the audit log with the admin's id under `by`. Every route is in [routes.md](routes.md#admin).

## Organizations

Organizations group people: a church and its zones, a company and its teams, a school and its classes. Units nest inside each other, people join by email invitation, and each membership carries a role. There are no screens; you build them on the [organization routes](routes.md#organizations).

```js
organizations: { enabled: true },
```

| Field | Default | What it does |
| --- | --- | --- |
| `enabled` | `false` | Turns on the organization routes. Needs `email.mailer`, since invitations are emailed. |
| `maxDepth` | 8 | How deep units may nest, at most 32. |
| `invitationSeconds` | 604800 | How long an invitation works (7 days). |
| `invitationPage` | `/accept-invitation` | Your page for accepting. The emailed link is `invitationPage?token=...`; your page can show what it is for with `GET /org/invitation?token=...` and accepts with `POST /org/invitation/accept`. |

How it fits together:

- Whoever creates an organization becomes its first member, as `owner`. An organization always keeps at least one owner.
- A membership is for the whole organization or for one unit. A role held on a unit also counts in every unit below it, so the admin of a zone can look after its groups and cells but not the zone next door.
- Roles are lists of permissions (see [Permissions](#permissions)). Unless you define your own, there are three: `owner` may do everything, `admin` may manage units, members and invitations, and `member` may see the organization and its members.
- Nobody can give a role with more rights than their own, or change someone whose role has more rights than theirs.
- An invitation works once, for the invited address only, and only after that address is verified. A new invitation to the same address and place replaces the old one.
- Deleting an organization needs a fresh [step-up](routes.md#step-up). Every change is written to the audit log.

## Permissions

You decide what people may do in your app. Name your roles and give each a list of permissions, written as `resource:action`:

```js
permissions: {
  roles: {
    pastor: ["*"],                                               // everything
    leader: ["org:read", "unit:*", "member:*", "invitation:*", "song:*"],
    singer: ["org:read", "song:read"],
    auditor: ["report:read"],
  },
  creatorRole: "pastor",
},
```

| Field | Default | What it does |
| --- | --- | --- |
| `roles` | `owner`, `admin`, `member` | Each role and its permissions. `resource:*` covers every action on a resource, and `*` covers everything. Names use lower-case letters, digits, `-`, `_` and `.`. |
| `creatorRole` | `owner` | The role given to whoever creates an organization. With organizations on, it must hold every organization permission below, so `["*"]` is simplest. |

The same roles work in two places:

- **App-wide.** A user's `role` (set with `auth.setRole`) gives them that role's permissions everywhere outside organizations.
- **In an organization.** A membership's role counts for the whole organization, or for one unit and every unit under it. App-wide roles do not reach into organizations.

Check on your server with `auth.can`:

```js
const user = (await auth.getSession(request.headers)).user;
if (!(await auth.can(user, "song:delete", { orgId, unitId }))) {
  return new Response("Not allowed", { status: 403 });
}
```

Leave out `orgId` to check the app-wide role. `auth.check` gives the same answer with the reason, such as `"not allowed by role in the organization"`. A banned user may do nothing. Your screens can ask `POST /can` to show or hide buttons, but only your server's check counts.

### Your own rules

Some rules do not fit in a role: "only during office hours", "only their own posts", "nobody renames anything during the conference". Add a `policy` function. It is asked after roles, for every check: `auth.can`, `POST /can` and KingsAuth's own organization routes.

```js
permissions: {
  roles: { ... },
  policy: async ({ user, action, orgId, unitId, resource, allowedByRole, via }) => {
    if (action === "post:delete" && resource.authorId === user.id) return { allow: true, reason: "their own post" };
    if (action === "org:update" && conferenceWeek()) return { allow: false, reason: "names are frozen this week" };
    // return nothing: roles decide
  },
},
```

- Return `{ allow: true }` or `{ allow: false }`, with a `reason`, to decide. Return nothing to let roles decide. `true` and `false` work too.
- Every decision your policy makes is written to the audit log as `policy.allow` or `policy.deny`, with the action, the organization and unit, your reason, what roles alone said, and `via` (`server`, `route` or `api-key`).
- If the function throws or returns something else, the action is denied and `policy.error` is logged. It fails closed.
- `resource` is whatever you passed to `auth.can` besides `orgId` and `unitId`. On KingsAuth's routes it holds what the route acts on, such as `{ memberId, userId, role }`.
- A policy cannot let in a banned user, someone who is not a member of the organization a route belongs to, or anyone handing out a role stronger than their own.
- It runs on every check, so keep it quick.

KingsAuth's own organization routes check these permissions:

| Permission | Lets someone |
| --- | --- |
| `org:read` | See the organization and its units |
| `org:update`, `org:delete` | Rename it, change its slug, delete it |
| `unit:create`, `unit:update`, `unit:delete` | Add, rename or move, and remove units |
| `member:read`, `member:update`, `member:remove` | See members, change their roles, remove them |
| `invitation:create`, `invitation:read`, `invitation:revoke` | Invite people, see invitations, cancel them |
| `api-key:create`, `api-key:read`, `api-key:revoke` | Make, see and revoke the organization's [API keys](#api-keys) |
| `scim:manage` | Make, see and revoke the organization's [SCIM tokens](#scim) |

## API keys

API keys let scripts, other servers and partners call your API without a browser session. Turn them on, then people make keys with [the API key routes](routes.md#api-keys) from your settings screens:

```js
apiKeys: { enabled: true },
```

On your server, read the key from the request and ask about it like a user:

```js
const key = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
if (!(await auth.can({ apiKey: key }, "report:read", { orgId }))) {
  return new Response("Not allowed", { status: 403 });
}
```

- **A person's key** carries a list of permissions, and can do only what is on that list and what the person may still do. Take a role away and their keys lose it too; ban or delete the person and their keys stop.
- **An organization's key** belongs to the organization, not to whoever made it, so it keeps working when people come and go. It can do what is on its list, inside that organization only. Whoever makes it must hold every permission they give it.
- The list is a hard limit: not even your policy function can reach past it. Within it, your policy function is asked as usual, with `via: "api-key"` and the key's id, name and organization.
- Keys look like `ka_7hq2mxpa_...`. KingsAuth shows the whole key once and stores only a keyed hash made with your app `secret`, so changing the secret stops every key. Lists show the first part (`ka_7hq2mxpa`) so people can tell their keys apart.
- A key can expire (up to two years) and can be revoked at any time. When it was last used is noted, at most once a minute. Making and revoking keys is written to the audit log.
- `auth.verifyApiKey(key)` tells you which key it is (`id`, `name`, `userId` or `orgId`, `permissions`), or `null`.

## Wallets

One wallet per person

## Wallets

One wallet per person, per chain, in your app, with the key split three ways. Testnets only for now. The full guide is [wallets.md](wallets.md).

```js
wallets: {
  walletKey: process.env.KINGSAUTH_WALLET_KEY,
  chains: { "base-sepolia": { rpcUrl: process.env.BASE_SEPOLIA_RPC_URL } },
},
```

| Field | Default | What it does |
| --- | --- | --- |
| `chains` | none (required) | The chains to turn on, by key, chosen by you: there is no default chain and no built-in address. Each needs your own `rpcUrl` (checked at start-up: it must answer with the chain's real id), and may have and the `tokens` and `contracts` wallets may use there ([wallets.md](wallets.md#tokens-and-contracts)). Testnets only. The contracts that run smart accounts may not be listed ([wallets.md](wallets.md#contracts-and-upgrades)). |
| `chains.<key>.account` | `"eoa"` | `"safe"` gives new wallets on this chain a Safe smart account owned by the split key ([wallets.md](wallets.md#smart-accounts)). |
| `chains.<key>.bundlerUrl` | none | Your ERC-4337 bundler for this chain (EntryPoint v0.7). Needed with `account: "safe"`; refused without it. |
| `plan` | none | `"pro"` asks for the [Pro features](wallets.md#pro-features) below. They work only while your project has a current Pro entitlement from the wallet service, so this needs `projectKey` and `entitlementUrl`. |
| `projectKey` | none | Your project key from the [wallet service](wallet-service/README.md) (`kwp_...`). With it, your server counts wallet transactions (1,000 a month are free) and asks for entitlements. Needed for Pro. Keep it on the server, like the app secret; `doctor` warns if it reaches a client bundle. |
| `entitlementUrl` | none | The address of the wallet service your project is on. |
| `chains.<key>.paymasterUrl` | none | The short form of `paymaster: { url }`. Use `paymaster` instead when you need `context`, `feeToken` or `maxFee`. Setting both with different addresses stops every request. |
| `chains.<key>.paymaster` | none | Pro. `{ url, context?, feeToken?, maxFee? }`: your ERC-7677 paymaster service pays the fees, or with `feeToken` (a listed token) and `maxFee` (its units) fees are paid in that token. Smart accounts only. |
| `chains.<key>.sessionKeys` | none | Pro. `{ enabled: true, maxSeconds?, gasFloat? }`: session keys, where Safe's AllowanceModule is deployed (Ethereum Sepolia among the testnets). `maxSeconds` default 7 days, at most 30; `gasFloat` default `"0.002"`. |
| `walletKey` | none (required) | Seals your server's piece of each key. Write it in your auth file: `walletKey: process.env.KINGSAUTH_WALLET_KEY`. At least 32 characters, different from `secret`. KingsAuth does not start without it. Back it up: without it, your server's pieces cannot be opened. |
| `walletKeyPrevious` | `process.env.KINGSAUTH_WALLET_KEY_PREVIOUS` | Only while changing the wallet key: the old key (or several, comma separated). It opens pieces sealed before the change; new seals use `walletKey`. See [wallets.md](wallets.md#changing-the-wallet-key). |
| `perTransactionLimit` | `"0.1"` | Sending more than this, in native units, needs a fresh step-up. |
| `dailyLimit` | `"1"` | The most one wallet sends in any 24 hours, in native units. |
| `confirmNewRecipients` | `true` | A fresh step-up before the first send to an address. |

Wallets live in `wallet.wasm`, loaded only when `wallets` is set. Your handler serves it to browsers at `{basePath}/wallet.wasm`. Start-up refuses a missing or short `walletKey`, one equal to `secret`, no chains, an unsupported chain, a missing `rpcUrl`, and an `rpcUrl` that does not answer or serves another chain id. Wallet RPC calls go through the `fetch` option like every other outbound call.

## Keeping user data

KingsAuth keeps user data only as long as it needs to. These are the defaults; each can be changed.

| What | Default | Option |
| --- | --- | --- |
| A session, unused | 7 days | `session.idleSeconds` |
| A session, at most | 30 days | `session.absoluteSeconds` |
| Audit log events | 1 year | `retention.auditLogDays` (365) |
| An account nobody has used | 2 years, then deleted | `retention.inactiveAccountDays` (730) |
| Warning before that deletion | 30 days | `retention.inactiveWarningDays` (30) |

```js
retention: { auditLogDays: 365, inactiveAccountDays: 730, inactiveWarningDays: 30 },
```

`0` for `auditLogDays` or `inactiveAccountDays` means no limit. An account counts as used whenever its owner signs in or opens your app while signed in. Thirty days before an unused account is deleted, its owner is emailed (`account-inactive`); signing in before then keeps it. An account is never deleted without that warning, even if maintenance did not run for a while. Deleting an account removes its sessions, sign-in accounts, passkeys, two-step settings and wallets; its audit events stay until they are old enough to go. At most 500 accounts are warned or deleted in one run, so the first run on an old database does not send a flood of email.

Codes, links and sessions that have expired are removed too. All of this happens during [maintenance](#maintenance).

## Privacy

Gives people their rights over their user data (GDPR, NDPR and laws like them): a copy of everything held, deletion with a waiting period, and a record of what they agreed to. KingsAuth supplies the routes and the records; your screens, wording and policy are yours.

```js
privacy: { enabled: true, deleteGraceDays: 14, consentPurposes: ["marketing", "analytics"] },
```

| Option | Default | What it does |
| --- | --- | --- |
| `enabled` | `false` | Turns the routes on. See [Privacy routes](routes.md#privacy). |
| `deleteGraceDays` | `14` | How long a deletion waits before [maintenance](#maintenance) carries it out, 0 to 90. The person can cancel until then. |
| `consentPurposes` | none | The things people can agree to, each a short name of letters, digits, dashes and underscores. |

- **Export and deletion need a fresh step-up**, so a stolen session cannot take a copy or start a deletion.
- **Deletion covers** the account, sessions, sign-in methods, passkeys, wallet records, API keys, app approvals, consent records and the person's audit events. Wallet records go too: the app's share of the keys is removed, so ask people to keep their own backup first.
- **Run maintenance.** Deletions happen when `auth.maintain()` runs (every hour by default; see [Maintenance](#maintenance)). `auth.maintain()` reports them as `deletionsDone`.
- **Your own copies** of user data, such as logs, mail lists and backups, are yours to remove. Consent records are kept as evidence while the account lives.

## Maintenance

Some work is due at a time rather than asked for by a request: removing expired and old data, warning and deleting unused accounts, and carrying out an admin-assisted reset once its wait is over. While your server runs, KingsAuth does this every hour, starting with the first request.

| Option | Default | What it does |
| --- | --- | --- |
| `maintenance.intervalSeconds` | 3600 | How often it runs. At least 60. |
| `maintenance: false` | | Turns the timer off. |

On platforms where servers do not stay up (serverless functions), set `maintenance: false` and call `auth.maintain()` from a scheduled job, once an hour. It is safe to run from several servers at once.

## Sessions and paths

| Option | Default | What it does |
| --- | --- | --- |
| `session.idleSeconds` | 7 days | A session ends after this long without use. Reading the session refreshes it, at most once a day. |
| `session.absoluteSeconds` | 30 days | A session ends this long after sign-in, used or not. |
| `basePath` | `/api/auth` | Where KingsAuth's routes live. |

Session tokens are random, sent only in an `HttpOnly`, `SameSite=Lax` cookie, and stored only as HMAC-SHA256 hashes keyed with your secret.

## Database

`database` takes a StoreAdapter. Pick the one that matches how your app talks to Postgres; all of them pass the same test suite and use parameterized queries only.

```js
import { pgAdapter, prismaAdapter, drizzleAdapter, typeormAdapter } from "kingsauth/adapters";

pgAdapter(new pg.Pool({ connectionString: process.env.DATABASE_URL }));  // node-postgres
prismaAdapter(prisma);          // a PrismaClient
drizzleAdapter(db);             // a Drizzle database on node-postgres or postgres.js
typeormAdapter(dataSource);     // an initialized TypeORM DataSource
```

Create the tables with `npx kingsauth migrate`, or print them for your schema tool with `npx kingsauth generate --orm prisma|drizzle|typeorm|sql`.

`memoryAdapter()` from `kingsauth` keeps everything in memory for tests. It refuses to run when `NODE_ENV` is `production`.

## Other options

| Option | What it does |
| --- | --- |
| `fetch` | The `fetch` used for outbound calls (breach check, OAuth, wallet RPC). Defaults to the global `fetch`. Handy in tests. |
| `logger` | `(level, message, fields) => void`. Defaults to the console. KingsAuth never logs passwords, codes or tokens. |

## What the instance gives you

| Member | What it does |
| --- | --- |
| `auth.handler(request)` | Takes a web `Request`, returns a `Response`. Mount it at `/api/auth/*`. |
| `auth.getSession(headers)` | Returns `{ user, session }` for the request's cookie, or nulls. For your server code. |
| `auth.setRole(userId, role)` | Gives a user a role such as `"admin"`, or removes it with `null`. See [Admin](#admin). |
| `auth.maintain()` | Runs work that is due now. See [Maintenance](#maintenance). |
| `auth.options` | `{ baseURL, trustedOrigins, basePath }`, without the secret. Read by `npx kingsauth doctor`. |
| `toNodeHandler(auth.handler)` | From `kingsauth`: the same handler for Node's `http` module. |
