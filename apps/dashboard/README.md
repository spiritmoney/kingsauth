# KingsAuth dashboard

The developer dashboard for what KingsAuth hosts: projects, API keys, usage against the 1,000 free transactions, plan, kill switch and team. People sign in with KingsAuth itself: email and password, passkeys and, when you set it up, KingsChat.

```sh
node src/main.ts
```

## Settings

All settings are environment variables.

| Variable | What it is |
| --- | --- |
| `DATABASE_URL` | Postgres for KingsAuth's tables and the project teams. Required. |
| `KINGSAUTH_SECRET` | 32 or more random characters (`npx kingsauth secret`). Required. |
| `DASHBOARD_URL` | This dashboard's public address. Default `http://localhost:3100`. |
| `WALLET_SERVICE_URL` | The wallet service. Default `http://localhost:8080`. |
| `DASHBOARD_TOKEN` | The same value the wallet service was started with. Required. |
| `KINGSCHAT_CLIENT_ID` | Turns on **Continue with KingsChat**, the first button on the sign-in card. Without it the button is not shown. |
| `KINGSCHAT_API_KEY` | Optional with the client ID: also reads each person's name, picture and verified email. |
| `RESEND_API_KEY`, `MAIL_FROM` | Send email with Resend. Without them, emails print in the log. |
| `PORT` | Default `3100`. |

For KingsChat, register `<DASHBOARD_URL>/api/auth/callback/kingschat` with KingsChat first. See `docs/kingschat.md`. A person who signs in with KingsChat may have no email address; the dashboard works for them, and joining a team by invitation needs a verified email.

## Look

The screens use only the design system: `public/ds/` is a copy of `design-system/`, made by `npm run build` and never edited here. CI fails when it differs.

## Tests

```sh
npm test
```

Runs the API tests and a real browser run (install the browser once with `npx playwright install chromium`).
