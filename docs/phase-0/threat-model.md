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
| Cross-site requests | Every state-changing request must come from a trusted origin; cookie is `SameSite=Lax` | Built and tested |
| Sessions that never end | Ends after 7 days idle or 30 days in total; expired sessions are deleted when seen | Built and tested |
| Finding out who has an account | Sign-in for an unknown email checks a hash just like a real one and returns the same error; sign-up for a taken email returns the same reply as a new one | Built and tested |
| Password guessing | Slow, memory-hard hashing on the host; at least 8 characters; passwords from known breaches refused (only a 5-character hash prefix leaves the server; if the service is down the password is allowed and a warning logged); rate limits per IP address and per account, kept in the database | Built and tested |
| Malformed input crashing the engine | Every route returns a JSON error; the request handler was fuzzed with 450,000 inputs without a panic | Built and tested |
| Session fixation | A new token is issued at every sign-in; tokens from the client are never adopted | Built |

## Email codes and links

Added in Phase 1.

| Threat | How KingsAuth handles it | Status |
| --- | --- | --- |
| Stolen database used to redeem codes or links | Only keyed hashes of codes and tokens are stored; a code's hash is bound to its purpose and address | Built and tested |
| Guessing a 6-digit code | 5 tries, then the code is deleted; codes last 10 minutes; sign-in rate limits apply | Built and tested |
| Reusing a link | Magic links (15 minutes), reset links (1 hour) and verification links (24 hours) are deleted in the same step that checks them, so each works once even under concurrent requests | Built and tested |
| Using one kind of token for another | Every token is tied to its purpose; a reset token cannot verify an email or sign in | Built and tested |
| Open redirects | `callbackURL` and `redirectTo` must be a path on the site or a URL on a trusted origin | Built and tested |
| Email bombing | Per-IP and per-address limits on everything that sends mail | Built and tested |
| Finding out who has an account | Routes that send mail answer the same for every address | Built and tested |
| A reset link in the wrong hands after use | A password reset signs out every session of that user | Built and tested |

## Sign-in with OAuth providers

The generic OAuth 2.0 core is built in Phase 1. KingsChat will use it as configuration once its endpoints are available.

| Threat | Rule | Status |
| --- | --- | --- |
| Forged callback, or a sign-in started by someone else (login CSRF) | A `state` value tied to the browser with an `HttpOnly` cookie, stored only as a keyed hash, single use, 10 minutes; PKCE (S256) on every sign-in | Built and tested |
| Stolen authorization code | PKCE: the code is useless without the verifier, which never leaves the server | Built and tested |
| Taking over an account through email | Never link to an existing account by email alone; the provider's email counts as verified only when the provider says so | Built and tested |
| Stolen provider tokens | Provider tokens are used once to read the profile and never stored | Built |
| Token swapped from another app | Check the token's audience is this app before trusting an ID token | Applies when ID tokens are used; the core reads the user info endpoint over TLS instead |
| Provider being down | The sign-in ends at the app's error page with a clear code; no weaker fallback | Built and tested |
| Leaked client secrets | Kept only on the server; `doctor` checks client bundles for the KingsAuth secret | Open: extend the bundle check to OAuth client secrets |

## Sign-in with KingsChat

The design must meet these rules before it ships.

| Threat | Rule |
| --- | --- |
| Forged callback | Use a `state` value tied to the browser and PKCE for every sign-in |
| Token swapped from another app | Check the token's audience is this app before trusting it |
| Taking over an account through email | Treat the KingsChat email as unverified unless KingsChat marks it verified; never link to an existing account until its owner confirms |
| KingsChat being down | Show a clear error; never fall back to a weaker check |
| Leaked KingsChat secrets | Keep them only on the developer's server; `doctor` warns if they appear in front-end bundles |

## Key splitting

| Threat | How KingsAuth handles it | Status |
| --- | --- | --- |
| One party stealing funds | Keys are created as three shares by distributed key generation; any two sign, no one alone can | Built and tested on testnets |
| The developer's server is compromised | It holds only the app share; it cannot sign without the device or backup | By design |
| Lost device | Backup and app shares sign together; shares are then refreshed so the lost share is useless | Signing built and tested; refresh in Phase 2 |
| Weak backup | The backup share is encrypted with a key derived from the user's passkey (WebAuthn PRF) or a backup file with a strong passphrase | Phase 2 |
| Share material in logs | Share types never print their contents | Built and tested |
| Bugs in the protocol code | Pinned, checksum-verified libraries (DKLs23 and FROST); every signature checked by the engine's own code before use; testnets only until an external audit of the library and our integration | Library pinned; audit before real funds |
| A party pretending to be another | Each message is bound to the link it arrived on and rejected if its sender does not match; across the network every message must be authenticated by the session that carries it | In-process check built; network transport in Phase 2 |
| A wrong signature being broadcast | The engine recovers the sender of every signed transaction and refuses to return it unless it is the wallet itself | Built and tested |
| Bugs in smart accounts | Audited account contracts; upgrades need a KingsAuth multisig and a 7-day timelock, and users can opt out | Phase 3 |
| The wallet service misbehaving | It never holds keys or funds; it relays and sponsors only, and has a kill switch | Phase 3 |

## The engine file

| Threat | How KingsAuth handles it | Status |
| --- | --- | --- |
| Engine swapped after install | The loader checks the file's SHA-256 against the value shipped with the release and refuses to start on a mismatch | Built and tested |
| Compromised release | Signed releases with npm provenance | Phase 5 |
| Engine reaching outside its box | WebAssembly has no I/O of its own; it can only call the host functions | By design |

## Open questions for the next revision

- Rate limit storage: in the app's database, or in memory with a warning for apps running on many servers.
- How the app share is encrypted at rest: with the app secret, or with a separate key the developer supplies.
- Whether to bind sessions to a device key once passkeys ship.
