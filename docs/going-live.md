# Going live checklist

Work through this list before real people use your app. Each item takes a minute or two.

```sh
npx kingsauth doctor --strict
```

## What you'll build

An app that is ready for real people.

## Before you start

A working app and a Postgres database for production. Use a separate database from the one you used to build.

## Steps

1. **Set the three values** in your production environment: `DATABASE_URL`, `KINGSAUTH_SECRET` (make one with `npx kingsauth secret`) and `KINGSAUTH_URL` (the address people visit, with `https`).
2. **Run the migrations** against the production database: `npx kingsauth migrate`. Put it in your deploy step, before the new version starts. In development KingsAuth makes its own tables, but in production it never changes the database by itself: if the tables are behind, it refuses to start and prints this command.
3. **Check `trustedOrigins`.** It must list exactly the addresses your screens post from, using `https`.
4. **Bring a real email provider.** KingsAuth refuses the console mailer in production. Run `npx kingsauth add email --provider resend` (or `smtp`), set `RESEND_API_KEY` and `MAIL_FROM` in your production environment, and send yourself a code to test it. If you use passkeys, check that `passkeys.domain` matches your live site.
5. **Keep secrets out of the browser.** `npx kingsauth doctor` checks your built files for your secret, wallet key and OAuth secrets.
6. **Run maintenance.** On a server that stays up, it runs by itself every hour. If your host runs your app only when someone visits it (called serverless, as Vercel does), set `maintenance: false` and call `auth.maintain()` from a scheduled job. On Vercel that is a cron job that calls a route of yours once an hour, and the route runs `await auth.maintain()`.
7. **Back up your database.** User data lives only there.
8. **Wallets only:** use practice networks only (coins with no real value) until the independent security review is done, keep `KINGSAUTH_WALLET_KEY` apart from the secret, and back it up like your database.
9. **Turn on what protects people:** [passkeys](passkeys.md), [two-step verification](two-step-verification.md), and [user data tools](privacy.md) if your people expect them.

## Test it

Run `npx kingsauth doctor --strict` against the production environment. It exits with `0` when every check passes. Then sign up with a real address, sign out and sign in again.

## Behind the scenes

KingsAuth refuses to start without a database, a secret of at least 32 characters, and (with wallets on) a wallet key. These checks stop the common mistakes before a request is served.

## Next steps

- [Troubleshooting](troubleshooting.md): when something does not work.
- [Security model](security-model.md): what KingsAuth protects.
- [CLI](cli.md#doctor): every `doctor` check.
