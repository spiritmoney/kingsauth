# Wallets quickstart: your first test network send

Go from nothing to a payment sent from a KingsAuth wallet on a test network, in about fifteen minutes. A test network is a practice copy of a blockchain. Its coins are free and worth nothing.

```sh
npx kingsauth init --wallet-chains base-sepolia
```

You choose the network and bring its RPC address. KingsAuth has no default network and no built-in address. If you would rather see it working first, the [wallet demo app](#try-the-demo-app) does every step below on one screen.

## What you will build

A server that gives each signed-in person a wallet on a test network, and a page that creates the wallet, shows its balance and sends a small payment. Then you will get the wallet back on a "new device".

## Before you start

- A working sign-in. If you have none, `npx kingsauth init` in your app's folder sets it up ([Quickstart](setup.md), about five minutes).
- A Postgres database ([Postgres](postgres.md)).
- Node 22.6 or newer.
- An RPC address for the network you choose. An RPC address is the web address of a node, a computer on the blockchain that your server asks for balances and sends payments through. Each network needs its own. [Wallet networks](wallet-networks.md#what-an-rpc-address-is) explains it and says where to get one. Many providers give free test network addresses.

## Steps

1. **Run init for your chain.** It writes `KINGSAUTH_WALLET_KEY` into your env file (a random value, kept apart from `KINGSAUTH_SECRET`, never written over), adds `.env` to `.gitignore`, adds an empty `BASE_SEPOLIA_RPC_URL` line, and puts a commented wallets block in your auth file. The supported chain keys are listed in [Wallet networks](wallet-networks.md#the-six-networks).

   ```sh
   npx kingsauth init --wallet-chains base-sepolia
   ```

2. **Paste your RPC address.** In your env file:

   ```txt
   BASE_SEPOLIA_RPC_URL=<the address from your provider>
   ```

3. **Turn the block on.** In your auth file, remove the comment marks from the wallets block. It should read:

   ```ts
   wallets: {
     walletKey: process.env.KINGSAUTH_WALLET_KEY,
     chains: {
       "base-sepolia": { rpcUrl: process.env.BASE_SEPOLIA_RPC_URL },
     },
   },
   ```

4. **Start your app.** In development KingsAuth creates its own tables, and checks your wallet settings before it answers anything: the key is set and differs from the secret, each chain is one it supports, and each RPC address answers with the right network's chain id. If something is wrong, start-up stops and names the setting.

   ```sh
   npm run dev
   ```

   Run `npx kingsauth doctor` any time, for example in CI. It makes the same checks.

5. **Create the wallet from your screen.** There is no file to copy: your handler serves `wallet.wasm`, which runs the device's part of the key, at `/api/auth/wallet.wasm`.

   ```ts
   import { createClient } from "kingsauth/client";

   const client = createClient({
     backup: {
       passphrase: () => window.prompt("Choose a backup passphrase (12 characters or more)") ?? "",
       saveFile: (file) => saveAsDownload("wallet-backup.json", JSON.stringify(file)),
     },
   });
   const wallet = await client.wallet.ensure("base-sepolia");
   console.log(wallet.address);
   ```

   `ensure` returns the person's wallet on that chain and makes it the first time. The key is made in three pieces: one stays on the device, one on your server, and one is the backup. The backup goes in a passkey when the device has one that supports it, and otherwise in a file sealed with the passphrase, handed to `saveFile`. A wallet is never made without a backup.

6. **Add free test coins.** Send some to `wallet.address` from a faucet, a site that gives out test coins ([Wallet networks](wallet-networks.md#free-test-coins) lists some for each network). They arrive in about a minute.

7. **Read the balance and send.**

   ```ts
   await wallet.balance();
   const sent = await wallet.send({ to: "0x...", value: "0.001" });
   console.log(sent.explorerUrl);
   ```

8. **Recover on a new device.** Open the page in another browser and sign in. `ensure` returns the same wallet, but this device does not hold its piece:

   ```ts
   const same = await client.wallet.ensure("base-sepolia");
   if (!(await same.hasDeviceShare())) await same.recover();
   ```

   Recovery asks for the backup through the same settings, and for a fresh confirmation that it is the person: if it answers `step_up_required`, ask for their password and call [`POST /step-up`](routes.md#step-up), then try again.

9. **Before you deploy,** add `npx kingsauth migrate` to your deploy step. In production KingsAuth never changes the database by itself. If the tables are behind, it refuses to start and prints that command.

## Test it

- `wallet.address` is a normal address, and the network's explorer shows your payment.
- After recovery, the address is the same, and a new send works.
- The old backup no longer works.
- Break a setting on purpose: put the address of a different network in `BASE_SEPOLIA_RPC_URL`. The app refuses to start and says the address serves another network.

## Behind the scenes

Your server builds each transaction. The person's device checks it before it signs. The two parts sign together, and the whole key never exists in one place. See [Wallets explained](wallets-explained.md).

## Try the demo app

The repository has a small Next.js app that does all of this: `examples/next-wallet-demo`. Its README lists every environment variable, including one RPC address for each network you choose, and the exact steps to run it on your machine and on Vercel.

## Next steps

- [Wallet networks](wallet-networks.md): all six test networks, RPC addresses and faucets.
- [Bundlers and paymasters](bundlers-and-paymasters.md): smart wallets and fees paid for your users (optional).
- [Wallet troubleshooting](wallet-troubleshooting.md): what each error means.
- [Give users wallets](wallets.md): the full reference, with the options.
