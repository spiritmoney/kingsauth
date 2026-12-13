# User data export and deletion

Many countries' privacy laws give people the right to a copy of their data and to have it deleted. KingsAuth gives you the routes for a copy of everything held, deletion with a waiting period, and a record of what they agreed to. The screens and the wording are yours.

```js
privacy: { enabled: true, deleteGraceDays: 14, consentPurposes: ["marketing", "analytics"] },
```

`deleteGraceDays: 14` is a waiting period: an account is deleted for good only after 14 days, so a person can change their mind. This is part of the core package.

## What you'll build

A "Download my data" button, a "Delete my account" button with a countdown, and consent switches.

## Before you start

A working app with sign-in ([Quickstart](setup.md)). Export and deletion ask the person to confirm again (this is called step-up), so someone with a stolen login cannot take a copy.

## Steps

1. Turn it on and list what people can agree to.
2. Export: `GET /api/auth/privacy/export` answers one `user-data.json` file.
3. Delete: `POST /api/auth/privacy/delete` starts the countdown. `POST /api/auth/privacy/delete/cancel` calls it off.
4. Consent: `POST /api/auth/privacy/consents` with `{ purpose, granted, version }`.
5. Make sure maintenance runs. It is the background cleanup job that carries out deletions (`auth.maintain()`), and your developer must be sure it runs.

## Test it

Start a deletion with a test account and read `GET /api/auth/privacy/delete`. It shows when the account will be deleted. Cancel it.

## Behind the scenes

Nothing is deleted before the date, and the person can still sign in. Deletion covers the account, sessions, sign-in methods, passkeys, wallet records, API keys, app approvals, consent records and the person's audit events. KingsAuth deletes what it holds. Copies you keep elsewhere, such as logs and backups, are your responsibility, so check them with your developer and with your local privacy law.

## Next steps

- [Config](config.md#privacy): every option.
- [Routes](routes.md#privacy): every route.
- [Going live checklist](going-live.md): before you launch.
