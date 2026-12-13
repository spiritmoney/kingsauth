# KingsAuth threat model, v0

This is the first threat model for KingsAuth. It covers sessions, sign-in with KingsChat, and key splitting for wallets. It will be revised at the end of each phase and handed to the external auditors.

## What we protect

- **User accounts.** Nobody should be able to act as a user without their password, passkey, KingsChat account or second step.
- **Sessions.** A stolen database or log must not give an attacker a working session.
- **User data.** Emails, names and the audit log are seen only by the app and its admins.
- **Wallet keys.** No single party, including KingsAuth, the developer's server or the user's device alone, ever holds a whole key or can move funds alone.
- **The engine itself.** The file developers install must be the file KingsAuth released.

## Who might attack

| Attacker | What they can do |
| --- | --- |
| Someone on the internet | Send any request to `/api/auth/*`, guess passwords, try stolen password lists |
| A malicious website | Make a signed-in user's browser send requests to the app |
| Someone with a copy of the database | Read every table, but not the app's secret |
| A rogue or careless developer server | Read and change everything the app stores, including the app share of each wallet |
| Someone with a user's unlocked device | Use the device share and any open session |
| Someone who tampers with the package | Swap the engine file in a mirror or a compromised install |

## Sessions

| Threat | How KingsAuth handles it | Status |
| --- | --- | --- |
| Stolen database used to sign in | Only a keyed hash (HMAC-SHA256 with the app secret) of each session token is stored | Built and tested |
| Token theft through page scripts | Cookie is `HttpOnly`; on https it is `Secure` and uses the `__Host-` prefix | Built and tested |
| Cross-site requests | Every state-changing request must come from a trusted origin (the two KingsChat routes are covered below); cookie is `SameSite=Lax` | Built and tested |
| Sessions that never end | Ends after 7 days idle or 30 days in total; expired sessions are deleted when seen | Built and tested |
| Finding out who has an account | Sign-in for an unknown email checks a hash just like a real one and returns the same error; sign-up for a taken email returns the same reply as a new one | Built and tested |
| Password guessing | Slow, memory-hard hashing on the host; rate limits and the breach check arrive in Phase 1 | Partly built |
| Malformed input crashing the engine | Every route returns a JSON error; the request handler was fuzzed with 450,000 inputs without a panic | Built and tested |
| Session fixation | A new token is issued at every sign-in; tokens from the client are never adopted | Built |

## Sign-in with KingsChat

Built and tested. KingsChat has no PKCE and no client secret, so the state check and the immediate code exchange carry the weight.

| Threat | How KingsAuth handles it | Status |
| --- | --- | --- |
| Forged or replayed callback | The `origin` value is random, single use and lasts 10 minutes. Its hash is stored; the value itself sits in a cookie and must match the one KingsChat posts back. The stored record is deleted before the code is exchanged | Built and tested |
| The callback being a cross-site post | The state cookie is `SameSite=None; Secure; HttpOnly` and limited to the callback path. The generic origin check is replaced for this one route by the state check. The session cookie stays `SameSite=Lax` and is set on the redirect | Built and tested |
| Stolen or reused code | Exchanged at once, never stored. KingsChat codes are single use | Built and tested |
| Token swapped from another app, forged or expired | RS256 only, checked against KingsChat's published certificates through the host. Issuer must be `kingschat`, `acid` must be this app's client ID, `exp` (in milliseconds) must be in the future. `none` and shared-secret algorithms are refused. `aud` holds scopes and is ignored | Built and tested |
| Signing keys rotating, or an attacker naming a key id | Certificates are cached 24 hours. An unknown key id causes one refetch, then a refusal. The token only ever comes from KingsChat's own token endpoint | Built and tested |
| Taking over an account through email | A KingsChat account is found only by its KingsChat id. An email is stored only if KingsChat marks it verified and no one else has it. Nothing is linked by email alone. An unverified email is never stored, so it cannot be used to block the real owner | Built and tested |
| Token theft from the database | Access and refresh tokens are sealed with AES-256-GCM under a key derived from the app secret, bound to the account. They are never sent to the client or written to logs | Built and tested |
| Open redirect after sign-in | `callbackURL` must be a path on the app or an address on a trusted origin; otherwise the user lands on `/` | Built and tested |
| Mobile code route used from a malicious site | A request with an `Origin` header must come from a trusted origin. Native apps send none | Built and tested |
| Portal "Test Redirect URL" | Recognised by its fixed `origin` value and answered with `kingschat_redirect_test`. It creates nothing and calls nobody | Built and tested |
| KingsChat being down | A clear error. There is no fallback to a weaker check | Built and tested |
| Leaked KingsChat key | Kept only on the developer's server. `doctor` fails when a KingsChat key is set under a name with a public prefix such as `NEXT_PUBLIC_` | Built and tested |
| Stale state records | Used records are deleted. Records for sign-ins that were started and never finished stay until a cleanup job exists (see open questions) | Open |

## Key splitting

| Threat | How KingsAuth handles it | Status |
| --- | --- | --- |
| One party stealing funds | Keys are created as three shares by distributed key generation; any two sign, no one alone can | Design only; gate 2 is open |
| The developer's server is compromised | It holds only the app share; it cannot sign without the device or backup | By design |
| Lost device | Backup and app shares sign together; shares are then refreshed so the lost share is useless | Design only |
| Weak backup | The backup share is encrypted with a key derived from the user's passkey (WebAuthn PRF) or a backup file with a strong passphrase | Phase 2 |
| Share material in logs | Share types must never print their contents | Design only |
| Bugs in the protocol code | Only audited, pinned libraries (DKLs23 and FROST); an external audit of the integration before real funds | Phase 2 |
| Bugs in smart accounts | Audited account contracts; upgrades need a KingsAuth multisig and a 7-day timelock, and users can opt out | Phase 3 |
| The wallet service misbehaving | It never holds keys or funds; it relays and sponsors only, and has a kill switch | Phase 3 |

## The engine file

| Threat | How KingsAuth handles it | Status |
| --- | --- | --- |
| Engine swapped after install | The loader checks the file's SHA-256 against the value shipped with the release and refuses to start on a mismatch | Built and tested |
| Compromised release | Signed releases with npm provenance | Phase 5 |
| Engine reaching outside its box | WebAssembly has no I/O of its own; it can only call the host functions | By design |
| Add-on swapped or mismatched | The enterprise add-on's engine has its own checksum, checked the same way, and the loader refuses a file whose edition is not the one it asked for | Built and tested |
| Add-on loaded by surprise | The core loads the add-on only when it is installed and turned on in `auth.ts`; an add-on that is installed but not turned on is never loaded | Built and tested |

## Open questions for the next revision

- Cleanup of unfinished KingsChat sign-ins. The host interface can only delete by exact match, so records that expire unused need a scheduled cleanup in the Postgres adapter.
- Rotating `secret`. Sealed KingsChat tokens are unreadable after a change, and users sign in with KingsChat again. A key with its own rotation may be better.
- Whether the single-use check on the state record needs an atomic delete once the Postgres adapter exists.
- Rate limit storage: in the app's database, or in memory with a warning for apps running on many servers.
- How the app share is encrypted at rest: with the app secret, or with a separate key the developer supplies.
- Whether to bind sessions to a device key once passkeys ship.
