package service

import (
	"context"
	"math/big"

	"encoding/hex"
	"github.com/kingsauth/kingsauth/engine/hostapi"
	"github.com/kingsauth/kingsauth/engine/wallet/evm"
	"github.com/kingsauth/kingsauth/engine/wallet/mpc"
	"github.com/kingsauth/kingsauth/engine/wallet/safe"
)

// Taking a session key off the account.
//
// When a session key expires or is revoked, the server deletes its sealed
// key, but the delegate and its allowance stay in the person's Safe: the
// AllowanceModule has no expiry of its own. So an ended session is queued
// for removal (removal = "queued"), and the next operation the person's
// device signs carries removeDelegate(delegate, true) for each queued key,
// next to whatever the person asked for. The person can also do it at
// once with POST /wallet/session/remove. The device checks that these
// calls are exactly removeDelegate on the chain's AllowanceModule, which
// can only take power away.
//
// removal is "none" (nothing to remove), "queued", "sent" (in an
// operation the bundler has) or "done" (the operation was mined). A sent
// removal whose operation failed goes back to "queued".

const maxRemovals = 5

func withRemovals(rows []hostapi.Row) func(*runState) {
	return func(st *runState) {
		for _, r := range rows {
			st.Removals = append(st.Removals, rowString(r, "id"))
		}
	}
}

func removalDelegates(rows []hostapi.Row) []string {
	out := make([]string, 0, len(rows))
	for _, r := range rows {
		out = append(out, evm.ChecksumAddress(mustAddr(rowString(r, "delegate"))))
	}
	return out
}

// syncRemoval settles a removal that was sent: done once its operation is
// mined, queued again when it failed.
func (s *Service) syncRemoval(ctx context.Context, row hostapi.Row) {
	if rowString(row, "removal") != "sent" {
		return
	}
	tx, err := s.host.Store().FindOne(ctx, "wallet_tx", hostapi.Where{"id": rowString(row, "removalTx")})
	if err != nil {
		return
	}
	next := ""
	switch {
	case tx == nil || rowString(tx, "status") == "failed":
		next = "queued"
	case rowString(tx, "hash") != "":
		next = "done"
	}
	if next == "" {
		return
	}
	if _, err := s.host.Store().Update(ctx, sessionModel, hostapi.Where{"id": row["id"], "removal": "sent"}, hostapi.Row{"removal": next, "updatedAt": millis(s.host.Now())}); err == nil {
		row["removal"] = next
	}
}

// queuedRemovals reads the ended session keys of a wallet that are still
// on its account, and the calls that take them off.
func (s *Service) queuedRemovals(ctx context.Context, c evm.Chain, w hostapi.Row) ([]hostapi.Row, []safe.Call, error) {
	module, ok := safe.AllowanceModules[c.ID]
	if !ok {
		return nil, nil, nil
	}
	store := s.host.Store()
	sent, err := store.FindMany(ctx, sessionModel, hostapi.Query{Where: hostapi.Where{"walletId": w["id"], "removal": "sent"}, Limit: maxRemovals})
	if err != nil {
		return nil, nil, err
	}
	for _, r := range sent {
		s.syncRemoval(ctx, r)
	}
	rows, err := store.FindMany(ctx, sessionModel, hostapi.Query{Where: hostapi.Where{"walletId": w["id"], "removal": "queued"}, OrderBy: "createdAt", Limit: maxRemovals})
	if err != nil {
		return nil, nil, err
	}
	calls := make([]safe.Call, 0, len(rows)+1)
	for _, r := range rows {
		calls = append(calls, safe.RemoveDelegateCall(module, mustAddr(rowString(r, "delegate"))))
	}
	return rows, calls, nil
}

// markRemovalsSent notes that an operation carrying removals is with the
// bundler.
func (s *Service) markRemovalsSent(ctx context.Context, ids []string, txID string) {
	for _, id := range ids {
		if _, err := s.host.Store().Update(ctx, sessionModel, hostapi.Where{"id": id, "removal": "queued"}, hostapi.Row{
			"removal": "sent", "removalTx": txID, "updatedAt": millis(s.host.Now()),
		}); err != nil {
			s.host.Log("error", "could not note a session key removal", map[string]any{"error": err.Error()})
		}
	}
}

// POST /wallet/session/remove {chain, sessionId?}: an operation that only
// takes ended session keys off the account (all that are waiting, or one).
// An active session named here is revoked first. The device signs it and
// it is finished with POST /wallet/send/finish.
func (s *Service) sessionRemove(ctx context.Context, req Request, pr *Principal) Response {
	var body struct {
		Chain     string `json:"chain"`
		SessionID string `json:"sessionId"`
	}
	if !decode(req, &body) {
		return errorResponse(400, "bad_request", "Send chain and, if you like, sessionId.")
	}
	c, ok := s.chain(body.Chain)
	if !ok {
		return errorResponse(400, "chain_not_enabled", "This chain is not turned on in wallets.chains.")
	}
	if _, ok := safe.AllowanceModules[c.ID]; !ok {
		return errorResponse(400, "sessions_not_enabled", "Session keys are not available on this chain.")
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
	if busy, err := s.busy(ctx, pr.UserID, body.Chain); err != nil {
		return s.storeError(err)
	} else if busy {
		return busyResponse()
	}
	if body.SessionID != "" {
		row, resp := s.session(ctx, body.SessionID, pr)
		if resp != nil {
			return *resp
		}
		if rowString(row, "chain") != body.Chain {
			return errorResponse(404, "session_not_found", "There is no such session key.")
		}
		if st := rowString(row, "status"); st == "active" || st == "pending" {
			s.endSession(ctx, row, "revoked")
			s.audit(ctx, pr.UserID, "wallet.session.revoked", map[string]any{"chain": row["chain"], "session": row["id"], "ip": req.IP})
		}
		if rm := rowString(row, "removal"); rm == "none" || rm == "" {
			// Ended before it was ever turned on, or from before removals:
			// removing a delegate that is not there changes nothing.
			if _, err := s.host.Store().Update(ctx, sessionModel, hostapi.Where{"id": row["id"]}, hostapi.Row{"removal": "queued"}); err != nil {
				return s.storeError(err)
			}
		}
	}
	rows, calls, err := s.queuedRemovals(ctx, c, w)
	if err != nil {
		return s.storeError(err)
	}
	if body.SessionID != "" {
		var only []hostapi.Row
		var onlyCalls []safe.Call
		for i, r := range rows {
			if rowString(r, "id") == body.SessionID {
				only, onlyCalls = append(only, r), append(onlyCalls, calls[i])
			}
		}
		rows, calls = only, onlyCalls
	}
	if len(rows) == 0 {
		return errorResponse(400, "nothing_to_remove", "No ended session key is waiting to be taken off this account.")
	}
	op, fee, resp := s.buildUserOp(ctx, c, w, calls)
	if resp != nil {
		return *resp
	}
	account := s.holder(w)
	if op.Paymaster == nil {
		balance, err := s.rpcQuantity(ctx, c.Key, "eth_getBalance", account, "latest")
		if err != nil {
			return errorResponse(502, "rpc_failed", "The chain's RPC did not answer as expected. Try again.")
		}
		if cost := opCost(op); balance.Cmp(cost) < 0 {
			return jsonResponse(400, map[string]any{"error": map[string]string{
				"code": "insufficient_funds", "message": "The wallet does not hold enough to pay the network fee.",
			}, "balance": FormatUnits(balance), "needed": FormatUnits(cost)})
		}
	}
	r := &resolved{kind: "session", native: new(big.Int), intent: Intent{Kind: "native"}}
	r.recip = safe.AllowanceModules[c.ID]
	if fee != nil {
		if resp := s.checkTokens(ctx, c.Key, r, fee, account); resp != nil {
			return *resp
		}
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
	}, "", withRemovals(rows))
	if resp != nil {
		s.setTxStatus(ctx, txID, "failed", "")
		return *resp
	}
	return jsonResponse(200, map[string]any{
		"runId": runID, "plan": plan, "userOp": op.ToJSON(), "transactionId": txID, "removals": removalDelegates(rows),
		"maxFee": maxFeeText(op, fee), "fee": fee, "sponsored": op.Paymaster != nil && fee == nil,
	})
}

func rowStringOr(r hostapi.Row, field, def string) string {
	if v := rowString(r, field); v != "" {
		return v
	}
	return def
}
