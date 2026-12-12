package service

import (
	"encoding/hex"
	"math/big"
	"testing"
	"time"

	"github.com/kingsauth/kingsauth/engine/wallet/evm"
	"github.com/kingsauth/kingsauth/engine/wallet/internal/anviltest"
	"github.com/kingsauth/kingsauth/engine/wallet/safe"
)

// accountService runs the service against a local chain (anvil, with the
// published contract code) and the stand-in bundler.
func accountService(t *testing.T) (*Service, *testHost, *anviltest.Chain, *anviltest.Bundler) {
	t.Helper()
	chain := anviltest.Start(t)
	b := anviltest.NewBundler(chain)
	s, h := newService(t, Config{Chains: map[string]ChainConfig{
		"base-sepolia": {RPCURL: chain.URL, Account: "safe", BundlerURL: b.URL},
	}})
	h.http = anviltest.HTTP{}
	h.now = time.Now() // operations carry a time window the chain checks
	return s, h, chain, b
}

func TestSmartAccountSends(t *testing.T) {
	s, h, chain, bundler := accountService(t)
	c := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1", StepUpFresh: true}}
	owner, device, _ := c.createWallet("base-sepolia")
	ownerAddr, _ := evm.ParseAddress(owner)
	account := safe.Address(ownerAddr)

	_, out := c.do("GET", "/wallets", nil)
	w := out["wallets"].([]any)[0].(map[string]any)
	if w["account"] != "safe" || w["address"] != evm.ChecksumAddress(account) || w["owner"] != owner {
		t.Fatalf("wallet: %v", w)
	}
	if len(chain.Code(account)) != 0 {
		t.Fatal("the account exists before the first send")
	}

	// Not funded yet: the fee cannot be paid.
	if status, out := c.send(device, bob, "0.01"); status != 400 || errCode(out) != "insufficient_funds" {
		t.Fatalf("unfunded: %d %v", status, out)
	}
	chain.SetBalance(account, eth("1"))

	// The wallet's own addresses are refused as recipients.
	for _, to := range []string{evm.ChecksumAddress(account), owner} {
		if status, out := c.send(device, to, "0.01"); status != 400 || errCode(out) != "invalid_address" {
			t.Fatalf("send to self %s: %d %v", to, status, out)
		}
	}

	// First send deploys the account in the same operation. On a fork bob
	// may already hold coin, so balances are compared with this.
	bobAddr, _ := evm.ParseAddress(bob)
	bobBefore := chain.Balance(bobAddr)
	gained := func() *big.Int { return new(big.Int).Sub(chain.Balance(bobAddr), bobBefore) }
	status, out := c.send(device, bob, "0.01")
	if status != 200 || out["userOpHash"] == nil {
		t.Fatalf("first send: %d %v %v", status, out, h.logs)
	}
	if len(chain.Code(account)) == 0 {
		t.Fatal("the account was not deployed by the first send")
	}
	if gained().Cmp(eth("0.01")) != 0 {
		t.Fatalf("bob got %s", gained())
	}
	if len(bundler.Sent) != 1 || bundler.Sent[0].Factory == "" {
		t.Fatalf("the first operation did not carry the factory: %+v", bundler.Sent)
	}
	tx := h.data["wallet_tx"][0]
	if tx["status"] != "sent" || tx["userOpHash"] != out["userOpHash"] {
		t.Fatalf("recorded: %v", tx)
	}

	// Second send: no factory, nonce 1.
	if status, out := c.send(device, bob, "0.02"); status != 200 {
		t.Fatalf("second send: %d %v", status, out)
	}
	if bundler.Sent[1].Factory != "" || bundler.Sent[1].Nonce != "0x1" {
		t.Fatalf("second operation: %+v", bundler.Sent[1])
	}
	if gained().Cmp(eth("0.03")) != 0 {
		t.Fatalf("bob got %s", gained())
	}

	// The balance route reads the account.
	_, out = c.do("GET", "/wallet/balance?chain=base-sepolia", nil)
	if out["address"] != evm.ChecksumAddress(account) {
		t.Fatalf("balance: %v", out)
	}

	// A bundler that refuses leaves the send failed and not counted.
	bundler.Fail = "AA21 didn't pay prefund"
	if status, out := c.send(device, bob, "0.01"); status != 502 || errCode(out) != "broadcast_failed" {
		t.Fatalf("refused: %d %v", status, out)
	}
	if got := h.data["wallet_tx"][2]["status"]; got != "failed" {
		t.Fatalf("refused send recorded as %v", got)
	}
}

func TestCheckUserOp(t *testing.T) {
	owner := "0x00000000000000000000000000000000000000a1"
	ownerAddr, _ := evm.ParseAddress(owner)
	in := Intent{Kind: "native", To: bob, Value: "0.5"}
	call, _ := in.Call()
	data, _ := safe.CallData([]safe.Call{{To: call.To, Value: call.Value, Data: call.Data}})
	f := safe.ProxyFactory
	base := func() *safe.UserOp {
		return &safe.UserOp{
			Sender: safe.Address(ownerAddr), Nonce: big.NewInt(0), Factory: &f, FactoryData: safe.FactoryData(ownerAddr), CallData: data,
			CallGasLimit: big.NewInt(100000), VerificationGasLimit: big.NewInt(500000), PreVerificationGas: big.NewInt(50000),
			MaxFeePerGas: big.NewInt(3e9), MaxPriorityFeePerGas: big.NewInt(1e9), ValidAfter: 1000, ValidUntil: 1900,
		}
	}
	good := base()
	d, err := CheckUserOp(in, 84532, owner, good.ToJSON(), nil)
	if h := good.SafeOpHash(84532); err != nil || d != hex.EncodeToString(h[:]) {
		t.Fatalf("good operation: %v", err)
	}
	other, _ := evm.ParseAddress("0x00000000000000000000000000000000000000a2")
	bad := map[string]func(*safe.UserOp){
		"another sender": func(u *safe.UserOp) { u.Sender = safe.Address(other) },
		"another call":   func(u *safe.UserOp) { u.CallData, _ = safe.CallData([]safe.Call{{To: other, Value: call.Value}}) },
		"a batch": func(u *safe.UserOp) {
			u.CallData, _ = safe.CallData([]safe.Call{{To: call.To, Value: call.Value}, {To: other, Value: big.NewInt(1)}})
		},
		"another factory call": func(u *safe.UserOp) { u.FactoryData = safe.FactoryData(other) },
		"huge gas":             func(u *safe.UserOp) { u.CallGasLimit = big.NewInt(maxOpGas + 1) },
		"no end time":          func(u *safe.UserOp) { u.ValidUntil = 0 },
		"a long window":        func(u *safe.UserOp) { u.ValidUntil = u.ValidAfter + 7200 },
	}
	for name, change := range bad {
		u := base()
		change(u)
		if _, err := CheckUserOp(in, 84532, owner, u.ToJSON(), nil); err == nil {
			t.Errorf("%s was accepted", name)
		}
	}
	// Already deployed: no factory is fine.
	u := base()
	u.Factory, u.FactoryData = nil, nil
	if _, err := CheckUserOp(in, 84532, owner, u.ToJSON(), nil); err != nil {
		t.Fatal(err)
	}
}

func TestAccountConfig(t *testing.T) {
	for name, cc := range map[string]ChainConfig{
		"no bundler":         {RPCURL: "https://rpc.example.com", Account: "safe"},
		"bundler without it": {RPCURL: "https://rpc.example.com", BundlerURL: "https://bundler.example.com"},
		"unknown account":    {RPCURL: "https://rpc.example.com", Account: "kernel"},
	} {
		if _, err := New(Config{WalletKey: walletKey, Chains: map[string]ChainConfig{"base-sepolia": cc}}, &testHost{}); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	if _, err := New(Config{WalletKey: walletKey, Chains: map[string]ChainConfig{"optimism-sepolia": {RPCURL: "https://rpc.example.com", Account: "safe", BundlerURL: "https://b.example.com"}}}, &testHost{}); err == nil {
		t.Error("a chain without the smart account contracts was accepted")
	}
}

func TestBundlerChecksAndReceipts(t *testing.T) {
	s, h, chain, bundler := accountService(t)
	c := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1", StepUpFresh: true}}
	owner, device, _ := c.createWallet("base-sepolia")
	ownerAddr, _ := evm.ParseAddress(owner)
	chain.SetBalance(safe.Address(ownerAddr), eth("1"))

	if status, out := c.send(device, bob, "0.01"); status != 200 {
		t.Fatalf("send: %d %v", status, out)
	}
	// The receipt fills in the transaction hash.
	_, out := c.do("GET", "/wallet/transactions?chain=base-sepolia", nil)
	tx := out["transactions"].([]any)[0].(map[string]any)
	if tx["status"] != "sent" || tx["hash"] == nil || tx["userOpHash"] == nil || tx["explorerUrl"] == nil {
		t.Fatalf("transaction: %v", tx)
	}
	if got := h.data["wallet_tx"][0]["hash"]; got != tx["hash"] {
		t.Fatalf("the hash was not stored: %v", got)
	}

	// A bundler for another chain is refused before anything is signed.
	s2, _ := newService(t, Config{Chains: map[string]ChainConfig{
		"base-sepolia": {RPCURL: chain.URL, Account: "safe", BundlerURL: bundler.URL},
	}})
	s2.host.(*testHost).http = anviltest.HTTP{}
	s2.chains["base-sepolia"] = evm.Chain{ID: 1, Key: "base-sepolia", SmartAccounts: true}
	c2 := &caller{t: t, s: s2, p: c.p}
	h2 := s2.host.(*testHost)
	h2.data = h.data
	if status, out := c2.do("POST", "/wallet/send", map[string]any{"chain": "base-sepolia", "to": bob, "value": "0.01"}); status != 502 || errCode(out) != "bundler_failed" {
		t.Fatalf("wrong-chain bundler: %d %v", status, out)
	}
}

func TestReservedContracts(t *testing.T) {
	for _, a := range []string{"0xCFbFaC74C26F8647cBDb8c5caf80BB5b32E43134", "0x75cf11467937ce3F2f357CE24ffc3DBF8fD5c226", "0x0000000071727De22E5E9d8BAf0edAc6f37da032"} {
		cfg := Config{WalletKey: walletKey, Chains: map[string]ChainConfig{"base-sepolia": {RPCURL: "https://rpc.example.com",
			Contracts: map[string]ContractConfig{"x": {Address: a, Functions: []string{"addDelegate(address)"}}}}}}
		if _, err := New(cfg, &testHost{}); err == nil {
			t.Errorf("%s was accepted as a contract to call", a)
		}
	}
}
