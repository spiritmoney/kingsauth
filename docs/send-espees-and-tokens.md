# Send Espees and tokens

A wallet can send the network's own coin, tokens you list, and calls to contracts you allow. Anything you do not list is refused.

```js
await client.wallet.sendToken({ chain: "base-sepolia", token: "USDC", to: "0x...", amount: "12.5" });
```

Wallets that facilitate Espees transactions use these same calls once the Espees network's practice network is available. Today, wallets run on practice networks, where coins have no real value.

## What you'll build

A screen that sends a token to an address, with a confirm step that shows the most the fee can be.

## Before you start

A wallet that works ([Give users wallets](wallets.md)).

## Steps

1. List the token on the chain, with limits.

   ```js
   chains: {
     "base-sepolia": {
       rpcUrl: process.env.BASE_SEPOLIA_RPC_URL,
       tokens: {
         USDC: { address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", decimals: 6, dailyLimit: "100", perTransactionLimit: "20" },
       },
     },
   },
   ```

2. Send it. `confirm` shows the person what will happen before anything is signed.

   ```js
   await client.wallet.sendToken({
     chain: "base-sepolia", token: "USDC", to: "0x...", amount: "12.5",
     confirm: async ({ amount, maxFee }) => window.confirm(`Send ${amount}? Fee at most ${maxFee}.`),
   });
   ```

3. To call a contract, list it by name with the exact functions allowed.

   ```js
   contracts: { badges: { address: "0x...", functions: ["mint(address,uint256)"], confirm: true } },
   ```

   ```js
   await client.wallet.call({ chain: "base-sepolia", contract: "badges", function: "mint(address,uint256)", args: [address, "1"] });
   ```

## Test it

Send a small amount to a second address you control. Then try a token you did not list. You get `token_not_allowed`.

## Behind the scenes

The person's device builds the call again from what they asked for. If the transaction your server made differs, it signs nothing and answers `transaction_mismatch`. Amounts are always text, such as `"12.5"`, never numbers with decimals, so rounding can never change them.

## Next steps

- [Spending limits and session keys](spending-limits-and-session-keys.md): cap what can be sent.
- [Smart wallets](smart-wallets.md): wallets that follow rules.
- [Wallet reference](wallets.md#tokens-and-contracts): every token and contract option.
