# Security model

This page explains, in plain words, how KingsAuth protects your users. It is the short version of the [threat model](phase-0/threat-model.md).

## What is stored, and how

| What | How it is kept |
| --- | --- |
| Session tokens | Only as a keyed hash. A copy of your database cannot sign anyone in. |
| Email codes, magic links, reset links | Only as keyed hashes. Each works once and expires. |
| Passwords | Hashed with argon2id, a slow method built for passwords. |
| Passkeys | Only the public half. The private half never leaves the person's device. |
| Wallet keys | Split in three parts. No part alone can move funds. |
| Sign-in attempts | Limited per person and per address, stored as keyed hashes. |

## What KingsAuth checks for you

- **Weak and leaked passwords.** Passwords are checked against known breaches. Only a short, unreadable fragment of the password's hash is sent, never the password.
- **Forged requests.** Every `POST` must come from an origin you list in `trustedOrigins`.
- **Account takeover by email.** Providers are never joined to an account because the email matches. People connect them on purpose.
- **Guessing.** Too many tries are slowed down and refused.

## Your part

- Keep `KINGSAUTH_SECRET` private, and never put it in front-end code. `npx kingsauth doctor` warns you if it reaches a client bundle.
- Run your database on a private network and keep backups.
- Use HTTPS in production.

## Wallets

Wallets run on test networks only until an outside audit of the key-splitting library is done. See [Wallets explained](wallets-explained.md).

## Next steps

- [Going live checklist](going-live.md): before you launch.
- [Users and sessions](users-and-sessions.md): how sessions work.
- [Passkeys](passkeys.md): the safest sign-in.
