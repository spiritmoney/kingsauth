package service

import (
	"strings"
	"testing"
)

// A mistake in the developer's RPC setting is named in the answer: which
// chain, which setting, and what to check. The RPC address itself, which
// often holds a key, is never in the answer.
func TestRPCMistakesAreNamed(t *testing.T) {
	cases := []struct {
		name  string
		setup func(c *fakeChain)
		want  []string
	}{
		{"wrong chain", func(c *fakeChain) { c.chainID = 1 }, []string{"serves chain 0x1, not 84532", "wallets.chains.base-sepolia.rpcUrl"}},
		{"unreachable", func(c *fakeChain) { c.unreachable = true }, []string{"could not be reached"}},
		{"unavailable", func(c *fakeChain) { c.down = true }, []string{"answered 503"}},
		{"refused key", func(c *fakeChain) { c.status = 401 }, []string{"refused the request (401)", "Check the key inside"}},
		{"rate limit", func(c *fakeChain) { c.status = 429 }, []string{"limiting requests (429)"}},
		{"server error", func(c *fakeChain) { c.status = 500 }, []string{"answered 500"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			s, h := newService(t, Config{Chains: map[string]ChainConfig{"base-sepolia": {RPCURL: "https://rpc.example.com/v2/SECRET-KEY"}}})
			c := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1"}}
			c.createWallet("base-sepolia")
			tc.setup(h.chain)
			status, out := c.do("GET", "/wallet/balance?chain=base-sepolia", nil)
			if status != 502 || errCode(out) != "rpc_failed" {
				t.Fatalf("%d %v", status, out)
			}
			msg := out["error"].(map[string]any)["message"].(string)
			for _, w := range tc.want {
				if !strings.Contains(msg, w) {
					t.Errorf("message %q does not say %q", msg, w)
				}
			}
			if strings.Contains(msg, "SECRET-KEY") {
				t.Errorf("the RPC address leaked: %q", msg)
			}
		})
	}
}

// The chain is checked once: when the RPC is right, later calls do not ask again.
func TestRPCChainIsCheckedOnce(t *testing.T) {
	s, h := newService(t, Config{})
	c := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1"}}
	c.createWallet("base-sepolia")
	c.do("GET", "/wallet/balance?chain=base-sepolia", nil)
	h.chain.chainID = 1 // changed after the check: not asked again in this process
	if status, out := c.do("GET", "/wallet/balance?chain=base-sepolia", nil); status != 200 {
		t.Fatalf("%d %v", status, out)
	}
}
