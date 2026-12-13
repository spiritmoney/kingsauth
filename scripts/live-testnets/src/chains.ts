// The six test networks, and what the runner needs to know about each.
// Only these may run. Main networks are refused by name and by chain id.

export interface LiveChain {
  key: string;
  id: number;
  name: string;
  symbol: string;
  explorer: string;
  smartAccounts: boolean;
  /** Where to get free test coins. */
  faucet: string;
  /** What the funder sends to the new wallet, in native units. */
  fund: string;
  /** What a run needs the funder to hold in all (fund, the token deploy and fees). */
  funderNeeds: string;
}

export const LIVE_CHAINS: LiveChain[] = [
  { key: "ethereum-sepolia", id: 11155111, name: "Ethereum Sepolia", symbol: "ETH", explorer: "https://sepolia.etherscan.io", smartAccounts: true, faucet: "https://cloud.google.com/application/web3/faucet/ethereum/sepolia", fund: "0.01", funderNeeds: "0.03" },
  { key: "base-sepolia", id: 84532, name: "Base Sepolia", symbol: "ETH", explorer: "https://sepolia.basescan.org", smartAccounts: true, faucet: "https://docs.base.org/base-chain/tools/network-faucets", fund: "0.004", funderNeeds: "0.01" },
  { key: "arbitrum-sepolia", id: 421614, name: "Arbitrum Sepolia", symbol: "ETH", explorer: "https://sepolia.arbiscan.io", smartAccounts: true, faucet: "https://faucets.chain.link/arbitrum-sepolia", fund: "0.004", funderNeeds: "0.01" },
  { key: "optimism-sepolia", id: 11155420, name: "OP Sepolia", symbol: "ETH", explorer: "https://sepolia-optimism.etherscan.io", smartAccounts: false, faucet: "https://faucets.chain.link/optimism-sepolia", fund: "0.003", funderNeeds: "0.008" },
  { key: "polygon-amoy", id: 80002, name: "Polygon Amoy", symbol: "POL", explorer: "https://amoy.polygonscan.com", smartAccounts: true, faucet: "https://faucet.polygon.technology", fund: "0.2", funderNeeds: "0.5" },
  { key: "bnb-testnet", id: 97, name: "BNB Chain Testnet", symbol: "tBNB", explorer: "https://testnet.bscscan.com", smartAccounts: true, faucet: "https://www.bnbchain.org/en/testnet-faucet", fund: "0.01", funderNeeds: "0.03" },
];

/** Chain ids of main networks. A run stops if an RPC answers with one of these. */
export const MAINNET_IDS = new Set([1, 10, 56, 137, 250, 324, 8453, 42161, 42170, 43114, 59144, 534352, 7777777, 81457]);

export const envKey = (chain: string) => chain.toUpperCase().replace(/-/g, "_");

export function findChain(key: string): LiveChain {
  const c = LIVE_CHAINS.find((x) => x.key === key);
  if (!c) throw new Error(`"${key}" is not one of the test networks this runner may use (${LIVE_CHAINS.map((x) => x.key).join(", ")}).`);
  return c;
}
