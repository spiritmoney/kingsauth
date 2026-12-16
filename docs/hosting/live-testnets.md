# Run the live test network suite

A GitHub workflow that proves wallets on the real test networks, every night and on request. It needs a few secrets from you and one switch for the nightly run. A run that tested nothing fails, so a green tick always means something was tested.

```sh
gh workflow run live-testnets.yml -f chains=base-sepolia
```

## What you will set up

Secrets in your repository, one funded test key, the switch for the nightly run, and a first run. The workflow is `.github/workflows/live-testnets.yml`.

## Before you start

- A GitHub repository with Actions turned on.
- A new key made only for tests. Make it with `cast wallet new` or any wallet tool. It must never hold real money, and you never paste it anywhere but the secret.

## Steps

1. In the repository, open Settings, Secrets and variables, Actions. Add:

   | Secret | What it is | Needed |
   | --- | --- | --- |
   | `TESTNET_FUNDER_KEY` | The private key of the test-only account that pays for the runs. | Yes |
   | `ETHEREUM_SEPOLIA_RPC_URL` | RPC address for Ethereum Sepolia. | For that network |
   | `BASE_SEPOLIA_RPC_URL` | RPC address for Base Sepolia. | For that network |
   | `ARBITRUM_SEPOLIA_RPC_URL` | RPC address for Arbitrum Sepolia. | For that network |
   | `OPTIMISM_SEPOLIA_RPC_URL` | RPC address for OP Sepolia. | For that network |
   | `POLYGON_AMOY_RPC_URL` | RPC address for Polygon Amoy. | For that network |
   | `BNB_TESTNET_RPC_URL` | RPC address for BNB Chain Testnet. | For that network |
   | `<NETWORK>_BUNDLER_URL` | A bundler for that network. Turns on the smart wallet part of the run. | No |
   | `<NETWORK>_PAYMASTER_URL`, or `PAYMASTER_URL` | A paymaster. Turns on the sponsored send. | No |
   | `PAYMASTER_CONTEXT` | A JSON object some paymasters need, such as a sponsorship policy. | No |
   | `<NETWORK>_TEST_TOKEN` | An existing test token address. If missing, the run deploys a tiny one. | No |

   Free RPC and bundler setups are in [Wallet networks](../wallet-networks.md) and [Bundlers and paymasters](../bundlers-and-paymasters.md).

2. Fund the test key's address on every network you turned on. The run tells you the amount it needs, and skips with the faucet link if the key holds too little. Roughly:

   | Network | Keep at least | Faucet |
   | --- | --- | --- |
   | Ethereum Sepolia | 0.03 ETH | [Google Cloud](https://cloud.google.com/application/web3/faucet/ethereum/sepolia) |
   | Base Sepolia | 0.01 ETH | [Base faucets](https://docs.base.org/base-chain/tools/network-faucets) |
   | Arbitrum Sepolia | 0.01 ETH | [Chainlink](https://faucets.chain.link/arbitrum-sepolia) |
   | OP Sepolia | 0.008 ETH | [Optimism](https://console.optimism.io/faucet) |
   | Polygon Amoy | 0.5 POL | [Polygon](https://faucet.polygon.technology) |
   | BNB Chain Testnet | 0.03 tBNB | [BNB Chain](https://www.bnbchain.org/en/testnet-faucet) |

3. Turn on the nightly run. Open Settings, Secrets and variables, Actions, then the Variables tab, and add a repository variable named `LIVE_TESTNETS_ENABLED` with the value `true`. Without it, the nightly job does not run at all.

4. Start a first run by hand: open Actions, choose Live test networks, Run workflow, and name the networks (or leave it empty for all that have secrets).

## What a run reports

- **Some networks have secrets and some do not.** The run passes. The summary lists the skipped networks at the top, with the reason for each.
- **No network has its secrets.** The run fails with: `Nothing was tested: add TESTNET_FUNDER_KEY and at least one <CHAIN>_RPC_URL secret.` This applies to nightly and manual runs alike.
- **The history.** The `testnet-runs` branch records only runs that tested at least one network.

## What each run does

For each network, the run:

1. Checks the network answers with the expected chain id. Main networks are refused by name and by chain id.
2. Creates a split-key wallet, and funds it from the test key.
3. Sends the native coin, then a test token (it deploys a tiny one if none is set).
4. With a bundler: creates a smart wallet, deploys it on the first send, and sends again.
5. Recovers the wallet with the app piece and the backup, and sends again from the same address. The old device is refused.
6. With a paymaster: makes a sponsored send, and checks that the wallet paid no fee.
7. On Ethereum Sepolia: creates a session key, sends within its limit, is refused over it, and ends it.
8. Sends what is left back to the test key.
9. Runs the Go smart account tests against that network's RPC (`engine/wallet/scripts/fork-test.sh`).

Spends are tiny. Nothing is printed that could be a secret: keys and the paths of provider addresses are replaced in every line.

## Test it

Open the finished run. Its summary lists each step with a pass, fail or skip, the explorer link of every transaction and the gas it used. The workflow also keeps the history in `docs/release/testnet-runs.md` on the `testnet-runs` branch.

## Behind the scenes

The runner is `scripts/live-testnets`. Each network first decides whether it has what it needs (`gate.sh`); a final summary step counts the networks that ran (`summary.sh`) and fails when the count is zero. CI tests both with `scripts/live-testnets/test/decisions.sh`, so the rules cannot drift. On every change, CI rehearses the whole suite on a local chain, so the runner itself stays tested between live runs.

## Next steps

- [Wallets quickstart](../wallets-quickstart.md)
- [Wallet troubleshooting](../wallet-troubleshooting.md)
