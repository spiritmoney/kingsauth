# The kingsauth command

```sh
npx kingsauth <command> [flags]
```

Every question the command asks can also be answered with a flag. With `--yes`, or when input is not a terminal, it never waits for an answer, so people, scripts and AI agents can all run it. The commands are `init`, `add`, `migrate`, `generate`, `doctor`, `secret` and `rotate-wallet-key`.

Exit codes: `0` success, `1` a check or command failed, `2` wrong usage (an unknown flag or value).

## No env files

No command creates, reads or writes `.env` or any other env file, and none edits `.gitignore`. Where a command makes a value for you, it prints the value and you put it where your app keeps its settings. Commands that need a setting, such as `migrate` and `doctor`, read it from the environment of the shell that runs them, or from a flag. To use your `.env` file with them, let Node load it:

```sh
node --env-file=.env node_modules/kingsauth/lib/cli/main.js migrate
```

## init

Adds KingsAuth to the app in the current folder: the auth file, the `/api/auth/*` mount and, for frameworks that load files lazily, the start-up file. It prints what it made, then the values to add to your environment.

```sh
npx kingsauth init --yes
```

```txt
  ✓ Created lib/auth.ts
  ✓ Created app/api/auth/[...all]/route.ts
  ✓ Created instrumentation.ts

  Add to your environment:

  KINGSAUTH_SECRET=<a new random value>
  DATABASE_URL=
```

If your `.env` file is not ignored by git, one more line follows: `! Add .env to .gitignore`. `init` only reports it, and never edits `.gitignore`.

| Flag | What it does |
| --- | --- |
| `--yes`, `-y` | Never ask. Uses the detected framework, installs packages. |
| `--framework <name>` | `next`, `sveltekit`, `nuxt`, `astro`, `hono`, `express`, `node` or `other`. Detected from `package.json` when left out. |
| `--db-url <url>` | Prints `DATABASE_URL` with this value. |
| `--base-url <url>` | Prints `KINGSAUTH_URL` with this value. Your auth file uses `http://localhost:<your framework's port>` when it is not set. |
| `--install`, `--no-install` | Install `kingsauth` and `pg` if they are missing, or not. |
| `--kingschat-client-id <id>` | Turns on KingsChat sign-in: adds a `kingschat` block to the auth file, prints `KINGSCHAT_CLIENT_ID` and the redirect address to register. |
| `--kingschat-api-key <key>` | Prints `KINGSCHAT_API_KEY` (server only). Needs `--kingschat-client-id`. |
| `--wallet-chains <list>` | Also writes the wallets block for the chains you choose, comma separated (for example `base-sepolia,ethereum-sepolia`), the same block [add wallets](#add) writes, and prints `KINGSAUTH_WALLET_KEY` and an empty `<CHAIN>_RPC_URL=` for each. Main network keys and unknown keys are refused. |
| `--cwd <dir>` | Run in another folder. |

`init` invents no RPC address: you paste the one your provider gave you.

What it writes:

| Framework | Auth file | Mount | Start-up file |
| --- | --- | --- | --- |
| Next.js | `lib/auth.js` (or `src/lib/auth.js`) | `app/api/auth/[...all]/route.js` | `instrumentation.js` |
| SvelteKit | `src/lib/server/auth.js` | `src/routes/api/auth/[...all]/+server.js` | `src/hooks.server.js` |
| Nuxt | `server/utils/auth.js` | `server/api/auth/[...all].js` | `server/plugins/kingsauth.js` |
| Astro | `src/lib/auth.js` | `src/pages/api/auth/[...all].js` | `src/middleware.js` |
| Hono | `auth.mjs` | one line after `new Hono()` in your entry file | none |
| Express | `auth.mjs` | one line after `express()` in your entry file, before body parsers | none |
| Node | `auth.mjs` | a new `server` file when the app has none | none |
| other | `auth.mjs` | prints the two lines to add by hand | none |

The start-up file makes your framework load the auth file when the server starts, so the [start-up checks](start-up-checks.md) run when you start the app and not on the first request. Hono, Express, NestJS and plain Node load the auth file when the server starts anyway. If the start-up file already exists, `init` adds one import to it and leaves the rest as it is; when it cannot do that safely, it prints the line to add.

Files use `.ts` when the app uses TypeScript, and `.js` or `.mjs` otherwise. `init` never overwrites a file that exists.

## add

Turns on one more part of KingsAuth in an app that already uses it. There are four: `wallets`, `email`, `passkeys` and `two-step`.

```sh
npx kingsauth add wallets --chains base-sepolia
npx kingsauth add email --provider resend
npx kingsauth add passkeys --domain example.com
npx kingsauth add two-step
```

Each finds your auth file, and edits it with a code parser rather than text search, so your formatting and comments stay. Each shows the lines it will add and asks first. `add wallets`:

```txt
  Changes to lib/auth.ts:

  +    wallets: {
  +      walletKey: process.env.KINGSAUTH_WALLET_KEY,
  +      chains: {
  +        "base-sepolia": { rpcUrl: process.env.BASE_SEPOLIA_RPC_URL },
  +      },
  +    },

  Apply this change? (y/n) y
  ✓ Updated lib/auth.ts

  Add to your environment:

  KINGSAUTH_WALLET_KEY=<a new random value>
  BASE_SEPOLIA_RPC_URL=
```

`add email --provider resend`. A line for each new `import` comes first:

```txt
  Changes to lib/auth.ts:

  +  import { resend } from "kingsauth/plugins";
  +    email: {
  +      provider: resend({ apiKey: process.env.RESEND_API_KEY }),
  +      from: process.env.MAIL_FROM,
  +    },

  Apply this change? (y/n) y
  ✓ Updated lib/auth.ts

  Add to your environment:

  RESEND_API_KEY=
  MAIL_FROM=
```

`add passkeys --domain example.com`, then `add two-step`. Neither prints values to add:

```txt
  Changes to lib/auth.ts:

  +    passkeys: {
  +      domain: "example.com",
  +    },

  Apply this change? (y/n) y
  ✓ Updated lib/auth.ts
```

```txt
  Changes to lib/auth.ts:

  +    twoStep: {},

  Apply this change? (y/n) y
  ✓ Updated lib/auth.ts
```

| Flag | Used with | What it does |
| --- | --- | --- |
| `--chains <list>` | `wallets` | The chains to turn on, comma separated. Required. Main networks are refused: `"base" is a main network. Wallets run on test networks until the audit.` Unknown keys are refused with the list of supported ones. |
| `--provider <name>` | `email` | `resend`, `smtp` or `console`. Required. `resend` prints `RESEND_API_KEY=` and `MAIL_FROM=`. `smtp` prints `SMTP_URL=` and `MAIL_FROM=`. `console` prints emails in your terminal, prints no values, and is for development only: KingsAuth refuses it in production. |
| `--with <list>` | `email` | Also turn on `codes`, `links` and `verify` (confirm addresses on sign-up), comma separated. |
| `--domain <host>` | `passkeys` | Your site's host, such as `example.com`, or `localhost` while you build. No `https://`, no port, no path. Required. |
| `--app-name <name>` | `passkeys` | The name people see in the passkey prompt. |
| `--yes`, `-y` | all | Do not ask. The answer line still prints, as `y`. |
| `--dry-run` | all | Print the lines it would add and stop. Nothing is written. |
| `--json` | all | One JSON object for scripts and agents, with the new values included (`env`), the added lines (`diff`) and whether it applied. Does not ask. |
| `--config <file>` | all | Your auth file, when it is not where `init` puts it. |

What they do and do not do:

- Running a command again adds only what is missing, and says `Nothing to change in lib/auth.ts.` when there is nothing. It never changes or duplicates an entry you wrote.
- If your auth file already has `wallets`, `add wallets` adds only the chains that are missing, and the `walletKey` line when it is absent. If `KINGSAUTH_WALLET_KEY` is already in the file, it prints no new key, only the new `<CHAIN>_RPC_URL=` lines.
- `add email` on a file that already has an `email` block adds only the parts that are missing, and prints only the values the file does not already name.
- `add wallets` also makes sure the start-up file exists (the table under [init](#init)), and prints `✓ Created instrumentation.ts` or `✓ Updated instrumentation.ts` when it had to.
- When the file cannot be read as code, the settings are not an object written in place (for example `kingsAuth(config)`, or all on one line), or the older `email.mailer`, `passkey` or `twoFactor` keys are already there, it changes nothing, says why in one line, prints the exact block to paste (imports first), and exits with `1`.
- It never touches an env file. The key it prints is made with a secure random source and goes to your terminal only: not to a file and not to a log.
- With no auth file it says to run `init` first.

What an RPC address is, where to get one, and why the wallet key must be kept safe are explained in the [wallets quickstart](wallets-quickstart.md#already-using-kingsauth-add-wallets). The settings the email, passkey and two-step commands write are described in [config](config.md#email).

## migrate

Creates or updates KingsAuth's tables.

```sh
npx kingsauth migrate
```

| Flag | What it does |
| --- | --- |
| `--db-url <url>` | Postgres address. Defaults to `DATABASE_URL` in the environment of the command. |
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

The settings come from the environment of the command, like every command ([No env files](#no-env-files)). The same checks (except the client bundle scan, which needs your built files) run when your app starts: see [Start-up checks](start-up-checks.md). Keep the command for CI. Provider addresses usually hold an API key, so doctor prints only the host (`https://rpc.example/...`), never the full address.

Exits with `1` when a check fails (or warns, with `--strict`), so it fits in CI after your production build.

## secret

```sh
npx kingsauth secret   # prints a new random value
```

It prints the value and writes nothing. Use it for `KINGSAUTH_SECRET`, or for a new `KINGSAUTH_WALLET_KEY`. Changing the secret signs everyone out.

## rotate-wallet-key

```sh
npx kingsauth rotate-wallet-key           # reads your auth file
npx kingsauth rotate-wallet-key --json    # {"wallets":2,"sessions":0,"resealed":2,"current":0,"failed":0}
```

Seals your server's piece of every wallet with the current `KINGSAUTH_WALLET_KEY`. Run it after setting the new key in `KINGSAUTH_WALLET_KEY` and the old one in `KINGSAUTH_WALLET_KEY_PREVIOUS`; when it reports no failures, remove `KINGSAUTH_WALLET_KEY_PREVIOUS`. The steps are in [wallets.md](wallets.md#changing-the-wallet-key). Exits 1 when some pieces open with neither key.
