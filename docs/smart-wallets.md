# Smart wallets

A smart wallet is a wallet that is also a small program on the network, so it can follow rules. KingsAuth uses Safe, a well-known, audited smart wallet. KingsAuth owns no contract of its own.

```js
chains: {
  "base-sepolia": { rpcUrl, account: "safe", bundlerUrl: process.env.BASE_SEPOLIA_BUNDLER },
},
```

## What you'll build

Wallets that are smart wallets from the first moment, with an address that is known before anything is on the network.

## Before you start

- A working wallet setup ([Give users wallets](wallets.md)).
- A **bundler**, a service that sends smart wallet operations to the network for you. Any bundler for EntryPoint v0.7 works. [Bundlers and paymasters](bundlers-and-paymasters.md) has a free setup, step by step.

## Steps

1. Add `account: "safe"` and your bundler's address to the chain.
2. Create wallets as before. New wallets are smart wallets. Older ones stay as they were.
3. Fund the wallet's address. The first send also sets the wallet up on the network, so you pay nothing for wallets that never send.

## Test it

Create a wallet and read `wallet.address` straight away. It is the smart wallet's address, known before the first send. Send a payment and check that `GET /wallet/transactions` shows it with a `userOpHash`.

## Behind the scenes

KingsAuth checks that each Safe contract is where Safe publishes it, and that its code is exactly the published code. If not, the send is refused with `account_unavailable`. Calls to the Safe itself are refused, so no app call can change who owns it.

## Next steps

- [Pay network fees for users](pay-network-fees.md): people need no extra coins.
- [Spending limits and session keys](spending-limits-and-session-keys.md): rules on what can be sent.
- [Wallet reference](wallets.md#smart-accounts): every smart wallet detail.
