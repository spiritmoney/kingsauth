// Package anviltest runs a local chain for tests: anvil with the audited
// contracts the smart accounts use put at their published addresses, and
// a small stand-in bundler that sends user operations through the
// EntryPoint the way a real bundler does.
//
// With KINGSAUTH_FORK_RPC set to a Base Sepolia RPC address, anvil forks
// that chain instead, and the contracts are the ones already deployed
// there: nothing is put in place.
//
// Tests that use it skip when anvil is not installed.
package anviltest

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
	"github.com/kingsauth/kingsauth/engine/wallet/evm"
	"github.com/kingsauth/kingsauth/engine/wallet/safe"
)

// Chain is a running anvil.
type Chain struct {
	URL    string
	ID     uint64
	Forked bool
	t      testing.TB
}

// Funder is anvil's first account, unlocked.
const Funder = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"

func anvilPath() string {
	if p, err := exec.LookPath("anvil"); err == nil {
		return p
	}
	home, _ := os.UserHomeDir()
	for _, p := range []string{filepath.Join(home, ".foundry/bin/anvil"), filepath.Join(home, ".local/bin/anvil")} {
		if _, err := os.Stat(p); err == nil {
			return p
		}
	}
	return ""
}

func freePort() int {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}

// Start runs anvil as Base Sepolia (chain 84532) for the test.
func Start(t testing.TB) *Chain { return StartAs(t, 84532) }

// StartAs runs anvil as the given chain id. Forked, the chain is whatever
// KINGSAUTH_FORK_RPC serves, and tests for another chain id skip.
func StartAs(t testing.TB, chainID uint64) *Chain {
	t.Helper()
	bin := anvilPath()
	if bin == "" {
		t.Skip("anvil is not installed (https://book.getfoundry.sh)")
	}
	port := freePort()
	args := []string{"--port", fmt.Sprint(port), "--silent"}
	fork := os.Getenv("KINGSAUTH_FORK_RPC")
	if fork != "" {
		args = append(args, "--fork-url", fork)
	} else {
		args = append(args, "--chain-id", fmt.Sprint(chainID), "--base-fee", "1000000000")
	}
	// Extra flags for anvil, for trying another hardfork, for example:
	// KINGSAUTH_ANVIL_ARGS="--hardfork prague".
	extra := strings.Fields(os.Getenv("KINGSAUTH_ANVIL_ARGS"))
	// Pin the hardfork on a local chain. Without it, newer anvil versions pick
	// the hardfork of the chain id (Ethereum Sepolia's id gets one that is too
	// old for the Safe contracts, and account creation fails with AA13). Not
	// on OP Stack chains (Base and friends): anvil runs those in its OP mode,
	// where "cancun" is not a hardfork name and it refuses to start.
	opStack := map[uint64]bool{10: true, 8453: true, 84532: true, 11155420: true}
	if fork == "" && !opStack[chainID] && !strings.Contains(strings.Join(extra, " "), "--hardfork") {
		args = append(args, "--hardfork", "cancun")
	}
	args = append(args, extra...)
	cmd := exec.Command(bin, args...)
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = cmd.Process.Kill(); _ = cmd.Wait() })
	c := &Chain{URL: fmt.Sprintf("http://127.0.0.1:%d", port), Forked: fork != "", t: t}
	for i := 0; ; i++ {
		var id string
		if err := c.try("eth_chainId", &id); err == nil {
			n, _ := new(big.Int).SetString(strings.TrimPrefix(id, "0x"), 16)
			c.ID = n.Uint64()
			break
		}
		if i > 600 { // a minute: CI machines running other packages' tests can be slow
			t.Fatal("anvil did not start")
		}
		time.Sleep(100 * time.Millisecond)
	}
	if c.Forked && c.ID != chainID {
		t.Skipf("this test needs chain %d; KINGSAUTH_FORK_RPC serves %d", chainID, c.ID)
	}
	if !c.Forked {
		c.putContracts()
	}
	return c
}

func (c *Chain) putContracts() {
	_, file, _, _ := runtime.Caller(0)
	raw, err := os.ReadFile(filepath.Join(filepath.Dir(file), "testdata", "contracts.json"))
	if err != nil {
		c.t.Fatal(err)
	}
	var codes map[string]string
	if err := json.Unmarshal(raw, &codes); err != nil {
		c.t.Fatal(err)
	}
	for a, code := range codes {
		c.Call("anvil_setCode", nil, a, code)
	}
}

func (c *Chain) try(method string, out any, params ...any) error {
	if params == nil {
		params = []any{}
	}
	body, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
	res, err := http.Post(c.URL, "application/json", bytes.NewReader(body))
	if err != nil {
		return err
	}
	defer res.Body.Close()
	var r struct {
		Result json.RawMessage `json:"result"`
		Error  *struct {
			Message string `json:"message"`
			Data    any    `json:"data"`
		} `json:"error"`
	}
	if err := json.NewDecoder(res.Body).Decode(&r); err != nil {
		return err
	}
	if r.Error != nil {
		return fmt.Errorf("%s: %s %v", method, r.Error.Message, r.Error.Data)
	}
	if out != nil {
		return json.Unmarshal(r.Result, out)
	}
	return nil
}

// Call makes one JSON-RPC call and fails the test on an error.
func (c *Chain) Call(method string, out any, params ...any) {
	c.t.Helper()
	if err := c.try(method, out, params...); err != nil {
		c.t.Fatal(err)
	}
}

// EthCall reads from a contract.
func (c *Chain) EthCall(to [20]byte, data []byte) ([]byte, error) {
	var h string
	err := c.try("eth_call", &h, map[string]string{"to": evm.ChecksumAddress(to), "data": "0x" + hex.EncodeToString(data)}, "latest")
	if err != nil {
		return nil, err
	}
	return hex.DecodeString(strings.TrimPrefix(h, "0x"))
}

// Balance is an address's native balance.
func (c *Chain) Balance(a [20]byte) *big.Int {
	var h string
	c.Call("eth_getBalance", &h, evm.ChecksumAddress(a), "latest")
	n, _ := new(big.Int).SetString(strings.TrimPrefix(h, "0x"), 16)
	return n
}

// SetBalance gives an address native coin.
func (c *Chain) SetBalance(a [20]byte, wei *big.Int) {
	c.Call("anvil_setBalance", nil, evm.ChecksumAddress(a), "0x"+wei.Text(16))
}

// SendAs sends a transaction from any address (anvil impersonates it).
func (c *Chain) SendAs(from, to [20]byte, data []byte) bool {
	c.t.Helper()
	c.Call("anvil_impersonateAccount", nil, evm.ChecksumAddress(from))
	var h string
	if err := c.try("eth_sendTransaction", &h, map[string]string{
		"from": evm.ChecksumAddress(from), "to": evm.ChecksumAddress(to), "data": "0x" + hex.EncodeToString(data), "gas": "0x7a120",
	}); err != nil {
		return false
	}
	return c.Mined(h)
}

// Code is the runtime code at an address.
func (c *Chain) Code(a [20]byte) []byte {
	var h string
	c.Call("eth_getCode", &h, evm.ChecksumAddress(a), "latest")
	b, _ := hex.DecodeString(strings.TrimPrefix(h, "0x"))
	return b
}

// SendOps sends user operations through the EntryPoint from the funder,
// as a bundler would, and reports whether the transaction succeeded.
func (c *Chain) SendOps(ops ...*safe.UserOp) (txHash string, ok bool) {
	c.t.Helper()
	funder, _ := evm.ParseAddress(Funder)
	data := safe.HandleOpsCall(ops, funder)
	if err := c.try("eth_sendTransaction", &txHash, map[string]string{
		"from": Funder, "to": evm.ChecksumAddress(safe.EntryPoint), "data": "0x" + hex.EncodeToString(data), "gas": "0x1e8480",
	}); err != nil {
		c.t.Logf("handleOps: %v", err)
		return "", false
	}
	if c.Mined(txHash) {
		return txHash, true
	}
	// Say why it failed: replay the call, whose error carries the revert reason.
	var out string
	err := c.try("eth_call", &out, map[string]string{
		"from": Funder, "to": evm.ChecksumAddress(safe.EntryPoint), "data": "0x" + hex.EncodeToString(data), "gas": "0x1e8480",
	}, "latest")
	c.t.Logf("handleOps reverted: %v", err)
	return txHash, false
}

// Mined waits for a transaction's receipt and reports its status.
func (c *Chain) Mined(txHash string) bool {
	c.t.Helper()
	for range 100 {
		var rcpt *struct {
			Status string `json:"status"`
		}
		c.Call("eth_getTransactionReceipt", &rcpt, txHash)
		if rcpt != nil {
			return rcpt.Status == "0x1"
		}
		time.Sleep(20 * time.Millisecond)
	}
	c.t.Fatalf("transaction %s was not mined", txHash)
	return false
}

// Bundler is a stand-in for an ERC-4337 bundler over JSON-RPC, backed by
// the anvil chain. It estimates gas with fixed, generous limits, sends
// each operation at once with handleOps, and keeps receipts.
type Bundler struct {
	*httptest.Server
	c        *Chain
	mu       sync.Mutex
	receipts map[string]map[string]any
	Sent     []safe.JSON
	// Fail makes eth_sendUserOperation answer with this error.
	Fail string
	// Keep makes eth_sendUserOperation record operations without running
	// them, for operations that need contracts the chain does not have
	// (such as a paymaster).
	Keep bool
}

// NewBundler starts the bundler for a chain.
func NewBundler(c *Chain) *Bundler {
	b := &Bundler{c: c, receipts: map[string]map[string]any{}}
	b.Server = httptest.NewServer(http.HandlerFunc(b.serve))
	c.t.Cleanup(b.Close)
	return b
}

func (b *Bundler) serve(w http.ResponseWriter, r *http.Request) {
	raw, _ := io.ReadAll(r.Body)
	var req struct {
		ID     any               `json:"id"`
		Method string            `json:"method"`
		Params []json.RawMessage `json:"params"`
	}
	_ = json.Unmarshal(raw, &req)
	reply := func(result any, errMsg string) {
		out := map[string]any{"jsonrpc": "2.0", "id": req.ID}
		if errMsg != "" {
			out["error"] = map[string]any{"code": -32500, "message": errMsg}
		} else {
			out["result"] = result
		}
		_ = json.NewEncoder(w).Encode(out)
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	switch req.Method {
	case "eth_supportedEntryPoints":
		reply([]string{evm.ChecksumAddress(safe.EntryPoint)}, "")
	case "eth_chainId":
		reply(fmt.Sprintf("0x%x", b.c.ID), "")
	case "eth_estimateUserOperationGas":
		var j safe.JSON
		_ = json.Unmarshal(req.Params[0], &j)
		verify := "0x7a120" // 500k covers deployment
		if j.Factory == "" {
			verify = "0x249f0"
		}
		out := map[string]string{"preVerificationGas": "0xc350", "verificationGasLimit": verify, "callGasLimit": "0x30d40"}
		if j.Paymaster != "" {
			out["paymasterVerificationGasLimit"], out["paymasterPostOpGasLimit"] = "0x186a0", "0x186a0"
		}
		reply(out, "")
	case "eth_sendUserOperation":
		if b.Fail != "" {
			reply(nil, b.Fail)
			return
		}
		var j safe.JSON
		if err := json.Unmarshal(req.Params[0], &j); err != nil {
			reply(nil, "bad operation")
			return
		}
		op, err := safe.FromJSON(j)
		if err != nil || len(op.Signature) == 0 {
			reply(nil, "bad operation")
			return
		}
		b.Sent = append(b.Sent, j)
		h := op.Hash(b.c.ID)
		hash := "0x" + hex.EncodeToString(h[:])
		if b.Keep {
			reply(hash, "")
			return
		}
		tx, ok := b.c.SendOps(op)
		if tx == "" {
			reply(nil, "AA: the EntryPoint refused the operation")
			return
		}
		b.receipts[hash] = map[string]any{"userOpHash": hash, "success": ok, "receipt": map[string]any{"transactionHash": tx}}
		reply(hash, "")
	case "eth_getUserOperationReceipt":
		var h string
		_ = json.Unmarshal(req.Params[0], &h)
		if rc, ok := b.receipts[strings.ToLower(h)]; ok {
			reply(rc, "")
		} else {
			reply(nil, "")
		}
	default:
		reply(nil, "no such method")
	}
}

// HTTP is a hostapi.HTTPClient that makes real requests, so a service
// under test reaches the chain and the bundler.
type HTTP struct{}

func (HTTP) Do(ctx context.Context, r hostapi.HTTPRequest) (hostapi.HTTPResponse, error) {
	req, err := http.NewRequestWithContext(ctx, r.Method, r.URL, strings.NewReader(r.Body))
	if err != nil {
		return hostapi.HTTPResponse{}, err
	}
	for k, v := range r.Headers {
		req.Header.Set(k, v)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return hostapi.HTTPResponse{}, err
	}
	defer res.Body.Close()
	b, err := io.ReadAll(res.Body)
	return hostapi.HTTPResponse{Status: res.StatusCode, Body: string(b)}, err
}
