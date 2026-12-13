# Wallet troubleshooting

Find the message you see, and what to change.

```sh
npx kingsauth doctor
```

Run `doctor` first. It checks your wallet settings for each network and prints one line for each thing that is wrong.

## Common problems

| What you see | What it means | What to do |
| --- | --- | --- |
| `rpc_failed`: "could not be reached" | The RPC address does not answer. | Check the address for typing mistakes, and that your server can reach the internet. |
| `rpc_failed`: "refused" (401 or 403) | The provider did not accept your key. | Copy the address again from the provider. Check it belongs to the right network and is not paused. |
| `rpc_failed`: "limiting" (429) | You went over the provider's free rate. | Wait a minute, or take a bigger plan. Public addresses limit hard. |
| `rpc_failed`: "serves chain 0x1, not 84532" | The address is for another network. | Use the address of the network named in the setting. Test networks only. |
| `bundler_failed` | The bundler is unreachable, serves another chain, does not support EntryPoint v0.7, or could not estimate. | Run `doctor`. The message names which. Use a bundler address for this chain. |
| `account_unavailable` | The Safe contracts are not on this network at their published addresses. | Check `rpcUrl` points at the network you meant. |
| `insufficient_funds` | The balance does not cover the amount and the fee. | Add test coins from a [faucet](wallet-networks.md#free-test-coins). |
| `step_up_required` | The action needs a fresh confirmation. | Ask for a password with [`POST /step-up`](routes.md#step-up), then try again. |
| `plan_required` | A Pro feature was used without a current Pro entitlement. | Check the plan, `projectKey` and `entitlementUrl`. |
| `device_share_missing` (in the browser) | This device does not hold the wallet's key piece. | Recover the wallet on this device with the backup file. |
| `wallet_wasm_missing` | The browser could not load `wallet.wasm`. | Your handler serves it at `/api/auth/wallet.wasm`. Check wallets are on in auth.ts, and that your route passes `GET` requests to the handler. |
| `backup_unavailable` | The device has no passkey that can hold a backup, and no passphrase file is set up. | Give `createClient({ backup: { passphrase, saveFile } })`. A wallet is never made without a backup. |
| `chain_required` | You named no chain, and your app has more than one turned on. | Pass `chain`. |
| "cannot start" with "schema is behind" | Production never changes the database by itself. | Run `npx kingsauth migrate` in your deploy step. |
| KingsAuth will not start | A wallet setting is missing or wrong: the key, no chains, an unknown chain, a missing `rpcUrl`, or an `rpcUrl` for another network. | The message starts with `✗ kingsauth can't start`, then gives a reason and a fix for each problem ([Start-up checks](start-up-checks.md)). `walletKey: process.env.KINGSAUTH_WALLET_KEY` must be written in the wallets block, and differ from the secret. |
| A send waits | A smart wallet send is waiting for the bundler. | Read `GET /wallet/transactions`. A smart wallet send shows `userOpHash` first and the hash once it is on the network. |

## Network-specific notes

- **OP Sepolia** has plain wallets only. `doctor` reports `account: "safe"` there as a mistake.
- **Session keys** work on Ethereum Sepolia only, because the AllowanceModule is deployed there.
- **Polygon Amoy** fees are paid in POL, and the faucet gives small amounts. Ask once, then wait.
- **BNB Chain Testnet** faucets often need an account on the main network.

## Next steps

- [Errors](errors.md): every error code.
- [Wallet networks](wallet-networks.md)
- [Bundlers and paymasters](bundlers-and-paymasters.md)
