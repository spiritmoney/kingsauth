package mpc

import (
	"context"
	"math/big"
	"strings"
	"testing"
	"time"

	"github.com/KarpelesLab/tss-lib/v2/tss"

	"github.com/kingsauth/kingsauth/engine/wallet/evm"
)

// One wallet is shared by all tests: key generation is the slow part.
var testShares map[Party]*Share

func shares(t *testing.T) map[Party]*Share {
	t.Helper()
	if testShares != nil {
		return testShares
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	s, st, err := GenerateKey(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("key generation: %d messages, %d bytes", st.Messages, st.Bytes)
	testShares = s
	return s
}

func TestKeyGenAgreesOnWallet(t *testing.T) {
	s := shares(t)
	if len(s) != 3 {
		t.Fatalf("got %d shares, want 3", len(s))
	}
	for _, p := range parties {
		if s[p] == nil || s[p].Party() != p {
			t.Fatalf("missing share for %s", p)
		}
		if string(s[p].PublicKey()) != string(s[Device].PublicKey()) {
			t.Fatalf("%s has a different public key", p)
		}
	}
	// The public key and address must agree under the engine's own math.
	x, y, err := evm.ParsePublicKey(s[App].PublicKey())
	if err != nil {
		t.Fatal(err)
	}
	if evm.Address(x, y) != s[App].Address() {
		t.Fatal("address does not match public key")
	}
}

func TestEveryPairSignsATransaction(t *testing.T) {
	s := shares(t)
	to, _ := evm.ParseAddress("0x000000000000000000000000000000000000dEaD")
	pairs := [][2]Party{{Device, App}, {App, Backup}, {Backup, Device}}
	for i, pair := range pairs {
		tx := &evm.Tx{
			ChainID:              big.NewInt(84532),
			Nonce:                uint64(i),
			MaxPriorityFeePerGas: big.NewInt(1_000_000),
			MaxFeePerGas:         big.NewInt(2_000_000_000),
			Gas:                  21000,
			To:                   &to,
			Value:                big.NewInt(1),
		}
		ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
		raw, sig, err := SignTx(ctx, tx, s[pair[0]], s[pair[1]])
		cancel()
		if err != nil {
			t.Fatalf("%s+%s: %v", pair[0], pair[1], err)
		}
		from, err := tx.Sender(sig)
		if err != nil || from != s[Device].Address() {
			t.Fatalf("%s+%s: sender %x, %v", pair[0], pair[1], from, err)
		}
		if raw[0] != 0x02 {
			t.Fatal("raw transaction is not type 2")
		}
	}
}

func TestShareRoundTrip(t *testing.T) {
	s := shares(t)
	for _, p := range parties {
		b, err := s[p].MarshalBinary()
		if err != nil {
			t.Fatal(err)
		}
		back, err := UnmarshalShare(b)
		if err != nil {
			t.Fatal(err)
		}
		if back.Party() != p || back.Address() != s[p].Address() {
			t.Fatalf("%s did not round-trip", p)
		}
	}
	// A reloaded share still signs with a live one.
	b, _ := s[Backup].MarshalBinary()
	backup, _ := UnmarshalShare(b)
	d := evm.Keccak256([]byte("reloaded"))
	sig, _, err := Sign(context.Background(), s[Device], backup, d)
	if err != nil {
		t.Fatal(err)
	}
	if got, _ := evm.Recover(d, sig.R, sig.S, sig.YParity); got != s[Device].Address() {
		t.Fatal("reloaded share signed for a different address")
	}
}

func TestSignRefusesBadPairs(t *testing.T) {
	s := shares(t)
	d := evm.Keccak256([]byte("x"))
	if _, _, err := Sign(context.Background(), s[App], s[App], d); err == nil {
		t.Fatal("one party signed alone")
	}
	if _, _, err := Sign(context.Background(), s[App], nil, d); err == nil {
		t.Fatal("signed with one share")
	}
}

func TestShareStringHidesMaterial(t *testing.T) {
	s := shares(t)[App]
	shown := s.String()
	if !strings.Contains(shown, "app") || strings.Contains(shown, s.key.Xi.String()) {
		t.Fatalf("unexpected: %s", shown)
	}
}

func TestRelayRejectsSpoofedSender(t *testing.T) {
	ids, err := newPartyIDs()
	if err != nil {
		t.Fatal(err)
	}
	r := newRelay(ids)
	defer r.close()
	// Link 0 tries to send a message that claims to come from party 1.
	if err := r.send(r.links[0], wrap(ids[1])); err == nil {
		t.Fatal("relay accepted a message with a spoofed sender")
	}
}

func wrap(from *tss.PartyID) *tss.JsonMessage {
	return tss.JsonWrap("test", map[string]int{"n": 1}, from, nil)
}
