// Package service is the server side of KingsAuth wallets. It holds the app
// share of each wallet, runs the app's party in key generation, signing and
// recovery, applies the developer's sending limits, and broadcasts signed
// transactions through the developer's RPC. Like the engine, it does no I/O
// of its own: everything goes through hostapi.Host.
//
// It is built into wallet.wasm, which the host loads only when wallets are
// turned on. The host resolves the session with the main engine first and
// passes the result in Request.Principal.
package service

import (
	"context"
	"crypto/ed25519"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/url"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
	"github.com/kingsauth/kingsauth/engine/wallet/evm"
	"github.com/kingsauth/kingsauth/engine/wallet/mpc"
	"github.com/kingsauth/kingsauth/engine/wallet/safe"
)

// Version is the wallet module release.
const Version = "0.1.0-phase2"

// Config is the wallets part of auth.ts.
type Config struct {
	BasePath string `json:"basePath"`
	// WalletKey encrypts app shares at rest. It is separate from the app
	// secret (KINGSAUTH_WALLET_KEY) and at least 32 characters.
	WalletKey string `json:"walletKey"`
	// WalletKeysPrevious are older wallet keys, kept while rotating
	// (KINGSAUTH_WALLET_KEY_PREVIOUS). They only open; new seals use
	// WalletKey.
	WalletKeysPrevious []string `json:"walletKeysPrevious"`
	// Chains turns chains on, by key, each with the developer's RPC address.
	Chains map[string]ChainConfig `json:"chains"`
	// PerTransactionLimit, in native units (such as "0.1"): sending more
	// than this needs a fresh step-up. Defaults to 0.1.
	PerTransactionLimit string `json:"perTransactionLimit"`
	// DailyLimit, in native units: the most one wallet sends in any 24
	// hours. Defaults to 1.
	DailyLimit string `json:"dailyLimit"`
	// ConfirmNewRecipients asks for a fresh step-up before the first send
	// to an address. Defaults to true.
	ConfirmNewRecipients *bool `json:"confirmNewRecipients"`
	// Plan "pro" turns on the Pro features: paymasters, fees in tokens and
	// session keys. It says what the developer wants: the features work
	// only with a current entitlement from the hosted wallet service
	// (entitlement.go).
	Plan string `json:"plan"`
	// ProjectKey ("kwp_...") and EntitlementURL, the hosted wallet
	// service's address, are how the service gets its entitlement. Both
	// are needed with plan "pro".
	ProjectKey     string `json:"projectKey"`
	EntitlementURL string `json:"entitlementUrl"`
	// EntitlementKeys replaces the pinned keys in tests. Never read from
	// JSON, so a host cannot set it.
	EntitlementKeys map[string]ed25519.PublicKey `json:"-"`
}

type ChainConfig struct {
	RPCURL string `json:"rpcUrl"`
	// Account is "eoa" (the default: the split key's own address holds
	// the funds) or "safe" (the split key owns a Safe smart account).
	// It applies to wallets created from then on.
	Account string `json:"account"`
	// BundlerURL is the developer's ERC-4337 bundler for this chain,
	// needed with account "safe".
	BundlerURL string `json:"bundlerUrl"`
	// Paymaster and SessionKeys are Pro features (pro.go, sessions.go).
	Paymaster   *PaymasterConfig   `json:"paymaster"`
	SessionKeys *SessionKeysConfig `json:"sessionKeys"`
	// Tokens the app allows, by symbol.
	Tokens map[string]TokenConfig `json:"tokens"`
	// Contracts the app allows calls to, by name.
	Contracts map[string]ContractConfig `json:"contracts"`
}

// ConfigError names the setting to fix, like the engine's.
type ConfigError struct {
	Field string
	Fix   string
}

func (e *ConfigError) Error() string {
	return fmt.Sprintf("kingsauth: %s is not set correctly. %s", e.Field, e.Fix)
}

// Principal is the signed-in caller, as the main engine resolved it.
type Principal struct {
	UserID      string `json:"userId"`
	SessionID   string `json:"sessionId"`
	StepUpFresh bool   `json:"stepUpFresh"`
}

// Request and Response match the engine's JSON shapes.
type Request struct {
	Method    string            `json:"method"`
	URL       string            `json:"url"`
	Headers   map[string]string `json:"headers"`
	Body      string            `json:"body"`
	IP        string            `json:"ip,omitempty"`
	Principal *Principal        `json:"principal"`
}

type Response struct {
	Status  int               `json:"status"`
	Headers map[string]string `json:"headers"`
	Body    string            `json:"body"`
}

// Service answers the /wallet routes.
type Service struct {
	cfg      Config
	host     hostapi.Host
	keys     []keyEntry // current first, then previous
	chains   map[string]evm.Chain
	assets   map[string]*assets
	perTx    *big.Int
	daily    *big.Int
	confirm  bool
	runLimit time.Duration

	// Runs this process holds in memory; the store has them all (runs.go).
	liveMu    sync.Mutex
	live      map[string]*liveRun
	lastSweep time.Time
	checked   map[string]bool // chains whose smart account contracts were checked
	ent       entState

	lastUsageTry time.Time
}

const maxRunWait = 10 * time.Second

// maxBackupBlob bounds a sealed passkey backup. A sealed share is about
// 200 KB of text.
const maxBackupBlob = 1 << 20

// New checks the configuration and fails closed.
func New(cfg Config, host hostapi.Host) (*Service, error) {
	if host == nil {
		return nil, errors.New("kingsauth: wallets need a host")
	}
	if len(cfg.WalletKey) < 32 {
		return nil, &ConfigError{"wallets.walletKey", "Set wallets.walletKey (from KINGSAUTH_WALLET_KEY) to a random value of at least 32 characters, separate from KINGSAUTH_SECRET. `npx kingsauth init` makes one."}
	}
	s0 := []keyEntry{{keyID(cfg.WalletKey), cfg.WalletKey}}
	for _, k := range cfg.WalletKeysPrevious {
		if len(k) < 32 {
			return nil, &ConfigError{"wallets.walletKeyPrevious", "KINGSAUTH_WALLET_KEY_PREVIOUS must be the old wallet key, at least 32 characters."}
		}
		if k == cfg.WalletKey {
			return nil, &ConfigError{"wallets.walletKeyPrevious", "KINGSAUTH_WALLET_KEY_PREVIOUS is the same as KINGSAUTH_WALLET_KEY. Put the new key in KINGSAUTH_WALLET_KEY."}
		}
		s0 = append(s0, keyEntry{keyID(k), k})
	}
	if len(cfg.Chains) == 0 {
		return nil, &ConfigError{"wallets.chains", "Choose at least one chain, such as \"base-sepolia\", with your RPC address. Supported chains: " + supportedTestnets() + "."}
	}
	s := &Service{cfg: cfg, host: host, chains: map[string]evm.Chain{}, assets: map[string]*assets{}, live: map[string]*liveRun{}, checked: map[string]bool{}, runLimit: mpc.RunTimeout, keys: s0}
	for key, cc := range cfg.Chains {
		c, ok := evm.ChainByKey(key)
		if !ok {
			return nil, &ConfigError{"wallets.chains." + key, "This chain is not supported. Supported chains: " + supportedTestnets() + "."}
		}
		if !c.Testnet {
			return nil, &ConfigError{"wallets.chains." + key, "Wallets work on testnets only until the key-splitting library is audited."}
		}
		if !validRPC(cc.RPCURL) {
			return nil, &ConfigError{"wallets.chains." + key + ".rpcUrl", "Give an https address for this chain's RPC (http is allowed only for localhost)."}
		}
		switch cc.Account {
		case "", "eoa":
			if cc.BundlerURL != "" {
				return nil, &ConfigError{"wallets.chains." + key + ".bundlerUrl", "A bundler is only used with account: \"safe\"."}
			}
		case "safe":
			if !c.SmartAccounts {
				return nil, &ConfigError{"wallets.chains." + key + ".account", "Smart accounts are not offered on this chain yet. See the list in docs/wallets.md."}
			}
			if !validRPC(cc.BundlerURL) {
				return nil, &ConfigError{"wallets.chains." + key + ".bundlerUrl", "Smart accounts send through your ERC-4337 bundler. Give its https address for this chain."}
			}
		default:
			return nil, &ConfigError{"wallets.chains." + key + ".account", "Use \"eoa\" or \"safe\"."}
		}
		s.chains[key] = c
		a, err := parseAssets(key, cc)
		if err != nil {
			return nil, err
		}
		s.assets[key] = a
		if err := proChain(key, c, cc, cfg.Plan, a); err != nil {
			return nil, err
		}
	}
	if cfg.Plan == "pro" && cfg.ProjectKey == "" {
		return nil, &ConfigError{"wallets.projectKey", "Pro needs your project key from the wallet service (it starts with kwp_)."}
	}
	if cfg.ProjectKey != "" {
		if _, ok := projectID(cfg.ProjectKey); !ok {
			return nil, &ConfigError{"wallets.projectKey", "This is not a wallet service project key (it starts with kwp_)."}
		}
		if !validRPC(cfg.EntitlementURL) {
			return nil, &ConfigError{"wallets.entitlementUrl", "Give the https address of the wallet service your project is on."}
		}
	}
	var err error
	if s.perTx, err = limit(cfg.PerTransactionLimit, "0.1"); err != nil {
		return nil, &ConfigError{"wallets.perTransactionLimit", "Give an amount in native units, such as \"0.1\"."}
	}
	if s.daily, err = limit(cfg.DailyLimit, "1"); err != nil {
		return nil, &ConfigError{"wallets.dailyLimit", "Give an amount in native units, such as \"1\"."}
	}
	if s.perTx.Cmp(s.daily) > 0 {
		return nil, &ConfigError{"wallets.perTransactionLimit", "It cannot be above the daily limit."}
	}
	s.confirm = cfg.ConfirmNewRecipients == nil || *cfg.ConfirmNewRecipients
	return s, nil
}

func validRPC(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return false
	}
	if u.Scheme == "https" {
		return true
	}
	h := u.Hostname()
	return u.Scheme == "http" && (h == "localhost" || h == "127.0.0.1" || h == "::1")
}

func limit(v, def string) (*big.Int, error) {
	if v == "" {
		v = def
	}
	n, err := ParseUnits(v)
	if err != nil || n.Sign() <= 0 {
		return nil, errors.New("bad limit")
	}
	return n, nil
}

// Handle answers one /wallet request.
func (s *Service) Handle(ctx context.Context, req Request) (resp Response) {
	defer func() {
		if r := recover(); r != nil {
			s.host.Log("error", "wallet panic", map[string]any{"panic": fmt.Sprint(r)})
			resp = errorResponse(500, "internal_error", "Something went wrong. Try again.")
		}
	}()
	s.sweep(ctx)
	u, err := url.Parse(req.URL)
	if err != nil {
		return errorResponse(400, "bad_request", "The request URL could not be read.")
	}
	route := strings.TrimPrefix(strings.TrimSuffix(u.Path, "/"), s.cfg.BasePath)
	method := strings.ToUpper(req.Method)
	p := req.Principal
	if p == nil || p.UserID == "" {
		return errorResponse(401, "unauthorized", "Sign in first.")
	}
	switch {
	case method == "GET" && route == "/wallets":
		return s.list(ctx, p)
	case method == "GET" && route == "/wallet/balance":
		return s.balance(ctx, p, u.Query().Get("chain"))
	case method == "GET" && route == "/wallet/transactions":
		return s.transactions(ctx, p, u.Query().Get("chain"))
	case method == "POST" && route == "/wallet/create":
		return s.create(ctx, req, p)
	case method == "POST" && route == "/wallet/create/finish":
		return s.createFinish(ctx, req, p)
	case method == "POST" && route == "/wallet/run":
		return s.step(ctx, req, p)
	case method == "POST" && route == "/wallet/cancel":
		return s.cancel(ctx, req, p)
	case method == "POST" && route == "/wallet/send":
		return s.send(ctx, req, p)
	case method == "POST" && route == "/wallet/send/finish":
		return s.sendFinish(ctx, req, p)
	case method == "POST" && route == "/wallet/session/create":
		return s.sessionCreate(ctx, req, p)
	case method == "POST" && route == "/wallet/session/send":
		return s.sessionSend(ctx, req, p)
	case method == "POST" && route == "/wallet/session/remove":
		return s.sessionRemove(ctx, req, p)
	case method == "POST" && route == "/wallet/session/revoke":
		return s.sessionRevoke(ctx, req, p)
	case method == "GET" && route == "/wallet/sessions":
		return s.sessionList(ctx, p, u.Query().Get("chain"))
	case method == "POST" && route == "/wallet/recover":
		return s.recoverStart(ctx, req, p)
	case method == "POST" && route == "/wallet/recover/finish":
		return s.recoverFinish(ctx, req, p)
	}
	return errorResponse(404, "not_found", "No KingsAuth route matches this path.")
}

// ----- runs -----

func (s *Service) newID() (string, error) {
	b, err := s.host.RandomBytes(16)
	if err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

// POST /wallet/run {runId, messages, waitMs}: deliver the client's
// messages and answer with the app party's.
func (s *Service) step(ctx context.Context, req Request, pr *Principal) Response {
	var body struct {
		RunID    string            `json:"runId"`
		Messages []json.RawMessage `json:"messages"`
		WaitMs   int               `json:"waitMs"`
	}
	if !decode(req, &body) {
		return errorResponse(400, "bad_request", "Send runId and messages.")
	}
	// Deliver the client's messages and record them. The lock is held only
	// for this and for taking the answers, not while waiting: the client
	// sends and long-polls at the same time, often to different servers.
	// When another server moved the step on first, this one throws away
	// what it did (nothing of it was sent) and tries again from the store.
	var run *mpc.Run
	var wait time.Duration
	ready := false
	for attempt := 0; ; attempt++ {
		p, resp := s.loadRun(ctx, body.RunID, pr, "")
		if resp != nil {
			return *resp
		}
		run = p.live.run
		for _, m := range body.Messages {
			if err := run.Deliver(m); err != nil {
				s.failRun(ctx, p)
				p.release()
				s.host.Log("warn", "wallet run refused a message", map[string]any{"error": err.Error()})
				return errorResponse(400, "run_failed", "The wallet step failed. Start again.")
			}
		}
		if len(body.Messages) > 0 {
			if err := s.commitStep(ctx, p, body.Messages, nil); err != nil {
				if r, retry := s.stepConflict(p, err, attempt); !retry {
					return r
				}
				continue
			}
		}
		wait = min(time.Duration(body.WaitMs)*time.Millisecond, maxRunWait)
		if p.live.rebuilt {
			wait = rebuiltWait
		}
		ready = len(p.live.extra) > 0
		p.release()
		break
	}

	// Wait for answers, then take them. The answers go out only if this
	// request moved the step on. A rebuilt party has only just caught up,
	// so it gets longer to answer (see rebuiltWait).
	for attempt, waited := 0, false; ; attempt++ {
		if wait > 0 && !ready {
			run.Wait(ctx, wait)
		}
		p, resp := s.loadRun(ctx, body.RunID, pr, "")
		if resp != nil {
			return *resp
		}
		run = p.live.run
		out := append(p.live.extra, run.Take()...)
		p.live.extra = nil
		if len(out) == 0 && p.live.rebuilt && !run.Done() && !waited {
			p.release()
			wait, ready, waited = rebuiltWait, false, true
			continue
		}
		if len(out) > 0 {
			if err := s.commitStep(ctx, p, nil, out); err != nil {
				if r, retry := s.stepConflict(p, err, attempt); !retry {
					return r
				}
				wait, ready = 0, false
				continue
			}
		}
		res := map[string]any{"messages": nonNil(out), "done": run.Done()}
		if err := run.Err(); err != nil {
			s.host.Log("warn", "wallet run failed", map[string]any{"error": err.Error()})
			res["error"] = "run_failed"
		}
		p.release()
		return jsonResponse(200, res)
	}
}

const maxConflictRetries = 8

// stepConflict drops this process's copy of a run after a failed commit.
// It reports whether to try again (another server moved the step on).
func (s *Service) stepConflict(p *pending, err error, attempt int) (Response, bool) {
	p.live.run.Close()
	p.live.run = nil
	p.release()
	s.dropLive(p.id)
	if !errors.Is(err, hostapi.ErrNotFound) {
		return s.storeError(err), false
	}
	if attempt+1 < maxConflictRetries {
		return Response{}, true
	}
	return errorResponse(409, "run_conflict", "This wallet step moved on elsewhere or could not be continued. Start again."), false
}

func nonNil(m []json.RawMessage) []json.RawMessage {
	if m == nil {
		return []json.RawMessage{}
	}
	return m
}

// POST /wallet/cancel {runId}
func (s *Service) cancel(ctx context.Context, req Request, pr *Principal) Response {
	var body struct {
		RunID string `json:"runId"`
	}
	decode(req, &body)
	if p, resp := s.loadRun(ctx, body.RunID, pr, ""); resp == nil {
		s.failRun(ctx, p)
		p.release()
	}
	return jsonResponse(200, map[string]any{"status": "cancelled"})
}

// finished waits briefly for the app party to finish, then checks the run.
func finished(ctx context.Context, p *pending) error {
	run := p.live.run
	wait := 2 * time.Second
	if p.live.rebuilt {
		wait = rebuiltWait
	}
	for end := time.Now().Add(wait); !run.Done() && run.Err() == nil && time.Now().Before(end); {
		run.Wait(ctx, time.Until(end))
		run.Take() // nothing more goes to the client once it asks to finish
	}
	if err := run.Err(); err != nil {
		return err
	}
	if !run.Done() {
		return errors.New("not finished")
	}
	return nil
}

// ----- wallets -----

func (s *Service) chain(key string) (evm.Chain, bool) {
	c, ok := s.chains[key]
	return c, ok
}

func (s *Service) wallet(ctx context.Context, userID, chain string) (hostapi.Row, error) {
	return s.host.Store().FindOne(ctx, "wallet", hostapi.Where{"userId": userID, "chain": chain})
}

func (s *Service) walletJSON(w hostapi.Row) map[string]any {
	c := s.chains[rowString(w, "chain")]
	addr := s.holder(w)
	account := "eoa"
	if isAccount(w) {
		account = "safe"
	}
	return map[string]any{
		"id": w["id"], "chain": w["chain"], "address": addr, "backupKind": w["backupKind"],
		"createdAt": w["createdAt"], "chainId": c.ID, "symbol": c.Symbol,
		"explorerUrl": c.Explorer + "/address/" + addr,
		"account":     account, "owner": rowString(w, "address"),
	}
}

func (s *Service) chainsJSON() []map[string]any {
	keys := make([]string, 0, len(s.chains))
	for k := range s.chains {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	out := make([]map[string]any, 0, len(keys))
	for _, k := range keys {
		c := s.chains[k]
		a := s.assets[k]
		account := s.cfg.Chains[k].Account
		if account == "" {
			account = "eoa"
		}
		out = append(out, map[string]any{"key": c.Key, "name": c.Name, "id": c.ID, "symbol": c.Symbol, "testnet": c.Testnet, "account": account, "tokens": a.tokensJSON(), "contracts": a.contractsJSON()})
	}
	return out
}

// GET /wallets
func (s *Service) list(ctx context.Context, pr *Principal) Response {
	rows, err := s.host.Store().FindMany(ctx, "wallet", hostapi.Query{Where: hostapi.Where{"userId": pr.UserID}, OrderBy: "createdAt", Limit: 100})
	if err != nil {
		return s.storeError(err)
	}
	ws := make([]map[string]any, 0, len(rows))
	for _, w := range rows {
		if _, ok := s.chains[rowString(w, "chain")]; ok {
			ws = append(ws, s.walletJSON(w))
		}
	}
	return jsonResponse(200, map[string]any{
		"wallets": ws, "chains": s.chainsJSON(),
		"limits": map[string]any{
			"perTransaction": FormatUnits(s.perTx), "daily": FormatUnits(s.daily), "confirmNewRecipients": s.confirm,
		},
		"plan": s.planJSON(ctx),
	})
}

// GET /wallet/transactions?chain=
func (s *Service) transactions(ctx context.Context, pr *Principal, chain string) Response {
	w, err := s.wallet(ctx, pr.UserID, chain)
	if err != nil {
		return s.storeError(err)
	}
	if w == nil {
		return errorResponse(404, "wallet_not_found", "There is no wallet on this chain yet.")
	}
	rows, err := s.host.Store().FindMany(ctx, "wallet_tx", hostapi.Query{Where: hostapi.Where{"walletId": w["id"]}, OrderBy: "createdAt", Desc: true, Limit: 50})
	if err != nil {
		return s.storeError(err)
	}
	s.refreshOps(ctx, chain, rows)
	c := s.chains[chain]
	out := make([]map[string]any, 0, len(rows))
	for _, t := range rows {
		kind := txKind(t)
		item := map[string]any{
			"id": t["id"], "kind": kind, "to": t["to"], "status": t["status"],
			"nonce": t["nonce"], "hash": t["hash"], "createdAt": t["createdAt"],
		}
		if kind == "token" {
			if tok := s.assets[chain].tokenByAddress(rowString(t, "asset")); tok != nil {
				item["token"] = tok.Symbol
				item["amount"] = FormatAmount(bigOf(rowString(t, "value")), tok.Decimals)
			} else {
				item["token"], item["amount"] = t["asset"], rowString(t, "value")
			}
		} else {
			item["value"] = FormatUnits(bigOf(rowString(t, "value")))
		}
		if kind == "call" {
			item["function"] = t["method"]
		}
		if h := rowString(t, "hash"); h != "" {
			item["explorerUrl"] = c.Explorer + "/tx/" + h
		}
		if h := rowString(t, "userOpHash"); h != "" {
			item["userOpHash"] = h
		}
		out = append(out, item)
	}
	return jsonResponse(200, map[string]any{"transactions": out})
}

type backupBody struct {
	// Kind is "prf" (sealed with a passkey's PRF output; the blob is kept
	// here so any signed-in device can fetch it) or "file" (sealed with a
	// passphrase; the person keeps the file, nothing is stored here).
	Kind string `json:"kind"`
	Blob string `json:"blob"`
}

func (b backupBody) check() bool {
	switch b.Kind {
	case "prf":
		return b.Blob != "" && len(b.Blob) < maxBackupBlob
	case "file":
		return true
	}
	return false
}

// POST /wallet/create {chain}
func (s *Service) create(ctx context.Context, req Request, pr *Principal) Response {
	var body struct {
		Chain string `json:"chain"`
	}
	if !decode(req, &body) {
		return errorResponse(400, "bad_request", "Send the chain, such as {\"chain\":\"base-sepolia\"}.")
	}
	if _, ok := s.chain(body.Chain); !ok {
		return errorResponse(400, "chain_not_enabled", "This chain is not turned on in wallets.chains.")
	}
	w, err := s.wallet(ctx, pr.UserID, body.Chain)
	if err != nil {
		return s.storeError(err)
	}
	if w != nil {
		return errorResponse(409, "wallet_exists", "You already have a wallet on this chain.")
	}
	if busy, err := s.busy(ctx, pr.UserID, body.Chain); err != nil {
		return s.storeError(err)
	} else if busy {
		return busyResponse()
	}
	base, err := mpc.NewBase()
	if err != nil {
		return s.internal(err)
	}
	plan := mpc.Plan{Op: mpc.OpKeygen, Base: base}
	id, resp := s.beginRun(ctx, pr, "create", body.Chain, "", plan, nil, nil, "", func(c context.Context) (*mpc.Run, error) {
		return mpc.StartKeygen(c, plan, mpc.App)
	}, "")
	if resp != nil {
		return *resp
	}
	return jsonResponse(200, map[string]any{"runId": id, "plan": plan})
}

// POST /wallet/create/finish {runId, address, backup}
func (s *Service) createFinish(ctx context.Context, req Request, pr *Principal) Response {
	var body struct {
		RunID   string     `json:"runId"`
		Address string     `json:"address"`
		Backup  backupBody `json:"backup"`
	}
	if !decode(req, &body) || !body.Backup.check() {
		return errorResponse(400, "bad_request", "Send runId, address and backup {kind: \"prf\" with blob, or \"file\"}.")
	}
	p, resp := s.loadRun(ctx, body.RunID, pr, "create")
	if resp != nil {
		return *resp
	}
	defer p.release()
	if err := finished(ctx, p); err != nil {
		return errorResponse(409, "run_not_finished", "Key generation has not finished yet.")
	}
	app := p.live.run.Shares()[mpc.App]
	if !s.endRun(ctx, p) {
		return runNotFound()
	}
	if app == nil {
		return s.internal(errors.New("no app share"))
	}
	addr := evm.ChecksumAddress(app.Address())
	if !strings.EqualFold(addr, body.Address) {
		return errorResponse(400, "address_mismatch", "The device and the app agree on different wallets. Start again.")
	}
	id, err := s.newID()
	if err != nil {
		return s.internal(err)
	}
	sealed, err := s.sealShare(app, id, pr.UserID, p.chain, addr)
	if err != nil {
		return s.internal(err)
	}
	now := millis(s.host.Now())
	row := hostapi.Row{
		"id": id, "userId": pr.UserID, "chain": p.chain, "address": addr,
		"appShare": sealed, "backupKind": body.Backup.Kind, "backupBlob": nil,
		"account": "eoa", "accountAddress": nil,
		"createdAt": now, "updatedAt": now,
	}
	if s.cfg.Chains[p.chain].Account == "safe" {
		owner, _ := evm.ParseAddress(addr)
		row["account"], row["accountAddress"] = "safe", evm.ChecksumAddress(safe.Address(owner))
	}
	if body.Backup.Kind == "prf" {
		row["backupBlob"] = body.Backup.Blob
	}
	if w, err := s.wallet(ctx, pr.UserID, p.chain); err != nil {
		return s.storeError(err)
	} else if w != nil {
		return errorResponse(409, "wallet_exists", "You already have a wallet on this chain.")
	}
	created, err := s.host.Store().Create(ctx, "wallet", row)
	if err != nil {
		return s.storeError(err)
	}
	s.audit(ctx, pr.UserID, "wallet.created", map[string]any{"chain": p.chain, "address": addr, "backup": body.Backup.Kind, "ip": req.IP})
	return jsonResponse(200, map[string]any{"wallet": s.walletJSON(created)})
}

// ----- sending -----

// POST /wallet/send/finish {runId}
func (s *Service) sendFinish(ctx context.Context, req Request, pr *Principal) Response {
	var body struct {
		RunID string `json:"runId"`
	}
	if !decode(req, &body) {
		return errorResponse(400, "bad_request", "Send runId.")
	}
	p, resp := s.loadRun(ctx, body.RunID, pr, "send")
	if resp != nil {
		return *resp
	}
	defer p.release()
	if err := finished(ctx, p); err != nil {
		return errorResponse(409, "run_not_finished", "Signing has not finished yet.")
	}
	sig, err := p.live.run.Signature()
	if !s.endRun(ctx, p) {
		return runNotFound()
	}
	if err != nil {
		s.setTxStatus(ctx, p.txID, "failed", "")
		return s.internal(err)
	}
	w, err := s.host.Store().FindOne(ctx, "wallet", hostapi.Where{"id": p.walletID()})
	if err != nil || w == nil {
		s.setTxStatus(ctx, p.txID, "failed", "")
		return s.storeError(fmt.Errorf("wallet missing: %v", err))
	}
	if p.state.UserOp != nil {
		return s.finishUserOp(ctx, req, pr, p, w, sig)
	}
	tx, err := p.tx()
	if err != nil {
		s.setTxStatus(ctx, p.txID, "failed", "")
		return s.internal(err)
	}
	// The signature must recover to this wallet before anything is sent.
	sender, err := tx.Sender(sig)
	if err != nil || !strings.EqualFold(evm.ChecksumAddress(sender), rowString(w, "address")) {
		s.setTxStatus(ctx, p.txID, "failed", "")
		s.host.Log("error", "wallet signature does not match the wallet", nil)
		return errorResponse(500, "signature_mismatch", "The signature did not check out, so nothing was sent.")
	}
	raw := tx.Encode(sig)
	hash := tx.Hash(sig)
	hashHex := "0x" + hex.EncodeToString(hash[:])
	c := s.chains[p.chain]
	if _, err := s.rpc(ctx, p.chain, "eth_sendRawTransaction", "0x"+hex.EncodeToString(raw)); err != nil {
		s.setTxStatus(ctx, p.txID, "failed", "")
		s.host.Log("warn", "broadcast failed", map[string]any{"chain": p.chain, "error": err.Error()})
		return errorResponse(502, "broadcast_failed", "The network did not accept the transaction: "+err.Error())
	}
	s.setTxStatus(ctx, p.txID, "sent", hashHex)
	s.noteUsage(ctx, p.txID, "send")
	s.audit(ctx, pr.UserID, "wallet.sent", map[string]any{
		"chain": p.chain, "to": evm.ChecksumAddress(*tx.To), "value": FormatUnits(tx.Value), "data": len(tx.Data) > 0, "hash": hashHex, "ip": req.IP,
	})
	return jsonResponse(200, map[string]any{"hash": hashHex, "explorerUrl": c.Explorer + "/tx/" + hashHex, "transactionId": p.txID})
}

func (s *Service) setTxStatus(ctx context.Context, id, status, hash string) {
	data := hostapi.Row{"status": status, "updatedAt": millis(s.host.Now())}
	if hash != "" {
		data["hash"] = hash
	}
	if _, err := s.host.Store().Update(ctx, "wallet_tx", hostapi.Where{"id": id}, data); err != nil {
		s.host.Log("error", "could not record a wallet transaction", map[string]any{"error": err.Error()})
	}
}

// ----- recovery -----

// POST /wallet/recover {chain}: start a reshare between the app share and
// the backup. The device that ran it gets a new device share and backup;
// the old device share stops working. The address stays the same.
func (s *Service) recoverStart(ctx context.Context, req Request, pr *Principal) Response {
	var body struct {
		Chain string `json:"chain"`
	}
	if !decode(req, &body) {
		return errorResponse(400, "bad_request", "Send the chain.")
	}
	if _, ok := s.chain(body.Chain); !ok {
		return errorResponse(400, "chain_not_enabled", "This chain is not turned on in wallets.chains.")
	}
	if !pr.StepUpFresh {
		return errorResponse(403, "step_up_required", "Confirm it's you first: enter your password, a code or use a passkey.")
	}
	w, err := s.wallet(ctx, pr.UserID, body.Chain)
	if err != nil {
		return s.storeError(err)
	}
	if w == nil {
		return errorResponse(404, "wallet_not_found", "There is no wallet on this chain yet.")
	}
	if busy, err := s.busy(ctx, pr.UserID, body.Chain); err != nil {
		return s.storeError(err)
	} else if busy {
		return busyResponse()
	}
	app, err := s.openShare(ctx, w)
	if err != nil {
		return s.internal(err)
	}
	base, err := mpc.NewBase()
	if err != nil {
		return s.internal(err)
	}
	plan := mpc.Plan{Op: mpc.OpReshare, Base: base, Signers: []string{"app", "backup"}, Address: rowString(w, "address")}
	id, resp := s.beginRun(ctx, pr, "recover", body.Chain, rowString(w, "id"), plan, nil, nil, "", func(c context.Context) (*mpc.Run, error) {
		return mpc.StartReshare(c, plan, []*mpc.Share{app}, mpc.App)
	}, "")
	if resp != nil {
		return *resp
	}
	return jsonResponse(200, map[string]any{
		"runId": id, "plan": plan,
		"backup": map[string]any{"kind": w["backupKind"], "blob": w["backupBlob"]},
	})
}

// POST /wallet/recover/finish {runId, address, backup}
func (s *Service) recoverFinish(ctx context.Context, req Request, pr *Principal) Response {
	var body struct {
		RunID   string     `json:"runId"`
		Address string     `json:"address"`
		Backup  backupBody `json:"backup"`
	}
	if !decode(req, &body) || !body.Backup.check() {
		return errorResponse(400, "bad_request", "Send runId, address and the new backup.")
	}
	p, resp := s.loadRun(ctx, body.RunID, pr, "recover")
	if resp != nil {
		return *resp
	}
	defer p.release()
	if err := finished(ctx, p); err != nil {
		return errorResponse(409, "run_not_finished", "Recovery has not finished yet.")
	}
	app := p.live.run.Shares()[mpc.App]
	if !s.endRun(ctx, p) {
		return runNotFound()
	}
	w, err := s.host.Store().FindOne(ctx, "wallet", hostapi.Where{"id": p.walletID()})
	if err != nil || w == nil {
		return s.storeError(fmt.Errorf("wallet missing: %v", err))
	}
	addr := rowString(w, "address")
	if app == nil || evm.ChecksumAddress(app.Address()) != addr || !strings.EqualFold(body.Address, addr) {
		return errorResponse(400, "address_mismatch", "Recovery produced a different wallet, so nothing was changed.")
	}
	sealed, err := s.sealShare(app, rowString(w, "id"), pr.UserID, p.chain, addr)
	if err != nil {
		return s.internal(err)
	}
	data := hostapi.Row{"appShare": sealed, "backupKind": body.Backup.Kind, "backupBlob": nil, "updatedAt": millis(s.host.Now())}
	if body.Backup.Kind == "prf" {
		data["backupBlob"] = body.Backup.Blob
	}
	updated, err := s.host.Store().Update(ctx, "wallet", hostapi.Where{"id": w["id"]}, data)
	if err != nil {
		return s.storeError(err)
	}
	s.audit(ctx, pr.UserID, "wallet.recovered", map[string]any{"chain": p.chain, "address": addr, "backup": body.Backup.Kind, "ip": req.IP})
	return jsonResponse(200, map[string]any{"wallet": s.walletJSON(updated)})
}

// ----- helpers -----

func (s *Service) audit(ctx context.Context, userID, kind string, meta map[string]any) {
	id, _ := s.newID()
	m, _ := json.Marshal(meta)
	_, _ = s.host.Store().Create(ctx, "audit_event", hostapi.Row{
		"id": id, "userId": userID, "type": kind, "metadata": string(m), "createdAt": millis(s.host.Now()),
	})
}

func (s *Service) storeError(err error) Response {
	s.host.Log("error", "host call failed", map[string]any{"error": err.Error()})
	return errorResponse(500, "storage_error", "KingsAuth could not reach the database. Run `npx kingsauth doctor`.")
}

func (s *Service) internal(err error) Response {
	s.host.Log("error", "wallet error", map[string]any{"error": err.Error()})
	return errorResponse(500, "internal_error", "Something went wrong. Try again.")
}

func decode(req Request, v any) bool { return json.Unmarshal([]byte(req.Body), v) == nil }

func jsonResponse(status int, body any) Response {
	b, _ := json.Marshal(body)
	return Response{
		Status:  status,
		Headers: map[string]string{"content-type": "application/json; charset=utf-8", "cache-control": "no-store"},
		Body:    string(b),
	}
}

func errorResponse(status int, code, message string) Response {
	return jsonResponse(status, map[string]any{"error": map[string]string{"code": code, "message": message}})
}

func millis(t time.Time) float64 { return float64(t.UnixMilli()) }

func rowTime(r hostapi.Row, field string) time.Time {
	if v, ok := r[field].(float64); ok {
		return time.UnixMilli(int64(v))
	}
	return time.Time{}
}

func rowString(r hostapi.Row, field string) string {
	s, _ := r[field].(string)
	return s
}

func bigOf(s string) *big.Int {
	n, ok := new(big.Int).SetString(s, 10)
	if !ok {
		return new(big.Int)
	}
	return n
}

// supportedTestnets lists the chain keys wallets accept, for error messages.
func supportedTestnets() string {
	var keys []string
	for _, c := range evm.Chains {
		if c.Testnet {
			keys = append(keys, c.Key)
		}
	}
	return strings.Join(keys, ", ")
}
