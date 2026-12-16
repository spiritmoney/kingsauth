# KingsAuth threat model, v0

This is the threat model for KingsAuth. It covers sessions, sign-in, account protection, permissions, key splitting for wallets and smart accounts. It is revised at the end of each phase and handed to the external auditors; this revision is from the end of Phase 3. The audit scopes are in [../phase-2/audit-scope.md](../phase-2/audit-scope.md) (key splitting) and [../phase-3/audit-scope.md](../phase-3/audit-scope.md) (smart accounts, session keys and wallet hardening).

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
| Guessing a 6-digit code | 3 tries, then the code is deleted; codes last 5 minutes (both can be set with `email.codes`); sign-in rate limits apply. A guess succeeds 3 times in a million | Built and tested |
| Reusing a link | Magic links (15 minutes), reset links (1 hour) and verification links (24 hours) are deleted in the same step that checks them, so each works once even under concurrent requests | Built and tested |
| Using one kind of token for another | Every token is tied to its purpose; a reset token cannot verify an email or sign in | Built and tested |
| Open redirects | `callbackURL` and `redirectTo` must be a path on the site or a URL on a trusted origin | Built and tested |
| Email bombing | Per-IP and per-address limits on everything that sends mail | Built and tested |
| Finding out who has an account | Routes that send mail answer the same for every address | Built and tested |
| A reset link in the wrong hands after use | A password reset signs out every session of that user | Built and tested |
| Taking over an account by changing its email | Changing the email needs a fresh sign-in (step-up) and a code sent to the new address, so owning the session alone is not enough. The old address is told when it changes, and every other session is signed out, so the real owner finds out and the thief loses the other devices | Built and tested |
| Finding out who has an account through the change-email form | The answer is `sent` whether or not the new address is taken; no mail goes to a taken address | Built and tested |
| Quiet changes to a protected account | Turning two-step on or off and adding a passkey each email the person (`security-notice`) | Built and tested |
| Emails that look like phishing | Built-in emails state the app name, never ask for a password, and carry only one link or one code. Text is escaped in the HTML version, and a logo must be an `https` address | Built and tested |
| Emails printed instead of sent in production | The console mailer is refused in production at start-up, so codes and links cannot end up in a log by mistake. A missing provider or sender stops start-up too | Built and tested |
| Passkeys set for the wrong domain | `passkeys.domain` is required, and in production must cover the host of `baseURL`, or start-up stops | Built and tested |
| Password sign-in on by default | Email and password is now on unless turned off. Passwords are still hashed with argon2id, checked against breaches, and rate limited | Accepted |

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
| Leaked client secrets | Kept only on the server; `doctor` checks client bundles and public env names for the KingsAuth secret, the wallet key and every OAuth client secret | Built and tested |

## Account protection

Added in Phase 2.

| Threat | How KingsAuth handles it | Status |
| --- | --- | --- |
| Phished or replayed passkey response | WebAuthn checked in the engine: single-use challenge (5 minutes), origin in `trustedOrigins`, rpId hash, user presence and verification, signature (ES256 or RS256, checked by the host's native crypto, `node:crypto`, not by code of our own), and a signature counter that must go up | Built and tested |
| Stolen password alone | Two-step verification: authenticator code (RFC 6238, 30 seconds, one step either side), 10 single-use backup codes stored as keyed hashes, or a passkey | Built and tested |
| Replaying an authenticator code | Each time step is accepted once per account, even under concurrent requests | Built and tested |
| A session left open on someone else's computer | People list their sessions with device names and end one or all others | Built and tested |
| A stolen session used for sensitive changes | Step-up: revoking other sessions, connecting or disconnecting accounts, admin changes, large or new-recipient wallet sends and wallet recovery need a sign-in, password, code or passkey within the last 10 minutes | Built and tested |
| Account takeover by connecting an attacker's OAuth account | Connecting needs step-up, the same session at the callback, and an explicit confirmation; never by email match | Built and tested |
| Locking yourself out | The last way to sign in cannot be disconnected | Built and tested |
| A rogue admin | Admin is a role the developer gives on the server. Admin changes need step-up and are audit-logged with the admin's id; admins cannot ban admins; an admin-assisted reset waits 24 hours, emails the person and can be cancelled by them | Built and tested |
| Keeping user data longer than needed | Sessions 7 days idle and 30 days at most, audit log 1 year, unused accounts deleted after 2 years with a warning 30 days before, all configurable | Built and tested |

## Sign-in with KingsChat

Built. KingsChat does not use PKCE or a client secret, so the checks below stand in for them.

| Threat | How KingsAuth handles it | Status |
| --- | --- | --- |
| Forged or replayed callback | The `origin` value is random, kept only as a keyed hash, single use and valid for 10 minutes. It must match a cookie set in the same browser (`SameSite=None; Secure; HttpOnly`, limited to the callback path), so a callback for someone else's sign-in starts nothing | Built and tested |
| Cross-site form post | KingsChat's page posts to the callback from another site, so this one route skips the `Origin` header check. The cookie and the single-use value take its place; every other route still checks `Origin` | Built and tested |
| Token swapped from another app | The signed token must name this app's client ID (`acid`), the issuer `kingschat` and an expiry in the future (in milliseconds). `aud` is ignored, as KingsChat uses it for permissions | Built and tested |
| Forged token | RS256 only, checked by the host against KingsChat's published keys. Keys are cached 24 hours and fetched again once for an unknown key id. Tokens signed with any other algorithm or key are refused | Built and tested |
| Taking over an account through email | A person is found by their KingsChat id (`sub`), never by email. An email is saved only when KingsChat marks it verified and no one else has it; a taken address ends with `account_exists` and nothing is joined | Built and tested |
| Leaked KingsChat tokens | Access and refresh tokens are encrypted in the database (AES-256-GCM, bound to the person and the token kind). They are never sent to the browser or logged. Only server code reads the access token, through `auth.kingschat.getAccessToken` | Built and tested |
| Leaked API key | The key stays on the developer's server; `doctor` warns if it appears in front-end bundles | Built and tested |
| KingsChat being down | The person sees a clear error (`kingschat_unavailable`); nothing falls back to a weaker check. If only the profile is refused, sign-in works without it | Built and tested |
| Abandoned sign-ins piling up | Unfinished sign-ins are rows with an expiry; the hourly maintenance run deletes expired ones | Built and tested |
| The portal's redirect test | It posts with no cookies and gets `kingschat_redirect_test`; nothing is created | Built and tested |
| Not tested against the real service | The tests use a fake KingsChat that follows the published endpoints. A run against KingsChat itself, with real credentials, is still to do | Open |

## Permissions

Added in Phase 3.

| Threat | How KingsAuth handles it | Status |
| --- | --- | --- |
| Reaching another organization or unit | Every organization route and `auth.can` check membership in that organization; a role on a unit counts only in that unit and those below it; app-wide roles do not reach into organizations | Built and tested |
| Raising your own rights | Nobody can give a role with more rights than their own, or change someone whose role has more; an organization always keeps at least one owner | Built and tested |
| A stolen or forwarded invitation | Invitation tokens are stored as keyed hashes, work once, expire (7 days by default), and work only for the invited address once it is verified; a new invitation replaces the old one | Built and tested |
| A policy function with a bug | If it throws or answers something unexpected, the answer is no (`policy.error` in the audit log). It cannot let in a banned user, a non-member, or reach past an API key's list | Built and tested |
| A stolen database used to call with API keys | Keys are stored only as keyed hashes with the app secret; only the first part is shown in lists | Built and tested |
| An API key that does too much or lives too long | Each key has a list of permissions that nothing can widen, a person's key can never do more than the person may still do, keys can expire (up to two years) and be revoked at once | Built and tested |
| Changes nobody can trace | Every change to organizations, members, invitations and keys, and every policy decision with its reason, goes to the audit log | Built and tested |

## Key splitting

| Threat | How KingsAuth handles it | Status |
| --- | --- | --- |
| One party stealing funds | Keys are created as three shares by distributed key generation; any two sign, no one alone can | Built and tested on testnets |
| The developer's server is compromised | It holds only the app share; it cannot sign without the device or backup | By design |
| Lost device | App and backup reshare into three fresh shares for the same address; the lost device share no longer works with them | Built and tested |
| Weak backup | The backup share is sealed on the device with a key from the person's passkey (WebAuthn PRF, HKDF, AES-GCM) or in a file with a passphrase of 12 or more characters (PBKDF2 600,000 rounds, AES-GCM). The server never sees the passphrase or PRF output | Built and tested |
| A copy of the database | App shares are sealed with `KINGSAUTH_WALLET_KEY`, separate from the app secret, and bound to their wallet, user, chain and address. The key must be written in the auth file (no hidden default from the environment), and KingsAuth refuses to start with wallets and no key, a short key, or a key equal to the app secret | Built and tested |
| A wallet key that may have leaked | Keys are versioned: each sealed value names the key that sealed it. The developer sets a new key with the old one as `KINGSAUTH_WALLET_KEY_PREVIOUS`; pieces are sealed again on use, and `npx kingsauth rotate-wallet-key` does the rest. A copy of the database taken before the rotation still opens with the old key, so a rotation protects against later copies, not earlier ones | Built and tested |
| An RPC address that points at the wrong network, or at nothing | There is no built-in address and no default chain: the developer names each chain and brings its address. At start-up each address must answer `eth_chainId` with the chain's real id, or the app refuses to start naming the chain and the setting. The first call per chain checks again at run time. A wrong-network node could otherwise show a false balance or take a transaction signed for another chain's id, so the check stops it before anything is signed. A node the developer trusts is still trusted: it can lie about balances and withhold transactions, and cannot move funds | Built and tested |
| A production database changed by the app, or one that is behind | In development the app makes its own tables, under the same lock `kingsauth migrate` uses, so two servers starting together migrate once. In production it never changes the schema: a database that is behind stops start-up, and the message gives the command to run in the deploy step. The app's database login can then lack the right to change tables | Built and tested |
| The wallet module served from the app | `wallet.wasm` is served at `{basePath}/wallet.wasm` with a long cache and a version in the address. The client checks its SHA-256 against the checksum shipped in the package it runs, so a file changed on the server or by a cache is refused (`wallet_wasm_mismatch`) before any piece of a key meets it. A server that serves a hostile page could still run hostile code in the browser, which is the same trust the device piece already needs | Built and tested |
| A wallet made with no backup | The client never skips the backup: a passkey when the device supports PRF, else a passphrase file handed to the app's `saveFile` before the wallet is final, else it stops with `backup_unavailable` and no wallet is made. It cannot check that the person kept the file | Built and tested |
| The server tricking the device into signing something else | The client rebuilds the signing hash from the transaction and checks chain, recipient, amount and that it is a plain transfer before its share signs | Built and tested |
| Draining a wallet through a stolen session | Sends above a per-transaction limit or to a new recipient need step-up; a daily limit per wallet; the device share is still needed | Built and tested |
| The device holding two shares during creation and recovery | The window is as short as the protocol allows: the passkey is asked and the passphrase key derived before the run starts; the backup piece leaves `wallet.wasm` as bytes, is sealed at once and the bytes are wiped; closing the run zeroizes every share it made or was given. The backup never reaches the server unsealed. What is left is below | Narrowed; open for the audit |
| Wallet steps across several servers | A step in progress is kept in the database, sealed with `KINGSAUTH_WALLET_KEY` and bound to its run, user, session, kind and chain. It holds a seed from which the app's piece draws its randomness, so another process can rebuild the step by replaying the client's messages and checking it gives the same answers. Each answer is released only after a versioned update in the database, so the same seed never answers two different messages; finishing consumes the record. Steps last 3 minutes | Built and tested |
| The same seed answering two histories | The seed a run draws its randomness from is bound to the run id, user, kind, chain, wallet, plan (digest, address) and signer set, and checked before any replay. Every client message is stored with its hash and a chained hash; a replay checks them, and the answers already sent, before taking a message. Any difference aborts and deletes the run and its seed, with an audit event. Seeds are drawn fresh and deleted when a run ends. A restored database backup that brings back a deleted run is not covered | Built and tested; open for the audit |
| Share material in logs | Share types never print their contents | Built and tested |
| Bugs in the protocol code | Pinned, checksum-verified libraries (DKLs23 and FROST); every signature checked by the engine's own code before use; testnets only until an external audit of the library and our integration | Library pinned; audit before real funds |
| A party pretending to be another | Each side refuses messages from a party outside the run or claiming to be one of its own; a run belongs to the user and session that started it, and its messages travel in that session over HTTPS | Built and tested |
| A wrong signature being broadcast | The engine recovers the sender of every signed transaction and refuses to return it unless it is the wallet itself | Built and tested |

### What is left of the two-piece window

During wallet creation the device runs both the device and the backup parties, so for the length of the run (about 2 to 3 seconds) and the sealing that follows (milliseconds) one device holds two pieces, which together are the whole key. During recovery it holds the old backup piece and the two new pieces, for the length of the reshare. Specifically:

- Malware already running on the device at that moment, or a hostile browser extension with access to the page, could copy two pieces and move funds without the app. Nothing on the device can rule this out; it is the reason the backup party might run elsewhere.
- The device piece is kept as text, and the old backup piece is opened as text during recovery. JavaScript text cannot be wiped, so copies stay in memory until the garbage collector reuses it. The new backup piece is bytes and is wiped; Go's copies are zeroized on close, as far as the Go runtime lets us reach them.
- A crash dump or swapped-out memory taken during the window could hold both pieces.

Ways to close it, for the auditors to weigh: run the backup party in a separate place (a second device the person owns, or a backup service that holds only sealed data and runs the party in an isolated worker); or make keys with device and app only and deal the backup piece by a reshare that never meets the device piece in one memory. Both change the recovery story, so they wait for the auditors' view.

## Smart accounts

Added in Phase 3. Smart accounts are Safe accounts owned by the split key and run through ERC-4337.

| Threat | How KingsAuth handles it | Status |
| --- | --- | --- |
| Bugs in account contracts | Only audited contracts already deployed at Safe's published addresses (Safe v1.4.1, Safe4337Module v0.3.0, EntryPoint v0.7, MultiSendCallOnly, AllowanceModule v0.1.0). KingsAuth writes and owns none. Before the first deployment on a chain, the server checks each contract's code against Safe's published code hashes | Built and tested |
| Lookalike contracts at the expected address on some chain | The code hash check above refuses the chain (`account_unavailable`). The AllowanceModule has no published hash; only its presence is checked | Built and tested; AllowanceModule open |
| The server tricking the device into signing a different operation | The device rebuilds the calls from what the person asked for and checks the sender is this key's Safe, the deployment is only that Safe, gas is capped, the validity window is at most an hour and any fee approval is exactly what is shown. It signs the module's hash of every field, so nothing can be changed after | Built and tested |
| An app changing the account's owners or modules | Sends to the account itself, and listing any of the account contracts in `contracts`, are refused | Built and tested |
| Upgrades forced on people | A Safe changes only through an operation its owner's device signs, so people can always decline. If KingsAuth ever owns a contract, it goes behind a KingsAuth multisig with a timelock of at least seven days, listed before anyone is asked to use it | By design; documented |
| A dishonest or broken bundler | It can refuse or delay, but not change a signed operation. It is checked to serve the right chain and EntryPoint, and gas estimates are capped (5,000,000 per field) | Built and tested |
| A dishonest paymaster | The developer's own service. It can refuse sponsorship. With fees in tokens, the operation approves exactly `maxFee` of one token to the paymaster it names, and the device checks that | Built and tested with stand-in services |
| A stolen session key | Session keys are made on the server, sealed with `KINGSAUTH_WALLET_KEY`, and deleted when the session expires or is revoked. The spending limit is on chain, in the AllowanceModule, so even the server cannot exceed it | Built and tested |
| Pro features switched on by editing the config | Pro features need an entitlement: a statement signed with an Ed25519 key pinned in `wallet.wasm`, bound to the project, expiring after a day plus one day of grace. A forged, altered, expired or other project's entitlement unlocks nothing. Builds that ship pin the wallet service's key; a build without one trusts only the development key and says so in `GET /wallets` | Built and tested |
| A forged or altered SAML response | Only an assertion with its own RSA-SHA256 signature, checked by the host against a certificate in the auth file, is believed. Keys inside the response are never read. Exactly one assertion, directly in the response, no encrypted parts, every ID unique, one reference naming the assertion, exclusive canonicalization only | Built and tested (wrapping, extra assertion, copied signature, changed values, doctype, other keys, SHA-1) |
| A SAML response used twice, elsewhere or late | Bound to the browser that started it (cookie plus state, once), to the request (`InResponseTo`), to our address (`Recipient`), to our app (audience), to the issuer and to a time window; the assertion ID is remembered until it ends | Built and tested |
| An identity provider speaking for the wrong people | `domains` limits the emails it may assert; an existing user is joined only for listed domains, never by email alone | Built and tested |
| A SCIM token reaching beyond its organization | A token belongs to one organization (keyed hash, shown once, revocable); every lookup is scoped to it, so other organizations' people and units answer 404. SCIM gives only `scim.defaultRole`, never changes existing roles, and cannot remove the last owner | Built and tested |
| SCIM used to take over an address | A new person's email is not marked confirmed; an existing account is added only when confirmed; `allowedDomains` limits what a token may create; the email cannot be changed through SCIM | Built and tested |
| A person who left still signed in | Switching off or deleting through SCIM removes memberships at once and ends all sessions when no organization is left | Built and tested |
| An app other than the one meant getting a sign-in code | Redirect addresses match exactly and an unregistered one is never redirected to; codes live 60 seconds, work once, are bound to the client, the address and a PKCE challenge (always required, S256 only); confidential clients need their secret | Built and tested |
| An app learning more than it was allowed | Only openid, profile and email exist: the id, name and email. Apps need the person's yes unless first party; the yes is kept per scope and can be revoked, which also ends the app's tokens | Built and tested |
| ID tokens forged or keys leaked | ES256 key derived by the host from the app secret and a key name (nothing stored); rotation by key name with the old one still published; access tokens are random and stored only as keyed hashes | Built and tested |
| Audit events lost or forged on the way to the developer's log store | Events are queued in the database in the same step as the audit record and leave only after a 2xx; failures back off and keep them (up to `keepDays`, then dropped and logged); every batch is signed (HMAC-SHA256 over time and body) so the endpoint can tell it is ours and refuse old ones; delivery is at least once with stable ids | Built and tested |
| Credential stuffing: one address trying many accounts | Sentinel counts failed password sign-ins per address (keyed hash) and per account inside a window, then blocks or asks for step-up from that address for a set time. Developer-listed addresses are never flagged. Failing counters never lock people out | Built and tested. Attackers with many addresses stay under the counts; the rate limits and breach check still apply |
| A sign-in from where the person could not be | Sentinel compares the position your proxy reports with the person's last sign-in and flags a trip faster than the allowed speed. Position headers are trusted only because the developer's proxy overwrites them; the docs say so | Built and tested. A VPN or a proxy near the person defeats it by design |
| A stolen session cookie used elsewhere | Each session remembers its browser type (without version numbers) and place. A different browser, or a jump too far for the time, ends the session or demands step-up, as configured | Built and tested. A thief who copies the browser string and stays near the person is not seen |
| A stolen session used to copy or delete someone's user data | Export and deletion need a fresh step-up. Deletion waits out a grace period, the person is emailed, and cancelling needs only a session, so a thief cannot hurry it and the owner can undo it | Built and tested |
| The export leaking secrets | Fields are listed by name, so a column added later is never exported by accident. No hashes, keys, tokens, wallet shares or passkey keys. The test searches the file for each secret | Built and tested |
| Deleting an account leaves traces | One erase step removes the account and every table that names the person, their Sentinel records and their audit events, and removes organizations nobody is left in. A sole owner of a shared organization must hand it on first. Copies outside KingsAuth (logs, drains, backups) are the developer's, and the docs say so | Built and tested |
| A hosted service that learns too much | The service never holds keys or funds. Usage reports carry only an event id, a time and a kind, signed with a key derived from the project key; no user, address or amount leaves the developer's server | Built and tested |
| Usage reports forged or repeated | Reports are signed with the project key and checked in constant time within a short time window; events are counted once by id, so a repeat adds nothing | Built and tested |
| The service being down stops payments | Sends never wait for it. Usage waits in `wallet_usage` and is sent later; Pro features run on the last entitlement for its day plus a day of grace, then switch off and plain sends carry on | Built and tested |
| A leaked project key | It can send fake usage for one project and read its plan, nothing else. `New key` replaces it at once; `doctor` warns when it is in client code | Built and tested |
| A leaked entitlement signing key | It can switch Pro features on for a project that has not paid; it cannot touch a wallet. Rotation pins a second key in a new release and retires the first (runbook) | Built, runbook written |
| A wrong plan or kill switch cutting people off | Free over quota is the only case that stops sends, and only new sends; the kill switches turn Pro features off but never block a plain send | Built and tested |
| The wallet service going away or lapsing a project | Plain sends never depend on it. Pro features end cleanly after the grace: ordinary fees, no new session keys, live ones revoked and queued for removal | Built and tested |
| A session key copied before it was deleted | The AllowanceModule has no expiry of its own: a copied key keeps its allowance (renewed every `resetMinutes` if set) until the delegate is removed from the Safe. When a session ends, its removal is queued and goes into the next operation the person's device signs (or `wallet.session.removeOnChain()` at once). The device checks the calls are exactly `removeDelegate` on the module. Until then the on-chain allowance is the bound, and allowances default to the small per-transaction amount | Built and tested; a window remains until the person's next operation |
| A compromised developer server with live session keys | It can spend within each session's limit until the session ends; it still cannot sign anything else without the device | By design |
| A command line tool leaking secrets or settings | No `kingsauth` command creates, reads or writes an env file or edits `.gitignore`. Values it makes (`secret`, the new wallet key printed by `add wallets`) are made with the secure random source and printed to the terminal only: not to a file, not to a log. A test runs every command under a guard that fails on any file call naming `.env*`. | Mitigated |
| `add wallets` damaging the auth file | The file is parsed, the new lines are inserted at positions the syntax tree gives, and the result is parsed again before it is written. Shapes it cannot place, and files that do not parse, are left untouched and the block to paste is printed. Existing entries are never changed. | Mitigated |
| A wrong setting found only on the first request | Start-up checks run when the server starts (a start-up file for frameworks that load files lazily), with one reason and one fix per problem. SvelteKit and Astro load that file on the first request in development. | Mitigated |

## The engine file

| Threat | How KingsAuth handles it | Status |
| --- | --- | --- |
| Engine swapped after install | The loader checks the file's SHA-256 against the value shipped with the release and refuses to start on a mismatch. This covers `engine.wasm`, `wallet.wasm` and the enterprise engine in its own add-on package (each package carries its own checksum) | Built and tested |
| Compromised release | Signed releases with npm provenance | Phase 5 |
| Engine reaching outside its box | WebAssembly has no I/O of its own; it can only call the host functions | By design |

## Open questions for the next revision

- Whether to bind sessions to a device key now that passkeys ship.
- Where the backup party should run during wallet creation and recovery (see "What is left of the two-piece window").

Settled since the first revision: rate limits are kept in the app's database (Phase 1), app shares are sealed with a separate wallet key the developer supplies (Phase 2), and that key can be rotated without losing app shares (Phase 3).
