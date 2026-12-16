# FAQ

Short answers to the questions people ask most.

```text
Still stuck? Copy a page as Markdown and ask your AI assistant.
```

## About KingsAuth

### What is KingsAuth?

A library you add to your app's server. It handles sign-in, user accounts, teams and wallets. You build the screens and KingsAuth does the hard parts behind them. It was built first for Loveworld Kingdom developers and is open to everyone.

### Which frameworks does it work with?

Next.js, Express, NestJS, Hono, SvelteKit, Nuxt, Astro and plain Node. Any server that can pass a web request to a function will work. See [Plain Node](node.md).

### Where is my user data kept?

In your own Postgres database. KingsAuth never sends user data to us. Your user data stays in your database. The optional wallet service sees only usage counts, never user data.

### Does KingsAuth send email?

No. You bring an email provider, such as Resend or SMTP, and KingsAuth hands it each message.

### Does it come with sign-in screens?

No. You design every screen. KingsAuth gives you the routes behind them.

## Sign-in

### Why does sign-in with KingsChat sometimes give me no email?

KingsChat does not always share one. Always handle a user with no email. Show their name instead.

### Why can't KingsAuth join two accounts with the same email?

Because a provider might not have checked that the person owns that address. Joining by email alone could let someone take over an account. People connect another sign-in themselves, while signed in.

## Wallets

### Do I have to use wallets?

No. They are off until you turn them on.

### Can wallets hold real money?

Not yet. Wallets use practice networks, where coins have no real value, until an independent security review of how wallet keys are split is finished.

### What if a user loses their phone?

They recover the wallet using the server's part and the backup. See [Recovering a lost device](recover-a-lost-device.md).

## Plans and cost

### What does it cost?

The library is free. Wallet transactions on the hosted service are free up to 1,000 a month for each project. Pro is $29 a month for each project. Payments are not live yet.

## Next steps

- [Glossary](glossary.md): plain meanings for words.
- [Troubleshooting](troubleshooting.md): when something does not work.
- [Introduction](README.md): what KingsAuth is.
