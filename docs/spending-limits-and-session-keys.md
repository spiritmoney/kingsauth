# Spending limits and session keys

Limits stop a stolen phone or a mistake from costing too much. A session key lets your app send for a person, within a limit they approve once.

```js
wallets: { perTransactionLimit: "0.1", dailyLimit: "1", confirmNewRecipients: true },
```

## What you'll build

A wallet with a daily limit, and a one-hour session key that sends without asking again.

## Before you start

A working wallet ([Give users wallets](wallets.md)). Session keys also need smart wallets and the Pro plan ([Smart wallets](smart-wallets.md)).

## Steps

1. Set limits in your wallets settings. More than `perTransactionLimit`, or a first send to a new address, asks for a fresh check (step-up). More than `dailyLimit` in 24 hours is refused.
2. Turn on session keys for a chain.

   ```js
   sessionKeys: { enabled: true, maxSeconds: 604800, gasFloat: "0.002" },
   ```

3. Create a session. The person approves it once.

   ```js
   const { session } = await client.wallet.session.create({ chain: "ethereum-sepolia", limit: "0.05", seconds: 3600 });
   await client.wallet.session.send({ sessionId: session.id, to: "0x...", value: "0.01" });
   await client.wallet.session.revoke({ sessionId: session.id });
   ```

## Test it

Send more than the daily limit. You get `daily_limit_reached` with how much is left.

## Behind the scenes

The session key's limit is enforced on the network by Safe's own allowance module, so not even your server can send more. The key is sealed on your server and deleted when the session ends. Ending a session also queues the key's removal from the account. The person's next send completes it.

## Next steps

- [Recovering a lost device](recover-a-lost-device.md): what happens when a phone is lost.
- [Error codes](errors.md): every wallet error.
- [Wallet reference](wallets.md#pro-features): every session key detail.
