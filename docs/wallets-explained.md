# Wallets explained

KingsAuth wallets let every user hold digital coins, with no seed phrase to lose (a seed phrase is the 12 or 24 secret words most wallets make people write down). The wallet's key (the secret that proves it is theirs) is split into three parts: one on the user's device, one on your server, one in a backup. Any two can approve a payment, so a lost phone does not lose the wallet and a hacked server cannot move funds alone.

Wallets run on practice networks today, where coins have no real value. Wallets that facilitate Espees transactions use the same design once the Espees network's practice network is available.

## The three parts

| Part | Where it lives |
| --- | --- |
| Device | The person's phone or browser |
| Your server | Your database, scrambled with a private key held only by your server |
| Backup | Locked with the person's passkey, or saved in a file protected by a passphrase |

Sending needs the device and your server. If someone loses their phone, they set up a new one using the backup they saved earlier. The wallet and its address stay the same.

The full key is never put together in one place, not even when a payment is approved.

## What a seed phrase is, and why you do not need one

Most wallets give a person 12 or 24 words to write down. Lose them and the money is gone. Show them to someone and the money is stolen. KingsAuth has no such words. People use their passkey or a backup file instead.

If someone loses both their phone and their backup, the wallet cannot be recovered. Tell your users to keep the backup safe, and see [Recovering a lost device](recover-a-lost-device.md).

## How your developer makes one

Your developer makes a wallet with one call from your screens, and chooses which network it lives on and where the backup is kept. This example keeps the backup locked with the person's passkey.

```ts
const { wallet } = await client.wallet.create({ chain: "base-sepolia", backup: { kind: "prf" } });
```

## Smart wallets

A **smart wallet** is a wallet that follows rules. For example, a church can limit each member's wallet to a small daily amount. It can have spending limits, pay network fees through your app, and let your app send small payments for a person within a limit they approved. See [Smart wallets](smart-wallets.md).

## What KingsAuth does not do

KingsAuth does not hold anyone's funds. It owns no code on the blockchain. The code wallets use was built and checked by other well-known teams.

If a person loses both their phone and their backup, nobody can recover the wallet, not even us. Write a clear policy for lost backups and mistaken payments, and tell your users up front.

## Next steps

- [Give users wallets](wallets.md): set up and use wallets.
- [Recovering a lost device](recover-a-lost-device.md): what happens when a phone is lost.
- [Security model](security-model.md): the full picture.
