# MVP report: what is built and what waits on the owner

KingsAuth is a framework-agnostic authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone. It runs on your app's server, keeps user data in your own Postgres database, and ships no screens of its own. This report says what is finished for a first release of everything KingsAuth hosts, and, in plain steps, what only the project owner can switch on.

## What is done

| Piece | State |
| --- | --- |
| Sign-in engine: email and password, codes, magic links, passkeys, two-step verification, OAuth, KingsChat, organizations, API keys, privacy tools | Built and tested |
| Enterprise add-on: SAML, SCIM, OpenID Connect provider, log drains, Sentinel | Built and tested against our own signed test data |
| Wallets with the key split three ways, smart accounts, session keys | Built and tested on local chains. Testnets only until the audit |
| Hosted wallet service: sign-up, projects, keys, usage, plans, entitlements, kill switches | Built and tested. Payments are stubs |
| Developer dashboard (`apps/dashboard`) | Built and tested, including a real browser run on a desktop and a phone |
| Docs website (`apps/docs`) | Built and tested, including a broken-link check and a real browser run |
| One Next.js app (`apps/next/web`) with the landing page, the docs and the dashboard, ready for Vercel as a single project, with a demo mode | Built and tested, including a real browser on a desktop and a phone. Not yet deployed: see "Put it on Vercel" in `apps/next/README.md` |
| One command to run all of it on your machine | `npm run dev` |

### This round

- **People with no email.** Signing in with KingsChat can leave a person with no email address. Every place that reads an email now copes: the OpenID Connect provider leaves the email claim out, SCIM leaves out `emails` and uses the person's id as the user name, passkey and two-step labels fall back to the name, the privacy export and deletion work, the admin list works, and the retention warning is skipped (the account still ages out). An admin-assisted reset is refused with `user_has_no_email`, because the person could not be told or cancel it. Each of these has a test.
- **Smart account tests in CI.** The CI engine job installs Foundry, so the Anvil-based smart account tests run instead of skipping. The job fails if they were skipped. Running them found and fixed a test-setup problem (see the limits at the end).
- **Developer dashboard.** Sign up and sign in (email and password, passkeys, KingsChat when configured), projects (create, rename, delete with the name typed to confirm), API keys (shown once, revoke, up to 20 extra keys), usage this month against the 1,000 free transactions, the plan (Free or Pro, with entitlement status), a "Payments not live" upgrade page, a kill switch per project, and a team per project built on KingsAuth organizations with four roles (owner, admin, developer, viewer). The screens use no inline scripts or styles, load only their own files and fonts, and work with a keyboard and a screen reader.
- **Wallet service additions** the dashboard needed: a trusted-dashboard door (`DASHBOARD_TOKEN`), rename, delete, several keys per project, an owner kill switch that an operator switch overrides, and entitlement status.
- **Docs website.** Built from `docs/*.md`, which stay the single source. Search, copy buttons on every code block, a Markdown copy of every page, `llms.txt` and `llms-full.txt`, plain static files with relative links so any host works. The link check also found one broken link in the docs, which is fixed.
- **Design system.** Both apps follow `design-system/`: black and white only, dark by default with a light theme and a toggle in the top bar, square corners, hairline borders, JetBrains Mono for headings and controls, Inter for body text. The apps hold copies of the tokens, fonts and logos, which are never edited there; CI fails if a copy differs from `design-system/`.

### The Next.js app

`apps/next/web` is one app with three areas: a landing page at `/`, the docs at `/docs` (static pages built from `docs/`, with `llms.txt`, `llms-full.txt` and a Markdown copy of every page), and the dashboard at `/dashboard`, which signs people in with KingsAuth itself (`app/api/auth/[...all]/route.ts`, our real Next.js example, described in `docs/nextjs.md`). It has one top bar and one theme setting across all three. The old docs addresses redirect to `/docs`. The plain `apps/docs` and `apps/dashboard` are unchanged. The dashboard has a demo mode that needs no database or wallet service, with a "Demo data" band on every page. Screenshots are in `docs/release/screenshots/next/`. A Vercel build made locally with Vercel's own tool gives the landing page and every docs page as built files (nothing runs for them), and four kinds of function, all about 8.5 to 8.7 MB, with `engine.wasm` in and `wallet.wasm` out: sign-in (`/api/auth/*`), the dashboard's JSON API, and the dashboard pages. Steps to put it live, the settings, and the links to expect are in `apps/next/README.md`. The real-mode dashboard also needs `DASHBOARD_TOKEN`.

## Run it on your machine

```sh
npm install
npm run dev
```

This starts a throwaway Postgres, the wallet service, the dashboard and the docs website, and prints their addresses (the dashboard on port 3100, the docs on 3200, the wallet service on 8080). Emails print in the same window instead of being sent. Press Ctrl+C to stop everything. It needs Node 22.6 or later, Go 1.25 or later for the first build, and either Docker or the Postgres programs on your PATH.

## What waits on the owner

Each item says what it is, why it is not done here, and exactly how to switch it on.

### 1. The Espees network

Wallets that facilitate Espees transactions wait for the Espees network's testnet. When it is available, add it to the chain table the other networks use (see `docs/wallets.md`, "Chains") and run the testnet and fork runs below against it. Nothing in this release depends on it.

### 2. The npm names

Both package names are placeholders. Choose the real ones, then:

```sh
# edit packages/names.json ("core" and "enterprise")
node scripts/apply-names.mjs
node scripts/apply-names.mjs --check
npm run build && npm test
```

Then publish the core package and the add-on (`npm publish -w <name>`). `docs/packages.md` and `llms.txt` pick the new names up from the same script.

### 3. Hosting

- **Wallet service.** `services/wallet/deploy/` has a Docker Compose file and a `fly.toml` for a European region. Set `DATABASE_URL`, `ENTITLEMENT_SEED`, `ENTITLEMENT_KID`, `ADMIN_TOKEN`, `DASHBOARD_TOKEN`, `PAYMENT_WEBHOOK_SECRET` and the mail settings. The runbook is `docs/wallet-service/runbook.md`.
- **Dashboard.** One Node process: `node apps/dashboard/src/main.ts`. Set `DATABASE_URL` (its own database), `KINGSAUTH_SECRET` (32 or more random characters, `npx kingsauth secret`), `DASHBOARD_URL` (its public address, over https), `WALLET_SERVICE_URL`, and the same `DASHBOARD_TOKEN` as the wallet service. Add `RESEND_API_KEY` and `MAIL_FROM` to send real email.
- **Docs website.** `npm run build -w kingsauth-docs`, then upload the `apps/docs/dist` folder to any static host. Nothing else is needed.

### 4. Payments

The upgrade button leads to a page marked "Payments not live". To switch payments on, write a real `PaymentProvider` for each currency (create a checkout, verify the provider's webhook) in `services/wallet/src/payments.ts`, put it in `services/wallet/src/server.ts` in place of the stub, and set `PAYMENT_WEBHOOK_SECRET` to the provider's signing secret. Card and bank details stay on the provider's pages. Then change the dashboard so people are sent to the real checkout: in `apps/dashboard/public/app.js`, remove the "Payments not live" notice and the stand-in message, and send the browser to `payment.url` from the upgrade answer; in `apps/dashboard/src/dashboard.ts`, answer `paymentsLive: true` from `/dash/config`, the project route and the upgrade route. The dashboard test that checks for the notice (`payments-not-live`) must change with it.

### 5. A real KingsChat run

The tests use a fake KingsChat that follows the published endpoints. With test credentials from KingsChat:

1. Set `kingschat: { clientId, apiKey }` in your auth file (the dashboard reads `KINGSCHAT_CLIENT_ID` and `KINGSCHAT_API_KEY`).
2. Register `<your address>/api/auth/callback/kingschat` with KingsChat.
3. Sign in once. If KingsChat's login page is at `/log-in` rather than `/login`, set `kingschat.loginPath`.
4. Record the result in `docs/kingschat.md`.

### 6. Testnet and fork runs

```sh
cd engine
go run ./cmd/testnet-send -rpc <Base Sepolia RPC>      # run, fund the printed address, run again
engine/wallet/scripts/fork-test.sh <Base Sepolia RPC>   # from the repository root
engine/wallet/scripts/fork-test.sh <Ethereum Sepolia RPC>   # the session key tests
```

Put the explorer link in `docs/phase-0/report.md` and the fork results in `docs/phase-3/report.md`. Also compare the AllowanceModule's deployed code on Ethereum Sepolia with our build from Safe's source. A testnet run with a real bundler and a real paymaster that follows ERC-7677 is the last wallet step.

### 7. The person trial

The agent trial passed. A person has not yet followed `docs/setup.md` with a timer running. Give the page to someone who has not seen KingsAuth, time them from an empty folder to a working sign-in, and record the time and every place they hesitated in `docs/phase-1/report.md`.

### 8. Licence review

The engine licence in `engine/LICENSE` (copied into both packages as `LICENSE-ENGINE`) is a draft. Have a lawyer review it before the first publish. The code around it is Apache-2.0.

### 9. The external audit

Send `docs/phase-4/audit-scope.md`, together with the Phase 2 and Phase 3 scopes, to the auditors. Ask them to look hard at replay safety in signing and at the change that routes the key-splitting library's randomness through the party's own source. Mainnets wait for the audit.

### 10. Smaller switches

- **Entitlement key.** Make it with `node services/wallet/scripts/entitlement-key.ts k1`, keep the seed in your secret store, and build releases with `KINGSAUTH_ENTITLEMENT_KEYS=k1:<hex>` and `KINGSAUTH_RELEASE=1`. Without it, Pro features answer to a development key.
- **SAML and SCIM against a real identity provider** (Okta, Entra or similar). The tests use our own signed responses.
- **Where the backup party runs** during wallet creation and recovery. The threat model says what is left of the window.

### 11. Wallets on live test networks

Wallets work on a local chain with the real contract code. To prove them on the six test networks, follow [Run the live test network suite](../hosting/live-testnets.md): make a test-only key, fund it from the faucets, add `TESTNET_FUNDER_KEY` and the RPC addresses as repository secrets, set the repository variable `LIVE_TESTNETS_ENABLED` to `true` for the nightly run, and run the `live-testnets` workflow. The report is [Wallets report](wallets-report.md). To run the wallet service itself, see [Hosting the wallet service](../hosting/wallet-service.md).

## Honest limits

- The dashboard and the docs website are tested in a real browser here, but only in Chromium.
- With Foundry in CI the smart account tests ran for the first time on a current Anvil, and found a real problem in the test setup: on Ethereum Sepolia's chain id, current Anvil picks a hardfork too old for the Safe contracts, so account creation failed. The test chain now pins its hardfork (not on Base chain ids, where Anvil will not start with one) and a failed operation logs its reason. The contracts themselves were not at fault.
- The smart account tests skip on a machine without Anvil. CI installs it.
- Everything about wallets is testnet only until the audit.
