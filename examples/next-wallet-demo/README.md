# KingsAuth wallet demo

A small Next.js app that shows wallets end to end on a test network: sign in with an email, pick a network, make a wallet, add free test coins, send some, and get the wallet back on a "new device".

It uses KingsAuth and nothing else for sign-in and for wallets. Everything on test networks is worth nothing. Do not point it at a main network: KingsAuth wallets are not yet audited for real money.

## Run it on your machine

You need Node 22.6 or newer, Go 1.25 or newer (it builds the wallet engine once), and a Postgres database.

```bash
npm install
npm run build -w kingsauth
cp examples/next-wallet-demo/.env.example examples/next-wallet-demo/.env.local
```

Fill in `.env.local`. Every variable below is required, except where it says otherwise:

| Variable | What it is |
| --- | --- |
| `DATABASE_URL` | Any Postgres. For a throwaway one, run `./packages/kingsauth/scripts/test-db.sh`, which prints the address. |
| `KINGSAUTH_SECRET` | A random value of 32 characters or more. |
| `KINGSAUTH_WALLET_KEY` | A different random value of 32 characters or more. It seals the server's piece of every wallet key. |
| `<NETWORK>_RPC_URL` | One for each network you choose, at least one: `ETHEREUM_SEPOLIA`, `BASE_SEPOLIA`, `ARBITRUM_SEPOLIA`, `OPTIMISM_SEPOLIA`, `POLYGON_AMOY` or `BNB_TESTNET`, then `_RPC_URL`. |

In your own app, `npx kingsauth add wallets --chains base-sepolia,polygon-amoy` adds the wallets block to your auth file and prints a new `KINGSAUTH_WALLET_KEY` and the empty RPC lines to put in your environment ([the command line page](../../docs/cli.md#add)); it never writes an env file. The demo has no built-in network addresses: it offers a network in its menu only when you set that network's address, and it refuses to start when an address answers with another network's chain id. An RPC address is the web address of a node on that network. [Wallet networks](../../docs/wallet-networks.md#what-an-rpc-address-is) says what that is and where to get one.

In development the app makes its own tables the first time it starts. `instrumentation.ts` starts KingsAuth when the server starts, so a wrong setting prints `✗ kingsauth can't start`, the reason and the fix as soon as you run `npm run dev`, and `✓ kingsauth ready` when all is well ([Start-up checks](../../docs/start-up-checks.md)).

Then start it:

```bash
npm run dev -w kingsauth-next-wallet-demo
```

Open http://localhost:3300 and follow the page from the top.

To try it with no database, set `KINGSAUTH_DEMO_MEMORY=1`. People then live in memory and vanish when the server restarts. This works only in development, and not on Vercel.

## Deploy on Vercel

Only environment variables are needed.

1. Make a Postgres database (Neon, Supabase and Vercel Postgres all have free plans) and copy its connection string.
2. In Vercel, choose Add New, Project, and import this repository.
3. Set the Root Directory to `examples/next-wallet-demo`. The install and build commands come from `vercel.json`.
4. Add the environment variables below.
5. Deploy. Open the address Vercel gives you.

| Variable | What it is |
|---|---|
| `DATABASE_URL` | The Postgres connection string. Needed at build time too: the build runs `scripts/migrate.mjs`, the deploy step that brings the tables up to date. In production KingsAuth never changes the database by itself, and refuses to start if the tables are behind. |
| `KINGSAUTH_SECRET` | A random value of 32 characters or more. |
| `KINGSAUTH_WALLET_KEY` | A different random value. It seals the server's part of every wallet key. Keep it: without it the wallets cannot be used. |
| `<NETWORK>_RPC_URL` | One for each network you want in the menu, at least one: `ETHEREUM_SEPOLIA`, `BASE_SEPOLIA`, `ARBITRUM_SEPOLIA`, `OPTIMISM_SEPOLIA`, `POLYGON_AMOY`, `BNB_TESTNET`. |
| `<NETWORK>_BUNDLER_URL` | Optional. Turns that network's wallets into smart accounts, with the first send creating the account. Not for OP Sepolia. |
| `KINGSAUTH_URL` | Optional on Vercel: the production address is used. |

Keep the RPC addresses secret: many contain a key.

## Free test coins

The wallet page shows a faucet link for the network you chose. All of them are free. Some ask you to sign in or hold a little coin on the main network to stop abuse.

| Network | Faucets |
|---|---|
| Ethereum Sepolia | [Google Cloud](https://cloud.google.com/application/web3/faucet/ethereum/sepolia), [Chainlink](https://faucets.chain.link/sepolia) |
| Base Sepolia | [Base faucets](https://docs.base.org/base-chain/tools/network-faucets), [Chainlink](https://faucets.chain.link/base-sepolia) |
| Arbitrum Sepolia | [Chainlink](https://faucets.chain.link/arbitrum-sepolia) |
| OP Sepolia | [Optimism](https://console.optimism.io/faucet), [Chainlink](https://faucets.chain.link/optimism-sepolia) |
| Polygon Amoy | [Polygon](https://faucet.polygon.technology) |
| BNB testnet | [BNB Chain](https://www.bnbchain.org/en/testnet-faucet) |

## What the demo shows

1. Sign in: one form. A new email makes an account. The demo sends no email.
2. Pick a network from the menu.
3. Make a wallet. Its key is split in three: one piece stays in this browser, one is on the server, and one goes in a backup file locked with your passphrase.
4. The address, with a copy button, a QR code and a faucet link, then the balance.
5. Send a small amount to any address. The page links to the transaction on the explorer.
6. Pretend this is a new device. The browser's key piece is set aside, and recovery puts the backup file and passphrase to work. The address stays the same.

## Test it

The browser test starts a local Anvil chain posing as Base Sepolia, so it needs [Foundry](https://getfoundry.sh) and Postgres.

```bash
export KINGSAUTH_TEST_DATABASE_URL=$(./packages/kingsauth/scripts/test-db.sh)
npm run build -w kingsauth-next-wallet-demo
npm test -w kingsauth-next-wallet-demo
```

## How it is built

- `lib/auth.ts` starts KingsAuth on first use, so `next build` needs no database.
- `app/api/auth/[...all]/route.ts` hands every request under `/api/auth` to KingsAuth.
- `app/Demo.tsx` is the page. It uses `kingsauth/client`, which runs the device's part of each key in the browser. The file that does it comes from your own server at `/api/auth/wallet.wasm`: there is nothing to copy.
- Styles come only from the design system in `public/ds` (a copy, never edited) plus a few layout rules in `app/globals.css`.
