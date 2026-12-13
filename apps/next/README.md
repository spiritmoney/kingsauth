# KingsAuth on Next.js

Two Next.js apps, kept apart from the plain ones in `apps/docs` and `apps/dashboard`, so you can see KingsAuth's own sites live on Vercel. Other frameworks will follow in `apps/<framework>/<app>`.

| App | What it is | Folder |
| --- | --- | --- |
| Docs | A static export built from `docs/` (the single source): search, copy buttons, a Markdown copy of each page, `llms.txt` and `llms-full.txt` | `apps/next/docs` |
| Dashboard | Projects, API keys, usage, plan, kill switch and team. People sign in with KingsAuth itself, mounted at `app/api/auth/[...all]/route.ts`. It is also our real Next.js example: see `lib/auth.ts` and `docs/nextjs.md` | `apps/next/dashboard` |

Both use only `design-system/` (synced into each app's `public/ds` by `node scripts/design-system.mjs sync`; CI fails when a copy differs). No Tailwind, no UI library.

## Put them on Vercel

You make two Vercel projects from this one repository. Each has its own root directory, and each already has a `vercel.json` with its install and build commands. Nothing secret is in the repository.

1. In Vercel choose **Add New, Project**, and import this repository (connect GitHub first if asked).
2. Set **Root Directory** to `apps/next/docs`. Leave **Include source files outside of the Root Directory** switched on (it is the default): the build reads `docs/` and `design-system/`. Framework Preset is Next.js. Add no environment variables. Deploy.
3. Add a second project from the same repository. Set **Root Directory** to `apps/next/dashboard`, keep the same switch on, and add the environment variables below. Deploy.

Use Node 22 or later (Project Settings, Build and Deployment, Node.js Version).

### Dashboard: demo (look around, nothing real)

| Variable | Value |
| --- | --- |
| `KINGSAUTH_DEMO` | `1` |
| `KINGSAUTH_DEMO_ALLOW` | `1` |

No database or wallet service is needed. Sign-in is a "Continue as demo user" button, projects, keys and usage are made up, and a band at the bottom of every page says "Demo data". Data lives in the memory of the running function: it resets whenever the function restarts, and two function instances may show different data. Demo mode refuses to build or start in production unless both variables are set, so it cannot ship by accident.

### Dashboard: real

| Variable | What it is |
| --- | --- |
| `DATABASE_URL` | Postgres for KingsAuth's tables and the project teams. Tables are made on first use. |
| `KINGSAUTH_SECRET` | 32 or more random characters (`npx kingsauth secret`) |
| `KINGSAUTH_URL` | The address people visit, for example `https://dashboard.example.com`. It is the only origin allowed to post. |
| `WALLET_SERVICE_URL` | The hosted wallet service (`services/wallet`) |
| `DASHBOARD_TOKEN` | The same token the wallet service was started with. **Needed, though it is not in the short list you asked for:** the service only answers the dashboard with it. Server only. |
| `KINGSCHAT_CLIENT_ID` | Optional. Shows "Continue with KingsChat" as the first button. Register `<KINGSAUTH_URL>/api/auth/callback/kingschat` with KingsChat first. |
| `KINGSCHAT_API_KEY` | Optional, with the client ID: also reads name, picture and verified email. |
| `RESEND_API_KEY`, `MAIL_FROM` | Optional. Without them, emails are only printed in the function log. |

Without `DATABASE_URL` and the rest the dashboard still builds and starts, and its sign-in page lists what is missing.

### What links you will see

- Every push to the production branch updates each project's production address.
- Every other branch and pull request gets a preview address per project (`<project>-<hash>-<team>.vercel.app`), commented on the pull request by Vercel.
- The docs need nothing from the address. For the dashboard in demo mode, previews work as they are. In real mode set `KINGSAUTH_URL` to the address you visit: a preview address is different on every deploy, so use real mode on the production address, or on one fixed domain given to a branch.

### What the build does

- Docs: checks the design system copy, writes the Markdown copies, `llms.txt` and the search index from `docs/`, then `next build` with `output: "export"` (plain files, no function).
- Dashboard: checks the design system copy, builds the `kingsauth` package of this repository if it is not built (it compiles the Go engine to WebAssembly; `scripts/ensure-go.sh` fetches Go 1.25 from the Go module proxy when the build machine has none), then `next build --webpack`. The sign-in functions carry `engine.wasm` (5.6 MB) and not `wallet.wasm`: about 8.6 MB per function in all.

## On your machine

```sh
npm install
npm run build -w kingsauth-next-docs && npm run dev -w kingsauth-next-docs
KINGSAUTH_DEMO=1 npm run dev -w kingsauth-next-dashboard
```

Tests (build first; the dashboard's real-mode tests need `KINGSAUTH_TEST_DATABASE_URL`, see `packages/kingsauth/scripts/test-db.sh`):

```sh
npm test -w kingsauth-next-docs
npm test -w kingsauth-next-dashboard
```

Screenshots for pull requests: `node apps/next/screenshots.ts docs/release/screenshots/next`.
