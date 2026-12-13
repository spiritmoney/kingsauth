# Security model

This page explains, in plain words, how KingsAuth protects the people who use your app. It is the short version. The long, technical version is the [threat model](phase-0/threat-model.md), the full list of what we protect against and what we do not.

## What is stored, and how

A **hash** is a scrambled fingerprint of a value. You can check a value against it, but you cannot turn it back into the value. A **keyed hash** is a scrambled version made with a secret that only your server knows, so even a thief who copies your database cannot read what is inside.

| What | How it is kept |
| --- | --- |
| Session tokens | Only as a keyed hash. A copy of your database cannot sign anyone in. |
| Email codes, magic links, reset links | Only as keyed hashes. Each works once and expires. |
| Passwords | Scrambled with a deliberately slow method, which makes guessing expensive. |
| Passkeys | Only a public check value. The part that proves who the person is stays on their phone or computer. |
| Wallet keys | Split in three parts. No part alone can move funds. |
| Sign-in attempts | Limited per person and per address, and stored as keyed hashes. |

## What KingsAuth checks for you

- **Weak and leaked passwords.** KingsAuth asks a public leak-checking service whether a password is known. It sends only a tiny scrambled piece of the password, never the password itself, and never anything that could reveal it.
- **Forged requests.** Another website cannot trick a signed-in person's browser into acting on your app. KingsAuth accepts sign-in requests only from websites you have approved (your developer lists them in `trustedOrigins`).
- **Account takeover by email.** A sign-in provider is never joined to an account just because the email looks the same, since a stranger could use that to take an account over. People connect providers on purpose, while signed in.
- **Guessing.** Too many tries are slowed down and refused.

## Your part

- Ask your developer to keep `KINGSAUTH_SECRET` private. It is the one master secret for your app. Never put it in code that visitors can see, such as front-end code. `npx kingsauth doctor` warns you if it reaches the browser.
- Do not open your database to the whole internet. Most database hosts let you allow only your server. Keep backups.
- Use HTTPS in production, so your site address starts with `https`.

## What can still go wrong

KingsAuth protects sign-in. It cannot protect the rest of your app. Two things to watch: if a page of your app shows text typed by users without cleaning it first, an attacker can sneak in harmful code (this is called cross-site scripting). Ask your developer to confirm this is handled. Also, and a secret copied into a public place, such as a code repository or a chat, is no longer secret. [Going live](going-live.md) has a checklist.

## Wallets

Wallets run on practice networks only (coins with no real value) until independent experts have checked how we split wallet keys. Ask us for the current status of that review. See [Wallets explained](wallets-explained.md).

## Next steps

- [Going live checklist](going-live.md): before you launch.
- [Users and sessions](users-and-sessions.md): how sessions work.
- [Passkeys](passkeys.md): the safest sign-in.
