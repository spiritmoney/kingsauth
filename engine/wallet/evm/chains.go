package evm

// Chain describes an EVM network KingsAuth wallets can use. The developer
// supplies the RPC address for each chain they turn on; KingsAuth ships none.
type Chain struct {
	ID       uint64 `json:"id"`
	Key      string `json:"key"`
	Name     string `json:"name"`
	Symbol   string `json:"symbol"`
	Testnet  bool   `json:"testnet"`
	Explorer string `json:"explorer"`
	// SmartAccounts: Safe publishes the Safe v1.4.1 contracts and the
	// Safe4337Module v0.3.0 at their usual addresses on this chain.
	SmartAccounts bool `json:"smartAccounts"`
}

// Chains lists the EVM networks supported in this release. The Espees
// network joins this list once its testnet is available.
var Chains = []Chain{
	{1, "ethereum", "Ethereum", "ETH", false, "https://etherscan.io", false},
	{42161, "arbitrum", "Arbitrum One", "ETH", false, "https://arbiscan.io", false},
	{56, "bnb", "BNB Chain", "BNB", false, "https://bscscan.com", false},
	{8453, "base", "Base", "ETH", false, "https://basescan.org", false},
	{137, "polygon", "Polygon", "POL", false, "https://polygonscan.com", false},
	{10, "optimism", "OP Mainnet", "ETH", false, "https://optimistic.etherscan.io", false},

	{11155111, "ethereum-sepolia", "Ethereum Sepolia", "ETH", true, "https://sepolia.etherscan.io", true},
	{421614, "arbitrum-sepolia", "Arbitrum Sepolia", "ETH", true, "https://sepolia.arbiscan.io", true},
	{97, "bnb-testnet", "BNB Chain Testnet", "tBNB", true, "https://testnet.bscscan.com", true},
	{84532, "base-sepolia", "Base Sepolia", "ETH", true, "https://sepolia.basescan.org", true},
	{80002, "polygon-amoy", "Polygon Amoy", "POL", true, "https://amoy.polygonscan.com", true},
	{11155420, "optimism-sepolia", "OP Sepolia", "ETH", true, "https://sepolia-optimism.etherscan.io", false},
}

// ChainByKey finds a chain by its short key, such as "base-sepolia".
func ChainByKey(key string) (Chain, bool) {
	for _, c := range Chains {
		if c.Key == key {
			return c, true
		}
	}
	return Chain{}, false
}
