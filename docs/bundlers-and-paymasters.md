# Bundlers and paymasters

A bundler makes smart wallets work. A paymaster pays network fees so your users need no coins. You bring both. KingsAuth talks to any that follow the standard.

```ts
chains: {
  "base-sepolia": {
    rpcUrl: process.env.BASE_SEPOLIA_RPC_URL,
    account: "safe",
    bundlerUrl: process.env.BASE_SEPOLIA_BUNDLER_URL,
  },
},
```

## What you will set up

A smart wallet on a test network, using a bundler on a free plan. Then, if you are on Pro, a paymaster that pays the fee for a send.

## Before you start

- The [wallets quickstart](wallets-quickstart.md) working on one network.
- A bundler that follows the standard for ERC-4337 (the rules for smart wallet operations) and serves EntryPoint v0.7. A provider's page says which.

## Steps

The steps use one provider with a free plan as an example. Pimlico serves a bundler and a paymaster for all five networks that support smart wallets. Its pages change, so follow the names, not the exact clicks. Any other provider works the same way: you need one address per network.

1. Sign up with the provider and open its dashboard.
2. Make an API key. Choose the free plan. Test networks are included.
3. Build the bundler address for your network. For Base Sepolia it has this shape, with your key at the end:

   ```txt
   https://api.pimlico.io/v2/base-sepolia/rpc?apikey=YOUR_KEY
   ```

   The network names in the path are `sepolia`, `base-sepolia`, `arbitrum-sepolia`, `polygon-amoy` and `binance-testnet`. OP Sepolia has no smart wallets here.
4. Set it:

   ```sh
   export BASE_SEPOLIA_BUNDLER_URL='https://api.pimlico.io/v2/base-sepolia/rpc?apikey=YOUR_KEY'
   ```

5. Turn smart wallets on for the chain with `account: "safe"` and `bundlerUrl`, as at the top of this page.
6. Check it:

   ```sh
   npx kingsauth doctor
   ```

   `doctor` asks the bundler which chain it serves and which EntryPoint it supports. A wrong key, a wrong network or an older EntryPoint each get their own message.
7. Create a wallet on that chain. Its address is known at once. Send test coins to it, then send a payment. The first send also sets the smart wallet up on the network.

## Pay fees for users (Pro)

A paymaster that follows the paymaster standard (ERC-7677) can pay fees. With one, a person with no coins can still send.

1. In the same provider's dashboard, turn on sponsorship for the network. On a test network no payment method is needed.
2. Set the paymaster address. Most providers serve it from the same address as the bundler:

   ```sh
   export BASE_SEPOLIA_PAYMASTER_URL="$BASE_SEPOLIA_BUNDLER_URL"
   ```

3. Turn it on in the chain, and set `plan: "pro"` with your `projectKey` and `entitlementUrl` ([Pay network fees](pay-network-fees.md)):

   ```ts
   "base-sepolia": {
     rpcUrl, account: "safe", bundlerUrl,
     paymasterUrl: process.env.BASE_SEPOLIA_PAYMASTER_URL,
   },
   ```

4. Run `npx kingsauth doctor`. It checks that the address uses https, that the plan is Pro, and that the paymaster answers.

## Test it

Create a wallet and do not fund it. Send a payment. It goes through, and the balance does not go down by a fee. If the send is refused with `plan_required`, the project has no current Pro entitlement.

## Behind the scenes

KingsAuth builds the smart wallet operation, the person's device checks it, and the two key parts sign it. The bundler puts it on the network. KingsAuth never holds the bundler's key beyond reading it from your settings, never prints it, and checks that the answer comes from the chain and EntryPoint you expect.

## Next steps

- [Smart wallets](smart-wallets.md)
- [Pay network fees for users](pay-network-fees.md)
- [Wallet troubleshooting](wallet-troubleshooting.md)
