# KingsAuth on Next.js

One Next.js app, kept apart from the plain sites in `apps/docs` and `apps/dashboard`, so you can see KingsAuth's own site live on Vercel as a single project. Other frameworks will follow in `apps/<framework>/<app>`.

| Address | What it is |
| --- | --- |
| `/` | The landing page |
| `/docs/*` | The docs, built from `docs/` (the single source): search, copy buttons, "on this page". Every page has a Markdown copy at `/docs/<page>.md` |
| `/llms.txt`, `/llms-full.txt` | The files for agents |
| `/dashboard/*` | Projects, API keys, usage, plan, kill switch and team |
| `/api/auth/*` | KingsAuth itself, mounted once for the whole app. The KingsChat callback is `/api/auth/callback/kingschat` |

The old docs addresses (`/setup`, `/setup.md`, `/wallet-service/runbook/` and so on) and the dashboard's old pages (`/projects/<id>`, `/accept-invitation`) redirect to their new places.

The three areas share one top bar and one theme choice, remembered in the browser. They use only `design-system/` (synced into `web/public/ds` by `node scripts/design-system.mjs sync`; CI fails when the copy differs). No Tailwind, no UI library. The app is in `apps/next/web`; `lib/auth.ts` and `app/api/auth/[...all]/route.ts` are our Next.js example, described in `docs/nextjs.md`.

## Put it on Vercel

One Vercel project. `apps/next/web/vercel.json` already holds the install and build commands, and nothing secret is in the repository.

1. In Vercel choose **Add New, Project**, and import this repository (connect GitHub first if asked).
2. Set **Root Directory** to `apps/next/web`. Leave **Include source files outside of the Root Directory** switched on (it is the default): the build reads `docs/`, `design-system/` and `packages/kingsauth`. Framework Preset is Next.js. Use Node 22 or later (Project Settings, Build and Deployment, Node.js Version).
3. Add the environment variables for demo or real, below. Deploy.

### Demo (look around, nothing real)

| Variable | Value |
| --- | --- |
| `KINGSAUTH_DEMO` | `1` |
| `KINGSAUTH_DEMO_ALLOW` | `1` |

No database or wallet service is needed. The landing page and docs are the same as in real mode. The dashboard's sign-in is a "Continue as demo user" button, projects, keys and usage are made up, and a band at the bottom of every dashboard page says "Demo data". Data lives in the memory of the running function: it resets whenever the function restarts, and two function instances may show different data. Demo mode refuses to build or start in production unless both variables are set, so it cannot ship by accident.

### Real

| Variable | What it is |
| --- | --- |
| `DATABASE_URL` | Postgres for KingsAuth's tables and the project teams. Tables are made on first use. |
| `KINGSAUTH_SECRET` | 32 or more random characters (`npx kingsauth secret`) |
| `KINGSAUTH_URL` | The address people visit, for example `https://kingsauth.example.com`. It is the only origin allowed to post. |
| `WALLET_SERVICE_URL` | The hosted wallet service (`services/wallet`) |
| `DASHBOARD_TOKEN` | The same token the wallet service was started with. Needed: the service only answers the dashboard with it. Server only. |
| `KINGSCHAT_CLIENT_ID` | Optional. Shows "Continue with KingsChat" as the first button. Register `<KINGSAUTH_URL>/api/auth/callback/kingschat` with KingsChat first. |
| `KINGSCHAT_API_KEY` | Optional, with the client ID: also reads name, picture and verified email. |
| `RESEND_API_KEY`, `MAIL_FROM` | Optional. Without them, emails are only printed in the function log. |

Without `DATABASE_URL` and the rest the app still builds and starts: the landing page and docs work, and the dashboard's sign-in page lists what is missing.

### What links you will see

- Every push to the production branch updates the production address.
- Every other branch and pull request gets a preview address (`<project>-<hash>-<team>.vercel.app`), commented on the pull request by Vercel.
- For the demo, previews work as they are. In real mode set `KINGSAUTH_URL` to the address you visit: a preview address is different on every deploy, so use real mode on the production address, or on one fixed domain given to a branch.

### What the build does

- Checks the design system copy, builds the `kingsauth` package of this repository if it is not built (it compiles the Go engine to WebAssembly; `scripts/ensure-go.sh` fetches Go 1.25 from the Go module proxy when the build machine has none), writes the Markdown copies, `llms.txt`, `llms-full.txt` and the search index from `docs/`, then `next build --webpack`.
- The landing page and every docs page are built once and served as files: no function runs for them. Only `/dashboard/*`, `/dashboard/api/*` and `/api/auth/*` are functions. Each carries `engine.wasm` (5.6 MB) and not `wallet.wasm`: 8.5 to 8.7 MB per function in all.

## On your machine

```sh
npm install
KINGSAUTH_DEMO=1 npm run dev -w kingsauth-next-web
```

Tests (build first; the real-mode tests need `KINGSAUTH_TEST_DATABASE_URL`, see `packages/kingsauth/scripts/test-db.sh`):

```sh
npm run build -w kingsauth-next-web
npm test -w kingsauth-next-web
npm run check-links -w kingsauth-next-web
```

Screenshots for pull requests: `node apps/next/screenshots.ts docs/release/screenshots/next`.
