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
| Password guessing | Slow, memory-hard hashing on the host; rate limits and the breach check arrive in Phase 1 | Partly built |
| Malformed input crashing the engine | Every route returns a JSON error; the request handler was fuzzed with 450,000 inputs without a panic | Built and tested |
| Session fixation | A new token is issued at every sign-in; tokens from the client are never adopted | Built |

## Sign-in with KingsChat

Built in Phase 1. The design must meet these rules before it ships.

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
