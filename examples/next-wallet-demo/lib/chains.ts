// The six test networks the demo can offer, and where to get free test coins on each.
// A network is offered only when its RPC address is set in the environment.

export interface DemoChain {
  key: string;
  name: string;
  symbol: string;
  explorer: string;
  faucets: { label: string; url: string }[];
}

export const CHAINS: DemoChain[] = [
  { key: "base-sepolia", name: "Base Sepolia", symbol: "ETH", explorer: "https://sepolia.basescan.org", faucets: [{ label: "Base faucets", url: "https://docs.base.org/base-chain/tools/network-faucets" }, { label: "Chainlink faucet", url: "https://faucets.chain.link/base-sepolia" }] },
  { key: "ethereum-sepolia", name: "Ethereum Sepolia", symbol: "ETH", explorer: "https://sepolia.etherscan.io", faucets: [{ label: "Google Cloud faucet", url: "https://cloud.google.com/application/web3/faucet/ethereum/sepolia" }, { label: "Chainlink faucet", url: "https://faucets.chain.link/sepolia" }] },
  { key: "arbitrum-sepolia", name: "Arbitrum Sepolia", symbol: "ETH", explorer: "https://sepolia.arbiscan.io", faucets: [{ label: "Chainlink faucet", url: "https://faucets.chain.link/arbitrum-sepolia" }] },
  { key: "optimism-sepolia", name: "OP Sepolia", symbol: "ETH", explorer: "https://sepolia-optimism.etherscan.io", faucets: [{ label: "Optimism faucet", url: "https://console.optimism.io/faucet" }, { label: "Chainlink faucet", url: "https://faucets.chain.link/optimism-sepolia" }] },
  { key: "polygon-amoy", name: "Polygon Amoy", symbol: "POL", explorer: "https://amoy.polygonscan.com", faucets: [{ label: "Polygon faucet", url: "https://faucet.polygon.technology" }] },
  { key: "bnb-testnet", name: "BNB Chain Testnet", symbol: "tBNB", explorer: "https://testnet.bscscan.com", faucets: [{ label: "BNB Chain faucet", url: "https://www.bnbchain.org/en/testnet-faucet" }] },
];

export const envName = (chain: string, what: "RPC_URL" | "BUNDLER_URL") => `${chain.toUpperCase().replace(/-/g, "_")}_${what}`;

/** The networks that have an RPC address set. */
export function enabledChains(env: Record<string, string | undefined> = process.env) {
  return CHAINS.filter((c) => (env[envName(c.key, "RPC_URL")] ?? "").trim());
}
