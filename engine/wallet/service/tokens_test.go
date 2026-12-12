package service

import (
	"encoding/hex"
	"encoding/json"
	"math/big"
	"strings"
	"testing"

	"github.com/kingsauth/kingsauth/engine/wallet/evm"
)

const usdc = "0x036CbD53842c5426634e7929541eC2318f3dCF7e"
const nft = "0x1111111111111111111111111111111111111111"

func tokenConfig() Config {
	f := false
	return Config{Chains: map[string]ChainConfig{"base-sepolia": {
		RPCURL: "https://rpc.example.com",
		Tokens: map[string]TokenConfig{"USDC": {Address: usdc, Decimals: 6, DailyLimit: "100", PerTransactionLimit: "20"}},
		Contracts: map[string]ContractConfig{
			"badges": {Address: nft, Functions: []string{"mint(address,uint256)", "setName(string)"}},
			"quiet":  {Address: "0x2222222222222222222222222222222222222222", Functions: []string{"ping()"}, Confirm: &f},
		},
	}}}
}

func TestTokensAndCalls(t *testing.T) {
	s, h := newService(t, tokenConfig())
	h.chain.tokens = map[string]*big.Int{strings.ToLower(usdc): big.NewInt(50_000_000)} // 50 USDC
	c := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1", StepUpFresh: true}}
	addr, device, _ := c.createWallet("base-sepolia")

	_, out := c.do("GET", "/wallets", nil)
	chain := out["chains"].([]any)[0].(map[string]any)
	if tok := chain["tokens"].([]any)[0].(map[string]any); tok["symbol"] != "USDC" || tok["decimals"] != float64(6) || tok["dailyLimit"] != "100" {
		t.Fatalf("tokens: %v", chain["tokens"])
	}

	// A token transfer: the call goes to the token, value zero, and its
	// data is transfer(bob, 12.5 USDC).
	status, out := c.sendAny(device, map[string]any{"chain": "base-sepolia", "token": "USDC", "to": bob, "amount": "12.5"})
	if status != 200 {
		t.Fatalf("token send: %d %v", status, out)
	}
	raw, _ := hex.DecodeString(strings.TrimPrefix(h.chain.sent[0], "0x"))
	if !strings.Contains(hex.EncodeToString(raw), "a9059cbb00000000000000000000000000000000000000000000000000000000000000b00000000000000000000000000000000000000000000000000000000000bebc20") {
		t.Fatal("the signed transaction does not carry transfer(bob, 12500000)")
	}
	_, out = c.do("GET", "/wallet/transactions?chain=base-sepolia", nil)
	tx0 := out["transactions"].([]any)[0].(map[string]any)
	if tx0["kind"] != "token" || tx0["token"] != "USDC" || tx0["amount"] != "12.5" || tx0["to"] != strings.ToLower(bob) {
		t.Fatalf("listed: %v", tx0)
	}

	// Limits in token units.
	h.chain.tokens[strings.ToLower(usdc)] = big.NewInt(30_000_000)
	if status, out := c.do("POST", "/wallet/send", map[string]any{"chain": "base-sepolia", "token": "USDC", "to": bob, "amount": "40"}); status != 400 || errCode(out) != "insufficient_funds" {
		t.Fatalf("balance: %d %v", status, out)
	}
	h.chain.tokens[strings.ToLower(usdc)] = big.NewInt(1_000_000_000)
	c.p.StepUpFresh = false
	if status, out := c.do("POST", "/wallet/send", map[string]any{"chain": "base-sepolia", "token": "USDC", "to": bob, "amount": "21"}); status != 403 || errCode(out) != "step_up_required" {
		t.Fatalf("per-transaction: %d %v", status, out)
	}
	c.p.StepUpFresh = true
	for i := 0; i < 4; i++ {
		if status, out := c.sendAny(device, map[string]any{"chain": "base-sepolia", "token": "USDC", "to": bob, "amount": "20"}); status != 200 {
			t.Fatalf("send %d: %v", i, out)
		}
	}
	status, out = c.do("POST", "/wallet/send", map[string]any{"chain": "base-sepolia", "token": "USDC", "to": bob, "amount": "8"})
	if status != 403 || errCode(out) != "daily_limit_reached" || out["remaining"] != "7.5" {
		t.Fatalf("daily: %d %v", status, out)
	}
	// Tokens and the native coin count separately.
	if status, out := c.send(device, bob, "0.01"); status != 200 {
		t.Fatalf("native after tokens: %v", out)
	}

	// Only listed tokens, contracts and functions.
	for _, body := range []map[string]any{
		{"chain": "base-sepolia", "token": "DAI", "to": bob, "amount": "1"},
		{"chain": "base-sepolia", "contract": "router", "function": "swap()"},
		{"chain": "base-sepolia", "contract": "badges", "function": "burn(uint256)", "args": []any{"1"}},
		{"chain": "base-sepolia", "contract": "badges", "function": "mint(address, uint256)", "args": []any{bob, "1"}},
	} {
		status, out := c.do("POST", "/wallet/send", body)
		if status != 403 {
			t.Fatalf("%v: %d %v", body, status, out)
		}
	}
	if status, out := c.do("POST", "/wallet/send", map[string]any{"chain": "base-sepolia", "contract": "badges", "function": "mint(address,uint256)", "args": []any{bob}}); status != 400 || errCode(out) != "invalid_arguments" {
		t.Fatalf("arguments: %d %v", status, out)
	}

	// A call, with a fresh step-up because contract calls ask for one.
	c.p.StepUpFresh = false
	if status, out := c.do("POST", "/wallet/send", map[string]any{"chain": "base-sepolia", "contract": "badges", "function": "mint(address,uint256)", "args": []any{addr, "7"}}); status != 403 || errCode(out) != "step_up_required" {
		t.Fatalf("call without step-up: %d %v", status, out)
	}
	if status, out := c.sendAny(device, map[string]any{"chain": "base-sepolia", "contract": "quiet", "function": "ping()"}); status != 200 {
		t.Fatalf("a call that asks for no step-up: %d %v", status, out)
	}
	c.p.StepUpFresh = true
	status, out = c.sendAny(device, map[string]any{"chain": "base-sepolia", "contract": "badges", "function": "setName(string)", "args": []any{"Choir"}})
	if status != 200 {
		t.Fatalf("call: %d %v", status, out)
	}

	// The client's check refuses a transaction that does anything else.
	f := evm.MustFunction("transfer(address,uint256)")
	data, _ := evm.EncodeCall(f, []json.RawMessage{addrWord(nft), evm.UintWord(big.NewInt(1))})
	in := Intent{Kind: "token", To: bob, Amount: "1", Token: &TokenRef{Symbol: "USDC", Address: usdc, Decimals: 6}}
	bad := TxJSON{ChainID: "84532", MaxPriorityFeePerGas: "1", MaxFeePerGas: "2", Gas: 50000, To: usdc, Value: "0", Data: hex.EncodeToString(data)}
	if _, err := CheckTx(in, 84532, bad); err == nil {
		t.Fatal("a transfer to someone else passed the check")
	}
	bad.Data = ""
	if _, err := CheckTx(Intent{Kind: "native", To: bob, Value: "1"}, 84532, bad); err == nil {
		t.Fatal("a send to the token address passed the check")
	}
	h.chain.down = true
	if status, _ := c.do("GET", "/wallet/balance?chain=base-sepolia", nil); status != 502 {
		t.Fatal("balance with the RPC down")
	}
	h.chain.down = false
	_, out = c.do("GET", "/wallet/balance?chain=base-sepolia", nil)
	if out["tokens"].(map[string]any)["USDC"] != "1000" || out["native"] != "10" {
		t.Fatalf("balance: %v", out)
	}
}

func TestAssetConfig(t *testing.T) {
	bad := []ChainConfig{
		{Tokens: map[string]TokenConfig{"USDC": {Address: usdc, Decimals: 6}}},
		{Tokens: map[string]TokenConfig{"USDC": {Address: "0x12", Decimals: 6, DailyLimit: "1"}}},
		{Tokens: map[string]TokenConfig{"USDC": {Address: usdc, Decimals: 6, DailyLimit: "1", PerTransactionLimit: "2"}}},
		{Tokens: map[string]TokenConfig{"US DC": {Address: usdc, Decimals: 6, DailyLimit: "1"}}},
		{Contracts: map[string]ContractConfig{"x": {Address: nft}}},
		{Contracts: map[string]ContractConfig{"x": {Address: nft, Functions: []string{"mint(address to)"}}}},
		{Tokens: map[string]TokenConfig{"USDC": {Address: usdc, Decimals: 6, DailyLimit: "1"}}, Contracts: map[string]ContractConfig{"x": {Address: usdc, Functions: []string{"approve(address,uint256)"}}}},
	}
	for i, cc := range bad {
		cc.RPCURL = "https://rpc.example.com"
		h := &testHost{data: nil}
		if _, err := New(Config{WalletKey: walletKey, Chains: map[string]ChainConfig{"base-sepolia": cc}}, h); err == nil {
			t.Errorf("case %d: want a config error", i)
		}
	}
}

func addrWord(s string) json.RawMessage {
	a, _ := evm.ParseAddress(s)
	return evm.AddressWord(a)
}
