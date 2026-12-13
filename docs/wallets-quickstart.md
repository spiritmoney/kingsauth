# Wallets quickstart: your first test network send

Go from nothing to a payment sent from a KingsAuth wallet on a test network, in about fifteen minutes. A test network is a practice copy of a blockchain. Its coins are free and worth nothing.

```sh
npm install kingsauth
npx kingsauth secret   # run twice: one value for KINGSAUTH_SECRET, one for KINGSAUTH_WALLET_KEY
```

If you would rather see it working first, the [wallet demo app](#try-the-demo-app) does every step below on one screen.

## What you will build

A server that gives each signed-in person a wallet on Base Sepolia, and a page that creates the wallet, shows its balance and sends a small payment. Then you will get the wallet back on a "new device".

## Before you start

- A working sign-in. If you have none, follow the [Quickstart](setup.md) first. It takes about five minutes.
- A Postgres database ([Postgres](postgres.md)).
- Go is not needed. Node 22.6 or newer is.

## Steps

1. **Get an RPC address.** An RPC address is the address of a node your server uses to read and send on a network. A free public one is enough to try:

   ```sh
   export BASE_SEPOLIA_RPC_URL=https://base-sepolia-rpc.publicnode.com
   ```

   Public addresses are shared and may slow down when busy. For anything you keep, take a free plan from a node provider ([Networks](wallet-networks.md#rpc-addresses)).

2. **Make a wallet key.** It seals your server's part of every wallet key. Keep it apart from `KINGSAUTH_SECRET`, and keep it safe: without it the wallets cannot be used.

   ```sh
   npx kingsauth secret   # put the value in KINGSAUTH_WALLET_KEY
   ```

3. **Turn wallets on.**

   ```ts
   import { kingsAuth } from "kingsauth";

   export const auth = kingsAuth({
     baseURL: process.env.KINGSAUTH_URL,
     secret: process.env.KINGSAUTH_SECRET,
     database,
     emailAndPassword: { enabled: true },
     wallets: {
       walletKey: process.env.KINGSAUTH_WALLET_KEY,
       chains: { "base-sepolia": { rpcUrl: process.env.BASE_SEPOLIA_RPC_URL } },
     },
   });
   ```

4. **Create the tables and check the setup.**

   ```sh
   npx kingsauth migrate
   npx kingsauth doctor
   ```

   `doctor` calls your RPC address and tells you if the key is refused, the address is unreachable, or it serves another network. Each line says what to change.

5. **Serve `wallet.wasm` to the browser.** The browser runs the person's part of the key from this file. It is in the package, in `node_modules/kingsauth/dist/wallet.wasm`. Copy it to your public folder, and pass its address when you make the client.

6. **Create a wallet from your screen.**

   ```ts
   import { createClient } from "kingsauth/client";

   const client = createClient({ walletWasm: "/wallet.wasm" });
   const { wallet, backupFile } = await client.wallet.create({
     chain: "base-sepolia",
     backup: { kind: "file", passphrase },
   });
   ```

   `backupFile` is the person's third key piece, locked with their passphrase. Show it as a download. KingsAuth keeps no copy.

7. **Add free test coins.** Send some to `wallet.address` from a faucet, a site that gives out test coins ([Networks](wallet-networks.md#free-test-coins) lists one for each network). They arrive in about a minute.

8. **Read the balance and send.**

   ```ts
   await client.wallet.balance("base-sepolia");
   const sent = await client.wallet.send({ chain: "base-sepolia", to: "0x...", value: "0.001" });
   console.log(sent.explorerUrl);
   ```

9. **Recover on a new device.** Clear the browser's site data, or open the page on another device, and sign in. The wallet is listed, but the device does not hold its piece. Put the backup file and passphrase to work:

   ```ts
   await client.wallet.recover({
     chain: "base-sepolia",
     backup: { kind: "file", file: backupFileText, passphrase },
     newBackup: { kind: "file", passphrase: newPassphrase },
   });
   ```

   Recovery needs a fresh confirmation that it is the person: if it answers `step_up_required`, ask for their password and call [`POST /step-up`](routes.md#step-up), then try again.

## Test it

- `wallet.address` is a normal address, and the explorer for the network shows your payment.
- After recovery, the address is the same, and a new send works.
- The old backup file no longer works.

## Behind the scenes

Your server builds each transaction. The person's device checks it before it signs. The two parts sign together, and the whole key never exists in one place. See [Wallets explained](wallets-explained.md).

## Try the demo app

The repository has a small Next.js app that does all of this: `examples/next-wallet-demo`. Its README lists the exact steps to run it on your machine and to put it on Vercel with environment variables only.

## Next steps

- [Networks](wallet-networks.md): all six test networks, with faucets and what each supports.
- [Bundlers and paymasters](bundlers-and-paymasters.md): smart wallets and fees paid for your users.
- [Wallet troubleshooting](wallet-troubleshooting.md): what each error means.
- [Give users wallets](wallets.md): the full reference.
