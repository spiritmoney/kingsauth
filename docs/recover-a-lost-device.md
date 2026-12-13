# Recovering a lost device

If a phone is lost, the wallet is not. The server's part and the backup together make a fresh set of three parts. The wallet keeps its address, and the old device and old backup stop working.

```js
await client.wallet.recover({ chain: "base-sepolia", backup: { kind: "prf" }, newBackup: { kind: "prf" } });
```

## What you'll build

A "Recover my wallet" screen for a new device.

## Before you start

- A wallet that was made with a backup ([Give users wallets](wallets.md)).
- The person can sign in on the new device and pass a fresh check (step-up).

## Steps

1. The person signs in on the new device.
2. They open your recovery screen. With a passkey backup, the passkey is asked first.
3. Call `recover` with the backup and a new one.

   ```js
   await client.wallet.recover({
     chain: "base-sepolia",
     backup: { kind: "file", file: backupFile, passphrase },
     newBackup: { kind: "prf" },
   });
   ```

## Test it

Create a wallet, clear the browser's site data, then recover. Check that the address is the same.

## Behind the scenes

Recovery makes new parts with the same key, so no funds move. Both the old device part and the old backup stop working at that moment. For a few seconds the device holds its own part and the backup part together. Both belong to the person, and neither reaches your server unsealed.

## Next steps

- [Wallets explained](wallets-explained.md): the three parts in plain words.
- [Wallet reference](wallets.md#backups): how backups work.
- [Security model](security-model.md): the full picture.
