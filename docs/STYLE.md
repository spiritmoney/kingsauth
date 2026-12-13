# Writing style for the docs

Every page in `docs/` follows this guide. The goal is a page a newcomer can follow without asking anyone.

## The reader

Two people read these pages: a developer who has never set up sign-in, and a non-technical founder deciding whether KingsAuth is right for them. Write so both can follow. If a sentence needs a computer science degree, rewrite it.

## The shape of a page

1. **Open with what the reader gets.** One or two plain sentences: what this does and why you would want it. No history, no background.
2. **Show code within the first screen.** If the page is a task, the first code block comes before the first heading after the intro.
3. **Then explain how.**
4. **End with where to go next.**

### Guides

A guide (a page that helps someone do something) has these parts, in this order, as headings:

1. What you will build
2. Before you start
3. Steps (numbered, each with code)
4. Test it
5. Behind the scenes (short: what KingsAuth did for you)
6. Next steps

Concept pages (what a thing is) and reference pages (every option, route, code) are free in shape but still open with what the reader gets.

## Words

- Short sentences. One idea each.
- Active voice. Say "you", not "the developer" or "users".
- Say what a thing does before you say what it is called.
- Explain each technical term in plain words the first time it appears on a page, then link to the [glossary](glossary.md).
- No jargon where a plain word works. "Add" not "provision". "Check" not "validate". "Turn on" not "enable", unless the option is literally named `enabled`.
- Say "user data", never "member data" or "PII".
- Never name the chain behind Espees. Say "the Espees network" and "wallets that facilitate Espees transactions".
- Never name or compare other products.
- No em dashes. Use a full stop or a comma.
- No exclamation marks, no emoji, no hype. No dates and no headcounts in plans.
- KingsAuth in running text. `kingsauth` only for the package, command and wordmark.

### Before and after

| Before | After |
| --- | --- |
| Split-key wallets for Espees transactions. | Give every user a wallet for Espees and other tokens, with no seed phrase to lose. The wallet's key is split into three parts: one on the user's device, one on your server, one in a backup. Any two can approve a payment, so a lost phone does not lose the wallet and a hacked server cannot move funds alone. |
| Works on any server framework. | Works with any framework. Use it with Next.js, Express, NestJS, Hono, SvelteKit, Nuxt or plain Node. KingsAuth runs on your server, and you build your own screens. |
| Session tokens are stored as HMAC hashes. | KingsAuth never stores your users' session tokens. It stores a one-way fingerprint of each, so a copy of your database cannot be used to sign in as anyone. |

## Code

- Every code block names its language. Use `ts` for TypeScript, `sh` for terminal commands, `json`, `sql`, `txt` for plain output.
- Examples must run as written. Use real names (`auth`, `handler`), not `foo`.
- Where code differs by framework, use a tab group so the reader picks once.
- Show the smallest example that works, then the options.

## Callouts

Use sparingly, one idea each: a **note** for something worth knowing, a **tip** for a shortcut, a **warning** for something that can go wrong, **danger** for something that cannot be undone.

## Links

- Link the first mention of another page. Use the page's title as the link text, never "click here".
- Link technical terms to the glossary on first use.

## Checklist before a page is done

- [ ] The first two sentences say what the reader gets.
- [ ] Code appears within the first screen (tasks).
- [ ] Every term is explained or linked on first use.
- [ ] A guide has all six parts.
- [ ] No em dashes, no chain name, no other product names, no dates.
- [ ] Every command and code sample was run or checked against the code.
