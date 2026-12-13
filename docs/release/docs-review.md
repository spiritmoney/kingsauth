# Fresh-reader review of the site and docs

Two readers with no knowledge of the project read the landing page text and the main docs pages and listed every sentence they could not follow.

- A developer who has built simple sites but never added sign-in: 160 items.
- A non-technical founder deciding if this fits their team: 171 items.

Many items are the same point seen on several pages (for example "key", "sealed", "hash", "framework", "route", "test network"). The full reports, with each reader's suggested rewrite, were read and worked through for this round; they are not kept in `docs/` so they stay out of the site search.

## What changed in this round

| Where | Before | After |
|---|---|---|
| Landing, hero | "Add sign-in, user accounts, teams and wallets to your app in minutes." | "Add sign-in, user accounts and teams to your app in minutes, and give each person a digital wallet if you want to." |
| Landing, command box | "Run this in your app's folder. It finds your framework and sets everything up." | Says who types it, what it does, and that a Postgres database is needed. |
| Landing, llms.txt tab | "A plain-text map of the docs, written for AI assistants." | "A plain-text map of these docs that AI assistants can read." |
| Landing, wallet card | "with no seed phrase to lose" | "without the twelve secret words other wallets make them write down" |
| Landing, teams card | "Organizations, roles and API keys, plus a rule you write..." | Groups of people with roles, plus optional exact rules, in plain words. |
| Landing, wallet mock | "12.50 USDC", "Base Sepolia" | "12.50 (practice coin)", "Practice network" |
| Landing, security | "hashed with argon2id" | "scrambled with a strong, slow method, so nobody can read them back" |
| Landing, wallets split | "Sealed in your database", "Sealed by a passkey or a file" | "Locked and stored in your database", "Locked with a passkey, or saved in a protected file" |
| Landing, wallets note | Test networks explained nowhere | "Practice networks today, where coins have no real value" |
| Landing, plans | "Session keys and fees in tokens" | Says what it does in one sentence. |
| Landing, mocks | "One handler: request in, response out.", "grace period", "Users synced" | Plain versions of each. |
| Introduction | "finds your framework, writes your auth file" | Says what the settings file is. New "Two questions" section: authentication and authorization. Routes explained. |
| Installation | "A server." and "WebAssembly" and a bare Postgres requirement | Says static sites cannot use it, no compiler is needed, what Postgres is and where to get one. `doctor` is placed after the Quickstart. |
| Glossary | No entries for hash, kill switch, seed phrase, route | Added. |

## Round two

After the first round and a second pass over the framework pages, `security-model.md`, `wallets-explained.md`, the Quickstart, the glossary and the landing page, the same two kinds of reader read the changed pages again, cold.

| Reader | Round one | Round two |
|---|---|---|
| Developer new to authentication | 160 items | 145 items |
| Non-technical founder | 171 items | 90 items |

What changed in round two:

| Where | Before | After |
|---|---|---|
| Next.js page | Pointed at a folder in our repository; no sign-in form; bundling and runtime unexplained | Repository references removed; a working sign-in form in a client component; `next.config.ts` shown whole; each setting says why |
| Security model | "keyed hash", "public half", "forged requests" undefined | Defines hash and keyed hash first; plain wording for each row; a short "what can still go wrong" section |
| Wallets explained | Code first; "prf", "tokens", "contract" unexplained | Plain intro, seed phrase defined, example of a rule, a clear statement about lost backups |
| Quickstart and Basic usage | `curl` forgot the cookie; `post(...)` helper undefined on five pages | `-c`/`-b cookies.txt` shown; the helper is defined once and linked from each page |
| Installation | "a Postgres database" with no way to get one | A short "Get a Postgres database" section with a command and a sample address |
| Going live | Serverless, migrations and `trustedOrigins` unexplained | Each explained; how to schedule the cleanup job on a host such as Vercel |
| Plans | "operation handed to the network", "next invoice" | Plain wording; says what stops and what keeps working at the limit; the enterprise add-on is mentioned with "price not set yet" |
| Privacy | Grace period and step-up unexplained | Explained; says copies you keep elsewhere are yours to handle |
| Glossary | Duplicates, not in order, missing terms | Rewritten in A to Z order, duplicates gone, Postgres, blockchain, network fee, token, serverless, migrations and more added |
| Introduction | No word for non-developers | "If you are not a developer" section; the two questions spelled out |
| Wording | test network, testnet, practice network all used | "Practice network" in prose |

## Still open

The counts did not fall to zero. Most of what remains is of three kinds, listed so the next pass can start from them:

1. Depth requests on developer pages that a founder reader cannot act on anyway (`kingschat.md`, `saml.md`, `security-watch.md`): the pages are written for the developer, and a "for the person deciding" box at the top of each is the planned fix.
2. Worked examples the developer reader asked for: a real Google example for OAuth, a QR-code snippet for two-step verification, an HTML form for the Quickstart, and a "Test it" step for more pages.
3. Words that still change name across pages (callback address, redirect address and `callbackURL`; scrambled, hashed and hash).

Both rounds are wording work only; no behaviour changed.

## Measured results

Lighthouse (desktop preset, built app, demo mode; the dashboard run is signed in as the demo user):

| Page | Performance | Accessibility | Best practices | SEO |
|---|---|---|---|---|
| Landing | 100 | 100 | 100 | 100 |
| A docs page (Quickstart) | 100 | 100 | 100 | 100 |
| Dashboard overview | 100 | 100 | 100 | 100 |
