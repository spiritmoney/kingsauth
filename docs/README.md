# Introduction

KingsAuth adds sign-in, user accounts, teams and wallets to your app. It runs on your own server, keeps user data in your own Postgres database, and works with any framework. It was built first for Loveworld Kingdom developers and is open to everyone.

```sh
npx kingsauth init
```

That one command looks at how your app is built, creates one small settings file (your auth file, where you turn features on) and connects KingsAuth to your app. The [Quickstart](setup.md) takes you from an empty app to a working sign-in in about ten minutes.

## What KingsAuth gives you

KingsAuth ships no screens. You design every page, and KingsAuth does the hard work behind it.

- **Sign in with KingsChat.** People sign in with the account they already have. [Read more](kingschat.md).
- **Email and password.** Sign up, sign in and reset a forgotten password. [Read more](email-and-password.md).
- **Email codes and magic links.** Sign in with a short code or a link, with no password. [Read more](email-codes-and-magic-links.md).
- **Passkeys.** Sign in with a fingerprint, a face or a device PIN. [Read more](passkeys.md).
- **Two-step verification.** Ask for a second step when it matters. [Read more](two-step-verification.md).
- **Other OAuth providers.** Add any sign-in provider that uses OAuth 2.0. [Read more](oauth-providers.md).
- **Teams and permissions.** Organizations, roles, API keys and your own rules for who may do what. [Read more](permissions.md).
- **Wallets.** Give every user a wallet with no seed phrase to lose. [Read more](wallets-explained.md).
- **Company sign-in.** Let a company's staff sign in with the system they already use. [Read more](saml.md).
- **Security watch.** See blocked sign-ins and new devices as they happen. [Read more](security-watch.md).
- **User data tools.** People can export or delete their own user data. [Read more](privacy.md).
- **A hosted dashboard.** Projects, keys, usage and plans for the wallet service. [Read more](dashboard.md).

## How it fits in your app

```diagram
 Your screens           Your server                 Your database
 (browser or app)       (any framework)             (Postgres)

 sign-in form  ───────▶  /api/auth/*    ────────▶   users, sessions
 account page  ◀───────  KingsAuth      ◀────────   audit log, keys
                         (one handler)

                         Your own routes ask KingsAuth
                         "who is this?" and "may they?"
```

KingsAuth gives your server a new set of web addresses that start with `/api/auth`. Your sign-in screens send their requests there. KingsAuth checks the request, talks to your database and answers. Your own server code asks KingsAuth who is signed in and what they may do.

## If you are not a developer

You do not need to write code. Your developer sets KingsAuth up, and every page in the docs has a Markdown copy you can send them. The [Plans](plans.md) page says what it costs, and the [Going live checklist](going-live.md) is the list to hand to your developer.

## Two questions

Authentication asks who someone is ("Who are you?"). Authorization asks what they may do ("What may you do?"). KingsAuth answers both. If you are new to this, start with email and password and add the rest later.

## Start here

- New to KingsAuth? Follow the [Quickstart](setup.md).
- Want to see what is possible? Read [Basic usage](basic-usage.md).
- Want the ideas first? Start with [Users and sessions](users-and-sessions.md).

## For AI assistants

Every page has a Markdown copy. Use **Copy as Markdown** at the top of any page. A plain-text map of all the docs is at [llms.txt](llms.md). [Using KingsAuth with coding agents](coding-agents.md) has a prompt you can paste.

## Next steps

- [Installation](installation.md): what you need and how to add the package.
- [Quickstart](setup.md): from an empty app to a working sign-in.
- [Basic usage](basic-usage.md): sign up, sign in, read the session and protect a page.
- [Glossary](glossary.md): plain meanings for the words used in these docs.
