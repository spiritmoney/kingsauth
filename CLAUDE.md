# KingsAuth

KingsAuth is a framework-agnostic, universal authentication and authorization framework, built first for Loveworld Kingdom developers and then for everyone. It runs on the server of any app in any framework. It ships no UI components; developers build their own screens.

## Layout

- `engine/` Go engine, compiled to WebAssembly. It does no I/O; everything goes through `hostapi.Host`.
  - `engine/engine` routes, sessions, email and password, email codes, magic links, password reset, OAuth 2.0 with PKCE, rate limits, breach check, passkeys (WebAuthn; ES256 and RS256 signatures checked by the host through `hostapi.Signatures`, vectors in `engine/engine/testdata/signatures.json`), two-step verification and step-up, session lists, connecting accounts, admin API, retention and maintenance, `Authorize` for wallet routes. Permissions: `orgs.go` (organizations, nested units, members, invitations), `permissions.go` (roles from the auth file, `can`, the developer's policy hook), `apikeys.go` (keyed-hash API keys per person or organization). `docs_test.go` fails when a route, error code, permission, option or audit event is missing from `docs/`. Enterprise (build tag `enterprise`, compiled to `engine-enterprise.wasm`; `enterprise_off.go` holds the stubs the main engine uses, `enterprise_config.go` the option types): `saml.go`, `samlxml.go`, `samlcert.go` (SAML 2.0 service provider), `scim.go`, `oidc.go` (KingsAuth as an OpenID Connect provider), `log_drain.go`, `sentinel.go`. Always in the main engine: `kingschat.go` (sign in with KingsChat: its own routes, not an `oauthProviders` entry; tokens sealed with `seal`/`open` in `crypto.go`; RS256 checks through host Verify, with `samlcert.go` reading the PEM certificates), `privacy.go` (export, deletion with a grace period, consent records).
  - `engine/hostapi` the host contract, v0.10.0. Bump the version when the interface changes.
  - `engine/wallet/evm` EVM transactions: Keccak-256, RLP, EIP-1559, EIP-55, signer recovery. Standard library only.
  - `engine/wallet/mpc` 2-of-3 key splitting (device, app, backup) with DKLs23. `party.go` runs a protocol across two sides (server and client) through a message relay: keygen, sign, reshare. `SignTx` checks `tx.Sender()` before returning.
  - `engine/wallet/service` the server side of wallets: app share sealed with `KINGSAUTH_WALLET_KEY`, limits, transaction building over host HTTP, broadcast, recovery. `runs.go` keeps wallet steps in the store (`wallet_run`): sealed seed plus the client's messages, rebuilt anywhere by deterministic replay (`mpc.WithSeed`), one answer per step by a version check. `intent.go` tokens and allow-listed calls; `account.go` smart accounts (user operations, `CheckUserOp` for the device, bundler); `pro.go` paymaster and fees in tokens; `sessions.go` session keys (sealed on the server, limits in the AllowanceModule). Pro features need `wallets.plan: "pro"`.
  - `engine/wallet/safe` Safe v1.4.1 with the Safe4337Module v0.3.0 and EntryPoint v0.7, at Safe's published addresses with their code hashes: counterfactual address, init code, call data, v0.7 user operations and the SafeOp hash, AllowanceModule calls. `Reserved` lists the contracts apps may never call. KingsAuth owns no contract.
  - `engine/wallet/internal/anviltest` local Anvil chain with the real contract code (`testdata/contracts.json`, rebuilt by `contracts.sh`), a stand-in bundler, and fork mode with `KINGSAUTH_FORK_RPC`. `engine/wallet/scripts/fork-test.sh <RPC>` runs the smart-account tests on a fork.
  - `engine/third_party/tss-lib` `KarpelesLab/tss-lib/v2` v2.5.0 trimmed to DKLs23, no logging or protobuf (`KINGSAUTH.md` lists every change; `UPSTREAM` the commit, `kingsauth.patch` the diff, `reapply.sh <version>` rebuilds it from a newer release, `reapply.sh --refresh-patch` after any change). `go.mod` replaces the module with it.
  - `engine/cmd/engine-wasm` builds `engine.wasm`; `engine/cmd/wallet-wasm` builds `wallet.wasm` (the service plus the party functions the client uses); `engine/internal/jsbridge` is shared by both.
  - `engine/cmd/testnet-send` creates a split-key wallet and broadcasts a signed transaction on a testnet.
- `packages/kingsauth-enterprise/` the optional add-on package: carries `engine-enterprise.wasm` (built by its own `scripts/build-engine.sh`) and `engineFiles()`, which the core calls to find it. `packages/names.json` holds both package names (placeholders).
- `packages/kingsauth/` npm package: WebAssembly loader with checksum check (`wallet.wasm` only when `wallets` is set), `(Request) => Response` handler, Node adapter, native password hashing, in-memory store for tests, benchmarks.
  - `src/client` (`kingsauth/client`): typed client for browser and Node. Runs the device and backup parties, checks the server's transaction before signing, seals backups (passkey PRF or passphrase file), keeps the device share in IndexedDB.
  - `src/adapters` (`kingsauth/adapters`): pg, Prisma, Drizzle, TypeORM over one `StoreAdapter` contract; `test/adapters.test.ts` is the shared suite every adapter must pass.
  - `src/plugins` (`kingsauth/plugins`): console, Resend and SMTP mailers.
  - `src/cli`: `npx kingsauth init | migrate | generate | doctor | secret | rotate-wallet-key`.
  - `migrations/`: versioned plain SQL (`NNNN_name.sql`). Never edit an applied file; add a new one.
  - `scripts/test-db.sh` throwaway Postgres; `scripts/setup-test.ts` the timed empty-app-to-sign-in test.
- `services/wallet/` the hosted wallet service (Node, Postgres; runs anywhere: `config.ts` refuses to start on missing secrets, `log.ts` JSON logs with secrets removed, `migrate.ts` applies `migrations/` on start under an advisory lock, `service.ts` serves `/live`, `/ready`, `/health` and drains on SIGTERM; `Dockerfile` non-root, `docker-compose.yml`, `deploy/` for Fly.io and Render, `railway.json`; guides in `docs/hosting/wallet-service.md`): developer sign-up, projects and project keys, usage counting, plans and payment through a provider interface (stub adapters only), signed entitlements, kill switches, health page. It never holds keys or funds. The dashboard speaks for developers through `DASHBOARD_TOKEN`; routes for rename, delete, several keys per project, an owner kill switch (an operator switch overrides it) and entitlement status serve the dashboard. Docs in `docs/wallet-service/` (README and runbook).
- `scripts/live-testnets/` the live test network suite (workspace `kingsauth-live-testnets`): `run.ts` runs the wallet scenarios on the six test networks (create, fund, send native and token, smart account deploy on first send, recover and send again, sponsored send, session keys on Ethereum Sepolia), `--local` rehearses on a local chain (`engine/wallet/internal/anviltest/cmd/localchain`), refuses main chain ids, hides every secret in output, writes the job summary and `docs/release/testnet-runs.md`. `.github/workflows/live-testnets.yml` runs it nightly and on request, only when `TESTNET_FUNDER_KEY` and `<CHAIN>_RPC_URL` secrets exist (optional `<CHAIN>_BUNDLER_URL`, `<CHAIN>_PAYMASTER_URL` or `PAYMASTER_URL`, `PAYMASTER_CONTEXT`, `<CHAIN>_TEST_TOKEN`) and then `fork-test.sh` on each RPC. CI rehearses it on every change (`live-testnets-rehearsal`). Guide: `docs/hosting/live-testnets.md`; report: `docs/release/wallets-report.md`.
- `examples/next-wallet-demo/` a small Next.js app (workspace) for wallets on the test networks: sign in, pick a network (offered only when its `<CHAIN>_RPC_URL` is set), create a wallet, address with copy, QR and faucet link, balance, send, explorer link, recover on a "new device". Vercel with env vars only. Browser test against a local Anvil chain needs Postgres (`KINGSAUTH_TEST_DATABASE_URL`); CI job `wallet-demo`.
- `apps/dashboard/` the developer dashboard for what KingsAuth hosts (Node server plus a plain JavaScript single-page app, no build step). Signs people in with KingsAuth itself (email, passkeys, KingsChat), mounted at `/api/auth/*`; its own JSON API at `/dash/*` checks the session and the person's role in the project's team, then calls `services/wallet` with `DASHBOARD_TOKEN` and the header `x-kingsauth-developer`. Each project has a KingsAuth organization as its team (roles owner, admin, developer, viewer in `teamRoles`); `links.ts` maps projects to organizations (`dashboard_project` table). Screens: sign up and in, projects (create, rename, delete), API keys (shown once), usage against the 1,000 free transactions, plan with entitlement status and an upgrade button marked "Payments not live", kill switch, team. No inline scripts or styles (strict CSP). Styled only with the design system (below): `public/ds/` is a committed copy made by `npm run build -w kingsauth-dashboard`, never edited. Tests: `test/dashboard.test.ts` (API) and `test/browser.test.ts` (Playwright, pinned to the preinstalled version; skips only when no browser launches and never in CI).
- `apps/docs/` the docs website, built from `docs/**/*.md` (the single source) into static files in `dist/` with relative links: search, copy buttons, a Markdown copy of every page, `llms.txt` (the source file), `llms-full.txt`, a link and anchor check (`npm run check-links -w kingsauth-docs`, run in CI). `npm run build -w kingsauth-docs`. A new Markdown page in `docs/` appears by itself under "More" unless listed in `groups` in `src/build.ts`.
- Site rules (Next.js app, rebuilt): the plan and what was taken is `docs/release/site-plan.md`; the writing guide for docs is `docs/STYLE.md` (plain words, define every term where it first appears, one idea per sentence, show the result of each step). The landing page has fourteen sections in a fixed order (announcement, top bar, hero with command box, nine feature cards, one file, marquee, wallets, hosted dashboard, for organizations, security in plain words, plans, FAQ, closing call, footer) and never names another product or invents social proof. Docs pages are flat files in `docs/`; the sidebar groups, search, Ask AI panel, tabs and page tools live in `components/ds` and `components/docs`. The dashboard has a sidebar, project switcher, overview with stats, API keys, usage, plan, team and settings, an onboarding checklist, empty states and toasts. Fresh-reader reviews are recorded in `docs/release/docs-review.md`; run one again after large docs changes.
- Phones come first: no page scrolls sideways at any width from 320 (`test/responsive.test.ts` loads every route at seven widths and runs four emulated devices in both themes), touch targets are 44px, text fields are 16px, dialogs are full-screen sheets and tables become stacked cards under 640px, the top bar becomes a menu button below 1100px, and `viewport-fit=cover` with safe-area insets keeps content clear of notches. Code blocks and wide tables scroll inside their own box. Keep this true for every new page.
- Mail: the engine never waits for the developer's mailer before it answers (a slower answer for real accounts would reveal who has one); a failed send is logged. Codes, links and tokens are stored only as HMAC-SHA256 keyed with the app secret and a purpose (`test/mail.test.ts` checks it).
- Design rules added: three status tones (danger, success, warning) exist as tokens and are allowed only in status contexts (a badge, callout, toast, destructive button, field in error, `data-status`); everything else stays grey. Code uses a monochrome syntax theme. Shared components (Dialog, Drawer, Tabs, Toast, Table, Stat, EmptyState, Skeleton, SearchDialog, SidebarGroups, ProjectSwitcher and others) live in `design-system/components/` with a README and preview each; `apps/next/web/components/ds` implements them.
- `apps/next/` Next.js versions of the sites, separate from the plain ones (`apps/<framework>/<app>`; read `apps/next/README.md` first). `web/` is one app deployed as one Vercel project: `/` a landing page (`app/page.tsx`, `app/landing.css`), `/docs/*` the docs (static pages from `docs/**/*.md`, same numbering and menu rules as `apps/docs`; `lib/content.ts`; `scripts/prepare.ts` writes the Markdown copies under `public/docs/`, `llms.txt`, `llms-full.txt` and the search index; old docs addresses redirect from `next.config.ts`), `/dashboard/*` the dashboard (a client app: its JSON API is `/dashboard/api/*`, `lib/dash.ts` real and `lib/demo.ts` demo mode with `KINGSAUTH_DEMO=1`, in-memory data and a "Demo data" band; refuses to build or start in production without `KINGSAUTH_DEMO_ALLOW=1`), and KingsAuth itself once at `app/api/auth/[...all]/route.ts` (`lib/auth.ts` makes it on first use, so `next build` needs no database). One top bar (`components/site/`), one theme setting (`ka-theme`, applied from the head). Only the dashboard layout is dynamic; the root layout reads nothing per request, so the landing page and docs stay files. Built with webpack because `kingsauth` is a linked workspace package that must stay external. `scripts/check-links.ts` crawls the served site. Tests reuse `scripts/design-rules.mjs`.
- `design-system/` the KingsAuth design system (tokens.json, generated tokens.css, fonts, logos, component reference; its README is the rule book). Black and white only, dark default with `data-theme` light, square corners (2px on text inputs), hairlines, no shadows, mono for headings and controls, Inter for body, 44px controls, 57px top bar. Edit it only on its own branch; the apps (including the two in `apps/next/`) get copies (`node scripts/design-system.mjs sync`, `check` runs in CI). `scripts/design-rules.mjs` is the browser check of those rules used by the dashboard and docs tests.
- `scripts/dev.mjs` (`npm run dev`) starts a throwaway Postgres, the wallet service, the dashboard and the docs site, with emails printed in the window.
- `docs/` user docs (setup, config, routes, errors, cli) and `llms.txt`; copied into the package at build. Keep them in step with the code.
- `docs/phase-0/` Phase 0 report, threat model, key-splitting library choice.
- `docs/phase-1/` Phase 1 report with the setup timing and the agent trial.
- `docs/phase-2/` Phase 2 report and the audit scope for key splitting.
- `docs/phase-3/` Phase 3 report and the audit scope for smart accounts, session keys and wallet hardening.
- `docs/phase-4/` Phase 4 report and the audit scope for the full external audit (everything since Phase 2).
- `docs/release/mvp-report.md` what is done for the first release and what waits on the owner, with the exact steps to switch each item on.

## Commands

```sh
cd engine && go vet ./... && go test -race -timeout 30m ./...   # smart-account tests need anvil (Foundry) in PATH, else they skip; CI installs it and fails if they skipped. KINGSAUTH_ANVIL_ARGS passes extra flags to anvil
cd engine && go test -race -tags enterprise ./engine   # the same suite plus SAML, SCIM, OIDC provider, log drains, Sentinel
engine/wallet/scripts/fork-test.sh <Base Sepolia RPC>   # the same tests on a fork of real chain state
cd engine/third_party/tss-lib && go test -short ./dklstss   # the trimmed library's own tests (slow)
npm install && npm run build && npm test   # from the repo root: builds engine.wasm and wallet.wasm (core) and engine-enterprise.wasm (add-on), runs both packages' tests
export KINGSAUTH_TEST_DATABASE_URL=$(./scripts/test-db.sh)   # Postgres tests skip without it
node scripts/setup-test.ts   # empty app to working sign-in, timed
npm run dev                  # Postgres, wallet service, dashboard (3100) and docs (3200) on this machine
npm test -w kingsauth-dashboard   # API and real-browser tests (npx playwright install chromium once, CI does)
npm test -w kingsauth-docs        # builds the site, checks every link and anchor, browser tests
npm run build -w kingsauth-next-web && npm test -w kingsauth-next-web   # Next.js app: site, link check over the whole site, design rules on desktop and phone in both themes, keyboard paths, demo and real mode (real needs KINGSAUTH_TEST_DATABASE_URL), function trace
node bench/bench.ts      # size, cold start, per-request cost
node scripts/size-check.mjs && node scripts/apply-names.mjs --check   # installed size of each package (core under 15 MB); package names in step
```

Needs Go 1.25+ (the go command fetches it on its own when `GOTOOLCHAIN=auto`), Node 22.6+ (runs .ts directly).

## Fixed decisions

- Engine is closed and free to use; SDK is Apache-2.0.
- Postgres is required in production; KingsAuth refuses to start without a database.
- Password hashing runs on the host (argon2id, scrypt fallback), not in WebAssembly: it was 10x slower there.
- Session tokens are stored only as HMAC-SHA256 hashes with the app secret. Codes, links, OAuth state and rate limit keys are stored only as keyed hashes too.
- KingsAuth never sends mail itself: the developer brings a mailer (`hostapi.Mailer`).
- OAuth never joins accounts by email alone, always uses PKCE and browser-bound state, and stores no provider tokens.
- The breach check fails open: if the service is down, the password is allowed and a warning logged.
- Wallets are created only through `wallet.create()`; one per user, per chain, per app.
- Key splitting: 2-of-3 (device, app, backup). DKLs23 for ECDSA, FROST for Solana, both from `github.com/KarpelesLab/tss-lib/v2` (MIT, pure Go, pre-audit: testnets only until audited). See `docs/phase-0/key-splitting.md`.
- App shares are sealed with `KINGSAUTH_WALLET_KEY`, separate from the app secret, as `v2:<key id>:...` so `KINGSAUTH_WALLET_KEY_PREVIOUS` can open them during a rotation; KingsAuth refuses to start with wallets on and no wallet key. The server never sees the backup unsealed.
- The main `engine.wasm` stays under 6 MB; wallets live in `wallet.wasm`.
- Enterprise features (SAML, SCIM, OIDC provider, log drains, Sentinel) are built only into `engine-enterprise.wasm` (build tag `enterprise`); the main engine refuses a config that uses them. The enterprise engine ships in its own add-on package (`packages/kingsauth-enterprise`); the core loads it by itself when one of those features is configured and stops with the package name when it is not installed. Package names are placeholders in `packages/names.json` (`node scripts/apply-names.mjs`; `--check` in CI). The core package must stay under 15 MB installed (`node scripts/size-check.mjs`). KingsChat: no PKCE and no client secret by KingsChat's design; the single-use `origin`, the cookie and the signed-token checks replace them; people are found by KingsChat id, never by email; a person may have no email. Plan features of wallets unlock only with a signed entitlement from the wallet service; release builds pin the production key with `KINGSAUTH_ENTITLEMENT_KEYS`.
- `user.email` can be null (KingsChat). Any code that reads an email must cope: OIDC omits the email claims, SCIM omits `emails`, labels fall back to name then id, mail to nobody is skipped, an admin-assisted reset is refused with `user_has_no_email`. `noemail_test.go` covers it; add to it when you add a path that reads an email.
- Both apps follow `design-system/README.md` and each `components/*/README.md` exactly; no colour beyond black, white and grey, and no styles of their own that bypass the tokens.
- The dashboard and docs site are for what KingsAuth hosts only; payments there stay stubs until the owner connects real providers. The docs site never has its own copy of a page: edit `docs/`.
- Change `engine/third_party/tss-lib` only to trim it or to route its randomness through the party's own source, never its protocol arithmetic or messages, and record every change in its `KINGSAUTH.md`.

- Wallet providers are bring your own: per chain `rpcUrl`, `bundlerUrl`, `paymasterUrl` (short for `paymaster.url`). The first RPC call per chain checks `eth_chainId`; failures are named (`rpc_failed` says unreachable, refused, limiting, wrong chain) and never include the provider address. `npx kingsauth doctor` checks every chain (`src/cli/wallet-checks.ts`; `--offline` skips calls) and shows only host names. Live test networks are Ethereum Sepolia, Base Sepolia, Arbitrum Sepolia, OP Sepolia (no smart accounts), Polygon Amoy and BNB testnet; session keys on Ethereum Sepolia only. Nothing has run on a live network yet; see `docs/release/wallets-report.md`.

## Current phase: Phase 4

Phase 4 is built and tested. Fixes first: replay safety for signing (seed bound to its run, every message hashed, abort on any change), session keys removed on chain, Pro features only with a signed entitlement. The hosted wallet service in `services/wallet` (sign-up, projects, metering, plans, entitlements, kill switches; payment providers are stubs). Enterprise: SAML 2.0, SCIM 2.0, an OpenID Connect provider, log drains, Sentinel, and the privacy toolkit. See `docs/phase-4/report.md`; the audit scope for everything since Phase 2 is `docs/phase-4/audit-scope.md`.

Numbers at the end of Phase 4: `engine.wasm` 5.37 MB (86 ms cold start, 0.13 ms per health request), `engine-enterprise.wasm` 6.43 MB, `wallet.wasm` 8.46 MB. hostapi is v0.10.0.

After Phase 4: sign in with KingsChat (tested against a fake KingsChat only), and the package split. The core package is 13.8 MB installed (`engine.wasm` 5.58 MB, `wallet.wasm` 8.46 MB, loaded only with `wallets`); the add-on is 6.3 MB. The unused Rust `mpc/` folder is gone. CI is `.github/workflows/ci.yml`.

After the package split: the MVP round added handling of people with no email, Foundry in CI (the smart account tests must run, not skip), the developer dashboard, the docs website and `npm run dev`. See `docs/release/mvp-report.md`.

Phase 1 gate: the agent half passed in 58 seconds. The person half has not been run. Phase 0 gate 2 is open on the funded testnet broadcast, which the project owner runs.

### Next steps

1. The person half of the Phase 1 gate: a person following `docs/setup.md`, timed. Record it in `docs/phase-1/report.md`.
2. Close Phase 0 gate 2: `cd engine && go run ./cmd/testnet-send -rpc <Base Sepolia RPC>`, fund the printed address, run again, put the explorer link in `docs/phase-0/report.md`.
3. Run `engine/wallet/scripts/fork-test.sh <Base Sepolia RPC>` against real Base Sepolia state, and again with an Ethereum Sepolia RPC for the session key tests. Record the results in `docs/phase-3/report.md`.
4. A testnet run with a real bundler and a real ERC-7677 paymaster, and a funded smart account.
5. Check the AllowanceModule's deployed code on Ethereum Sepolia against our build from Safe's source (Safe publishes no hash for it).
6. Choose the real npm names for the two packages (edit `packages/names.json`, run `node scripts/apply-names.mjs`) and publish.
7. Wallet service: real payment providers behind the interface, the production entitlement key pinned in release builds (`KINGSAUTH_ENTITLEMENT_KEYS`), and the European deployment.
8. Try SAML and SCIM against a real identity provider (Okta, Entra or similar); the tests use our own signed responses.
9. Hand `docs/phase-4/audit-scope.md` (with the Phase 2 and Phase 3 scopes) to the external auditors. Point them at replay safety and the tss-lib randomness change. Mainnets wait for the audit.
10. Decide where the backup party runs during wallet creation and recovery. What is left of the window is in the threat model.
11. Try KingsChat sign-in against the real KingsChat with test credentials (the tests use a fake that follows the published endpoints). The login path may be `/login` or `/log-in`; set `kingschat.loginPath` if needed.
12. Wallets that facilitate Espees transactions, through the same chain table, once the Espees network's testnet is available.
13. Go through the owner list in `docs/release/mvp-report.md` (payments, hosting, npm names, KingsChat run, person trial, licence review).
14. Keep `engine.wasm` under 6 MB: check the size after every change that adds an import (`go list -deps`), and prefer putting large features in the enterprise build or small hand-written code over large standard packages.

## Writing rules for docs and user-facing text

- Never name the chain behind Espees: say "the Espees network" and "wallets that facilitate Espees transactions".
- Never compare KingsAuth with other projects.
- Say "user data".
- No em dashes. Warm, plain, non-jargon prose.
- Lead with what KingsAuth is (framework agnostic, Loveworld Kingdom first), not with chains or frameworks.
- No dates or headcount in plans: phases only.
