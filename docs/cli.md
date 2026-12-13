# The kingsauth command

```sh
npx kingsauth <command> [flags]
```

Every question the command asks can also be answered with a flag. With `--yes`, or when input is not a terminal, it never waits for an answer, so people, scripts and AI agents can all run it.

Exit codes: `0` success, `1` a check or command failed, `2` wrong usage (an unknown flag or value).

## init

Adds KingsAuth to the app in the current folder.

```sh
npx kingsauth init --yes
```

| Flag | What it does |
| --- | --- |
| `--yes`, `-y` | Never ask. Uses the detected framework, installs packages. |
| `--framework <name>` | `next`, `sveltekit`, `nuxt`, `astro`, `hono`, `express`, `node` or `other`. Detected from `package.json` when left out. |
| `--db-url <url>` | Writes `DATABASE_URL` to `.env`. Defaults to `DATABASE_URL` already in your environment. |
| `--base-url <url>` | Writes `KINGSAUTH_URL`. Defaults to `http://localhost:<your framework's port>`. |
| `--install`, `--no-install` | Install `kingsauth` and `pg` if they are missing, or not. |
| `--kingschat-client-id <id>` | Turns on KingsChat sign-in: writes `KINGSCHAT_CLIENT_ID` and a `kingschat` block in the auth file, and prints the redirect address to register. |
| `--kingschat-api-key <key>` | Writes `KINGSCHAT_API_KEY` (server only). Needs `--kingschat-client-id`. |
| `--wallet-chains <list>` | Prepares wallets for the chains you choose, comma separated (for example `base-sepolia,ethereum-sepolia`). Adds a commented `wallets` block to the auth file with `walletKey` and one `rpcUrl` line per chain, and an empty `<CHAIN>_RPC_URL=` line per chain to the env file. Main network keys and unknown keys are refused, and the message lists the supported ones. |
| `--cwd <dir>` | Run in another folder. |

Every run also writes `KINGSAUTH_SECRET` and `KINGSAUTH_WALLET_KEY` (two different random values) into your env file, each only when it is not already there, and adds `.env` and `.env.local` to `.gitignore`. There is no separate command to run for either. `init` invents no RPC address: you paste the one your provider gave you, then remove the comment marks from the block.

What it writes:

| Framework | Auth file | Mount |
| --- | --- | --- |
| Next.js | `lib/auth.js` (or `src/lib/auth.js`) | `app/api/auth/[...all]/route.js` |
| SvelteKit | `src/lib/server/auth.js` | `src/routes/api/auth/[...all]/+server.js` |
| Nuxt | `server/utils/auth.js` | `server/api/auth/[...all].js` |
| Astro | `src/lib/auth.js` | `src/pages/api/auth/[...all].js` |
| Hono | `auth.mjs` | one line after `new Hono()` in your entry file |
| Express | `auth.mjs` | one line after `express()` in your entry file, before body parsers |
| Node | `auth.mjs` | a new `server` file when the app has none |
| other | `auth.mjs` | prints the two lines to add by hand |

For Hono, Express and Node, the auth file is `auth.js` in an ES module app. When `init` cannot find a single entry file to change, it prints the two lines to add instead. Files use `.ts` when the app uses TypeScript. `init` never overwrites a file that exists, and never changes an env value you already set. It adds `.env` to `.gitignore`.

## migrate

Creates or updates KingsAuth's tables.

```sh
npx kingsauth migrate
```

| Flag | What it does |
| --- | --- |
| `--db-url <url>` | Postgres address. Defaults to `DATABASE_URL` from the environment or `.env`. |
| `--dry-run` | Lists the migrations that would be applied, and changes nothing. |
| `--print` | Prints the SQL instead of running it, for your own migration tool. |

In development your app runs these itself at start-up (with the `pg` adapter), using the same lock. In production it never does: if the tables are behind, start-up stops and prints this command, so put it in your deploy step. Migrations are plain SQL files, numbered (`0001_init.sql`, ...). Each runs in its own transaction and is recorded with a checksum in `kingsauth_migrations`. Two servers starting at once are safe: a database lock lets one migrate at a time. A file edited after it was applied is refused.

## generate

Prints KingsAuth's tables for your schema tool, when you would rather manage migrations yourself.

```sh
npx kingsauth generate --orm prisma --out prisma/kingsauth.prisma
```

| Flag | What it does |
| --- | --- |
| `--orm <name>` | `prisma`, `drizzle`, `typeorm` or `sql` (the default). |
| `--out <file>` | Write to a file instead of printing. |

The output matches the SQL migrations exactly, so `migrate` and your tool agree.

## doctor

Checks the setup.

```sh
npx kingsauth doctor
```

| Check | Passes when |
| --- | --- |
| secret | `KINGSAUTH_SECRET` is set, at least 32 characters, and looks random. |
| database | KingsAuth can connect to `DATABASE_URL`. |
| migrations | Every migration is applied and unedited, and every column KingsAuth needs exists. |
| config | Your auth file loads. |
| trustedOrigins | It is not empty, lists exact origins, includes `baseURL`, and uses `https` outside localhost. |
| client bundles | Neither the secret, the wallet key (`KINGSAUTH_WALLET_KEY`) nor any OAuth client secret appears in your built client files, and no env name meant for the browser (such as `NEXT_PUBLIC_` or `VITE_`) holds one. Client secrets are read from your auth file's `oauthProviders` and from env names containing `CLIENT_SECRET` or `OAUTH_SECRET`. |
| wallets: key | When your auth file sets `wallets`: `walletKey` is written there (from `KINGSAUTH_WALLET_KEY`), at least 32 characters, and not the same as `KINGSAUTH_SECRET`. |
| wallets `<chain>` RPC | `rpcUrl` is set and `https`, the provider answers, and it serves the chain you named (a Base Sepolia address on an Ethereum Sepolia chain fails). A refused key, a rate limit and an unreachable provider each get their own message. |
| wallets `<chain>` bundler | With `account: "safe"`: `bundlerUrl` is set, serves the same chain, and serves EntryPoint v0.7. |
| wallets `<chain>` contracts | With `account: "safe"`: EntryPoint v0.7 is deployed on the chain. |
| wallets `<chain>` paymaster | With a paymaster: it is `https`, `wallets.plan` is `"pro"`, and the provider answers ERC-7677 calls. |
| wallets `<chain>` session keys | With `sessionKeys`: the chain is Ethereum Sepolia, the account is a smart account, and Safe's AllowanceModule is deployed there. |
| kingschat | When your auth file sets `kingschat`: the client ID is set, and the redirect address (`baseURL` plus `/api/auth/callback/kingschat`) is `https` or localhost. |

| Flag | What it does |
| --- | --- |
| `--db-url <url>` | Postgres address. |
| `--config <file>` | Your auth file, when it is not where `init` puts it. |
| `--json` | Machine-readable output: `{ ok, checks: [{ name, status, message, fix }] }`. |
| `--strict` | Treat warnings as failures. |
| `--offline` | Do not call your RPC, bundler or paymaster. Their checks then warn that they were not asked. |

The same checks (except the client bundle scan, which needs your built files) run when your app starts. An error stops start-up with the fix, and a warning prints once. Keep the command for CI. Provider addresses usually hold an API key, so doctor prints only the host (`https://rpc.example/...`), never the full address.

Exits with `1` when a check fails (or warns, with `--strict`), so it fits in CI after your production build.

## secret

```sh
npx kingsauth secret          # prints a new secret
npx kingsauth secret --write  # adds KINGSAUTH_SECRET to .env if it is not set
```

Changing the secret signs everyone out.

## rotate-wallet-key

```sh
npx kingsauth rotate-wallet-key           # reads your auth file
npx kingsauth rotate-wallet-key --json    # {"wallets":2,"sessions":0,"resealed":2,"current":0,"failed":0}
```

Seals your server's piece of every wallet with the current `KINGSAUTH_WALLET_KEY`. Run it after setting the new key in `KINGSAUTH_WALLET_KEY` and the old one in `KINGSAUTH_WALLET_KEY_PREVIOUS`; when it reports no failures, remove `KINGSAUTH_WALLET_KEY_PREVIOUS`. The steps are in [wallets.md](wallets.md#changing-the-wallet-key). Exits 1 when some pieces open with neither key.
