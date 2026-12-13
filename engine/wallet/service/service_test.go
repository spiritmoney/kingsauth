package service

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
	"github.com/kingsauth/kingsauth/engine/wallet/evm"
	"github.com/kingsauth/kingsauth/engine/wallet/mpc"
	"github.com/kingsauth/kingsauth/engine/wallet/safe"
)

// ----- a small in-memory host and a fake chain -----

type testHost struct {
	mu    sync.Mutex
	data  map[string][]hostapi.Row
	now   time.Time
	chain *fakeChain
	logs  []string
	// http, when set, takes the place of the fake chain.
	http hostapi.HTTPClient
}

func (h *testHost) Store() hostapi.Store { return h }
func (h *testHost) HTTP() hostapi.HTTPClient {
	if h.http != nil {
		return h.http
	}
	return h.chain
}
func (h *testHost) Mail() hostapi.Mailer           { return nil }
func (h *testHost) Passwords() hostapi.Passwords   { return nil }
func (h *testHost) Signatures() hostapi.Signatures { return nil }
func (h *testHost) Policies() hostapi.Policies     { return nil }
func (h *testHost) Now() time.Time {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.now
}
func (h *testHost) advance(d time.Duration) { h.mu.Lock(); h.now = h.now.Add(d); h.mu.Unlock() }
func (h *testHost) Log(level, msg string, f map[string]any) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.logs = append(h.logs, fmt.Sprintf("%s: %s %v", level, msg, f))
}
func (h *testHost) RandomBytes(n int) ([]byte, error) {
	b := make([]byte, n)
	_, err := rand.Read(b)
	return b, err
}

func matches(r hostapi.Row, w hostapi.Where) bool {
	for k, v := range w {
		if r[k] != v {
			return false
		}
	}
	return true
}

func copyRow(r hostapi.Row) hostapi.Row {
	c := hostapi.Row{}
	for k, v := range r {
		c[k] = v
	}
	return c
}

func (h *testHost) Create(_ context.Context, m string, d hostapi.Row) (hostapi.Row, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.data[m] = append(h.data[m], copyRow(d))
	return copyRow(d), nil
}

func (h *testHost) FindOne(_ context.Context, m string, w hostapi.Where) (hostapi.Row, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, r := range h.data[m] {
		if matches(r, w) {
			return copyRow(r), nil
		}
	}
	return nil, nil
}

func (h *testHost) Update(_ context.Context, m string, w hostapi.Where, d hostapi.Row) (hostapi.Row, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, r := range h.data[m] {
		if matches(r, w) {
			for k, v := range d {
				r[k] = v
			}
			return copyRow(r), nil
		}
	}
	return nil, hostapi.ErrNotFound
}

func (h *testHost) Delete(_ context.Context, m string, w hostapi.Where) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	rows := h.data[m][:0]
	for _, r := range h.data[m] {
		if !matches(r, w) {
			rows = append(rows, r)
		}
	}
	h.data[m] = rows
	return nil
}

func (h *testHost) Consume(ctx context.Context, m string, w hostapi.Where) (hostapi.Row, error) {
	r, _ := h.FindOne(ctx, m, w)
	if r != nil {
		_ = h.Delete(ctx, m, hostapi.Where{"id": r["id"]})
	}
	return r, nil
}

func (h *testHost) Increment(context.Context, string, string, string, hostapi.Row) (hostapi.Row, error) {
	panic("not used")
}

func (h *testHost) FindMany(_ context.Context, m string, q hostapi.Query) ([]hostapi.Row, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	var out []hostapi.Row
	for _, r := range h.data[m] {
		if q.Before != nil {
			if v, ok := r[q.Before.Field].(float64); !ok || int64(v) >= q.Before.Millis {
				continue
			}
		}
		if matches(r, q.Where) {
			out = append(out, copyRow(r))
		}
	}
	key := func(r hostapi.Row) string {
		if f, ok := r[q.OrderBy].(float64); ok {
			return fmt.Sprintf("%020.0f|%v", f, r["id"])
		}
		return fmt.Sprint(r["id"])
	}
	sort.SliceStable(out, func(i, j int) bool {
		if q.Desc {
			return key(out[i]) > key(out[j])
		}
		return key(out[i]) < key(out[j])
	})
	if q.Offset >= len(out) {
		return nil, nil
	}
	out = out[q.Offset:]
	if len(out) > q.Limit {
		out = out[:q.Limit]
	}
	return out, nil
}

func (h *testHost) Count(_ context.Context, m string, w hostapi.Where) (int, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	n := 0
	for _, r := range h.data[m] {
		if matches(r, w) {
			n++
		}
	}
	return n, nil
}

func (h *testHost) DeleteExpired(context.Context, string, time.Time) (int, error) { return 0, nil }
func (h *testHost) DeleteBefore(context.Context, string, string, time.Time) (int, error) {
	return 0, nil
}

// fakeChain answers the JSON-RPC calls a send makes.
type fakeChain struct {
	mu      sync.Mutex
	balance *big.Int
	nonce   uint64
	sent    []string
	down    bool
	// tokens are balances eth_call balanceOf answers with.
	tokens map[string]*big.Int
	calls  []string
	// chainID is what eth_chainId answers; zero means Base Sepolia.
	chainID uint64
	// status, when set, is the HTTP status every call answers with.
	status int
	// unreachable makes every call fail the way a dead host does.
	unreachable bool
}

func (c *fakeChain) Do(_ context.Context, r hostapi.HTTPRequest) (hostapi.HTTPResponse, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.down {
		return hostapi.HTTPResponse{Status: 503}, nil
	}
	if c.unreachable {
		return hostapi.HTTPResponse{}, errors.New("dial tcp: no such host")
	}
	if c.status != 0 {
		return hostapi.HTTPResponse{Status: c.status}, nil
	}
	var call struct {
		Method string            `json:"method"`
		Params []json.RawMessage `json:"params"`
	}
	if err := json.Unmarshal([]byte(r.Body), &call); err != nil {
		return hostapi.HTTPResponse{Status: 400}, nil
	}
	var result any
	switch call.Method {
	case "eth_chainId":
		id := c.chainID
		if id == 0 {
			id = 84532
		}
		result = fmt.Sprintf("0x%x", id)
	case "eth_getTransactionCount":
		result = fmt.Sprintf("0x%x", c.nonce)
	case "eth_getBlockByNumber":
		result = map[string]string{"baseFeePerGas": "0x3b9aca00"} // 1 gwei
	case "eth_maxPriorityFeePerGas":
		result = "0x5f5e100" // 0.1 gwei
	case "eth_estimateGas":
		result = "0x5208"
	case "eth_getBalance":
		result = "0x" + c.balance.Text(16)
	case "eth_call":
		var q struct{ To, Data string }
		_ = json.Unmarshal(call.Params[0], &q)
		c.calls = append(c.calls, q.Data)
		bal := c.tokens[strings.ToLower(q.To)]
		if bal == nil {
			bal = new(big.Int)
		}
		result = fmt.Sprintf("0x%064x", bal)
	case "eth_sendRawTransaction":
		var raw string
		_ = json.Unmarshal(call.Params[0], &raw)
		c.sent = append(c.sent, raw)
		c.nonce++
		b, _ := hex.DecodeString(strings.TrimPrefix(raw, "0x"))
		h := evm.Keccak256(b)
		result = "0x" + hex.EncodeToString(h[:])
	default:
		return hostapi.HTTPResponse{Status: 200, Body: `{"jsonrpc":"2.0","id":1,"error":{"code":-32601,"message":"no such method"}}`}, nil
	}
	b, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 1, "result": result})
	return hostapi.HTTPResponse{Status: 200, Body: string(b)}, nil
}

// ----- helpers -----

const walletKey = "wallet-key-for-tests-0123456789abcdef"

func eth(s string) *big.Int { n, _ := ParseUnits(s); return n }

func newService(t *testing.T, cfg Config) (*Service, *testHost) {
	t.Helper()
	h := &testHost{data: map[string][]hostapi.Row{}, now: time.Date(2027, 1, 4, 9, 0, 0, 0, time.UTC), chain: &fakeChain{balance: eth("10")}}
	if cfg.WalletKey == "" {
		cfg.WalletKey = walletKey
	}
	if cfg.Chains == nil {
		cfg.Chains = map[string]ChainConfig{"base-sepolia": {RPCURL: "https://rpc.example.com"}}
	}
	cfg.BasePath = "/api/auth"
	s, err := New(cfg, h)
	if err != nil {
		t.Fatal(err)
	}
	return s, h
}

type caller struct {
	t *testing.T
	s *Service
	p Principal
	// procs, when set, are other server processes sharing the store; each
	// request goes to the next one in turn.
	procs []*Service
	n     int
}

func (c *caller) do(method, route string, body any) (int, map[string]any) {
	c.t.Helper()
	b, _ := json.Marshal(body)
	p := c.p
	srv := c.s
	if len(c.procs) > 0 {
		srv = c.procs[c.n%len(c.procs)]
		c.n++
	}
	res := srv.Handle(context.Background(), Request{Method: method, URL: "https://app.example.com/api/auth" + route, Body: string(b), Principal: &p})
	var out map[string]any
	if err := json.Unmarshal([]byte(res.Body), &out); err != nil {
		c.t.Fatalf("%s %s: body %q", method, route, res.Body)
	}
	return res.Status, out
}

func errCode(out map[string]any) string {
	e, _ := out["error"].(map[string]any)
	s, _ := e["code"].(string)
	return s
}

func planOf(t *testing.T, out map[string]any) mpc.Plan {
	t.Helper()
	b, _ := json.Marshal(out["plan"])
	var p mpc.Plan
	if err := json.Unmarshal(b, &p); err != nil {
		t.Fatal(err)
	}
	return p
}

// drive plays the client's side of a run against the service, through
// POST /wallet/run, until both sides are done.
func (c *caller) drive(runID string, run *mpc.Run) {
	c.t.Helper()
	deadline := time.Now().Add(2 * time.Minute)
	serverDone := false
	for !(serverDone && run.Done()) {
		if time.Now().After(deadline) {
			if len(c.procs) > 0 {
				c.t.Logf("logs: %v", c.procs[0].host.(*testHost).logs)
			}
			c.t.Fatal("run did not finish")
		}
		if err := run.Err(); err != nil {
			c.t.Fatalf("client run: %v", err)
		}
		run.Wait(context.Background(), 20*time.Millisecond)
		status, out := c.do("POST", "/wallet/run", map[string]any{"runId": runID, "messages": nonNil(run.Take()), "waitMs": 50})
		if status != 200 || out["error"] != nil {
			c.t.Fatalf("run step: %d %v", status, out)
		}
		for _, m := range out["messages"].([]any) {
			b, _ := json.Marshal(m)
			if err := run.Deliver(b); err != nil {
				c.t.Fatal(err)
			}
		}
		serverDone = out["done"] == true
	}
}

// createWallet runs key generation; the client holds device and backup.
func (c *caller) createWallet(chain string) (string, *mpc.Share, *mpc.Share) {
	c.t.Helper()
	status, out := c.do("POST", "/wallet/create", map[string]any{"chain": chain})
	if status != 200 {
		c.t.Fatalf("create: %d %v", status, out)
	}
	run, err := mpc.StartKeygen(context.Background(), planOf(c.t, out), mpc.Device, mpc.Backup)
	if err != nil {
		c.t.Fatal(err)
	}
	defer run.Close()
	runID := out["runId"].(string)
	c.drive(runID, run)
	shares := run.Shares()
	addr := evm.ChecksumAddress(shares[mpc.Device].Address())
	status, out = c.do("POST", "/wallet/create/finish", map[string]any{"runId": runID, "address": addr, "backup": map[string]any{"kind": "prf", "blob": "sealed-backup"}})
	if status != 200 {
		c.t.Fatalf("create finish: %d %v", status, out)
	}
	if got := out["wallet"].(map[string]any)["owner"]; got != addr {
		c.t.Fatalf("owner %v, want %s", got, addr)
	}
	return addr, shares[mpc.Device], shares[mpc.Backup]
}

// send asks for a native transfer, then signs and finishes it.
func (c *caller) send(device *mpc.Share, to, value string) (int, map[string]any) {
	c.t.Helper()
	return c.sendAny(device, map[string]any{"chain": "base-sepolia", "to": to, "value": value})
}

// sendAny asks for any send, checks it as the client does (CheckTx), signs
// it with the device share and finishes.
func (c *caller) sendAny(device *mpc.Share, body map[string]any) (int, map[string]any) {
	c.t.Helper()
	status, out := c.do("POST", "/wallet/send", body)
	if status != 200 {
		return status, out
	}
	plan := planOf(c.t, out)
	var in Intent
	b, _ := json.Marshal(out["intent"])
	_ = json.Unmarshal(b, &in)
	var digest string
	var err error
	if out["userOp"] != nil {
		var uj safe.JSON
		b, _ = json.Marshal(out["userOp"])
		_ = json.Unmarshal(b, &uj)
		var fee *FeeApproval
		if out["fee"] != nil {
			b, _ = json.Marshal(out["fee"])
			_ = json.Unmarshal(b, &fee)
		}
		var removals []string
		for _, r := range out["removals"].([]any) {
			removals = append(removals, r.(string))
		}
		digest, err = CheckUserOp(in, chainOf(body), evm.ChecksumAddress(device.Address()), uj, fee, removals...)
	} else {
		var tj TxJSON
		b, _ = json.Marshal(out["tx"])
		_ = json.Unmarshal(b, &tj)
		digest, err = CheckTx(in, chainOf(body), tj)
	}
	if err != nil || plan.Digest != digest {
		c.t.Fatalf("the plan signs something other than the transaction shown: %v", err)
	}
	if to, ok := body["to"].(string); ok && !strings.EqualFold(in.To, to) {
		c.t.Fatalf("intent %+v does not match the request", in)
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

const bob = "0x00000000000000000000000000000000000000b0"

// chainOf is the chain id a send body names (base-sepolia by default).
func chainOf(body map[string]any) uint64 {
	if k, _ := body["chain"].(string); k != "" {
		if c, ok := evm.ChainByKey(k); ok {
			return c.ID
		}
	}
	return 84532
}

// ----- tests -----

func TestCreateSendAndRecover(t *testing.T) {
	s, h := newService(t, Config{})
	c := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1"}}
	addr, device, backup := c.createWallet("base-sepolia")

	if status, out := c.do("POST", "/wallet/create", map[string]any{"chain": "base-sepolia"}); status != 409 || errCode(out) != "wallet_exists" {
		t.Fatalf("second wallet: %d %v", status, out)
	}
	_, out := c.do("GET", "/wallets", nil)
	ws := out["wallets"].([]any)
	if len(ws) != 1 || ws[0].(map[string]any)["address"] != addr {
		t.Fatalf("wallets: %v", out)
	}
	w := h.data["wallet"][0]
	if !strings.HasPrefix(rowString(w, "appShare"), "v2:") || rowString(w, "backupBlob") != "sealed-backup" {
		t.Fatalf("stored wallet: %v", w)
	}

	// A new recipient needs a fresh step-up.
	status, out := c.send(device, bob, "0.01")
	if status != 403 || errCode(out) != "step_up_required" || fmt.Sprint(out["reasons"]) != "[new_recipient]" {
		t.Fatalf("new recipient: %d %v", status, out)
	}
	c.p.StepUpFresh = true
	status, out = c.send(device, bob, "0.01")
	if status != 200 {
		t.Fatalf("send: %d %v", status, out)
	}
	if len(h.chain.sent) != 1 {
		t.Fatal("nothing was broadcast")
	}
	raw, _ := hex.DecodeString(strings.TrimPrefix(h.chain.sent[0], "0x"))
	hash := evm.Keccak256(raw)
	if out["hash"] != "0x"+hex.EncodeToString(hash[:]) {
		t.Fatalf("hash %v", out["hash"])
	}
	tx := h.data["wallet_tx"][0]
	if tx["status"] != "sent" || tx["value"] != eth("0.01").String() || tx["to"] != strings.ToLower(bob) {
		t.Fatalf("recorded tx: %v", tx)
	}

	// A known recipient under the limit needs no step-up.
	c.p.StepUpFresh = false
	if status, out := c.send(device, bob, "0.02"); status != 200 {
		t.Fatalf("known recipient: %d %v", status, out)
	}
	// Above the per-transaction limit does.
	status, out = c.send(device, bob, "0.2")
	if status != 403 || fmt.Sprint(out["reasons"]) != "[above_limit]" {
		t.Fatalf("above limit: %d %v", status, out)
	}

	// Recovery needs a step-up, uses app and backup, keeps the address.
	if status, out := c.do("POST", "/wallet/recover", map[string]any{"chain": "base-sepolia"}); status != 403 || errCode(out) != "step_up_required" {
		t.Fatalf("recover without step-up: %d %v", status, out)
	}
	c.p.StepUpFresh = true
	status, out = c.do("POST", "/wallet/recover", map[string]any{"chain": "base-sepolia"})
	if status != 200 || out["backup"].(map[string]any)["blob"] != "sealed-backup" {
		t.Fatalf("recover: %d %v", status, out)
	}
	run, err := mpc.StartReshare(context.Background(), planOf(t, out), []*mpc.Share{backup}, mpc.Device, mpc.Backup)
	if err != nil {
		t.Fatal(err)
	}
	runID := out["runId"].(string)
	c.drive(runID, run)
	fresh := run.Shares()
	run.Close()
	status, out = c.do("POST", "/wallet/recover/finish", map[string]any{"runId": runID, "address": addr, "backup": map[string]any{"kind": "file"}})
	if status != 200 || out["wallet"].(map[string]any)["address"] != addr || out["wallet"].(map[string]any)["backupKind"] != "file" {
		t.Fatalf("recover finish: %d %v", status, out)
	}
	if h.data["wallet"][0]["backupBlob"] != nil {
		t.Fatal("a file backup should leave nothing stored")
	}

	// The old device share no longer signs with the app; the new one does.
	_, out = c.do("POST", "/wallet/send", map[string]any{"chain": "base-sepolia", "to": bob, "value": "0.01"})
	oldRun, err := mpc.StartSign(context.Background(), planOf(t, out), device)
	if err != nil {
		t.Fatal(err)
	}
	oldRun.Wait(context.Background(), 5*time.Second)
	if status, _ := c.do("POST", "/wallet/run", map[string]any{"runId": out["runId"], "messages": oldRun.Take()}); status != 400 {
		t.Fatalf("the app accepted messages from the old device share: %d", status)
	}
	oldRun.Close()
	if n := len(h.data["wallet_tx"]); h.data["wallet_tx"][n-1]["status"] != "failed" {
		t.Fatal("the refused send should be marked failed")
	}
	if status, out := c.send(fresh[mpc.Device], bob, "0.01"); status != 200 {
		t.Fatalf("send after recovery: %d %v", status, out)
	}
	if len(h.chain.sent) != 3 {
		t.Fatalf("sent %d transactions, want 3", len(h.chain.sent))
	}
}

func TestDailyLimit(t *testing.T) {
	s, h := newService(t, Config{PerTransactionLimit: "0.03", DailyLimit: "0.05"})
	c := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1", StepUpFresh: true}}
	_, device, _ := c.createWallet("base-sepolia")
	if status, out := c.send(device, bob, "0.03"); status != 200 {
		t.Fatalf("first send: %d %v", status, out)
	}
	status, out := c.send(device, bob, "0.03")
	if status != 403 || errCode(out) != "daily_limit_reached" || out["remaining"] != "0.02" {
		t.Fatalf("over the day: %d %v", status, out)
	}
	// A send that is cancelled stops counting.
	_, out = c.do("POST", "/wallet/send", map[string]any{"chain": "base-sepolia", "to": bob, "value": "0.02"})
	c.do("POST", "/wallet/cancel", map[string]any{"runId": out["runId"]})
	if status, out := c.send(device, bob, "0.02"); status != 200 {
		t.Fatalf("after cancel: %d %v", status, out)
	}
	h.advance(24*time.Hour + time.Second)
	if status, out := c.send(device, bob, "0.03"); status != 200 {
		t.Fatalf("next day: %d %v", status, out)
	}
}

func TestSendChecks(t *testing.T) {
	s, h := newService(t, Config{})
	c := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1", StepUpFresh: true}}
	if status, out := c.do("POST", "/wallet/send", map[string]any{"chain": "base-sepolia", "to": bob, "value": "0.01"}); status != 404 || errCode(out) != "wallet_not_found" {
		t.Fatalf("no wallet: %d %v", status, out)
	}
	addr, _, _ := c.createWallet("base-sepolia")
	for _, tc := range []struct{ chain, to, value, code string }{
		{"ethereum", bob, "0.01", "chain_not_enabled"},
		{"base-sepolia", "0x1234", "0.01", "invalid_address"},
		{"base-sepolia", addr, "0.01", "invalid_address"},
		{"base-sepolia", "0x0000000000000000000000000000000000000000", "0.01", "invalid_address"},
		{"base-sepolia", bob, "0", "invalid_amount"},
		{"base-sepolia", bob, "-1", "invalid_amount"},
		{"base-sepolia", bob, "0.0000000000000000001", "invalid_amount"},
		{"base-sepolia", bob, "11", "insufficient_funds"},
	} {
		cfgDaily := tc.code == "insufficient_funds"
		if cfgDaily {
			s.daily, s.perTx = eth("100"), eth("100")
		}
		status, out := c.do("POST", "/wallet/send", map[string]any{"chain": tc.chain, "to": tc.to, "value": tc.value})
		if errCode(out) != tc.code || status < 400 {
			t.Errorf("%+v: %d %v", tc, status, out)
		}
	}
	h.chain.down = true
	if status, out := c.do("POST", "/wallet/send", map[string]any{"chain": "base-sepolia", "to": bob, "value": "0.01"}); status != 502 || errCode(out) != "rpc_failed" {
		t.Fatalf("rpc down: %d %v", status, out)
	}
	if n := len(h.data["wallet_tx"]); n != 0 {
		t.Fatalf("refused sends left %d records", n)
	}
}

func TestRunsBelongToTheirSession(t *testing.T) {
	s, _ := newService(t, Config{})
	c := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1"}}
	_, out := c.do("POST", "/wallet/create", map[string]any{"chain": "base-sepolia"})
	runID := out["runId"]
	other := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s2"}}
	if status, out := other.do("POST", "/wallet/run", map[string]any{"runId": runID, "messages": []any{}}); status != 404 || errCode(out) != "run_not_found" {
		t.Fatalf("other session: %d %v", status, out)
	}
	stranger := &caller{t: t, s: s, p: Principal{UserID: "u2", SessionID: "s1"}}
	if status, _ := stranger.do("POST", "/wallet/create/finish", map[string]any{"runId": runID, "address": "0x", "backup": map[string]any{"kind": "file"}}); status != 404 {
		t.Fatalf("other user: %d", status)
	}
	if status, out := c.do("POST", "/wallet/create", map[string]any{"chain": "base-sepolia"}); status != 409 || errCode(out) != "wallet_busy" {
		t.Fatalf("second create while running: %d %v", status, out)
	}
	if status, out := c.do("POST", "/wallet/create/finish", map[string]any{"runId": runID, "address": "0x", "backup": map[string]any{"kind": "file"}}); status != 409 || errCode(out) != "run_not_finished" {
		t.Fatalf("early finish: %d %v", status, out)
	}
	// A forged message is refused and ends the run.
	forged, _ := json.Marshal(map[string]any{"from": map[string]any{"id": "app", "moniker": "app"}, "type": "x"})
	if status, _ := c.do("POST", "/wallet/run", map[string]any{"runId": runID, "messages": []json.RawMessage{forged}}); status != 400 {
		t.Fatalf("forged message: %d", status)
	}
	if status, _ := c.do("POST", "/wallet/run", map[string]any{"runId": runID, "messages": []any{}}); status != 404 {
		t.Fatal("the run should be gone")
	}
	if status, _ := (&caller{t: t, s: s}).do("GET", "/wallets", nil); status != 401 {
		t.Fatal("no principal must be refused")
	}
}

func TestSealedShares(t *testing.T) {
	s, h := newService(t, Config{})
	c := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1"}}
	c.createWallet("base-sepolia")
	w := copyRow(h.data["wallet"][0])
	if _, err := s.openShare(context.Background(), w); err != nil {
		t.Fatal(err)
	}
	moved := copyRow(w)
	moved["userId"] = "u2"
	if _, err := s.openShare(context.Background(), moved); err == nil {
		t.Fatal("a share moved to another user opened")
	}
	other, _ := New(Config{WalletKey: strings.Repeat("k", 32), Chains: s.cfg.Chains}, h)
	if _, err := other.openShare(context.Background(), w); err == nil || !strings.Contains(err.Error(), "KINGSAUTH_WALLET_KEY") {
		t.Fatalf("another wallet key: %v", err)
	}
}

func TestConfig(t *testing.T) {
	h := &testHost{data: map[string][]hostapi.Row{}}
	ok := map[string]ChainConfig{"base-sepolia": {RPCURL: "https://rpc.example.com"}}
	for _, tc := range []struct {
		cfg   Config
		field string
	}{
		{Config{Chains: ok}, "wallets.walletKey"},
		{Config{WalletKey: "short", Chains: ok}, "wallets.walletKey"},
		{Config{WalletKey: walletKey}, "wallets.chains"},
		{Config{WalletKey: walletKey, Chains: map[string]ChainConfig{"base": {RPCURL: "https://rpc.example.com"}}}, "wallets.chains.base"},
		{Config{WalletKey: walletKey, Chains: map[string]ChainConfig{"nope": {RPCURL: "https://rpc.example.com"}}}, "wallets.chains.nope"},
		{Config{WalletKey: walletKey, Chains: map[string]ChainConfig{"base-sepolia": {RPCURL: "http://rpc.example.com"}}}, "wallets.chains.base-sepolia.rpcUrl"},
		{Config{WalletKey: walletKey, Chains: ok, DailyLimit: "abc"}, "wallets.dailyLimit"},
		{Config{WalletKey: walletKey, Chains: ok, PerTransactionLimit: "2"}, "wallets.perTransactionLimit"},
	} {
		_, err := New(tc.cfg, h)
		ce, isCE := err.(*ConfigError)
		if !isCE || ce.Field != tc.field {
			t.Errorf("%+v: %v, want %s", tc.cfg, err, tc.field)
		}
	}
	if _, err := New(Config{WalletKey: walletKey, Chains: map[string]ChainConfig{"base-sepolia": {RPCURL: "http://localhost:8545"}}}, h); err != nil {
		t.Fatalf("localhost RPC: %v", err)
	}
}

func TestUnits(t *testing.T) {
	for in, want := range map[string]string{
		"1": "1000000000000000000", "0.01": "10000000000000000", ".5": "500000000000000000",
		"0.000000000000000001": "1", "12.340": "12340000000000000000", "007": "7000000000000000000",
	} {
		n, err := ParseUnits(in)
		if err != nil || n.String() != want {
			t.Errorf("ParseUnits(%q) = %v, %v", in, n, err)
		}
	}
	for _, bad := range []string{"", ".", "1.2.3", "-1", "1e5", "0x10", "1,5", " ", "0.0000000000000000001"} {
		if _, err := ParseUnits(bad); err == nil {
			t.Errorf("ParseUnits(%q) passed", bad)
		}
	}
	for in, want := range map[string]string{"1000000000000000000": "1", "10000000000000000": "0.01", "1": "0.000000000000000001", "0": "0"} {
		if got := FormatUnits(bigOf(in)); got != want {
			t.Errorf("FormatUnits(%s) = %s", in, got)
		}
	}
}
