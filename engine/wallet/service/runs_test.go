package service

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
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

// ----- replay safety -----

// startedSend makes a wallet, asks for a send and gets the first answer of
// the app party, so the stored run has a seed, client messages and answers.
func startedSend(t *testing.T) (c *caller, s *Service, h *testHost, runID string, device *mpc.Share) {
	t.Helper()
	s, h = newService(t, Config{})
	c = &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1", StepUpFresh: true}}
	_, device, _ = c.createWallet("base-sepolia")
	status, out := c.do("POST", "/wallet/send", map[string]any{"chain": "base-sepolia", "to": bob, "value": "0.01"})
	if status != 200 {
		t.Fatalf("send: %d %v", status, out)
	}
	runID = out["runId"].(string)
	client, err := mpc.StartSign(context.Background(), planOf(t, out), device)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(client.Close)
	client.Wait(context.Background(), 2*time.Second)
	status, res := c.do("POST", "/wallet/run", map[string]any{"runId": runID, "messages": nonNil(client.Take()), "waitMs": 2000})
	if status != 200 || len(res["messages"].([]any)) == 0 {
		t.Fatalf("first step: %d %v", status, res)
	}
	if len(h.data[runModel]) != 1 {
		t.Fatal("no run in the store")
	}
	return
}

// tamper rewrites the stored state of the run, sealed again with the
// wallet key, as a bug or an attacker who holds the key could.
func tamper(t *testing.T, s *Service, h *testHost, change func(*runState)) {
	t.Helper()
	row := h.data[runModel][0]
	st, err := s.openRun(row)
	if err != nil {
		t.Fatal(err)
	}
	change(&st)
	p := &pending{id: rowString(row, "id"), kind: rowString(row, "kind"), userID: rowString(row, "userId"),
		sessionID: rowString(row, "sessionId"), chain: rowString(row, "chain"), state: st}
	sealed, err := s.sealRun(p)
	if err != nil {
		t.Fatal(err)
	}
	row["state"] = sealed
}

var base64Run = regexp.MustCompile(`"[A-Za-z0-9+/]{20,}={0,2}"`)

// changeMessage alters the first long value of a protocol message.
func changeMessage(m json.RawMessage) json.RawMessage {
	out := base64Run.ReplaceAllFunc(m, func(v []byte) []byte {
		v = append([]byte(nil), v...)
		if v[1] == 'A' {
			v[1] = 'B'
		} else {
			v[1] = 'A'
		}
		return v
	})
	return json.RawMessage(out)
}

// mustAbort sends the next step to a process that has never seen the run
// and checks it ends the run for good: no answer, no signature, no seed.
func mustAbort(t *testing.T, s *Service, h *testHost) {
	t.Helper()
	s2, err := New(s.cfg, h)
	if err != nil {
		t.Fatal(err)
	}
	row := h.data[runModel][0]
	c := &caller{t: t, s: s2, p: Principal{UserID: "u1", SessionID: "s1", StepUpFresh: true}}
	status, res := c.do("POST", "/wallet/run", map[string]any{"runId": row["id"], "messages": []any{}, "waitMs": 200})
	if status != 409 || errCode(res) != "run_conflict" || res["messages"] != nil {
		t.Fatalf("a changed history was not refused: %d %v", status, res)
	}
	if len(h.data[runModel]) != 0 {
		t.Fatal("the run and its seed are still in the store")
	}
	if status, res := c.do("POST", "/wallet/send/finish", map[string]any{"runId": row["id"]}); status == 200 || res["transactionId"] != nil {
		t.Fatalf("finished after an abort: %d %v", status, res)
	}
	var aborted bool
	for _, a := range h.data["audit_event"] {
		aborted = aborted || rowString(a, "type") == "wallet.run.aborted"
	}
	if !aborted {
		t.Fatal("the abort is not in the audit log")
	}
	for _, tx := range h.data["wallet_tx"] {
		if rowString(tx, "status") != "failed" {
			t.Fatalf("transaction left as %q", rowString(tx, "status"))
		}
	}
}

func TestReplayAbortsOnAnotherDigest(t *testing.T) {
	_, s, h, _, _ := startedSend(t)
	tamper(t, s, h, func(st *runState) {
		d := []byte(st.Plan.Digest)
		if d[0] == 'a' {
			d[0] = 'b'
		} else {
			d[0] = 'a'
		}
		st.Plan.Digest = string(d)
	})
	mustAbort(t, s, h)
}

func TestReplayAbortsOnAnotherSignerSet(t *testing.T) {
	_, s, h, _, _ := startedSend(t)
	tamper(t, s, h, func(st *runState) { st.Plan.Signers = []string{"app", "backup"} })
	mustAbort(t, s, h)
}

func TestReplayAbortsOnChangedMessage(t *testing.T) {
	// The stored message changes but its hash does not.
	_, s, h, _, _ := startedSend(t)
	tamper(t, s, h, func(st *runState) {
		st.In[0] = append(json.RawMessage(nil), st.In[0]...)
		st.In[0] = changeMessage(st.In[0])
	})
	mustAbort(t, s, h)
}

func TestReplayAbortsOnRewrittenHistory(t *testing.T) {
	// Message and hash both change, as if someone rewrote the record.
	_, s, h, _, _ := startedSend(t)
	tamper(t, s, h, func(st *runState) {
		m := changeMessage(st.In[0])
		st.In[0] = m
		st.InHash[0] = fullHash(m)
		st.InChain = chainNext("", st.InHash[0])
	})
	mustAbort(t, s, h)
}

func TestReplayAbortsOnDroppedOrReorderedMessages(t *testing.T) {
	_, s, h, _, _ := startedSend(t)
	tamper(t, s, h, func(st *runState) {
		st.In, st.InHash = st.In[:0], st.InHash[:0]
	})
	mustAbort(t, s, h)
}

func TestSeedIsBoundToItsRun(t *testing.T) {
	seed := []byte("0123456789abcdef0123456789abcdef")
	plan := mpc.Plan{Op: mpc.OpSign, Digest: strings.Repeat("ab", 32), Signers: []string{"device", "app"}, Address: bob}
	base := runSeed(seed, "r1", "u1", "send", "base-sepolia", "w1", plan)
	vary := map[string][]byte{}
	vary["id"] = runSeed(seed, "r2", "u1", "send", "base-sepolia", "w1", plan)
	vary["user"] = runSeed(seed, "r1", "u2", "send", "base-sepolia", "w1", plan)
	vary["kind"] = runSeed(seed, "r1", "u1", "recover", "base-sepolia", "w1", plan)
	vary["chain"] = runSeed(seed, "r1", "u1", "send", "ethereum-sepolia", "w1", plan)
	vary["wallet"] = runSeed(seed, "r1", "u1", "send", "base-sepolia", "w2", plan)
	p := plan
	p.Digest = strings.Repeat("cd", 32)
	vary["digest"] = runSeed(seed, "r1", "u1", "send", "base-sepolia", "w1", p)
	p = plan
	p.Signers = []string{"device", "backup"}
	vary["signers"] = runSeed(seed, "r1", "u1", "send", "base-sepolia", "w1", p)
	for k, v := range vary {
		if string(v) == string(base) {
			t.Errorf("the seed does not depend on the %s", k)
		}
	}
	// Order of signers does not matter: it is the set.
	p = plan
	p.Signers = []string{"app", "device"}
	if string(runSeed(seed, "r1", "u1", "send", "base-sepolia", "w1", p)) != string(base) {
		t.Error("the seed depends on the order of signers")
	}
}

func TestSeedIsGoneWhenARunEnds(t *testing.T) {
	c, s, h, runID, _ := startedSend(t)
	if status, _ := c.do("POST", "/wallet/cancel", map[string]any{"runId": runID}); status != 200 {
		t.Fatal("cancel")
	}
	if len(h.data[runModel]) != 0 || len(s.live) != 0 {
		t.Fatal("a cancelled run left its seed behind")
	}
}
