package service

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"math/big"
	"strings"
	"time"

	"github.com/KarpelesLab/secp256k1"
	"github.com/kingsauth/kingsauth/engine/hostapi"
	"github.com/kingsauth/kingsauth/engine/wallet/evm"
	"github.com/kingsauth/kingsauth/engine/wallet/mpc"
	"github.com/kingsauth/kingsauth/engine/wallet/safe"
)

// Session keys (Pro). A session key lets the app send from a person's
// smart account without their device, within limits they approved once:
// one asset, at most an amount (optionally renewed every so many minutes),
// until it expires.
//
// The limits are held on chain by Safe's AllowanceModule: the session key
// is a delegate of the Safe with an allowance, so even the server cannot
// send more than the allowance with it. The key itself is made on the
// server, sealed with the wallet key, and never leaves. The expiry is the
// server's: once a session expires or is revoked, the sealed key is
// deleted, so nobody can sign with it again.
//
// Setting a session up is one operation the device signs, as for a send:
// it turns the module on (the first time), adds the delegate, sets its
// allowance and sends it a little native coin for its own gas.

const (
	sessionModel          = "wallet_session"
	maxSessionSeconds     = 30 * 24 * 3600
	defaultSessionSeconds = 24 * 3600
	defaultMaxSeconds     = 7 * 24 * 3600
	purposeSession        = "kingsauth wallet session key v1"
)

func sessionAAD(id, walletID, delegate string) []byte {
	return []byte("kingsauth wallet session v1\x00" + id + "\x00" + walletID + "\x00" + strings.ToLower(delegate))
}

// SessionRequest is what the person asked for and what the server added
// (the delegate and its gas float). The client checks the setup operation
// against it.
type SessionRequest struct {
	Delegate     string    `json:"delegate"`
	Token        *TokenRef `json:"token,omitempty"` // nil: the native coin
	Limit        string    `json:"limit"`           // in the asset's units
	ResetMinutes int       `json:"resetMinutes"`
	GasFloat     string    `json:"gasFloat"` // native units
}

func (r SessionRequest) allowance() (safe.Allowance, *big.Int, error) {
	var a safe.Allowance
	var err error
	if a.Delegate, err = evm.ParseAddress(r.Delegate); err != nil {
		return a, nil, err
	}
	dec := decimals
	if r.Token != nil {
		if a.Token, err = evm.ParseAddress(r.Token.Address); err != nil {
			return a, nil, err
		}
		dec = r.Token.Decimals
	}
	if a.Amount, err = ParseAmount(r.Limit, dec); err != nil || a.Amount.Sign() <= 0 || a.Amount.Cmp(safe.MaxAllowance) > 0 {
		return a, nil, errors.New("invalid_amount")
	}
	if r.ResetMinutes < 0 || r.ResetMinutes > 65535 {
		return a, nil, errors.New("bad reset")
	}
	a.ResetMinutes = uint16(r.ResetMinutes)
	float, err := ParseUnits(r.GasFloat)
	if err != nil {
		return a, nil, err
	}
	return a, float, nil
}

// CheckSessionOp is what the client runs before signing a session setup:
// the operation must make exactly the setup calls for this session, from
// the owner's own Safe, with the module turned on in the same operation
// or already.
func CheckSessionOp(req SessionRequest, chainID uint64, owner string, j safe.JSON, fee *FeeApproval) (string, error) {
	module, ok := safe.AllowanceModules[chainID]
	if !ok {
		return "", errMismatch
	}
	ownerAddr, err := evm.ParseAddress(owner)
	if err != nil {
		return "", err
	}
	a, float, err := req.allowance()
	if err != nil {
		return "", err
	}
	account := safe.Address(ownerAddr)
	return checkOp(chainID, owner, j, fee,
		safe.SessionCalls(account, module, true, a, float),
		safe.SessionCalls(account, module, false, a, float))
}

func (s *Service) sessionsOn(chain string) bool {
	sk := s.cfg.Chains[chain].SessionKeys
	return sk != nil && sk.Enabled
}

func sessionsOff() Response {
	return errorResponse(403, "sessions_not_enabled", "Session keys are not turned on for this chain in wallets.chains.")
}

// POST /wallet/session/create {chain, token?, limit, resetMinutes?, seconds?}
func (s *Service) sessionCreate(ctx context.Context, req Request, pr *Principal) Response {
	var body struct {
		Chain        string `json:"chain"`
		Token        string `json:"token"`
		Limit        string `json:"limit"`
		ResetMinutes int    `json:"resetMinutes"`
		Seconds      int    `json:"seconds"`
	}
	if !decode(req, &body) {
		return errorResponse(400, "bad_request", "Send chain, limit and, for a token, token.")
	}
	c, ok := s.chain(body.Chain)
	if !ok {
		return errorResponse(400, "chain_not_enabled", "This chain is not turned on in wallets.chains.")
	}
	if !s.sessionsOn(body.Chain) {
		return sessionsOff()
	}
	if !s.entitled(ctx, FeatureSessionKeys) {
		return planRequired()
	}
	if !pr.StepUpFresh {
		return jsonResponse(403, map[string]any{"error": map[string]string{
			"code": "step_up_required", "message": "Confirm it's you first: enter your password, a code or use a passkey.",
		}, "reasons": []string{"session_key"}})
	}
	sk := s.cfg.Chains[body.Chain].SessionKeys
	maxSec := sk.MaxSeconds
	if maxSec == 0 {
		maxSec = defaultMaxSeconds
	}
	if body.Seconds == 0 {
		body.Seconds = min(defaultSessionSeconds, maxSec)
	}
	if body.Seconds < 60 || body.Seconds > maxSec {
		return errorResponse(400, "invalid_session", "seconds must be between 60 and wallets.chains."+body.Chain+".sessionKeys.maxSeconds.")
	}
	if body.ResetMinutes < 0 || body.ResetMinutes > 65535 {
		return errorResponse(400, "invalid_session", "resetMinutes must be between 0 (a one-time budget) and 65535.")
	}
	w, err := s.wallet(ctx, pr.UserID, body.Chain)
	if err != nil {
		return s.storeError(err)
	}
	if w == nil {
		return errorResponse(404, "wallet_not_found", "There is no wallet on this chain yet.")
	}
	if !isAccount(w) {
		return errorResponse(400, "account_required", "Session keys need a smart account; this wallet was made without one.")
	}

	// The asset and its limit: within the daily limit for that asset.
	// Without a limit, a session key gets the small allowance: the same as
	// one send may be without a step-up.
	sreq := SessionRequest{Limit: body.Limit, ResetMinutes: body.ResetMinutes}
	daily, dec, asset, perTx := s.daily, decimals, "", s.perTx
	if body.Token != "" {
		t := s.assets[body.Chain].tokens[body.Token]
		if t == nil {
			return errorResponse(403, "token_not_allowed", "This token is not in wallets.chains."+body.Chain+".tokens.")
		}
		sreq.Token = &TokenRef{Symbol: t.Symbol, Address: evm.ChecksumAddress(t.Address), Decimals: t.Decimals}
		daily, dec, asset, perTx = t.daily, t.Decimals, strings.ToLower(evm.ChecksumAddress(t.Address)), t.perTx
	}
	if body.Limit == "" {
		body.Limit = FormatAmount(perTx, dec)
		sreq.Limit = body.Limit
	}
	limitAmt, err := ParseAmount(body.Limit, dec)
	if err != nil || limitAmt.Sign() <= 0 || limitAmt.Cmp(safe.MaxAllowance) > 0 {
		return errorOf("invalid_amount")
	}
	if limitAmt.Cmp(daily) > 0 {
		return errorResponse(400, "invalid_session", "The limit cannot be above the daily limit for this asset.")
	}
	gasFloat := sk.GasFloat
	if gasFloat == "" {
		gasFloat = "0.002"
	}
	sreq.GasFloat = gasFloat
	float, _ := ParseUnits(gasFloat)

	if busy, err := s.busy(ctx, pr.UserID, body.Chain); err != nil {
		return s.storeError(err)
	} else if busy {
		return busyResponse()
	}
	// The float counts against the native daily limit, like any send.
	r := &resolved{kind: "session", native: float, intent: Intent{Kind: "native"}}
	if resp := s.checkLimits(ctx, w, r, &Principal{UserID: pr.UserID, StepUpFresh: true}); resp != nil {
		return *resp
	}

	// The session key: made here, sealed at once, never sent anywhere.
	raw, err := s.host.RandomBytes(32)
	if err != nil {
		return s.internal(err)
	}
	key := secp256k1.PrivKeyFromBytes(raw)
	clear(raw)
	x, y, err := evm.ParsePublicKey(key.PubKey().SerializeUncompressed())
	if err != nil {
		return s.internal(err)
	}
	delegate := evm.Address(x, y)
	sreq.Delegate = evm.ChecksumAddress(delegate)
	r.recip = delegate
	id, err := s.newID()
	if err != nil {
		return s.internal(err)
	}
	keyBytes := key.Key.Bytes()
	sealed, err := s.seal(purposeSession, keyBytes[:], sessionAAD(id, rowString(w, "id"), sreq.Delegate))
	clear(keyBytes[:])
	key.Zero()
	if err != nil {
		return s.internal(err)
	}

	module := safe.AllowanceModules[c.ID]
	account := s.holder(w)
	enable := true
	if dep, err := s.deployed(ctx, c.Key, account); err != nil {
		return errorResponse(502, "rpc_failed", "The chain's RPC did not answer as expected. Try again.")
	} else if dep {
		on, err := s.ethCall(ctx, c.Key, mustAddr(account), safe.IsModuleEnabledCall(module))
		if err != nil {
			return errorResponse(502, "rpc_failed", "The chain's RPC did not answer as expected. Try again.")
		}
		enable = len(on) < 32 || on[31] != 1
	}
	a, _, err := sreq.allowance()
	if err != nil {
		return s.internal(err)
	}
	op, fee, resp := s.buildUserOp(ctx, c, w, safe.SessionCalls(mustAddr(account), module, enable, a, float))
	if resp != nil {
		return *resp
	}
	if op.Paymaster == nil || float.Sign() > 0 {
		balance, err := s.rpcQuantity(ctx, c.Key, "eth_getBalance", account, "latest")
		if err != nil {
			return errorResponse(502, "rpc_failed", "The chain's RPC did not answer as expected. Try again.")
		}
		cost := new(big.Int).Set(float)
		if op.Paymaster == nil {
			cost.Add(cost, opCost(op))
		}
		if balance.Cmp(cost) < 0 {
			return jsonResponse(400, map[string]any{"error": map[string]string{
				"code": "insufficient_funds", "message": "The wallet does not hold enough for the session key's gas and the network fee.",
			}, "balance": FormatUnits(balance), "needed": FormatUnits(cost)})
		}
	}
	if fee != nil {
		if resp := s.checkTokens(ctx, c.Key, &resolved{kind: "session"}, fee, account); resp != nil {
			return *resp
		}
	}

	now := s.host.Now()
	expires := now.Add(time.Duration(body.Seconds) * time.Second)
	if _, err := s.host.Store().Create(ctx, sessionModel, hostapi.Row{
		"id": id, "walletId": w["id"], "userId": pr.UserID, "chain": body.Chain, "delegate": strings.ToLower(sreq.Delegate),
		"asset": asset, "limitAmount": limitAmt.String(), "resetMinutes": float64(body.ResetMinutes),
		"sealedKey": sealed, "status": "pending", "removal": "none", "expiresAt": millis(expires), "createdAt": millis(now), "updatedAt": millis(now),
	}); err != nil {
		return s.storeError(err)
	}
	app, err := s.openShare(ctx, w)
	if err != nil {
		return s.internal(err)
	}
	digest := op.SafeOpHash(c.ID)
	plan := mpc.Plan{Op: mpc.OpSign, Digest: hex.EncodeToString(digest[:]), Signers: accountSigners, Address: rowString(w, "address")}
	txID, resp := s.recordTx(ctx, w, pr, c.Key, r, op.Nonce.Int64())
	if resp != nil {
		return *resp
	}
	runID, resp := s.beginRun(ctx, pr, "send", c.Key, rowString(w, "id"), plan, nil, op, txID, func(cx context.Context) (*mpc.Run, error) {
		return mpc.StartSign(cx, plan, app)
	}, id)
	if resp != nil {
		s.setTxStatus(ctx, txID, "failed", "")
		return *resp
	}
	return jsonResponse(200, map[string]any{
		"runId": runID, "plan": plan, "userOp": op.ToJSON(), "transactionId": txID,
		"session": map[string]any{"id": id, "expiresAt": millis(expires), "request": sreq},
		"maxFee":  maxFeeText(op, fee), "fee": fee, "sponsored": op.Paymaster != nil && fee == nil,
	})
}

func mustAddr(s string) [20]byte {
	a, _ := evm.ParseAddress(s)
	return a
}

func (s *Service) ethCall(ctx context.Context, chain string, to [20]byte, data []byte) ([]byte, error) {
	raw, err := s.rpc(ctx, chain, "eth_call", map[string]string{"to": evm.ChecksumAddress(to), "data": "0x" + hex.EncodeToString(data)}, "latest")
	if err != nil {
		return nil, err
	}
	var h string
	if json.Unmarshal(raw, &h) != nil {
		return nil, errors.New("eth_call: expected hex")
	}
	return hex.DecodeString(strings.TrimPrefix(h, "0x"))
}

// session loads one of the caller's sessions. An expired one is wiped.
func (s *Service) session(ctx context.Context, id string, pr *Principal) (hostapi.Row, *Response) {
	if id == "" {
		return nil, ptr(errorResponse(400, "bad_request", "Send sessionId."))
	}
	row, err := s.host.Store().FindOne(ctx, sessionModel, hostapi.Where{"id": id, "userId": pr.UserID})
	if err != nil {
		return nil, ptr(s.storeError(err))
	}
	if row == nil {
		return nil, ptr(errorResponse(404, "session_not_found", "There is no such session key."))
	}
	if rowString(row, "status") == "active" && !s.host.Now().Before(rowTime(row, "expiresAt")) {
		s.endSession(ctx, row, "expired")
	}
	return row, nil
}

// endSession deletes the sealed key: nobody can sign with it again.
func (s *Service) endSession(ctx context.Context, row hostapi.Row, status string) {
	upd := hostapi.Row{"status": status, "sealedKey": nil, "updatedAt": millis(s.host.Now())}
	// A key that was on the account leaves its delegate and allowance
	// there: queue it for removal (see removal.go).
	if rowString(row, "status") == "active" {
		upd["removal"] = "queued"
	}
	if _, err := s.host.Store().Update(ctx, sessionModel, hostapi.Where{"id": row["id"]}, upd); err != nil {
		s.host.Log("error", "could not end a session key", map[string]any{"error": err.Error()})
		return
	}
	row["status"], row["sealedKey"] = status, nil
	if r, ok := upd["removal"]; ok {
		row["removal"] = r
	}
}

func sessionJSON(row hostapi.Row) map[string]any {
	return map[string]any{
		"id": row["id"], "chain": row["chain"], "delegate": evm.ChecksumAddress(mustAddr(rowString(row, "delegate"))),
		"asset": row["asset"], "limit": row["limitAmount"], "resetMinutes": row["resetMinutes"],
		"status": row["status"], "removal": rowStringOr(row, "removal", "none"), "expiresAt": row["expiresAt"], "createdAt": row["createdAt"],
	}
}

// GET /wallet/sessions?chain=
func (s *Service) sessionList(ctx context.Context, pr *Principal, chain string) Response {
	rows, err := s.host.Store().FindMany(ctx, sessionModel, hostapi.Query{Where: hostapi.Where{"userId": pr.UserID, "chain": chain}, OrderBy: "createdAt", Desc: true, Limit: 50})
	if err != nil {
		return s.storeError(err)
	}
	out := make([]map[string]any, 0, len(rows))
	now := s.host.Now()
	for _, r := range rows {
		if rowString(r, "status") == "active" && !now.Before(rowTime(r, "expiresAt")) {
			s.endSession(ctx, r, "expired")
		}
		s.syncRemoval(ctx, r)
		j := sessionJSON(r)
		if a := rowString(r, "asset"); a != "" {
			if t := s.assets[chain].tokenByAddress(a); t != nil {
				j["token"] = t.Symbol
				j["limit"] = FormatAmount(bigOf(rowString(r, "limitAmount")), t.Decimals)
			}
		} else {
			j["limit"] = FormatUnits(bigOf(rowString(r, "limitAmount")))
		}
		out = append(out, j)
	}
	return jsonResponse(200, map[string]any{"sessions": out})
}

// POST /wallet/session/revoke {sessionId}
func (s *Service) sessionRevoke(ctx context.Context, req Request, pr *Principal) Response {
	var body struct {
		SessionID string `json:"sessionId"`
	}
	decode(req, &body)
	row, resp := s.session(ctx, body.SessionID, pr)
	if resp != nil {
		return *resp
	}
	if st := rowString(row, "status"); st == "active" || st == "pending" {
		s.endSession(ctx, row, "revoked")
		s.audit(ctx, pr.UserID, "wallet.session.revoked", map[string]any{"chain": row["chain"], "session": row["id"], "ip": req.IP})
	}
	return jsonResponse(200, map[string]any{"status": rowString(row, "status")})
}

// POST /wallet/session/send {sessionId, to, value} or {sessionId, token,
// to, amount}: a send signed by the session key alone.
func (s *Service) sessionSend(ctx context.Context, req Request, pr *Principal) Response {
	var body struct {
		sendBody
		SessionID string `json:"sessionId"`
	}
	if !decode(req, &body) {
		return errorOf("bad_request")
	}
	row, resp := s.session(ctx, body.SessionID, pr)
	if resp != nil {
		return *resp
	}
	if !s.entitled(ctx, FeatureSessionKeys) {
		s.endSession(ctx, row, "revoked")
		return planRequired()
	}
	switch rowString(row, "status") {
	case "active":
	case "expired":
		return errorResponse(403, "session_expired", "This session key has expired. Start a new one.")
	case "pending":
		return errorResponse(409, "session_not_ready", "This session key is still being set up.")
	default:
		return errorResponse(403, "session_revoked", "This session key was revoked.")
	}
	chain := rowString(row, "chain")
	c, ok := s.chain(chain)
	if !ok || !s.sessionsOn(chain) {
		return sessionsOff()
	}
	if body.Contract != "" {
		return errorResponse(403, "session_not_allowed", "Session keys send the native coin or a token, not contract calls.")
	}
	body.Chain = chain
	r, resp := s.resolve(body.sendBody)
	if resp != nil {
		return *resp
	}
	asset := ""
	if r.kind == "token" {
		asset = strings.ToLower(evm.ChecksumAddress(r.token.Address))
	}
	if asset != rowString(row, "asset") {
		return errorResponse(403, "session_not_allowed", "This session key is for another asset.")
	}
	w, err := s.host.Store().FindOne(ctx, "wallet", hostapi.Where{"id": row["walletId"]})
	if err != nil || w == nil {
		return s.storeError(errors.New("wallet missing"))
	}
	account := s.holder(w)
	for _, a := range []string{evm.ChecksumAddress(r.recip), evm.ChecksumAddress(r.call.To)} {
		if strings.EqualFold(a, account) || strings.EqualFold(a, rowString(w, "address")) || strings.EqualFold(a, rowString(row, "delegate")) {
			return errorResponse(400, "invalid_address", "This is the wallet's own address.")
		}
	}
	amount := r.native
	var tokenAddr [20]byte
	if r.kind == "token" {
		amount, tokenAddr = r.amount, r.token.Address
	}
	// The daily limit still applies; the step-up is the session itself.
	if resp := s.checkLimits(ctx, w, r, &Principal{UserID: pr.UserID, StepUpFresh: true}); resp != nil {
		return *resp
	}
	module := safe.AllowanceModules[c.ID]
	delegate := mustAddr(rowString(row, "delegate"))
	out, err := s.ethCall(ctx, chain, module, safe.TokenAllowanceCall(mustAddr(account), delegate, tokenAddr))
	if err != nil || len(out) < 64 {
		return errorResponse(502, "rpc_failed", "The chain's RPC did not answer as expected. Try again.")
	}
	left := new(big.Int).Sub(new(big.Int).SetBytes(out[:32]), new(big.Int).SetBytes(out[32:64]))
	if left.Cmp(amount) < 0 {
		dec := decimals
		if r.kind == "token" {
			dec = r.token.Decimals
		}
		if left.Sign() < 0 {
			left.SetInt64(0)
		}
		return jsonResponse(403, map[string]any{"error": map[string]string{
			"code": "session_limit_reached", "message": "This would go over the session key's limit.",
		}, "remaining": FormatAmount(left, dec)})
	}

	data := safe.AllowanceTransfer(mustAddr(account), tokenAddr, mustAddr(evm.ChecksumAddress(r.recip)), delegate, amount)
	tx, resp := s.buildTx(ctx, c, evm.ChecksumAddress(delegate), Call{To: module, Value: new(big.Int), Data: data})
	if resp != nil {
		if strings.Contains(resp.Body, "insufficient_funds") {
			return errorResponse(400, "session_out_of_gas", "The session key has used up its gas. Start a new session key.")
		}
		return *resp
	}
	sealed := rowString(row, "sealedKey")
	plain, stale, err := s.open(purposeSession, sealed, sessionAAD(rowString(row, "id"), rowString(row, "walletId"), rowString(row, "delegate")))
	if err != nil {
		return s.internal(err)
	}
	key := secp256k1.PrivKeyFromBytes(plain)
	if stale {
		s.resealSession(ctx, row, plain)
	}
	clear(plain)
	digest := tx.SigningHash()
	rr, ss, v := secp256k1.Sign(key, digest[:]).Export()
	key.Zero()
	sig := evm.Signature{R: rr, S: ss, YParity: v}
	if from, err := tx.Sender(sig); err != nil || from != delegate {
		return errorResponse(500, "signature_mismatch", "The signature did not check out, so nothing was sent.")
	}
	txID, resp := s.recordTx(ctx, w, pr, chain, r, int64(tx.Nonce))
	if resp != nil {
		return *resp
	}
	hash := tx.Hash(sig)
	hashHex := "0x" + hex.EncodeToString(hash[:])
	if _, err := s.rpc(ctx, chain, "eth_sendRawTransaction", "0x"+hex.EncodeToString(tx.Encode(sig))); err != nil {
		s.setTxStatus(ctx, txID, "failed", "")
		return errorResponse(502, "broadcast_failed", "The network did not accept the transaction: "+err.Error())
	}
	s.setTxStatus(ctx, txID, "sent", hashHex)
	s.noteUsage(ctx, txID, "session")
	s.audit(ctx, pr.UserID, "wallet.session.sent", map[string]any{
		"chain": chain, "session": row["id"], "to": evm.ChecksumAddress(r.recip), "hash": hashHex, "ip": req.IP,
	})
	return jsonResponse(200, map[string]any{"hash": hashHex, "explorerUrl": c.Explorer + "/tx/" + hashHex, "transactionId": txID})
}

func (s *Service) resealSession(ctx context.Context, row hostapi.Row, plain []byte) bool {
	sealed, err := s.seal(purposeSession, plain, sessionAAD(rowString(row, "id"), rowString(row, "walletId"), rowString(row, "delegate")))
	if err != nil {
		return false
	}
	got, err := s.host.Store().Update(ctx, sessionModel, hostapi.Where{"id": row["id"], "sealedKey": row["sealedKey"]}, hostapi.Row{"sealedKey": sealed})
	return err == nil && got != nil
}

// sweepSessions wipes the keys of sessions past their expiry.
func (s *Service) sweepSessions(ctx context.Context, now time.Time) {
	rows, err := s.host.Store().FindMany(ctx, sessionModel, hostapi.Query{Before: &hostapi.Before{Field: "expiresAt", Millis: now.UnixMilli()}, Limit: 100})
	if err != nil {
		return
	}
	for _, r := range rows {
		if r["sealedKey"] != nil {
			s.endSession(ctx, r, "expired")
		}
	}
	// A project that is no longer on Pro: session keys end, and each is
	// queued to come off its account.
	if s.cfg.Chains != nil && !s.entitled(ctx, FeatureSessionKeys) {
		active, err := s.host.Store().FindMany(ctx, sessionModel, hostapi.Query{Where: hostapi.Where{"status": "active"}, Limit: 100})
		if err != nil {
			return
		}
		for _, r := range active {
			s.endSession(ctx, r, "revoked")
			s.audit(ctx, rowString(r, "userId"), "wallet.session.revoked", map[string]any{"chain": r["chain"], "session": r["id"], "reason": "plan"})
		}
	}
}
