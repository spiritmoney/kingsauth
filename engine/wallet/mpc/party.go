package mpc

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"slices"
	"sync"
	"time"

	"github.com/KarpelesLab/tss-lib/v2/dklstss"
	"github.com/KarpelesLab/tss-lib/v2/tss"

	"github.com/kingsauth/kingsauth/engine/wallet/evm"
)

// A Run is one side's part of a protocol run between two places: the
// app's server and the user's device. Each side runs its own parties and
// passes encoded messages to the other through the app's server; no share
// ever leaves the side that holds it.
//
// Both sides build the same Plan. The server makes it (with a fresh random
// base for new party identifiers) and sends it to the device.

// Op is what a run does.
type Op string

const (
	OpKeygen  Op = "keygen"  // make a new wallet: all three parties
	OpSign    Op = "sign"    // two parties sign a digest
	OpReshare Op = "reshare" // app and backup deal fresh shares; the address stays
)

// Plan describes a run. Everything in it is public.
type Plan struct {
	Op Op `json:"op"`
	// Base (hex) seeds the identifiers of new parties, for keygen and
	// reshare. Fresh for every run.
	Base string `json:"base,omitempty"`
	// Digest (hex, 32 bytes) is what a sign run signs.
	Digest string `json:"digest,omitempty"`
	// Signers are the two parties of a sign run, or the two old parties of a
	// reshare run, by name.
	Signers []string `json:"signers,omitempty"`
	// Address (EIP-55) is the wallet a sign or reshare run is for.
	Address string `json:"address,omitempty"`
}

// NewBase returns a fresh random base for a Plan.
func NewBase() (string, error) {
	base, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 240))
	if err != nil {
		return "", err
	}
	return base.Text(16), nil
}

func idsFromBase(hexBase string) (tss.SortedPartyIDs, error) {
	base, ok := new(big.Int).SetString(hexBase, 16)
	if !ok || base.Sign() <= 0 || base.BitLen() > 240 {
		return nil, errors.New("mpc: plan has a bad base")
	}
	ids := make(tss.UnSortedPartyIDs, 0, partyCount)
	for _, p := range parties {
		key := new(big.Int).Add(base, big.NewInt(int64(p)))
		ids = append(ids, tss.NewPartyID(p.String(), p.String(), key))
	}
	return tss.SortPartyIDs(ids), nil
}

// RunTimeout bounds how long one run may take, start to finish. It is
// checked whenever the run is used (Deliver and Wait) rather than by a
// timer: under WebAssembly a pending Go timer keeps the host process
// alive, even after the run is closed.
const RunTimeout = 3 * time.Minute

// Run holds this side's parties for one protocol run.
type Run struct {
	plan   Plan
	ctx    context.Context
	cancel context.CancelFunc

	ids          tss.SortedPartyIDs // everyone in the run, sorted
	local        map[int]*link      // this side's parties, by index in ids
	localParty   map[int]Party      // and what they are
	participants map[int]bool       // everyone who takes part
	address      [20]byte           // the wallet, for sign and reshare
	deadline     time.Time          // when the run gives up

	mu      sync.Mutex
	changed chan struct{} // closed and replaced whenever something happens
	outbox  []json.RawMessage
	shares  map[Party]*Share
	sig     *evm.Signature
	waiting int // local parties not finished yet
	err     error
}

func (r *Run) nudgeLocked() {
	close(r.changed)
	r.changed = make(chan struct{})
}

func (r *Run) fail(err error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.err == nil {
		r.err = err
		r.nudgeLocked()
		r.cancel()
	}
}

func newRun(ctx context.Context, plan Plan, ids tss.SortedPartyIDs) *Run {
	ctx, cancel := context.WithCancel(ctx)
	return &Run{
		plan: plan, ctx: ctx, cancel: cancel, ids: ids, deadline: time.Now().Add(RunTimeout),
		local: map[int]*link{}, localParty: map[int]Party{}, participants: map[int]bool{},
		changed: make(chan struct{}), shares: map[Party]*Share{},
	}
}

func (r *Run) indexOf(id *tss.PartyID) int {
	if id == nil {
		return -1
	}
	for i, p := range r.ids {
		if p.KeyInt().Cmp(id.KeyInt()) == 0 {
			return i
		}
	}
	return -1
}

func (r *Run) addLocal(i int, p Party) *link {
	l := newLinkTo(r.send, r.ids[i])
	r.local[i] = l
	r.localParty[i] = p
	r.waiting++
	go func() {
		select {
		case err := <-l.errs:
			r.fail(fmt.Errorf("mpc: %s: %w", p, err))
		case <-r.ctx.Done():
		}
	}()
	return l
}

// send takes a message from a local party: to another local party it is
// delivered here, to the other side it goes in the outbox.
func (r *Run) send(from *link, msg *tss.JsonMessage) error {
	if msg.From == nil || msg.From.KeyInt().Cmp(from.id.KeyInt()) != 0 {
		return errors.New("mpc: message claims a sender other than the link it came from")
	}
	wire, err := json.Marshal(msg)
	if err != nil {
		return fmt.Errorf("mpc: encode %s: %w", msg.Type, err)
	}
	remote := false
	if msg.To != nil {
		to := r.indexOf(msg.To)
		if to < 0 || !r.participants[to] {
			return fmt.Errorf("mpc: message %s to a party not in this run", msg.Type)
		}
		if l, ok := r.local[to]; ok {
			l.enqueue(wire)
		} else {
			remote = true
		}
	} else {
		for i := range r.participants {
			if l, ok := r.local[i]; ok {
				if l != from {
					l.enqueue(wire)
				}
			} else {
				remote = true
			}
		}
	}
	if remote {
		r.mu.Lock()
		r.outbox = append(r.outbox, wire)
		r.nudgeLocked()
		r.mu.Unlock()
	}
	return nil
}

// Deliver hands this side a message from the other side. The sender must
// be a party of the other side: no one may speak for a party held here.
func (r *Run) Deliver(wire []byte) error {
	if r.expired() {
		return r.Err()
	}
	var msg tss.JsonMessage
	if err := json.Unmarshal(wire, &msg); err != nil {
		return fmt.Errorf("mpc: decode message: %w", err)
	}
	from := r.indexOf(msg.From)
	if from < 0 || !r.participants[from] {
		return errors.New("mpc: message from a party not in this run")
	}
	if _, mine := r.local[from]; mine {
		return errors.New("mpc: message claims to come from a party held here")
	}
	if msg.To != nil {
		to := r.indexOf(msg.To)
		l, ok := r.local[to]
		if !ok {
			return fmt.Errorf("mpc: message for a party not held here (%s to %s, %s)", msg.From.Moniker, msg.To.Moniker, msg.Type)
		}
		l.enqueue(wire)
		return nil
	}
	for _, l := range r.local {
		l.enqueue(wire)
	}
	return nil
}

// Take returns and clears the messages waiting for the other side.
func (r *Run) Take() []json.RawMessage {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := r.outbox
	r.outbox = nil
	return out
}

// Wait returns when there are messages for the other side, the run is
// finished or failed, or d has passed.
func (r *Run) Wait(ctx context.Context, d time.Duration) {
	if r.expired() {
		return
	}
	d = min(d, time.Until(r.deadline))
	t := time.NewTimer(d)
	defer t.Stop()
	for {
		r.mu.Lock()
		ready := len(r.outbox) > 0 || r.waiting == 0 || r.err != nil
		ch := r.changed
		r.mu.Unlock()
		if ready {
			return
		}
		select {
		case <-ch:
		case <-t.C:
			return
		case <-ctx.Done():
			return
		case <-r.ctx.Done():
			r.fail(fmt.Errorf("mpc: run stopped: %w", r.ctx.Err()))
			return
		}
	}
}

// expired fails an unfinished run once its deadline has passed.
func (r *Run) expired() bool {
	if time.Now().Before(r.deadline) {
		return false
	}
	r.mu.Lock()
	finished := r.waiting == 0 && r.err == nil
	r.mu.Unlock()
	if finished {
		return false
	}
	r.fail(errors.New("mpc: run timed out"))
	return true
}

// Done reports whether this side's parties have all finished.
func (r *Run) Done() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.waiting == 0 && r.err == nil
}

// Err is the run's failure, if any.
func (r *Run) Err() error {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.err
}

// Close stops the run and its parties.
func (r *Run) Close() {
	r.cancel()
	for _, l := range r.local {
		l.close()
	}
}

// Wipe closes the run and zeroizes every share it made and every share it
// was started with. For the client, which is done with them once the
// device share is stored and the backup sealed. inputs are the shares the
// run was started with.
func (r *Run) Wipe(inputs ...*Share) {
	r.Close()
	r.mu.Lock()
	defer r.mu.Unlock()
	for p, s := range r.shares {
		s.Zeroize()
		delete(r.shares, p)
	}
	for _, s := range inputs {
		s.Zeroize()
	}
}

// Shares returns the new shares made by this side's parties (keygen and
// reshare), once Done.
func (r *Run) Shares() map[Party]*Share {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.waiting != 0 || r.err != nil {
		return nil
	}
	return maps(r.shares)
}

func maps(m map[Party]*Share) map[Party]*Share {
	out := make(map[Party]*Share, len(m))
	for k, v := range m {
		out[k] = v
	}
	return out
}

// Signature returns the signature of a sign run, once Done. It has been
// checked to recover to the wallet's address.
func (r *Run) Signature() (evm.Signature, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.waiting != 0 || r.err != nil || r.sig == nil {
		return evm.Signature{}, errors.New("mpc: no signature")
	}
	return *r.sig, nil
}

func (r *Run) finished(p Party, share *Share, sig *evm.Signature) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if share != nil {
		r.shares[p] = share
	}
	if sig != nil {
		if r.sig != nil && (r.sig.R.Cmp(sig.R) != 0 || r.sig.S.Cmp(sig.S) != 0 || r.sig.YParity != sig.YParity) {
			if r.err == nil {
				r.err = errors.New("mpc: signers produced different signatures")
				r.cancel()
			}
		}
		r.sig = sig
	}
	r.waiting--
	r.nudgeLocked()
}

func (r *Run) watch(p Party, done any, errs <-chan error) {
	go func() {
		var err error
		switch d := done.(type) {
		case chan *dklstss.Key:
			select {
			case k := <-d:
				if k == nil { // an old-only party in a reshare
					r.finished(p, nil, nil)
					return
				}
				var s *Share
				if s, err = shareFromKey(k); err == nil {
					r.finished(p, s, nil)
					return
				}
			case err = <-errs:
			case <-r.ctx.Done():
				return
			}
		case chan *dklstss.Signature:
			select {
			case s := <-d:
				sig := evm.Signature{R: s.R, S: s.S, YParity: s.V}
				digest, _ := hex.DecodeString(r.plan.Digest)
				var got [20]byte
				if got, err = evm.Recover([32]byte(digest), sig.R, sig.S, sig.YParity); err == nil && got == r.address {
					r.finished(p, nil, &sig)
					return
				}
				if err == nil {
					err = errors.New("signature recovers to a different address")
				}
			case err = <-errs:
			case <-r.ctx.Done():
				return
			}
		}
		r.fail(fmt.Errorf("mpc: %s: %w", p, err))
	}()
}

// ----- Starting runs -----

// StartKeygen starts the parties named in local for a new wallet. The other
// side starts the rest with the same plan.
func StartKeygen(ctx context.Context, plan Plan, local ...Party) (*Run, error) {
	if plan.Op != OpKeygen || len(local) == 0 {
		return nil, errors.New("mpc: not a keygen plan")
	}
	ids, err := idsFromBase(plan.Base)
	if err != nil {
		return nil, err
	}
	r := newRun(ctx, plan, ids)
	for i := range ids {
		r.participants[i] = true
	}
	peers := tss.NewPeerContext(ids)
	// Every local party is registered before any starts, so a first
	// message to a neighbour on this side is not taken for a remote one.
	links := map[int]*link{}
	for i, id := range ids {
		if p, _ := partyByName(id.Moniker); slices.Contains(local, p) {
			links[i] = r.addLocal(i, p)
		}
	}
	for i, id := range ids {
		l, ok := links[i]
		if !ok {
			continue
		}
		p := r.localParty[i]
		params := tss.NewParameters(tss.S256(), peers, id, partyCount, threshold)
		params.SetBroker(l)
		seedParams(ctx, params, "keygen "+p.String())
		kg, err := dklstss.NewKeygen(r.ctx, params)
		if err != nil {
			r.Close()
			return nil, err
		}
		r.watch(p, kg.Done, kg.Err)
	}
	return r, nil
}

// StartSign starts signing with this side's share(s). The plan names both
// signers and the wallet; the shares must match it.
func StartSign(ctx context.Context, plan Plan, local ...*Share) (*Run, error) {
	digest, err := hex.DecodeString(plan.Digest)
	if plan.Op != OpSign || err != nil || len(digest) != 32 || len(plan.Signers) != 2 || len(local) == 0 {
		return nil, errors.New("mpc: not a sign plan")
	}
	addr, err := evm.ParseAddress(plan.Address)
	if err != nil {
		return nil, err
	}
	ids := local[0].key.PartyIDs
	r := newRun(ctx, plan, ids)
	r.address = addr
	var subset tss.SortedPartyIDs
	for i, id := range ids {
		if slices.Contains(plan.Signers, id.Moniker) {
			r.participants[i] = true
			subset = append(subset, id)
		}
	}
	if len(subset) != 2 {
		return nil, errors.New("mpc: a sign plan needs two different parties")
	}
	peers := tss.NewPeerContext(ids)
	for _, s := range local {
		if s.Address() != addr || !sameIDs(s.key.PartyIDs, ids) || !r.participants[s.key.Idx] || r.local[s.key.Idx] != nil {
			r.Close()
			return nil, errors.New("mpc: share does not belong to this signing plan")
		}
		r.addLocal(s.key.Idx, s.party)
	}
	for _, s := range local {
		params := tss.NewParameters(tss.S256(), peers, ids[s.key.Idx], partyCount, threshold)
		params.SetBroker(r.local[s.key.Idx])
		seedParams(ctx, params, "sign "+s.party.String())
		sp, err := dklstss.NewSigning(r.ctx, params, s.key, digest, subset, nil)
		if err != nil {
			r.Close()
			return nil, err
		}
		r.watch(s.party, sp.Done, sp.Err)
	}
	return r, nil
}

// StartReshare starts a reshare: the two old shares in plan.Signers (held on
// either side) deal new shares to three new parties, named by plan.Base.
// old are this side's old shares; fresh names the new parties this side
// will hold. The wallet's address does not change, and the old shares no
// longer combine with the new ones.
func StartReshare(ctx context.Context, plan Plan, old []*Share, fresh ...Party) (*Run, error) {
	if plan.Op != OpReshare || len(plan.Signers) != 2 || len(old) == 0 {
		return nil, errors.New("mpc: not a reshare plan")
	}
	addr, err := evm.ParseAddress(plan.Address)
	if err != nil {
		return nil, err
	}
	oldIDs := old[0].key.PartyIDs
	newIDs, err := idsFromBase(plan.Base)
	if err != nil {
		return nil, err
	}
	all := make(tss.UnSortedPartyIDs, 0, len(oldIDs)+len(newIDs))
	all = append(all, oldIDs...)
	all = append(all, newIDs...)
	ids := tss.SortPartyIDs(all)
	r := newRun(ctx, plan, ids)
	r.address = addr

	var oldSubset tss.SortedPartyIDs
	for _, id := range oldIDs {
		if slices.Contains(plan.Signers, id.Moniker) {
			oldSubset = append(oldSubset, id)
			r.participants[r.indexOf(id)] = true
		}
	}
	if len(oldSubset) != 2 {
		return nil, errors.New("mpc: a reshare plan needs two different old parties")
	}
	for _, id := range newIDs {
		r.participants[r.indexOf(id)] = true
	}
	pub := old[0].key.ECDSAPub
	peers := tss.NewPeerContext(ids)
	n := len(ids)
	for _, s := range old {
		i := r.indexOf(oldIDs[s.key.Idx])
		if s.Address() != addr || !sameIDs(s.key.PartyIDs, oldIDs) || !slices.Contains(plan.Signers, s.party.String()) || r.local[i] != nil {
			r.Close()
			return nil, errors.New("mpc: share does not belong to this reshare plan")
		}
		r.addLocal(i, s.party)
	}
	for _, id := range newIDs {
		if p, _ := partyByName(id.Moniker); slices.Contains(fresh, p) {
			r.addLocal(r.indexOf(id), p)
		}
	}
	for _, s := range old {
		i := r.indexOf(oldIDs[s.key.Idx])
		params := tss.NewParameters(tss.S256(), peers, ids[i], n, threshold)
		params.SetBroker(r.local[i])
		seedParams(ctx, params, "reshare old "+s.party.String())
		rp, err := dklstss.NewResharing(r.ctx, params, pub, s.key, oldSubset, newIDs, threshold)
		if err != nil {
			r.Close()
			return nil, err
		}
		r.watch(s.party, rp.Done, rp.Err)
	}
	for _, id := range newIDs {
		p, _ := partyByName(id.Moniker)
		if !slices.Contains(fresh, p) {
			continue
		}
		i := r.indexOf(id)
		params := tss.NewParameters(tss.S256(), peers, ids[i], n, threshold)
		params.SetBroker(r.local[i])
		seedParams(ctx, params, "reshare new "+p.String())
		rp, err := dklstss.NewResharing(r.ctx, params, pub, nil, oldSubset, newIDs, threshold)
		if err != nil {
			r.Close()
			return nil, err
		}
		r.watch(p, rp.Done, rp.Err)
	}
	return r, nil
}

func sameIDs(a, b tss.SortedPartyIDs) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i].KeyInt().Cmp(b[i].KeyInt()) != 0 || a[i].Moniker != b[i].Moniker {
			return false
		}
	}
	return true
}
