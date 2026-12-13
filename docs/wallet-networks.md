# Wallet networks

KingsAuth wallets run on six EVM test networks. This page lists what each one needs and what it supports.

```ts
chains: {
  "base-sepolia": { rpcUrl: process.env.BASE_SEPOLIA_RPC_URL },
  "polygon-amoy": { rpcUrl: process.env.POLYGON_AMOY_RPC_URL },
},
```

Main networks are refused. KingsAuth wallets wait for an outside audit before they hold real money.

## What you will set up

One entry per network in `wallets.chains`, each with an RPC address you chose. Add a bundler address to turn on smart wallets.

## The six networks

| Key in `chains` | Network | Chain id | Coin | Smart wallets | Session keys |
| --- | --- | --- | --- | --- | --- |
| `ethereum-sepolia` | Ethereum Sepolia | 11155111 | ETH | Yes | Yes |
| `base-sepolia` | Base Sepolia | 84532 | ETH | Yes | No |
| `arbitrum-sepolia` | Arbitrum Sepolia | 421614 | ETH | Yes | No |
| `optimism-sepolia` | OP Sepolia | 11155420 | ETH | No | No |
| `polygon-amoy` | Polygon Amoy | 80002 | POL | Yes | No |
| `bnb-testnet` | BNB Chain Testnet | 97 | tBNB | Yes | No |

A smart wallet needs a bundler, and the Safe contracts at their published addresses on that network. Session keys need the AllowanceModule, which is deployed at its published address on Ethereum Sepolia only. OP Sepolia wallets are plain wallets.

## Names to use

Every network has the same three settings, named from its key in capitals with underscores. `npx kingsauth add wallets` and `init --wallet-chains` print these names, and the start-up messages use them.

| Setting | Name for Base Sepolia | What it does |
| --- | --- | --- |
| RPC address | `BASE_SEPOLIA_RPC_URL` | Reading and sending. Needed. |
| Bundler address | `BASE_SEPOLIA_BUNDLER_URL` | Turns on smart wallets. Optional. |
| Paymaster address | `BASE_SEPOLIA_PAYMASTER_URL` | Pays fees for users (Pro). Optional. |

Your own code decides where these go. In the config they are `rpcUrl`, `bundlerUrl` and `paymasterUrl`.

## What an RPC address is

An RPC address is the web address of a node: a computer that is connected to a blockchain and answers questions about it, such as a balance, and accepts transactions to send. Your server uses it every time it reads a balance or sends a payment.

Each network has its own nodes, so each network you turn on needs its own address. An address for one network does not work for another, and KingsAuth checks this when it starts: the node must answer with the chain id of the network you named, or your app does not start.

KingsAuth ships no addresses and picks no default. You choose the networks, and you choose where the address comes from.

## Where to get one

Several companies run nodes and give out addresses, many with a free plan that covers test networks. Sign up with one, make a project, choose the network, and copy the address it gives you. You can run your own node instead. Use a separate address for each network.

Many addresses contain a secret key. Keep them in environment variables, out of Git and out of logs. KingsAuth never prints them: its messages show the host only.

Pick the provider yourself, and check that it lists the network you want. The page for [bundlers and paymasters](bundlers-and-paymasters.md) shows one free setup, step by step.

## Free test coins

A faucet gives free test coins to an address. Most ask you to sign in, or to hold a small amount on the main network, to stop abuse. If one is empty, try another.

| Network | Faucets |
| --- | --- |
| Ethereum Sepolia | [Google Cloud](https://cloud.google.com/application/web3/faucet/ethereum/sepolia), [Chainlink](https://faucets.chain.link/sepolia) |
| Base Sepolia | [Base faucets](https://docs.base.org/base-chain/tools/network-faucets), [Chainlink](https://faucets.chain.link/base-sepolia) |
| Arbitrum Sepolia | [Chainlink](https://faucets.chain.link/arbitrum-sepolia) |
| OP Sepolia | [Optimism](https://console.optimism.io/faucet), [Chainlink](https://faucets.chain.link/optimism-sepolia) |
| Polygon Amoy | [Polygon](https://faucet.polygon.technology) |
| BNB Chain Testnet | [BNB Chain](https://www.bnbchain.org/en/testnet-faucet) |

Where a faucet gives a small amount, one request is enough to try a wallet: a send of 0.001 costs a fraction of a cent of test coin in fees.

## Check it

```sh
npx kingsauth doctor
```

For every network you turned on, `doctor` checks that the RPC address is set, uses https, answers, is not refused or limited, and serves the right chain. With a bundler it checks the chain and the EntryPoint version. Add `--offline` to skip the calls.

## Next steps

- [Wallets quickstart](wallets-quickstart.md)
- [Bundlers and paymasters](bundlers-and-paymasters.md)
- [Wallet troubleshooting](wallet-troubleshooting.md)
