package service

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
	"github.com/kingsauth/kingsauth/engine/wallet/evm"
	"github.com/kingsauth/kingsauth/engine/wallet/mpc"
	"github.com/kingsauth/kingsauth/engine/wallet/safe"
)

// Wallet steps (runs) live in the store, not in one process's memory, so
// any server process or serverless call can continue a step.
//
// A protocol party cannot be written down half way through, so the store
// keeps what is needed to rebuild it: the plan, a 32-byte seed from which
// the app party draws all its randomness, every message the client has
// sent so far, and a hash of every message the app party has answered
// with. Another process rebuilds the party from the seed, replays the
// client's messages, and checks that it says exactly what was said before
// (mpc.WithSeed). Only then does it take the next message.
//
// All of that is sealed with the wallet key (AES-256-GCM), tied to the
// run, user, session, kind and chain: the seed is as secret as the share.
//
// A seed must never answer two different messages at the same step: that
// would give away the app party's secrets. Each step therefore carries a
// version, and an answer is released only after the store has moved the
// version on (an update that matches the old version). A process that
// loses the race throws its answer away. Finishing a run consumes the
// record, so only one process can finish it.
//
// A process keeps the runs it touched in memory too, so a step that comes
// back to the same process is not rebuilt.

const runModel = "wallet_run"

// maxRebuild bounds how long replaying a run may take.
const maxRebuild = 60 * time.Second

// rebuiltWait is how long a step waits for an answer after a rebuild,
// whatever the client asked: the rebuilt party has only just caught up and
// may still be working on the client's last messages. Without it, steps
// that each land on another process could keep rebuilding and never wait
// long enough for the next answer. The wait ends as soon as there is one,
// and a client only asks with nothing to say while it waits for an answer.
const rebuiltWait = maxRunWait

type runState struct {
	Plan     mpc.Plan   `json:"plan"`
	Seed     []byte     `json:"seed"`
	WalletID string     `json:"walletId,omitempty"`
	Tx       *TxJSON    `json:"tx,omitempty"`
	UserOp   *safe.JSON `json:"userOp,omitempty"`
	// SessionID is the session key a setup operation turns on.
	SessionID string            `json:"sessionId,omitempty"`
	In        []json.RawMessage `json:"in"`
	// InHash is the SHA-256 (hex) of every message in In, and InChain the
	// running hash over them in order. A replay checks both before it
	// feeds a single message to the party.
	InHash  []string `json:"inHash"`
	InChain string   `json:"inChain"`
	// Bind is a check value of the derived seed (see runSeed). It is
	// recomputed before a replay: if the plan, the signers or anything the
	// seed is bound to differ from what the run started with, the replay
	// never begins.
	Bind string   `json:"bind"`
	Out  []string `json:"out"`
	// Removals are the ids of ended session keys whose removal from the
	// account this operation carries.
	Removals []string `json:"removals,omitempty"`
}

// errReplay marks a run whose stored history does not hold together:
// a message or the plan differs from what the seed was used with. Such a
// run is destroyed, seed and all.
var errReplay = errors.New("wallet step history changed")

func fullHash(m []byte) string {
	h := sha256.Sum256(m)
	return hex.EncodeToString(h[:])
}

func chainNext(prev, h string) string {
	sum := sha256.Sum256([]byte("kingsauth wallet run chain v1\x00" + prev + "\x00" + h))
	return hex.EncodeToString(sum[:])
}

// runSeed derives the seed a run's app party draws its randomness from.
// The stored seed alone is never used: it is bound to the run id, the user,
// the kind, the chain, the wallet and the plan (operation, digest, base,
// address and the set of participants), so the same bytes cannot answer a
// run with another digest or another set of signers, even if a stored
// record were altered or copied.
func seedBind(derived []byte) string {
	sum := sha256.Sum256(append([]byte("kingsauth wallet run bind v1\x00"), derived...))
	return hex.EncodeToString(sum[:])
}

func runSeed(seed []byte, id, userID, kind, chain, walletID string, plan mpc.Plan) []byte {
	signers := append([]string(nil), plan.Signers...)
	sort.Strings(signers)
	m := hmac.New(sha256.New, seed)
	for _, part := range []string{"kingsauth wallet run seed v2", id, userID, kind, chain, walletID,
		string(plan.Op), plan.Digest, plan.Base, plan.Address, strings.Join(signers, ",")} {
		m.Write([]byte(part))
		m.Write([]byte{0})
	}
	return m.Sum(nil)
}

// liveRun is a run held in this process's memory.
type liveRun struct {
	mu      sync.Mutex // held while a request uses the run
	run     *mpc.Run
	version int
	extra   []json.RawMessage // answers made while rebuilding, not yet sent
	rebuilt bool              // rebuilt for this request
	expires time.Time
}

// pending is a run as one request sees it. Its liveRun is locked until
// release.
type pending struct {
	id        string
	kind      string // create, send, recover
	userID    string
	sessionID string
	chain     string
	txID      string
	version   int
	state     runState
	live      *liveRun
}

func (p *pending) release() { p.live.mu.Unlock() }

func (p *pending) walletID() string { return p.state.WalletID }

func (p *pending) tx() (*evm.Tx, error) {
	if p.state.Tx == nil {
		return nil, errors.New("run has no transaction")
	}
	return TxFromJSON(*p.state.Tx)
}

func msgHash(m []byte) string {
	h := sha256.Sum256(m)
	return hex.EncodeToString(h[:16])
}

func runAAD(id, userID, sessionID, kind, chain string) []byte {
	return []byte("kingsauth wallet run v1\x00" + id + "\x00" + userID + "\x00" + sessionID + "\x00" + kind + "\x00" + chain)
}

func (s *Service) sealRun(p *pending) (string, error) {
	plain, err := json.Marshal(p.state)
	if err != nil {
		return "", err
	}
	defer clear(plain)
	return s.seal(purposeRun, plain, runAAD(p.id, p.userID, p.sessionID, p.kind, p.chain))
}

func (s *Service) openRun(row hostapi.Row) (runState, error) {
	var st runState
	plain, _, err := s.open(purposeRun, rowString(row, "state"),
		runAAD(rowString(row, "id"), rowString(row, "userId"), rowString(row, "sessionId"), rowString(row, "kind"), rowString(row, "chain")))
	if err != nil {
		return st, err
	}
	defer clear(plain)
	err = json.Unmarshal(plain, &st)
	return st, err
}

// starter starts the app party of a run with the given context (which
// carries the seed).
type starter func(ctx context.Context) (*mpc.Run, error)

// beginRun starts a new run and records it. It answers wallet_busy when
// the user already has a run on this chain.
func (s *Service) beginRun(ctx context.Context, pr *Principal, kind, chain, walletID string, plan mpc.Plan, tx *evm.Tx, op *safe.UserOp, txID string, start starter, sessionID string, opts ...func(*runState)) (string, *Response) {
	seed, err := s.host.RandomBytes(32)
	if err != nil {
		return "", ptr(s.internal(err))
	}
	id, err := s.newID()
	if err != nil {
		return "", ptr(s.internal(err))
	}
	derived := runSeed(seed, id, pr.UserID, kind, chain, walletID, plan)
	run, err := start(mpc.WithSeed(context.Background(), derived))
	if err != nil {
		return "", ptr(s.internal(err))
	}
	p := &pending{id: id, kind: kind, userID: pr.UserID, sessionID: pr.SessionID, chain: chain, txID: txID,
		state: runState{Plan: plan, Seed: seed, Bind: seedBind(derived), WalletID: walletID, In: []json.RawMessage{}, InHash: []string{}, Out: []string{}, SessionID: sessionID}}
	for _, o := range opts {
		o(&p.state)
	}
	if tx != nil {
		j := TxToJSON(tx)
		p.state.Tx = &j
	}
	if op != nil {
		j := op.ToJSON()
		p.state.UserOp = &j
	}
	sealed, err := s.sealRun(p)
	if err != nil {
		run.Close()
		return "", ptr(s.internal(err))
	}
	now := s.host.Now()
	expires := now.Add(s.runLimit)
	row := hostapi.Row{
		"id": id, "userId": pr.UserID, "sessionId": pr.SessionID, "chain": chain, "kind": kind,
		"version": float64(0), "state": sealed, "txId": nil, "expiresAt": millis(expires), "createdAt": millis(now),
	}
	if txID != "" {
		row["txId"] = txID
	}
	if _, err := s.host.Store().Create(ctx, runModel, row); err != nil {
		run.Close()
		// The store allows one run per user and chain.
		if n, cerr := s.host.Store().Count(ctx, runModel, hostapi.Where{"userId": pr.UserID, "chain": chain}); cerr == nil && n > 0 {
			return "", ptr(busyResponse())
		}
		return "", ptr(s.storeError(err))
	}
	s.liveMu.Lock()
	s.live[id] = &liveRun{run: run, expires: expires}
	s.liveMu.Unlock()
	return id, nil
}

func ptr(r Response) *Response { return &r }

func busyResponse() Response {
	return errorResponse(409, "wallet_busy", "A wallet step for this chain is already running. Finish or cancel it first.")
}

func runNotFound() Response {
	return errorResponse(404, "run_not_found", "This wallet step has ended or belongs to another session. Start again.")
}

// loadRun finds a run of this session (and kind, unless empty) and makes
// sure this process holds it, rebuilding it when another process (or an
// earlier version) had it. The run is locked until p.release().
func (s *Service) loadRun(ctx context.Context, id string, pr *Principal, kind string) (*pending, *Response) {
	if id == "" {
		return nil, ptr(runNotFound())
	}
	// Lock this process's copy first, then read the store, so a request
	// that waited for the lock sees the version the last one left.
	s.liveMu.Lock()
	lr := s.live[id]
	if lr == nil {
		lr = &liveRun{version: -1}
		s.live[id] = lr
	}
	s.liveMu.Unlock()
	lr.mu.Lock()
	fail := func(r Response) (*pending, *Response) {
		if lr.run == nil {
			s.dropLive(id)
		}
		lr.mu.Unlock()
		return nil, &r
	}
	row, err := s.host.Store().FindOne(ctx, runModel, hostapi.Where{"id": id})
	if err != nil {
		return fail(s.storeError(err))
	}
	if row == nil || rowString(row, "userId") != pr.UserID || rowString(row, "sessionId") != pr.SessionID ||
		(kind != "" && rowString(row, "kind") != kind) || !s.host.Now().Before(rowTime(row, "expiresAt")) {
		return fail(runNotFound())
	}
	st, err := s.openRun(row)
	if err != nil {
		return fail(s.internal(err))
	}
	version := int(rowNumber(row, "version"))
	p := &pending{
		id: id, kind: rowString(row, "kind"), userID: pr.UserID, sessionID: pr.SessionID, chain: rowString(row, "chain"),
		txID: rowString(row, "txId"), version: version, state: st, live: lr,
	}
	lr.expires = rowTime(row, "expiresAt")
	lr.rebuilt = false
	if lr.run != nil && lr.version == version {
		return p, nil
	}
	if lr.run != nil {
		lr.run.Close()
		lr.run = nil
	}
	if err := s.rebuild(ctx, p); err != nil {
		// A history that does not hold together ends the run for good:
		// its seed is deleted and nothing more is ever answered with it.
		if errors.Is(err, errReplay) {
			s.destroyRun(ctx, p)
		}
		p.release()
		s.dropLive(id)
		s.host.Log("warn", "wallet step could not be rebuilt", map[string]any{"error": err.Error()})
		return nil, ptr(errorResponse(409, "run_conflict", "This wallet step moved on elsewhere or could not be continued. Start again."))
	}
	return p, nil
}

// rebuild starts the app party again from the seed, replays the client's
// messages and checks that it gives the same answers as before.
func (s *Service) rebuild(ctx context.Context, p *pending) error {
	start, err := s.starterFor(ctx, p)
	if err != nil {
		return err
	}
	// Check the history before anything touches the seed.
	st := p.state
	if len(st.InHash) != len(st.In) {
		return fmt.Errorf("%w: message count", errReplay)
	}
	chain := ""
	for i, m := range st.In {
		h := fullHash(m)
		if h != st.InHash[i] {
			return fmt.Errorf("%w: message %d", errReplay, i)
		}
		chain = chainNext(chain, h)
	}
	if chain != st.InChain {
		return fmt.Errorf("%w: message order", errReplay)
	}
	derived := runSeed(st.Seed, p.id, p.userID, p.kind, p.chain, st.WalletID, st.Plan)
	if seedBind(derived) != st.Bind {
		return fmt.Errorf("%w: the plan or its participants", errReplay)
	}
	run, err := start(mpc.WithSeed(context.Background(), derived))
	if err != nil {
		return err
	}
	for _, m := range p.state.In {
		if err := run.Deliver(m); err != nil {
			run.Close()
			return fmt.Errorf("%w: %v", errReplay, err)
		}
	}
	want := map[string]int{}
	for _, h := range p.state.Out {
		want[h]++
	}
	missing := len(p.state.Out)
	var extra []json.RawMessage
	deadline := time.Now().Add(maxRebuild)
	for missing > 0 {
		if time.Now().After(deadline) {
			run.Close()
			return errors.New("replay did not repeat its answers in time")
		}
		run.Wait(ctx, 200*time.Millisecond)
		for _, m := range run.Take() {
			if h := msgHash(m); want[h] > 0 {
				want[h]--
				missing--
			} else {
				extra = append(extra, m)
			}
		}
		if err := run.Err(); err != nil {
			run.Close()
			return fmt.Errorf("%w: %v", errReplay, err)
		}
		if missing > 0 && run.Done() && len(run.Take()) == 0 {
			run.Close()
			return fmt.Errorf("%w: different answers", errReplay)
		}
	}
	p.live.run = run
	p.live.version = p.version
	p.live.extra = extra
	p.live.rebuilt = true
	return nil
}

func (s *Service) starterFor(ctx context.Context, p *pending) (starter, error) {
	plan := p.state.Plan
	switch p.kind {
	case "create":
		return func(c context.Context) (*mpc.Run, error) { return mpc.StartKeygen(c, plan, mpc.App) }, nil
	case "send", "recover":
		w, err := s.host.Store().FindOne(ctx, "wallet", hostapi.Where{"id": p.walletID()})
		if err != nil || w == nil {
			return nil, fmt.Errorf("wallet missing: %v", err)
		}
		app, err := s.openShare(ctx, w)
		if err != nil {
			return nil, err
		}
		if p.kind == "send" {
			return func(c context.Context) (*mpc.Run, error) { return mpc.StartSign(c, plan, app) }, nil
		}
		return func(c context.Context) (*mpc.Run, error) {
			return mpc.StartReshare(c, plan, []*mpc.Share{app}, mpc.App)
		}, nil
	}
	return nil, errors.New("unknown run kind " + p.kind)
}

// commitStep records the client's new messages and the answers about to be
// sent, moving the version on. Only the request that moves it may send its
// answers.
func (s *Service) commitStep(ctx context.Context, p *pending, in []json.RawMessage, out []json.RawMessage) error {
	for _, m := range in {
		h := fullHash(m)
		p.state.In = append(p.state.In, m)
		p.state.InHash = append(p.state.InHash, h)
		p.state.InChain = chainNext(p.state.InChain, h)
	}
	for _, m := range out {
		p.state.Out = append(p.state.Out, msgHash(m))
	}
	sealed, err := s.sealRun(p)
	if err != nil {
		return err
	}
	_, err = s.host.Store().Update(ctx, runModel, hostapi.Where{"id": p.id, "version": float64(p.version)}, hostapi.Row{"state": sealed, "version": float64(p.version + 1)})
	if err != nil {
		return err
	}
	p.version++
	p.live.version = p.version
	return nil
}

// endRun removes the run's record; only one request can. It reports
// whether this request did.
func (s *Service) endRun(ctx context.Context, p *pending) bool {
	row, err := s.host.Store().Consume(ctx, runModel, hostapi.Where{"id": p.id})
	if err != nil {
		s.host.Log("error", "could not end a wallet step", map[string]any{"error": err.Error()})
	}
	if p.live.run != nil {
		p.live.run.Close()
	}
	clear(p.state.Seed)
	s.dropLive(p.id)
	return err == nil && row != nil
}

// destroyRun deletes a run whose history cannot be trusted, with its seed,
// and stops its send from counting toward the daily limit.
func (s *Service) destroyRun(ctx context.Context, p *pending) {
	s.audit(ctx, p.userID, "wallet.run.aborted", map[string]any{"chain": p.chain, "kind": p.kind, "run": p.id})
	s.failRun(ctx, p)
}

// failRun ends a run that went wrong. A send that never finished stops
// counting toward the daily limit.
func (s *Service) failRun(ctx context.Context, p *pending) {
	if s.endRun(ctx, p) && p.txID != "" {
		s.setTxStatus(ctx, p.txID, "failed", "")
	}
}

func (s *Service) dropLive(id string) {
	s.liveMu.Lock()
	delete(s.live, id)
	s.liveMu.Unlock()
}

// busy reports a run in progress for this user and chain.
func (s *Service) busy(ctx context.Context, userID, chain string) (bool, error) {
	n, err := s.host.Store().Count(ctx, runModel, hostapi.Where{"userId": userID, "chain": chain})
	return n > 0, err
}

const sweepEvery = 15 * time.Second

// sweep closes runs nobody finished, in the store and in memory. A send
// that never finished stops counting toward the daily limit.
func (s *Service) sweep(ctx context.Context) {
	now := s.host.Now()
	s.liveMu.Lock()
	for id, lr := range s.live {
		if now.After(lr.expires) && lr.mu.TryLock() {
			if lr.run != nil {
				lr.run.Close()
			}
			delete(s.live, id)
			lr.mu.Unlock()
		}
	}
	due := now.Sub(s.lastSweep) >= sweepEvery
	if due {
		s.lastSweep = now
	}
	s.liveMu.Unlock()
	if !due {
		return
	}
	s.sweepSessions(ctx, now)
	s.flushUsage(ctx, now)
	store := s.host.Store()
	for {
		rows, err := store.FindMany(ctx, runModel, hostapi.Query{Before: &hostapi.Before{Field: "expiresAt", Millis: now.UnixMilli()}, Limit: 100})
		if err != nil || len(rows) == 0 {
			return
		}
		for _, r := range rows {
			if gone, err := store.Consume(ctx, runModel, hostapi.Where{"id": r["id"]}); err == nil && gone != nil {
				if tx := rowString(r, "txId"); tx != "" {
					s.setTxStatus(ctx, tx, "failed", "")
				}
			}
		}
		if len(rows) < 100 {
			return
		}
	}
}

func rowNumber(r hostapi.Row, field string) float64 {
	v, _ := r[field].(float64)
	return v
}

// ----- sealing -----

const (
	purposeShare = "kingsauth wallet app share v1"
	purposeRun   = "kingsauth wallet run v1"
)

// Sealed values are "v2:" + key id + ":" + base64(nonce || AES-256-GCM).
// The key id (8 hex characters of a keyed hash) says which wallet key
// sealed it, so a value opens with KINGSAUTH_WALLET_KEY or with
// KINGSAUTH_WALLET_KEY_PREVIOUS during a rotation. Values from before key
// ids ("v1:") are tried with each key in turn.

const sealPrefixV2 = "v2:"

type keyEntry struct {
	id  string
	key string
}

func keyID(key string) string {
	return hex.EncodeToString(deriveKey(key, "kingsauth wallet key id")[:4])
}

func (s *Service) seal(purpose string, plain, aad []byte) (string, error) {
	k := s.keys[0]
	gcm, err := newGCM(deriveKey(k.key, purpose))
	if err != nil {
		return "", err
	}
	nonce, err := s.host.RandomBytes(gcm.NonceSize())
	if err != nil {
		return "", err
	}
	return sealPrefixV2 + k.id + ":" + base64.StdEncoding.EncodeToString(gcm.Seal(nonce, nonce, plain, aad)), nil
}

// open opens a sealed value. stale reports that it was sealed with an
// older key or format, and should be sealed again.
func (s *Service) open(purpose, sealed string, aad []byte) (plain []byte, stale bool, err error) {
	var candidates []keyEntry
	var raw string
	if rest, ok := strings.CutPrefix(sealed, sealPrefixV2); ok {
		id, body, ok := strings.Cut(rest, ":")
		if !ok {
			return nil, false, errors.New("wallet: sealed data is in an unknown format")
		}
		for _, k := range s.keys {
			if k.id == id {
				candidates = append(candidates, k)
			}
		}
		if len(candidates) == 0 {
			return nil, false, errors.New("wallet: sealed with a wallet key that is neither KINGSAUTH_WALLET_KEY nor KINGSAUTH_WALLET_KEY_PREVIOUS")
		}
		raw = body
	} else if body, ok := strings.CutPrefix(sealed, sealPrefix); ok {
		candidates, raw = s.keys, body
	} else {
		return nil, false, errors.New("wallet: sealed data is in an unknown format")
	}
	b, err := base64.StdEncoding.DecodeString(raw)
	if err != nil {
		return nil, false, err
	}
	for _, k := range candidates {
		gcm, err := newGCM(deriveKey(k.key, purpose))
		if err != nil {
			return nil, false, err
		}
		if len(b) < gcm.NonceSize() {
			return nil, false, errors.New("wallet: sealed data is too short")
		}
		if plain, err := gcm.Open(nil, b[:gcm.NonceSize()], b[gcm.NonceSize():], aad); err == nil {
			return plain, k.id != s.keys[0].id || !strings.HasPrefix(sealed, sealPrefixV2), nil
		}
	}
	return nil, false, errors.New("wallet: sealed data does not open with KINGSAUTH_WALLET_KEY or KINGSAUTH_WALLET_KEY_PREVIOUS")
}
