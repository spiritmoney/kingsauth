package mpc

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"slices"
	"testing"
	"time"

	"github.com/kingsauth/kingsauth/engine/wallet/evm"
)

// recordingPump is pump that also records what reached the server side and
// what the server sent, as the wallet service stores them.
func recordingPump(t *testing.T, server, client *Run) (in [][]byte, out []string) {
	t.Helper()
	ctx := context.Background()
	deadline := time.Now().Add(2 * time.Minute)
	for !(server.Done() && client.Done()) {
		if time.Now().After(deadline) {
			t.Fatal("run did not finish")
		}
		server.Wait(ctx, 20*time.Millisecond)
		for _, m := range server.Take() {
			out = append(out, msgHash(m))
			if err := client.Deliver(m); err != nil {
				t.Fatal(err)
			}
		}
		client.Wait(ctx, 20*time.Millisecond)
		if err := client.Err(); err != nil {
			t.Fatal(err)
		}
		for _, m := range client.Take() {
			in = append(in, append([]byte(nil), m...))
			if err := server.Deliver(m); err != nil {
				t.Fatal(err)
			}
		}
	}
	return in, out
}

func msgHash(m []byte) string { h := sha256.Sum256(m); return hex.EncodeToString(h[:]) }

// replay rebuilds the server side from the seed and the recorded messages
// and checks that it sends exactly what the first run sent.
func replay(t *testing.T, start func(context.Context) (*Run, error), seed []byte, in [][]byte, want []string) *Run {
	t.Helper()
	r, err := start(WithSeed(context.Background(), seed))
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, m := range in {
		if err := r.Deliver(m); err != nil {
			t.Fatal(err)
		}
	}
	deadline := time.Now().Add(time.Minute)
	for !r.Done() || len(got) < len(want) {
		if time.Now().After(deadline) {
			t.Fatalf("replay stalled: %d of %d messages", len(got), len(want))
		}
		r.Wait(context.Background(), 50*time.Millisecond)
		if err := r.Err(); err != nil {
			t.Fatal(err)
		}
		for _, m := range r.Take() {
			got = append(got, msgHash(m))
		}
	}
	slices.Sort(got)
	w := slices.Sorted(slices.Values(want))
	if !slices.Equal(got, w) {
		t.Fatalf("replay sent different messages (%d vs %d)", len(got), len(want))
	}
	return r
}

func TestSeededRunsReplay(t *testing.T) {
	seed := make([]byte, 32)
	rand.Read(seed)

	// Keygen.
	plan := newPlan(t, OpKeygen)
	startKG := func(ctx context.Context) (*Run, error) { return StartKeygen(ctx, plan, App) }
	server, _ := startKG(WithSeed(context.Background(), seed))
	client, _ := StartKeygen(context.Background(), plan, Device, Backup)
	in, out := recordingPump(t, server, client)
	app := server.Shares()[App]
	device, backup := client.Shares()[Device], client.Shares()[Backup]
	server.Close()
	client.Close()
	again := replay(t, startKG, seed, in, out)
	if again.Shares()[App].Address() != app.Address() {
		t.Fatal("replayed keygen made another wallet")
	}
	a1, _ := app.MarshalBinary()
	a2, _ := again.Shares()[App].MarshalBinary()
	if string(a1) != string(a2) {
		t.Fatal("replayed keygen made another app share")
	}
	again.Close()

	// Sign.
	digest := [32]byte{1, 2, 3}
	sp := Plan{Op: OpSign, Digest: hex.EncodeToString(digest[:]), Signers: []string{"app", "device"}, Address: evm.ChecksumAddress(app.Address())}
	startSign := func(ctx context.Context) (*Run, error) { return StartSign(ctx, sp, app) }
	server, _ = startSign(WithSeed(context.Background(), seed))
	client, _ = StartSign(context.Background(), sp, device)
	in, out = recordingPump(t, server, client)
	sig, _ := server.Signature()
	server.Close()
	client.Close()
	again = replay(t, startSign, seed, in, out)
	if s2, err := again.Signature(); err != nil || s2.R.Cmp(sig.R) != 0 || s2.S.Cmp(sig.S) != 0 {
		t.Fatal("replayed signing made another signature")
	}
	again.Close()

	// Reshare (two parties on the server side: the old and the new app).
	rp := newPlan(t, OpReshare)
	rp.Signers = []string{"app", "backup"}
	rp.Address = evm.ChecksumAddress(app.Address())
	startRe := func(ctx context.Context) (*Run, error) { return StartReshare(ctx, rp, []*Share{app}, App) }
	server, _ = startRe(WithSeed(context.Background(), seed))
	client, _ = StartReshare(context.Background(), rp, []*Share{backup}, Device, Backup)
	in, out = recordingPump(t, server, client)
	newApp := server.Shares()[App]
	server.Close()
	client.Close()
	again = replay(t, startRe, seed, in, out)
	n1, _ := newApp.MarshalBinary()
	n2, _ := again.Shares()[App].MarshalBinary()
	if string(n1) != string(n2) {
		t.Fatal("replayed reshare made another app share")
	}
	again.Close()
}

// Wipe leaves no secret in the shares a run made or was given.
func TestWipeZeroizesShares(t *testing.T) {
	plan := newPlan(t, OpKeygen)
	server, _ := StartKeygen(context.Background(), plan, App)
	client, _ := StartKeygen(context.Background(), plan, Device, Backup)
	pump(t, server, client)
	shares := client.Shares()
	server.Close()
	client.Wipe()
	for p, s := range shares {
		if s.key.Xi.Sign() != 0 {
			t.Fatalf("%s share still holds its secret", p)
		}
	}
	if len(client.Shares()) != 0 {
		t.Fatal("run still lists its shares")
	}
}
