# Wallets explained

Give every user a wallet for Espees and other tokens, with no seed phrase to lose. The wallet's key is split into three parts: one on the user's device, one on your server, one in a backup. Any two can approve a payment, so a lost phone doesn't lose the wallet and a hacked server can't move funds alone.

```ts
const { wallet } = await client.wallet.create({ chain: "base-sepolia", backup: { kind: "prf" } });
```

Wallets run on test networks today. Wallets that facilitate Espees transactions use the same design once the Espees network's test network is available.

## The three parts

| Part | Where it lives |
| --- | --- |
| Device | The person's phone or browser |
| Your server | Your database, sealed with a key only your server knows |
| Backup | Sealed by the person's passkey, or saved in a file with a passphrase |

Sending needs the device and your server. A lost phone is replaced using your server and the backup. The wallet keeps its address.

The whole key never exists in one place. Not even while signing.

## What a seed phrase is, and why you do not need one

Most wallets give a person 12 or 24 words to write down. Lose them and the money is gone. Show them to someone and the money is stolen. KingsAuth has no such words. People use their passkey or a backup file instead.

## Smart wallets

A **smart wallet** is a wallet that follows rules. It can have spending limits, pay network fees through your app, and let your app act within limits the person approves. See [Smart wallets](smart-wallets.md).

## What KingsAuth does not do

KingsAuth does not hold anyone's funds. It does not own any contract on the blockchain. Every contract a wallet uses was written, audited and deployed by others.

## Next steps

- [Give users wallets](wallets.md): set up and use wallets.
- [Recovering a lost device](recover-a-lost-device.md): what happens when a phone is lost.
- [Security model](security-model.md): the full picture.
