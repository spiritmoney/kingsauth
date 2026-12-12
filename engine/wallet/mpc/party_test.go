package mpc

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"math/big"
	"strings"
	"testing"
	"time"

	"github.com/kingsauth/kingsauth/engine/wallet/evm"
)

// pump plays the app's server between two sides: it moves each side's
// outbox to the other until both are done, as JSON bytes only.
func pump(t *testing.T, a, b *Run) {
	t.Helper()
	ctx := context.Background()
	deadline := time.Now().Add(2 * time.Minute)
	for !(a.Done() && b.Done()) {
		if time.Now().After(deadline) {
			t.Fatal("run did not finish")
		}
		for _, pair := range [][2]*Run{{a, b}, {b, a}} {
			from, to := pair[0], pair[1]
			from.Wait(ctx, 20*time.Millisecond)
			if err := from.Err(); err != nil {
				t.Fatal(err)
			}
			for _, m := range from.Take() {
				wire, _ := json.Marshal(m) // through the network
				var back json.RawMessage
				json.Unmarshal(wire, &back)
				if err := to.Deliver(back); err != nil {
					t.Fatal(err)
				}
			}
		}
	}
}

func newPlan(t *testing.T, op Op) Plan {
	t.Helper()
	base, err := NewBase()
	if err != nil {
		t.Fatal(err)
	}
	return Plan{Op: op, Base: base}
}

func distributedKeygen(t *testing.T) (device, app, backup *Share) {
	t.Helper()
	plan := newPlan(t, OpKeygen)
	server, err := StartKeygen(context.Background(), plan, App)
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	client, err := StartKeygen(context.Background(), plan, Device, Backup)
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	pump(t, server, client)
	s, c := server.Shares(), client.Shares()
	if len(s) != 1 || len(c) != 2 {
		t.Fatalf("shares: server %d, client %d", len(s), len(c))
	}
	if s[App].Address() != c[Device].Address() || c[Backup].Address() != c[Device].Address() {
		t.Fatal("sides disagree on the address")
	}
	return c[Device], s[App], c[Backup]
}

func distributedSign(t *testing.T, digest [32]byte, server, client *Share) evm.Signature {
	t.Helper()
	plan := Plan{Op: OpSign, Digest: hex.EncodeToString(digest[:]), Signers: []string{server.Party().String(), client.Party().String()},
		Address: evm.ChecksumAddress(server.Address())}
	sr, err := StartSign(context.Background(), plan, server)
	if err != nil {
		t.Fatal(err)
	}
	defer sr.Close()
	cr, err := StartSign(context.Background(), plan, client)
	if err != nil {
		t.Fatal(err)
	}
	defer cr.Close()
	pump(t, sr, cr)
	a, err1 := sr.Signature()
	b, err2 := cr.Signature()
	if err1 != nil || err2 != nil || a.R.Cmp(b.R) != 0 || a.S.Cmp(b.S) != 0 {
		t.Fatalf("signatures: %v %v", err1, err2)
	}
	return a
}

func TestDistributedKeygenSignAndReshare(t *testing.T) {
	device, app, backup := distributedKeygen(t)
	addr := app.Address()

	tx := &evm.Tx{ChainID: big.NewInt(84532), Nonce: 0, MaxPriorityFeePerGas: big.NewInt(1e9), MaxFeePerGas: big.NewInt(2e9),
		Gas: 21000, To: &[20]byte{1, 2, 3}, Value: big.NewInt(1e15)}
	sig := distributedSign(t, tx.SigningHash(), app, device)
	if sender, err := tx.Sender(sig); err != nil || sender != addr {
		t.Fatalf("sender %x, want %x (%v)", sender, addr, err)
	}

	// The device is lost: app and backup deal fresh shares.
	plan := newPlan(t, OpReshare)
	plan.Signers = []string{"app", "backup"}
	plan.Address = evm.ChecksumAddress(addr)
	sr, err := StartReshare(context.Background(), plan, []*Share{app}, App)
	if err != nil {
		t.Fatal(err)
	}
	defer sr.Close()
	cr, err := StartReshare(context.Background(), plan, []*Share{backup}, Device, Backup)
	if err != nil {
		t.Fatal(err)
	}
	defer cr.Close()
	pump(t, sr, cr)
	newApp := sr.Shares()[App]
	newDevice, newBackup := cr.Shares()[Device], cr.Shares()[Backup]
	if newApp == nil || newDevice == nil || newBackup == nil {
		t.Fatalf("reshare shares: %v %v", sr.Shares(), cr.Shares())
	}
	for _, s := range []*Share{newApp, newDevice, newBackup} {
		if s.Address() != addr {
			t.Fatal("the address changed")
		}
	}
	// New shares sign, in each pair that matters.
	digest := [32]byte{9}
	distributedSign(t, digest, newApp, newDevice)
	distributedSign(t, digest, newApp, newBackup)

	// The lost device's old share does not combine with the new app share.
	if _, err := StartSign(context.Background(), Plan{Op: OpSign, Digest: hex.EncodeToString(digest[:]), Signers: []string{"app", "device"},
		Address: evm.ChecksumAddress(addr)}, newApp, device); err == nil {
		t.Fatal("an old share was accepted next to a new one")
	}
	// Saved and loaded, a share still signs.
	b, _ := newDevice.MarshalBinary()
	again, err := UnmarshalShare(b)
	if err != nil {
		t.Fatal(err)
	}
	distributedSign(t, digest, newApp, again)
}

func TestRunRefusesImpersonation(t *testing.T) {
	plan := newPlan(t, OpKeygen)
	server, _ := StartKeygen(context.Background(), plan, App)
	defer server.Close()
	client, _ := StartKeygen(context.Background(), plan, Device, Backup)
	defer client.Close()
	client.Wait(context.Background(), 30*time.Second)
	msgs := client.Take()
	if len(msgs) == 0 {
		t.Fatal("no messages from the client")
	}
	// Played back to the client, its own messages are refused.
	if err := client.Deliver(msgs[0]); err == nil || !strings.Contains(err.Error(), "held here") {
		t.Fatalf("own message accepted: %v", err)
	}
	// A message from a party outside the run is refused.
	forged := strings.Replace(string(msgs[0]), `"moniker":"device"`, `"moniker":"device"`, 1)
	var m map[string]any
	json.Unmarshal([]byte(forged), &m)
	m["from"] = map[string]any{"id": "x", "moniker": "x", "key": "AQ=="}
	bad, _ := json.Marshal(m)
	if err := server.Deliver(bad); err == nil {
		t.Fatal("a stranger's message was accepted")
	}
	if err := server.Deliver([]byte("{not json")); err == nil {
		t.Fatal("garbage accepted")
	}
}

func TestPlansAreChecked(t *testing.T) {
	device, app, _ := distributedKeygen(t)
	digest := make([]byte, 32)
	rand.Read(digest)
	good := Plan{Op: OpSign, Digest: hex.EncodeToString(digest), Signers: []string{"app", "device"}, Address: evm.ChecksumAddress(app.Address())}
	for name, p := range map[string]Plan{
		"wrong op":        {Op: OpKeygen, Digest: good.Digest, Signers: good.Signers, Address: good.Address},
		"short digest":    {Op: OpSign, Digest: "00", Signers: good.Signers, Address: good.Address},
		"one signer":      {Op: OpSign, Digest: good.Digest, Signers: []string{"app"}, Address: good.Address},
		"same signer":     {Op: OpSign, Digest: good.Digest, Signers: []string{"app", "app"}, Address: good.Address},
		"another wallet":  {Op: OpSign, Digest: good.Digest, Signers: good.Signers, Address: evm.ChecksumAddress([20]byte{1})},
		"share not named": {Op: OpSign, Digest: good.Digest, Signers: []string{"device", "backup"}, Address: good.Address},
	} {
		if r, err := StartSign(context.Background(), p, app); err == nil {
			r.Close()
			t.Errorf("%s: accepted", name)
		}
	}
	if _, err := StartKeygen(context.Background(), Plan{Op: OpKeygen, Base: "zz"}, App); err == nil {
		t.Error("bad base accepted")
	}
	_ = device
}

func TestRunTimesOutWithoutATimer(t *testing.T) {
	base, err := NewBase()
	if err != nil {
		t.Fatal(err)
	}
	r, err := StartKeygen(context.Background(), Plan{Op: OpKeygen, Base: base}, Device)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	r.Wait(context.Background(), 2*time.Second) // first-round messages
	r.Take()
	r.deadline = time.Now().Add(-time.Second)
	r.Wait(context.Background(), time.Minute)
	if err := r.Err(); err == nil || !strings.Contains(err.Error(), "timed out") {
		t.Fatalf("want a timeout, got %v", err)
	}
	if err := r.Deliver([]byte(`{}`)); err == nil {
		t.Fatal("a timed-out run accepted a message")
	}
}
