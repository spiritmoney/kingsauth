package service

import (
	"context"
	"encoding/json"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/kingsauth/kingsauth/engine/wallet/evm"
	"github.com/kingsauth/kingsauth/engine/wallet/internal/anviltest"
	"github.com/kingsauth/kingsauth/engine/wallet/mpc"
	"github.com/kingsauth/kingsauth/engine/wallet/safe"
)

// proService runs a Pro service on a local chain with the given chain
// settings added to the smart account ones.
func proService(t *testing.T, chainID uint64, key string, change func(*ChainConfig)) (*Service, *testHost, *anviltest.Chain, *anviltest.Bundler) {
	t.Helper()
	chain := anviltest.StartAs(t, chainID)
	b := anviltest.NewBundler(chain)
	cc := ChainConfig{RPCURL: chain.URL, Account: "safe", BundlerURL: b.URL}
	change(&cc)
	ent := newEntitlements(t)
	s, h := newService(t, Config{Plan: "pro", Chains: map[string]ChainConfig{key: cc}, ProjectKey: testProjectKey, EntitlementURL: ent.URL, EntitlementKeys: testEntitlementKeys})
	h.http = anviltest.HTTP{}
	h.now = time.Now()
	entServers.Store(s, ent)
	return s, h, chain, b
}

// signOp checks an operation answer with check, signs it with the device
// and finishes it.
func (c *caller) signOp(device *mpc.Share, out map[string]any, check func(safe.JSON, *FeeApproval) (string, error)) (int, map[string]any) {
	c.t.Helper()
	var uj safe.JSON
	b, _ := json.Marshal(out["userOp"])
	_ = json.Unmarshal(b, &uj)
	var fee *FeeApproval
	if out["fee"] != nil {
		b, _ = json.Marshal(out["fee"])
		_ = json.Unmarshal(b, &fee)
	}
	plan := planOf(c.t, out)
	digest, err := check(uj, fee)
	if err != nil || digest != plan.Digest {
		c.t.Fatalf("the plan signs something other than the operation shown: %v", err)
	}
	run, err := mpc.StartSign(context.Background(), plan, device)
	if err != nil {
		c.t.Fatal(err)
	}
	defer run.Close()
	runID := out["runId"].(string)
	c.drive(runID, run)
	return c.do("POST", "/wallet/send/finish", map[string]any{"runId": runID})
}

func TestSessionKeys(t *testing.T) {
	s, h, chain, _ := proService(t, 11155111, "ethereum-sepolia", func(cc *ChainConfig) {
		cc.SessionKeys = &SessionKeysConfig{Enabled: true, GasFloat: "0.01"}
	})
	c := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1", StepUpFresh: true}}
	owner, device, _ := c.createWallet("ethereum-sepolia")
	account := safe.Address(mustAddr(owner))
	chain.SetBalance(account, eth("1"))

	body := map[string]any{"chain": "ethereum-sepolia", "limit": "0.05", "seconds": 3600}
	c.p.StepUpFresh = false
	if status, out := c.do("POST", "/wallet/session/create", body); status != 403 || errCode(out) != "step_up_required" {
		t.Fatalf("without step-up: %d %v", status, out)
	}
	c.p.StepUpFresh = true
	status, out := c.do("POST", "/wallet/session/create", body)
	if status != 200 {
		t.Fatalf("create: %d %v %v", status, out, h.logs)
	}
	sess := out["session"].(map[string]any)
	var req SessionRequest
	b, _ := json.Marshal(sess["request"])
	_ = json.Unmarshal(b, &req)
	if req.Limit != "0.05" || req.GasFloat != "0.01" || req.Token != nil {
		t.Fatalf("session request: %+v", req)
	}
	// A server that raises the limit is caught by the client's check.
	bigger := req
	bigger.Limit = "5"
	var uj safe.JSON
	b, _ = json.Marshal(out["userOp"])
	_ = json.Unmarshal(b, &uj)
	if _, err := CheckSessionOp(bigger, 11155111, owner, uj, nil); err == nil {
		t.Fatal("a session op for another limit passed the check")
	}
	if status, out := c.signOp(device, out, func(j safe.JSON, fee *FeeApproval) (string, error) {
		return CheckSessionOp(req, 11155111, owner, j, fee)
	}); status != 200 {
		t.Fatalf("setup: %d %v", status, out)
	}
	id := sess["id"].(string)
	_, out = c.do("GET", "/wallet/sessions?chain=ethereum-sepolia", nil)
	if got := out["sessions"].([]any)[0].(map[string]any); got["status"] != "active" || got["limit"] != "0.05" {
		t.Fatalf("sessions: %v", got)
	}
	delegate := mustAddr(req.Delegate)
	if chain.Balance(delegate).Cmp(eth("0.01")) != 0 {
		t.Fatalf("delegate float %s", chain.Balance(delegate))
	}

	// Sends without the device, within the limit.
	bobBefore := chain.Balance(mustAddr(bob))
	c.p.StepUpFresh = false
	status, out = c.do("POST", "/wallet/session/send", map[string]any{"sessionId": id, "to": bob, "value": "0.02"})
	if status != 200 || out["hash"] == nil {
		t.Fatalf("session send: %d %v %v", status, out, h.logs)
	}
	var got *big.Int
	for i := 0; i < 50; i++ { // the chain may be a moment behind under load
		if got = new(big.Int).Sub(chain.Balance(mustAddr(bob)), bobBefore); got.Cmp(eth("0.02")) == 0 {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if got.Cmp(eth("0.02")) != 0 {
		t.Fatalf("bob got %s", got)
	}
	if status, out := c.do("POST", "/wallet/session/send", map[string]any{"sessionId": id, "to": bob, "value": "0.04"}); status != 403 || errCode(out) != "session_limit_reached" || out["remaining"] != "0.03" {
		t.Fatalf("over the limit: %d %v", status, out)
	}
	if status, out := c.do("POST", "/wallet/session/send", map[string]any{"sessionId": id, "token": "USDC", "to": bob, "amount": "1"}); status == 200 {
		t.Fatalf("another asset: %d %v", status, out)
	}
	// Someone else's session is not found.
	other := &caller{t: t, s: s, p: Principal{UserID: "u2", SessionID: "s2"}}
	if status, out := other.do("POST", "/wallet/session/send", map[string]any{"sessionId": id, "to": bob, "value": "0.01"}); status != 404 {
		t.Fatalf("another user: %d %v", status, out)
	}

	// Expiry deletes the key.
	h.advance(2 * time.Hour)
	if status, out := c.do("POST", "/wallet/session/send", map[string]any{"sessionId": id, "to": bob, "value": "0.01"}); status != 403 || errCode(out) != "session_expired" {
		t.Fatalf("expired: %d %v", status, out)
	}
	for _, r := range h.data[sessionModel] {
		if r["sealedKey"] != nil {
			t.Fatal("an expired session kept its key")
		}
	}
}

func TestSessionRevoke(t *testing.T) {
	s, h, chain, _ := proService(t, 11155111, "ethereum-sepolia", func(cc *ChainConfig) {
		cc.SessionKeys = &SessionKeysConfig{Enabled: true}
	})
	c := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1", StepUpFresh: true}}
	owner, device, _ := c.createWallet("ethereum-sepolia")
	chain.SetBalance(safe.Address(mustAddr(owner)), eth("1"))
	_, out := c.do("POST", "/wallet/session/create", map[string]any{"chain": "ethereum-sepolia", "limit": "0.05", "resetMinutes": 1440})
	var req SessionRequest
	b, _ := json.Marshal(out["session"].(map[string]any)["request"])
	_ = json.Unmarshal(b, &req)
	id := out["session"].(map[string]any)["id"].(string)
	if status, out := c.signOp(device, out, func(j safe.JSON, fee *FeeApproval) (string, error) {
		return CheckSessionOp(req, 11155111, owner, j, fee)
	}); status != 200 {
		t.Fatalf("setup: %d %v", status, out)
	}
	if status, _ := c.do("POST", "/wallet/session/revoke", map[string]any{"sessionId": id}); status != 200 {
		t.Fatal("revoke failed")
	}
	if status, out := c.do("POST", "/wallet/session/send", map[string]any{"sessionId": id, "to": bob, "value": "0.01"}); status != 403 || errCode(out) != "session_revoked" {
		t.Fatalf("revoked: %d %v", status, out)
	}
	if h.data[sessionModel][0]["sealedKey"] != nil {
		t.Fatal("a revoked session kept its key")
	}
}

// fakePaymaster answers ERC-7677 calls with a fixed paymaster.
func fakePaymaster(t *testing.T, seen *[]map[string]any) *httptest.Server {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var req struct {
			Method string `json:"method"`
			Params []any  `json:"params"`
		}
		_ = json.Unmarshal(raw, &req)
		*seen = append(*seen, map[string]any{"method": req.Method, "context": req.Params[3]})
		res := map[string]any{"paymaster": "0x00000000000000000000000000000000000000fa", "paymasterData": "0x1234",
			"paymasterVerificationGasLimit": "0x186a0", "paymasterPostOpGasLimit": "0xc350"}
		if req.Method == "pm_getPaymasterData" {
			res["paymasterData"] = "0x5678"
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": 1, "result": res})
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestSponsoredByPaymaster(t *testing.T) {
	var seen []map[string]any
	pm := fakePaymaster(t, &seen)
	s, _, chain, bundler := proService(t, 84532, "base-sepolia", func(cc *ChainConfig) {
		cc.Paymaster = &PaymasterConfig{URL: pm.URL, Context: map[string]any{"policy": "p1"}}
	})
	bundler.Keep = true // the chain has no paymaster contract
	c := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1", StepUpFresh: true}}
	_, device, _ := c.createWallet("base-sepolia")
	// The fee is sponsored, but the value sent still needs funds.
	status, out := c.sendAny(device, map[string]any{"chain": "base-sepolia", "to": bob, "value": "0.01"})
	if status != 400 || errCode(out) != "insufficient_funds" {
		t.Fatalf("value still needs funds: %d %v", status, out)
	}
	chain.SetBalance(safe.Address(mustAddr(evm.ChecksumAddress(device.Address()))), eth("0.01"))
	status, out = c.sendAny(device, map[string]any{"chain": "base-sepolia", "to": bob, "value": "0.01"})
	if status != 200 {
		t.Fatalf("sponsored send: %d %v", status, out)
	}
	op := bundler.Sent[0]
	if !strings.EqualFold(op.Paymaster, "0x00000000000000000000000000000000000000fa") || op.PaymasterData != "0x5678" {
		t.Fatalf("operation: %+v", op)
	}
	// Two calls per operation built: the stub, then the final data.
	if n := len(seen); n != 4 || seen[n-2]["method"] != "pm_getPaymasterStubData" || seen[n-1]["method"] != "pm_getPaymasterData" {
		t.Fatalf("paymaster calls: %v", seen)
	}
	if ctx := seen[0]["context"].(map[string]any); ctx["policy"] != "p1" {
		t.Fatalf("context: %v", ctx)
	}
}

func TestFeesInTokens(t *testing.T) {
	var seen []map[string]any
	pm := fakePaymaster(t, &seen)
	usdc := "0x036CbD53842c5426634e7929541eC2318f3dCF7e"
	s, _, chain, bundler := proService(t, 84532, "base-sepolia", func(cc *ChainConfig) {
		cc.Tokens = map[string]TokenConfig{"USDC": {Address: usdc, Decimals: 6, DailyLimit: "100"}}
		cc.Paymaster = &PaymasterConfig{URL: pm.URL, FeeToken: "USDC", MaxFee: "2"}
	})
	bundler.Keep = true
	// A stand-in token that answers every call with a large number.
	chain.Call("anvil_setCode", nil, usdc, "0x7f00000000000000000000000000000000000000000000000000000000ffffffff60005260206000f3")
	c := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1", StepUpFresh: true}}
	_, device, _ := c.createWallet("base-sepolia")
	status, out := c.do("POST", "/wallet/send", map[string]any{"chain": "base-sepolia", "token": "USDC", "to": bob, "amount": "5"})
	if status != 200 {
		t.Fatalf("send: %d %v", status, out)
	}
	if out["maxFee"] != "2 USDC" || out["sponsored"] != false {
		t.Fatalf("fee shown: %v %v", out["maxFee"], out["sponsored"])
	}
	_, _ = c.do("POST", "/wallet/cancel", map[string]any{"runId": out["runId"]})
	if ctx := seen[0]["context"].(map[string]any); ctx["token"] != usdc {
		t.Fatalf("context: %v", ctx)
	}

	// The client checks the approval it is shown; a bigger one fails.
	var uj safe.JSON
	b, _ := json.Marshal(out["userOp"])
	_ = json.Unmarshal(b, &uj)
	var fee FeeApproval
	b, _ = json.Marshal(out["fee"])
	_ = json.Unmarshal(b, &fee)
	var in Intent
	b, _ = json.Marshal(out["intent"])
	_ = json.Unmarshal(b, &in)
	owner := evm.ChecksumAddress(device.Address())
	if _, err := CheckUserOp(in, 84532, owner, uj, &fee); err != nil {
		t.Fatal(err)
	}
	if _, err := CheckUserOp(in, 84532, owner, uj, nil); err == nil {
		t.Fatal("an operation with a hidden approval passed")
	}
	more := fee
	more.Amount = "3"
	if _, err := CheckUserOp(in, 84532, owner, uj, &more); err == nil {
		t.Fatal("an approval other than the one shown passed")
	}

	if status, out := c.sendAny(device, map[string]any{"chain": "base-sepolia", "token": "USDC", "to": bob, "amount": "5"}); status != 200 {
		t.Fatalf("token fee send: %d %v", status, out)
	}
	if got := bundler.Sent[0].CallData; len(got) < 10 || got[:10] != "0x7bb37428" {
		t.Fatalf("not an executeUserOp batch: %s", got[:10])
	}
}

func TestProConfig(t *testing.T) {
	base := ChainConfig{RPCURL: "https://rpc.example.com", Account: "safe", BundlerURL: "https://b.example.com"}
	pm := base
	pm.Paymaster = &PaymasterConfig{URL: "https://pm.example.com"}
	if _, err := New(Config{WalletKey: walletKey, Chains: map[string]ChainConfig{"base-sepolia": pm}}, &testHost{}); err == nil {
		t.Error("a paymaster without the Pro plan was accepted")
	}
	if _, err := New(Config{WalletKey: walletKey, Plan: "pro", ProjectKey: testProjectKey, EntitlementURL: "https://wallet.example.com", Chains: map[string]ChainConfig{"base-sepolia": pm}}, &testHost{}); err != nil {
		t.Errorf("Pro paymaster: %v", err)
	}
	sk := base
	sk.SessionKeys = &SessionKeysConfig{Enabled: true}
	if _, err := New(Config{WalletKey: walletKey, Plan: "pro", ProjectKey: testProjectKey, EntitlementURL: "https://wallet.example.com", Chains: map[string]ChainConfig{"base-sepolia": sk}}, &testHost{}); err == nil {
		t.Error("session keys on a chain without the AllowanceModule were accepted")
	}
	if _, err := New(Config{WalletKey: walletKey, Plan: "pro", ProjectKey: testProjectKey, EntitlementURL: "https://wallet.example.com", Chains: map[string]ChainConfig{"ethereum-sepolia": sk}}, &testHost{}); err != nil {
		t.Errorf("session keys on Ethereum Sepolia: %v", err)
	}
	ft := base
	ft.Paymaster = &PaymasterConfig{URL: "https://pm.example.com", FeeToken: "DAI", MaxFee: "1"}
	if _, err := New(Config{WalletKey: walletKey, Plan: "pro", ProjectKey: testProjectKey, EntitlementURL: "https://wallet.example.com", Chains: map[string]ChainConfig{"base-sepolia": ft}}, &testHost{}); err == nil {
		t.Error("a fee token off the list was accepted")
	}
}

// allowanceLeft reads what a delegate may still send, natively.
func allowanceLeft(t *testing.T, chain *anviltest.Chain, account, delegate [20]byte) *big.Int {
	t.Helper()
	out, err := chain.EthCall(safe.AllowanceModules[11155111], safe.TokenAllowanceCall(account, delegate, [20]byte{}))
	if err != nil || len(out) < 64 {
		t.Fatalf("getTokenAllowance: %v", err)
	}
	return new(big.Int).Sub(new(big.Int).SetBytes(out[:32]), new(big.Int).SetBytes(out[32:64]))
}

// An ended session key leaves its delegate on the account. The next
// operation the device signs takes it off, and wallet.session.remove does
// it at once.
func TestSessionRemovalOnChain(t *testing.T) {
	s, h, chain, _ := proService(t, 11155111, "ethereum-sepolia", func(cc *ChainConfig) {
		cc.SessionKeys = &SessionKeysConfig{Enabled: true}
	})
	c := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1", StepUpFresh: true}}
	owner, device, _ := c.createWallet("ethereum-sepolia")
	account := safe.Address(mustAddr(owner))
	chain.SetBalance(account, eth("1"))

	setup := func(limit string) (string, [20]byte) {
		t.Helper()
		_, out := c.do("POST", "/wallet/session/create", map[string]any{"chain": "ethereum-sepolia", "limit": limit})
		var req SessionRequest
		b, _ := json.Marshal(out["session"].(map[string]any)["request"])
		_ = json.Unmarshal(b, &req)
		if status, res := c.signOp(device, out, func(j safe.JSON, fee *FeeApproval) (string, error) {
			return CheckSessionOp(req, 11155111, owner, j, fee)
		}); status != 200 {
			t.Fatalf("setup: %d %v", status, res)
		}
		return out["session"].(map[string]any)["id"].(string), mustAddr(req.Delegate)
	}
	listed := func(id string) map[string]any {
		_, out := c.do("GET", "/wallet/sessions?chain=ethereum-sepolia", nil)
		for _, x := range out["sessions"].([]any) {
			if x.(map[string]any)["id"] == id {
				return x.(map[string]any)
			}
		}
		t.Fatal("session not listed")
		return nil
	}

	// 1. Revoked: the delegate stays on chain until the next operation.
	id1, d1 := setup("0.05")
	if got := allowanceLeft(t, chain, account, d1); got.Cmp(eth("0.05")) != 0 {
		t.Fatalf("allowance %s", got)
	}
	c.do("POST", "/wallet/session/revoke", map[string]any{"sessionId": id1})
	if r := listed(id1)["removal"]; r != "queued" {
		t.Fatalf("removal after revoke: %v", r)
	}
	if got := allowanceLeft(t, chain, account, d1); got.Sign() == 0 {
		t.Fatal("the allowance went away without an operation")
	}

	// A server that slips in another removal is caught by the device.
	status, out := c.do("POST", "/wallet/send", map[string]any{"chain": "ethereum-sepolia", "to": bob, "value": "0.01"})
	if status != 200 || len(out["removals"].([]any)) != 1 || out["removals"].([]any)[0] != evm.ChecksumAddress(d1) {
		t.Fatalf("send: %d %v", status, out)
	}
	var uj safe.JSON
	b, _ := json.Marshal(out["userOp"])
	_ = json.Unmarshal(b, &uj)
	in := Intent{Kind: "native", To: bob, Value: "0.01"}
	if _, err := CheckUserOp(in, 11155111, owner, uj, nil); err == nil {
		t.Fatal("an operation with an unannounced removal passed")
	}
	if _, err := CheckUserOp(in, 11155111, owner, uj, nil, evm.ChecksumAddress(mustAddr(bob))); err == nil {
		t.Fatal("an operation passed with the wrong delegate named")
	}
	if _, err := CheckUserOp(in, 11155111, owner, uj, nil, evm.ChecksumAddress(d1)); err != nil {
		t.Fatal(err)
	}
	c.do("POST", "/wallet/cancel", map[string]any{"runId": out["runId"]})

	// The next send takes it off, and sends.
	bobBefore := chain.Balance(mustAddr(bob))
	if status, out := c.sendAny(device, map[string]any{"chain": "ethereum-sepolia", "to": bob, "value": "0.01"}); status != 200 {
		t.Fatalf("send with removal: %d %v %v", status, out, h.logs)
	}
	if got := new(big.Int).Sub(chain.Balance(mustAddr(bob)), bobBefore); got.Cmp(eth("0.01")) != 0 {
		t.Fatalf("bob got %s", got)
	}
	if got := allowanceLeft(t, chain, account, d1); got.Sign() != 0 {
		t.Fatalf("the delegate still has %s", got)
	}
	_, out = c.do("GET", "/wallet/transactions?chain=ethereum-sepolia", nil)
	if r := listed(id1)["removal"]; r != "done" {
		t.Fatalf("removal after the send: %v", r)
	}
	// A later send carries no removal.
	if status, out := c.sendAny(device, map[string]any{"chain": "ethereum-sepolia", "to": bob, "value": "0.001"}); status != 200 {
		t.Fatalf("second send: %d %v", status, out)
	}

	// 2. wallet.session.remove: an active session is revoked and removed.
	id2, d2 := setup("0.03")
	status, out = c.do("POST", "/wallet/session/remove", map[string]any{"chain": "ethereum-sepolia", "sessionId": id2})
	if status != 200 {
		t.Fatalf("remove: %d %v", status, out)
	}
	var uj2 safe.JSON
	b, _ = json.Marshal(out["userOp"])
	_ = json.Unmarshal(b, &uj2)
	if _, err := CheckRemovalOp(11155111, owner, uj2, nil, []string{evm.ChecksumAddress(mustAddr(bob))}); err == nil {
		t.Fatal("a removal of another address passed")
	}
	if status, out := c.signOp(device, out, func(j safe.JSON, fee *FeeApproval) (string, error) {
		return CheckRemovalOp(11155111, owner, j, fee, []string{evm.ChecksumAddress(d2)})
	}); status != 200 {
		t.Fatalf("remove finish: %d %v", status, out)
	}
	if got := allowanceLeft(t, chain, account, d2); got.Sign() != 0 {
		t.Fatalf("the second delegate still has %s", got)
	}
	if r := listed(id2); r["status"] != "revoked" {
		t.Fatalf("session: %v", r)
	}
	if status, out := c.do("POST", "/wallet/session/remove", map[string]any{"chain": "ethereum-sepolia"}); status != 400 || errCode(out) != "nothing_to_remove" {
		t.Fatalf("nothing left: %d %v", status, out)
	}

	// 3. An expired session is queued by the sweep as well.
	id3, _ := setup("0.02")
	h.advance(25 * time.Hour)
	if r := listed(id3); r["status"] != "expired" || r["removal"] != "queued" {
		t.Fatalf("expired: %v", r)
	}
}

// Without a limit a session key gets the small allowance: what one send
// may be without a step-up.
func TestSessionDefaultAllowanceIsSmall(t *testing.T) {
	s, _, chain, _ := proService(t, 11155111, "ethereum-sepolia", func(cc *ChainConfig) {
		cc.SessionKeys = &SessionKeysConfig{Enabled: true}
	})
	c := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1", StepUpFresh: true}}
	owner, _, _ := c.createWallet("ethereum-sepolia")
	chain.SetBalance(safe.Address(mustAddr(owner)), eth("1"))
	status, out := c.do("POST", "/wallet/session/create", map[string]any{"chain": "ethereum-sepolia"})
	if status != 200 {
		t.Fatalf("create: %d %v", status, out)
	}
	if got := out["session"].(map[string]any)["request"].(map[string]any)["limit"]; got != "0.1" {
		t.Fatalf("default limit %v", got)
	}
}
