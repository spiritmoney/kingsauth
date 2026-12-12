package service

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"strings"
	"testing"

	"github.com/kingsauth/kingsauth/engine/wallet/mpc"
)

const newWalletKey = "a brand new wallet key, forty characters"

func TestWalletKeyRotation(t *testing.T) {
	old, h := newService(t, Config{})
	c := &caller{t: t, s: old, p: Principal{UserID: "u1", SessionID: "s1", StepUpFresh: true}}
	_, device, _ := c.createWallet("base-sepolia")
	c2 := &caller{t: t, s: old, p: Principal{UserID: "u2", SessionID: "s2", StepUpFresh: true}}
	c2.createWallet("base-sepolia")
	sealedOld := rowString(h.data["wallet"][0], "appShare")

	// The new key alone cannot open shares sealed with the old one.
	only, _ := New(Config{WalletKey: newWalletKey, Chains: old.cfg.Chains, BasePath: "/api/auth"}, h)
	if _, err := only.openShare(context.Background(), h.data["wallet"][0]); err == nil {
		t.Fatal("opened with a key that did not seal it")
	}

	// New key with the old one as previous: a share is sealed again the
	// first time it is used.
	rotated, err := New(Config{WalletKey: newWalletKey, WalletKeysPrevious: []string{walletKey}, Chains: old.cfg.Chains, BasePath: "/api/auth"}, h)
	if err != nil {
		t.Fatal(err)
	}
	c.s = rotated
	if status, out := c.send(device, bob, "0.01"); status != 200 {
		t.Fatalf("send during rotation: %d %v", status, out)
	}
	now := rowString(h.data["wallet"][0], "appShare")
	if now == sealedOld || !strings.HasPrefix(now, sealPrefixV2+keyID(newWalletKey)+":") {
		t.Fatalf("share was not sealed again on use: %.20s", now)
	}

	// Rotate does the rest, and is safe to run twice.
	rep, err := rotated.Rotate(context.Background())
	if err != nil || rep != (RotateReport{Wallets: 2, Resealed: 1, Current: 1}) {
		t.Fatalf("rotate: %+v %v", rep, err)
	}
	if rep, _ := rotated.Rotate(context.Background()); rep != (RotateReport{Wallets: 2, Current: 2}) {
		t.Fatalf("second rotate: %+v", rep)
	}
	// Now the old key can go.
	for _, w := range h.data["wallet"] {
		if _, err := only.openShare(context.Background(), w); err != nil {
			t.Fatalf("after rotation, the new key alone: %v", err)
		}
	}
	// A share nobody can open is counted, not changed.
	h.data["wallet"][1]["appShare"] = sealPrefixV2 + keyID(newWalletKey) + ":" + base64.StdEncoding.EncodeToString(make([]byte, 64))
	if rep, _ := only.Rotate(context.Background()); rep.Failed != 1 || rep.Current != 1 {
		t.Fatalf("rotate with a broken share: %+v", rep)
	}
}

// Shares sealed before key ids ("v1:") still open and are sealed again.
func TestLegacySealsOpen(t *testing.T) {
	s, h := newService(t, Config{})
	c := &caller{t: t, s: s, p: Principal{UserID: "u1", SessionID: "s1"}}
	c.createWallet("base-sepolia")
	w := h.data["wallet"][0]
	share, _, err := s.openShareOnly(w)
	if err != nil {
		t.Fatal(err)
	}
	plain, _ := share.MarshalBinary()
	gcm, _ := newGCM(deriveKey(walletKey, purposeShare))
	nonce := make([]byte, gcm.NonceSize())
	rand.Read(nonce)
	aad := sealAAD(rowString(w, "id"), rowString(w, "userId"), rowString(w, "chain"), rowString(w, "address"))
	w["appShare"] = sealPrefix + base64.StdEncoding.EncodeToString(gcm.Seal(nonce, nonce, plain, aad))
	got, stale, err := s.openShareOnly(w)
	if err != nil || !stale || got.Party() != mpc.App {
		t.Fatalf("v1 share: %v %v", stale, err)
	}
	if rep, _ := s.Rotate(context.Background()); rep.Resealed != 1 {
		t.Fatalf("v1 share not sealed again: %+v", rep)
	}
	if !strings.HasPrefix(rowString(h.data["wallet"][0], "appShare"), sealPrefixV2) {
		t.Fatal("still v1")
	}
}

func TestPreviousKeyIsChecked(t *testing.T) {
	chains := map[string]ChainConfig{"base-sepolia": {RPCURL: "https://rpc.example.com"}}
	h := &testHost{}
	if _, err := New(Config{WalletKey: walletKey, WalletKeysPrevious: []string{walletKey}, Chains: chains}, h); err == nil {
		t.Fatal("previous key equal to the current one accepted")
	}
	if _, err := New(Config{WalletKey: walletKey, WalletKeysPrevious: []string{"short"}, Chains: chains}, h); err == nil {
		t.Fatal("short previous key accepted")
	}
}
