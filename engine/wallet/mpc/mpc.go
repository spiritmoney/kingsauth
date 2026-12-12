// Package mpc splits wallet keys into three shares (device, app, backup)
// so that any two of them can sign and the whole key never exists in one
// place, not even while it is being created.
//
// ECDSA signing uses DKLs23 from github.com/KarpelesLab/tss-lib/v2/dklstss.
// See docs/phase-0/key-splitting.md for why that library was chosen and
// what must happen before it protects real funds.
//
// Each party runs its own protocol state machine. The parties share
// nothing but encoded messages, which in production travel through the
// app's server. This package runs all three in one process, which is what
// tests, the testnet script and a first server-side setup need.
package mpc

import (
	"bytes"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"math/big"

	"github.com/KarpelesLab/tss-lib/v2/dklstss"
	"github.com/KarpelesLab/tss-lib/v2/tss"

	"github.com/kingsauth/kingsauth/engine/wallet/evm"
)

// Party names the holder of a share.
type Party int

const (
	// Device is on the user's device, unlocked by their passkey.
	Device Party = 1
	// App is held by the developer's server through the engine.
	App Party = 2
	// Backup is encrypted with a passkey-derived key or a backup file.
	Backup Party = 3
)

var parties = [...]Party{Device, App, Backup}

func (p Party) String() string {
	switch p {
	case Device:
		return "device"
	case App:
		return "app"
	case Backup:
		return "backup"
	}
	return fmt.Sprintf("party(%d)", int(p))
}

func partyByName(s string) (Party, bool) {
	for _, p := range parties {
		if p.String() == s {
			return p, true
		}
	}
	return 0, false
}

const (
	partyCount = 3
	threshold  = 1 // polynomial degree: any threshold+1 = 2 parties sign
)

// Share is one party's piece of a wallet key. It is secret: store it only
// encrypted, and only with the party it belongs to.
type Share struct {
	party Party
	key   *dklstss.Key
}

func (s *Share) Party() Party { return s.party }

// PublicKey returns the wallet's 33-byte compressed public key. Every
// share of the same wallet returns the same value.
func (s *Share) PublicKey() []byte {
	x, y := s.key.ECDSAPub.X(), s.key.ECDSAPub.Y()
	out := make([]byte, 33)
	out[0] = 2 + byte(y.Bit(0))
	x.FillBytes(out[1:])
	return out
}

// Address returns the wallet's EVM address.
func (s *Share) Address() [20]byte {
	return evm.Address(s.key.ECDSAPub.X(), s.key.ECDSAPub.Y())
}

// String never prints share material.
func (s *Share) String() string {
	return fmt.Sprintf("mpc.Share{%s, %s}", s.party, evm.ChecksumAddress(s.Address()))
}

// Zeroize overwrites the share's secret values in memory. The share is
// unusable afterwards. Best effort: copies the Go runtime made earlier
// cannot be reached.
func (s *Share) Zeroize() {
	if s != nil {
		s.key.Zeroize()
	}
}

// MarshalBinary encodes the share for storage. The result is secret: the
// caller must encrypt it before it leaves memory.
func (s *Share) MarshalBinary() ([]byte, error) {
	var b bytes.Buffer
	if err := s.key.Save(&b); err != nil {
		return nil, err
	}
	return b.Bytes(), nil
}

// UnmarshalShare reads a share written by MarshalBinary and checks it.
func UnmarshalShare(b []byte) (*Share, error) {
	k, err := dklstss.Load(bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	return shareFromKey(k)
}

func shareFromKey(k *dklstss.Key) (*Share, error) {
	if err := k.ValidateBasic(); err != nil {
		return nil, err
	}
	if k.N != partyCount || k.T != threshold {
		return nil, fmt.Errorf("mpc: share is %d-of-%d, want 2-of-3", k.T+1, k.N)
	}
	p, ok := partyByName(k.PartyIDs[k.Idx].Moniker)
	if !ok {
		return nil, errors.New("mpc: share has an unknown party name")
	}
	return &Share{party: p, key: k}, nil
}

// newPartyIDs gives the three parties identifiers unique to one wallet.
func newPartyIDs() (tss.SortedPartyIDs, error) {
	base, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 240))
	if err != nil {
		return nil, err
	}
	ids := make(tss.UnSortedPartyIDs, 0, partyCount)
	for _, p := range parties {
		key := new(big.Int).Add(base, big.NewInt(int64(p)))
		ids = append(ids, tss.NewPartyID(p.String(), p.String(), key))
	}
	return tss.SortPartyIDs(ids), nil
}

// Stats counts what crossed the relay during one protocol run.
type Stats struct {
	Messages int
	Bytes    int
}

// GenerateKey runs distributed key generation for one new wallet and
// returns the three shares. No party learns the whole key.
func GenerateKey(ctx context.Context) (map[Party]*Share, Stats, error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	ids, err := newPartyIDs()
	if err != nil {
		return nil, Stats{}, err
	}
	r := newRelay(ids)
	defer r.close()
	peers := tss.NewPeerContext(ids)

	runs := make([]*dklstss.KeygenParty, partyCount)
	for i, id := range ids {
		params := tss.NewParameters(tss.S256(), peers, id, partyCount, threshold)
		params.SetBroker(r.links[i])
		kg, err := dklstss.NewKeygen(ctx, params)
		if err != nil {
			return nil, Stats{}, err
		}
		runs[i] = kg
	}

	failed := make(chan error, 2*partyCount)
	for i, kg := range runs {
		go forward(ctx, failed, kg.Err, "key generation, "+ids[i].Moniker)
		go forward(ctx, failed, r.links[i].errs, "relay, "+ids[i].Moniker)
	}
	out := make(map[Party]*Share, partyCount)
	for _, kg := range runs {
		select {
		case k := <-kg.Done:
			s, err := shareFromKey(k)
			if err != nil {
				return nil, Stats{}, err
			}
			out[s.party] = s
		case err := <-failed:
			return nil, Stats{}, err
		case <-ctx.Done():
			return nil, Stats{}, ctx.Err()
		}
	}

	// Every party must agree on the wallet.
	want := out[Device].Address()
	for _, s := range out {
		if s.Address() != want {
			return nil, Stats{}, errors.New("mpc: parties disagree on the wallet address")
		}
	}
	m, b := r.stats()
	return out, Stats{m, b}, nil
}

// Sign has two shares of the same wallet sign a 32-byte digest together.
// The result is a low-s signature with its recovery bit, ready for an EVM
// transaction.
func Sign(ctx context.Context, a, b *Share, digest [32]byte) (evm.Signature, Stats, error) {
	if a == nil || b == nil {
		return evm.Signature{}, Stats{}, errors.New("mpc: two shares are needed")
	}
	if a.party == b.party {
		return evm.Signature{}, Stats{}, errors.New("mpc: the two shares must belong to different parties")
	}
	if a.Address() != b.Address() {
		return evm.Signature{}, Stats{}, errors.New("mpc: the shares belong to different wallets")
	}
	ids := a.key.PartyIDs
	for i, id := range b.key.PartyIDs {
		if id.KeyInt().Cmp(ids[i].KeyInt()) != 0 {
			return evm.Signature{}, Stats{}, errors.New("mpc: the shares belong to different wallets")
		}
	}

	ctx, cancel := context.WithCancel(ctx)
	defer cancel()

	signers := []*Share{a, b}
	if a.key.Idx > b.key.Idx {
		signers = []*Share{b, a}
	}
	subset := tss.SortedPartyIDs{ids[signers[0].key.Idx], ids[signers[1].key.Idx]}

	r := newRelay(ids)
	defer r.close()
	peers := tss.NewPeerContext(ids)

	runs := make([]*dklstss.SigningParty, len(signers))
	for n, s := range signers {
		params := tss.NewParameters(tss.S256(), peers, ids[s.key.Idx], partyCount, threshold)
		params.SetBroker(r.links[s.key.Idx])
		sp, err := dklstss.NewSigning(ctx, params, s.key, digest[:], subset, nil)
		if err != nil {
			return evm.Signature{}, Stats{}, err
		}
		runs[n] = sp
	}

	failed := make(chan error, 2*len(runs))
	for n, sp := range runs {
		who := signers[n].party.String()
		go forward(ctx, failed, sp.Err, "signing, "+who)
		go forward(ctx, failed, r.links[signers[n].key.Idx].errs, "relay, "+who)
	}
	var sigs [2]*dklstss.Signature
	for n, sp := range runs {
		select {
		case s := <-sp.Done:
			sigs[n] = s
		case err := <-failed:
			return evm.Signature{}, Stats{}, err
		case <-ctx.Done():
			return evm.Signature{}, Stats{}, ctx.Err()
		}
	}
	if sigs[0].R.Cmp(sigs[1].R) != 0 || sigs[0].S.Cmp(sigs[1].S) != 0 || sigs[0].V != sigs[1].V {
		return evm.Signature{}, Stats{}, errors.New("mpc: signers produced different signatures")
	}

	sig := evm.Signature{R: sigs[0].R, S: sigs[0].S, YParity: sigs[0].V}
	// Check the result independently of the library before anyone uses it.
	got, err := evm.Recover(digest, sig.R, sig.S, sig.YParity)
	if err != nil {
		return evm.Signature{}, Stats{}, fmt.Errorf("mpc: signature does not verify: %w", err)
	}
	if got != a.Address() {
		return evm.Signature{}, Stats{}, errors.New("mpc: signature recovers to a different address")
	}
	m, n := r.stats()
	return sig, Stats{m, n}, nil
}

// SignTx signs an EVM transaction with two shares and returns the raw
// signed bytes for eth_sendRawTransaction. It refuses to return anything
// unless the transaction's recovered sender is the wallet itself.
func SignTx(ctx context.Context, tx *evm.Tx, a, b *Share) (raw []byte, sig evm.Signature, err error) {
	if err := tx.Validate(); err != nil {
		return nil, evm.Signature{}, err
	}
	sig, _, err = Sign(ctx, a, b, tx.SigningHash())
	if err != nil {
		return nil, evm.Signature{}, err
	}
	sender, err := tx.Sender(sig)
	if err != nil {
		return nil, evm.Signature{}, err
	}
	if sender != a.Address() {
		return nil, evm.Signature{}, errors.New("mpc: transaction sender is not the wallet")
	}
	return tx.Encode(sig), sig, nil
}

// forward passes the first error from one source to the shared failure
// channel, so a failure in any party ends the whole run.
func forward(ctx context.Context, to chan<- error, from <-chan error, where string) {
	select {
	case err := <-from:
		to <- fmt.Errorf("mpc: %s: %w", where, err)
	case <-ctx.Done():
	}
}
