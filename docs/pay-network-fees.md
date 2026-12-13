# Pay network fees for users

Every send on a network costs a small fee. With a paymaster, your app pays it, so people never need extra coins. This is part of the Pro plan.

```js
paymaster: { url: process.env.PAYMASTER_URL, context: { sponsorshipPolicyId: "..." } },
```

## What you'll build

A wallet that sends with no coin for fees, because your app covers them.

## Before you start

- Smart wallets turned on ([Smart wallets](smart-wallets.md)).
- A Pro project key ([Projects and keys](projects-and-keys.md)).
- Your own **paymaster**: a service that pays fees for you. It must follow the ERC-7677 standard. KingsAuth does not run one.

## Steps

1. Ask for Pro in your wallets settings.

   ```js
   wallets: {
     plan: "pro",
     projectKey: process.env.KINGSAUTH_PROJECT_KEY,
     entitlementUrl: process.env.KINGSAUTH_WALLET_SERVICE,
     chains: { "base-sepolia": { rpcUrl, account: "safe", bundlerUrl, paymaster: { url: process.env.PAYMASTER_URL } } },
   },
   ```

2. To let people pay fees in a token instead, add the token and the most a fee may be.

   ```js
   paymaster: { url: process.env.PAYMASTER_URL, feeToken: "USDC", maxFee: "2" },
   ```

## Test it

Send from a wallet that holds no native coin. `confirm` shows `sponsored: true` and a fee of `"0"`.

## Behind the scenes

`plan: "pro"` only says what you want. Pro features work while the wallet service gives your project a current signed statement of its plan. If the service is down, the last statement keeps working for a day. Then Pro features switch off cleanly, and plain sends carry on with ordinary fees.

## Next steps

- [Plans](plans.md): what Pro includes.
- [Usage and plans](usage-and-plans.md): see your use.
- [Wallet reference](wallets.md#pro-features): every Pro option.
