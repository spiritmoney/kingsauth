# User data export and deletion

People have rights over their user data. KingsAuth gives you the routes for a copy of everything held, deletion with a waiting period, and a record of what they agreed to. The screens and the wording are yours.

```js
privacy: { enabled: true, deleteGraceDays: 14, consentPurposes: ["marketing", "analytics"] },
```

This is part of the core package.

## What you'll build

A "Download my data" button, a "Delete my account" button with a countdown, and consent switches.

## Before you start

A working app with sign-in ([Quickstart](setup.md)). Export and deletion ask the person to confirm again (step-up), so a stolen session cannot take a copy.

## Steps

1. Turn it on and list what people can agree to.
2. Export: `GET /api/auth/privacy/export` answers one `user-data.json` file.
3. Delete: `POST /api/auth/privacy/delete` starts the countdown. `POST /api/auth/privacy/delete/cancel` calls it off.
4. Consent: `POST /api/auth/privacy/consents` with `{ purpose, granted, version }`.
5. Make sure maintenance runs, because deletions happen when `auth.maintain()` runs.

## Test it

Start a deletion with a test account and read `GET /api/auth/privacy/delete`. It shows when the account will be deleted. Cancel it.

## Behind the scenes

Nothing is deleted before the date, and the person can still sign in. Deletion covers the account, sessions, sign-in methods, passkeys, wallet records, API keys, app approvals, consent records and the person's audit events. Your own copies, such as logs and backups, are yours to remove.

## Next steps

- [Config](config.md#privacy): every option.
- [Routes](routes.md#privacy): every route.
- [Going live checklist](going-live.md): before you launch.
