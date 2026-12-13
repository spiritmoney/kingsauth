# The dashboard

The dashboard is where you manage what KingsAuth hosts for you: your projects, their keys, wallet usage and your plan. It never holds keys or funds, and it never sees your users.

```text
Overview · API keys · Usage · Plan · Team · Settings
```

## What you'll build

A project with a key your server can use, ready for wallets.

## Before you start

You need a browser. The dashboard signs you in with KingsAuth itself: email, a passkey, or KingsChat.

## Steps

1. Open the dashboard and sign in. A first-time checklist shows what to do next.
2. **Create a project.** Name it after your app. You can rename it later.
3. **Create an API key.** The full key is shown once, so copy it now. Put it in your server's environment as `KINGSAUTH_PROJECT_KEY`.
4. **Install the package** and **make your first wallet.** Follow [Give users wallets](wallets.md).

## What each page does

| Page | What it shows |
| --- | --- |
| Overview | Wallet transactions this month, active keys, your plan, status and recent activity. |
| API keys | Your keys, when each was made and last used. Create and revoke keys. |
| Usage | This month and earlier months against the 1,000 free transactions. |
| Plan | Free and Pro, and the status of your plan. |
| Team | The people who can work on the project, and their roles. |
| Settings | Rename, the kill switch, and delete the project. |

## Test it

Create a project and a key. Run `npx kingsauth doctor` in your app with the key set. Make a wallet transaction, then watch Overview count it.

## Behind the scenes

Each project has a KingsAuth organization as its team. Roles are owner, admin, developer and viewer. The dashboard checks your role before it calls the wallet service for you.

## Next steps

- [Projects and keys](projects-and-keys.md): keys in detail.
- [Usage and plans](usage-and-plans.md): what counts and what it costs.
- [The wallet service](wallet-service/README.md): how counting and plans work.
