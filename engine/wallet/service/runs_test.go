package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
	"github.com/kingsauth/kingsauth/engine/wallet/mpc"
)

// Several server processes (or serverless calls) share one store and
// nothing else. Every request goes to the next process, so every step of
// every run is rebuilt from the store by a process that did not start it.
func TestStepsMoveBetweenProcesses(t *testing.T) {
	s1, h := newService(t, Config{})
	s2, err := New(s1.cfg, h)
	if err != nil {
		t.Fatal(err)
	}
	s3, _ := New(s1.cfg, h)
	c := &caller{t: t, s: s1, p: Principal{UserID: "u1", SessionID: "s1", StepUpFresh: true}, procs: []*Service{s1, s2, s3}}
	addr, device, backup := c.createWallet("base-sepolia")
	if status, out := c.send(device, bob, "0.01"); status != 200 {
		t.Fatalf("send across processes: %d %v", status, out)
	}
	// Recovery: the client holds backup and the new device.
	status, out := c.do("POST", "/wallet/recover", map[string]any{"chain": "base-sepolia"})
	if status != 200 {
		t.Fatalf("recover: %d %v", status, out)
	}
	run, err := mpc.StartReshare(context.Background(), planOf(t, out), []*mpc.Share{backup}, mpc.Device, mpc.Backup)
	if err != nil {
		t.Fatal(err)
	}
	defer run.Close()
	runID := out["runId"].(string)
	c.drive(runID, run)
	status, out = c.do("POST", "/wallet/recover/finish", map[string]any{"runId": runID, "address": addr, "backup": map[string]any{"kind": "file"}})
	if status != 200 {
		t.Fatalf("recover finish: %d %v", status, out)
	}
	if status, out := c.send(run.Shares()[mpc.Device], bob, "0.01"); status != 200 {
		t.Fatalf("send after recovery: %d %v", status, out)
	}
	if n := len(h.data[runModel]); n != 0 {
		t.Fatalf("%d runs left in the store", n)
	}
}

// Run state in the store is sealed with the wallet key: no seed, plan or
// message can be read from the database.
func TestRunStateIsSealed(t *testing.T) {
	s, h := newService(t, Config{})
	c := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1"}}
	status, out := c.do("POST", "/wallet/create", map[string]any{"chain": "base-sepolia"})
	if status != 200 {
		t.Fatal(status, out)
	}
	row := h.data[runModel][0]
	state := rowString(row, "state")
	if !strings.HasPrefix(state, sealPrefixV2) || strings.Contains(state, "seed") || strings.Contains(state, out["plan"].(map[string]any)["base"].(string)) {
		t.Fatalf("state is not sealed: %.80s", state)
	}
	if got := rowTime(row, "expiresAt").Sub(h.Now()); got != 3*time.Minute {
		t.Fatalf("expiry %v", got)
	}
	// Another wallet key cannot open it, and a row moved to another
	// session does not open either.
	other, _ := New(Config{WalletKey: strings.Repeat("z", 40), Chains: s.cfg.Chains, BasePath: "/api/auth"}, h)
	if _, err := other.openRun(row); err == nil {
		t.Fatal("opened with another wallet key")
	}
	moved := copyRow(row)
	moved["sessionId"] = "s2"
	if _, err := s.openRun(moved); err == nil {
		t.Fatal("opened after moving to another session")
	}
	// A second process sees the run as busy, and the owner can cancel it
	// from there.
	s2, _ := New(s.cfg, h)
	c2 := &caller{t: t, s: s2, p: c.p}
	if status, out := c2.do("POST", "/wallet/create", map[string]any{"chain": "base-sepolia"}); status != 409 || errCode(out) != "wallet_busy" {
		t.Fatalf("busy across processes: %d %v", status, out)
	}
	c2.do("POST", "/wallet/cancel", map[string]any{"runId": out["runId"]})
	if len(h.data[runModel]) != 0 {
		t.Fatal("cancel did not remove the run")
	}
}

// Two processes answering the same step: only the one that moves the
// version on may send its answer; the other is refused and sends nothing.
func TestOneAnswerPerStep(t *testing.T) {
	s1, h := newService(t, Config{})
	s2, _ := New(s1.cfg, h)
	pr := &Principal{UserID: "u1", SessionID: "s1"}
	c := &caller{t: t, s: s1, p: *pr}
	_, out := c.do("POST", "/wallet/create", map[string]any{"chain": "base-sepolia"})
	runID := out["runId"].(string)
	client, _ := mpc.StartKeygen(context.Background(), planOf(t, out), mpc.Device, mpc.Backup)
	defer client.Close()
	client.Wait(context.Background(), 2*time.Second)
	first := client.Take()

	// Process 2 picks the run up (rebuilt at version 0) ...
	p2, resp := s2.loadRun(context.Background(), runID, pr, "")
	if resp != nil {
		t.Fatal(resp.Body)
	}
	// ... while process 1 answers the step.
	status, res := c.do("POST", "/wallet/run", map[string]any{"runId": runID, "messages": first, "waitMs": 500})
	if status != 200 {
		t.Fatal(status, res)
	}
	// Process 2's answer to the same step is refused by the store.
	err := s2.commitStep(context.Background(), p2, nil, []json.RawMessage{json.RawMessage(`{}`)})
	p2.release()
	if !errors.Is(err, hostapi.ErrNotFound) {
		t.Fatalf("second answer to one step: %v", err)
	}
	// And a request to process 2 now rebuilds from the store and goes on.
	c2 := &caller{t: t, s: s2, p: *pr}
	if status, res := c2.do("POST", "/wallet/run", map[string]any{"runId": runID, "messages": []any{}, "waitMs": 100}); status != 200 {
		t.Fatal(status, res)
	}
}

func TestExpiredRunsAreSwept(t *testing.T) {
	s, h := newService(t, Config{})
	c := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1"}}
	_, out := c.do("POST", "/wallet/create", map[string]any{"chain": "base-sepolia"})
	h.advance(3*time.Minute + time.Second)
	if status, res := c.do("POST", "/wallet/run", map[string]any{"runId": out["runId"], "messages": []any{}}); status != 404 || errCode(res) != "run_not_found" {
		t.Fatalf("expired run: %d %v", status, res)
	}
	h.advance(sweepEvery)
	c.do("GET", "/wallets", nil)
	if len(h.data[runModel]) != 0 || len(s.live) != 0 {
		t.Fatal("expired run was not swept")
	}
}
