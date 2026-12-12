package service

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"math/big"
	"strings"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
	"github.com/kingsauth/kingsauth/engine/wallet/evm"
	"github.com/kingsauth/kingsauth/engine/wallet/mpc"
)

// sendBody is POST /wallet/send. One of three shapes:
//
//	{chain, to, value}                                  the native coin
//	{chain, token: "USDC", to, amount}                  a listed token
//	{chain, contract: "name", function, args, value?}   a listed contract
type sendBody struct {
	Chain    string            `json:"chain"`
	To       string            `json:"to"`
	Value    string            `json:"value"`
	Token    string            `json:"token"`
	Amount   string            `json:"amount"`
	Contract string            `json:"contract"`
	Function string            `json:"function"`
	Args     []json.RawMessage `json:"args"`
}

// resolved is a send the app allows, with what it counts against.
type resolved struct {
	intent Intent
	call   Call
	kind   string
	token  *token    // kind "token"
	ctr    *contract // kind "call"
	recip  [20]byte  // who receives: the recipient, or the contract
	native *big.Int  // native value sent
	amount *big.Int  // token amount, smallest unit
}

func errorOf(code string) Response {
	switch code {
	case "invalid_address":
		return errorResponse(400, "invalid_address", "The recipient is not a valid address.")
	case "invalid_amount":
		return errorResponse(400, "invalid_amount", "Give an amount above zero, such as \"0.01\".")
	case "function_not_allowed":
		return errorResponse(403, "function_not_allowed", "This function is not in the contract's functions list in wallets.chains.")
	}
	if strings.HasPrefix(code, "invalid_arguments") {
		return errorResponse(400, "invalid_arguments", "The call's arguments do not match the function: "+strings.TrimPrefix(code, "invalid_arguments: "))
	}
	return errorResponse(400, "bad_request", "Send chain and to with value; or token, to and amount; or contract, function and args.")
}

func (s *Service) resolve(body sendBody) (*resolved, *Response) {
	a := s.assets[body.Chain]
	r := &resolved{native: new(big.Int)}
	switch {
	case body.Token != "":
		t := a.tokens[body.Token]
		if t == nil {
			resp := errorResponse(403, "token_not_allowed", "This token is not in wallets.chains."+body.Chain+".tokens.")
			return nil, &resp
		}
		r.kind, r.token = "token", t
		r.intent = Intent{Kind: "token", To: body.To, Amount: body.Amount, Token: &TokenRef{Symbol: t.Symbol, Address: evm.ChecksumAddress(t.Address), Decimals: t.Decimals}}
	case body.Contract != "":
		c := a.contracts[body.Contract]
		if c == nil {
			resp := errorResponse(403, "contract_not_allowed", "This contract is not in wallets.chains."+body.Chain+".contracts.")
			return nil, &resp
		}
		if _, ok := c.Functions[body.Function]; !ok {
			resp := errorOf("function_not_allowed")
			return nil, &resp
		}
		r.kind, r.ctr = "call", c
		r.intent = Intent{Kind: "call", To: evm.ChecksumAddress(c.Address), Value: body.Value, Function: body.Function, Args: body.Args}
	default:
		r.kind = "native"
		r.intent = Intent{Kind: "native", To: body.To, Value: body.Value}
	}
	call, err := r.intent.Call()
	if err != nil {
		resp := errorOf(err.Error())
		return nil, &resp
	}
	r.call = call
	r.native = call.Value
	r.recip = call.To
	if r.kind == "token" {
		r.recip, _ = evm.ParseAddress(body.To)
		r.amount, _ = ParseAmount(body.Amount, r.token.Decimals)
	}
	return r, nil
}

// POST /wallet/send
func (s *Service) send(ctx context.Context, req Request, pr *Principal) Response {
	var body sendBody
	if !decode(req, &body) {
		return errorOf("bad_request")
	}
	c, ok := s.chain(body.Chain)
	if !ok {
		return errorResponse(400, "chain_not_enabled", "This chain is not turned on in wallets.chains.")
	}
	r, resp := s.resolve(body)
	if resp != nil {
		return *resp
	}
	w, err := s.wallet(ctx, pr.UserID, body.Chain)
	if err != nil {
		return s.storeError(err)
	}
	if w == nil {
		return errorResponse(404, "wallet_not_found", "There is no wallet on this chain yet.")
	}
	// Nothing goes to the wallet itself: not to its smart account, which
	// would let a call change the account's owners or modules, and not to
	// the key's own address.
	from, owner := s.holder(w), rowString(w, "address")
	for _, a := range []string{evm.ChecksumAddress(r.recip), evm.ChecksumAddress(r.call.To)} {
		if strings.EqualFold(a, from) || strings.EqualFold(a, owner) {
			return errorResponse(400, "invalid_address", "This is the wallet's own address.")
		}
	}
	if busy, err := s.busy(ctx, pr.UserID, body.Chain); err != nil {
		return s.storeError(err)
	} else if busy {
		return busyResponse()
	}
	if resp := s.checkLimits(ctx, w, r, pr); resp != nil {
		return *resp
	}

	app, err := s.openShare(ctx, w)
	if err != nil {
		return s.internal(err)
	}
	if isAccount(w) {
		return s.sendFromAccount(ctx, c, w, pr, r, app)
	}
	tx, resp := s.buildTx(ctx, c, from, r.call)
	if resp != nil {
		return *resp
	}
	if r.kind == "token" {
		if resp := s.checkTokenBalance(ctx, body.Chain, r.token, from, r.amount); resp != nil {
			return *resp
		}
	}
	digest := tx.SigningHash()
	plan := mpc.Plan{Op: mpc.OpSign, Digest: hex.EncodeToString(digest[:]), Signers: []string{"device", "app"}, Address: from}
	txID, resp := s.recordTx(ctx, w, pr, body.Chain, r, int64(tx.Nonce))
	if resp != nil {
		return *resp
	}
	runID, resp := s.beginRun(ctx, pr, "send", body.Chain, rowString(w, "id"), plan, tx, nil, txID, func(c context.Context) (*mpc.Run, error) {
		return mpc.StartSign(c, plan, app)
	}, "")
	if resp != nil {
		s.setTxStatus(ctx, txID, "failed", "")
		return *resp
	}
	return jsonResponse(200, map[string]any{"runId": runID, "plan": plan, "tx": TxToJSON(tx), "intent": r.intent, "transactionId": txID})
}

// checkLimits applies the daily limit and asks for a fresh step-up above
// the per-transaction limit, for a new recipient and for contract calls
// that want it.
func (s *Service) checkLimits(ctx context.Context, w hostapi.Row, r *resolved, pr *Principal) *Response {
	if s.overQuota(ctx) {
		return ptr(quotaReached())
	}
	since := s.host.Now().Add(-24 * time.Hour)
	var reasons []string
	over := func(sent, adding, daily *big.Int, format func(*big.Int) string) *Response {
		if new(big.Int).Add(sent, adding).Cmp(daily) <= 0 {
			return nil
		}
		left := new(big.Int).Sub(daily, sent)
		if left.Sign() < 0 {
			left.SetInt64(0)
		}
		resp := jsonResponse(403, map[string]any{"error": map[string]string{
			"code": "daily_limit_reached", "message": "This would go over the wallet's daily limit.",
		}, "remaining": format(left)})
		return &resp
	}
	if r.native.Sign() > 0 || r.kind == "native" {
		sent, err := s.sentSince(ctx, rowString(w, "id"), since, "")
		if err != nil {
			resp := s.storeError(err)
			return &resp
		}
		if resp := over(sent, r.native, s.daily, FormatUnits); resp != nil {
			return resp
		}
		if r.native.Cmp(s.perTx) > 0 {
			reasons = append(reasons, "above_limit")
		}
	}
	if r.kind == "token" {
		sent, err := s.sentSince(ctx, rowString(w, "id"), since, strings.ToLower(evm.ChecksumAddress(r.token.Address)))
		if err != nil {
			resp := s.storeError(err)
			return &resp
		}
		dec := r.token.Decimals
		if resp := over(sent, r.amount, r.token.daily, func(n *big.Int) string { return FormatAmount(n, dec) }); resp != nil {
			return resp
		}
		if r.amount.Cmp(r.token.perTx) > 0 {
			reasons = append(reasons, "above_limit")
		}
	}
	if r.kind == "call" {
		if r.ctr.Confirm {
			reasons = append(reasons, "contract_call")
		}
	} else if s.confirm {
		known, err := s.host.Store().Count(ctx, "wallet_tx", hostapi.Where{"walletId": w["id"], "to": strings.ToLower(evm.ChecksumAddress(r.recip)), "status": "sent"})
		if err != nil {
			resp := s.storeError(err)
			return &resp
		}
		if known == 0 {
			reasons = append(reasons, "new_recipient")
		}
	}
	if len(reasons) > 0 && !pr.StepUpFresh {
		resp := jsonResponse(403, map[string]any{"error": map[string]string{
			"code": "step_up_required", "message": "Confirm it's you first: enter your password, a code or use a passkey.",
		}, "reasons": dedupe(reasons)})
		return &resp
	}
	return nil
}

func dedupe(in []string) []string {
	var out []string
	for _, s := range in {
		if len(out) == 0 || out[len(out)-1] != s {
			out = append(out, s)
		}
	}
	return out
}

// recordTx notes the send from the moment signing starts, so it counts
// against the limits at once.
func (s *Service) recordTx(ctx context.Context, w hostapi.Row, pr *Principal, chain string, r *resolved, nonce int64) (string, *Response) {
	txID, err := s.newID()
	if err != nil {
		resp := s.internal(err)
		return "", &resp
	}
	value, asset, method := r.native.String(), any(nil), any(nil)
	switch r.kind {
	case "token":
		value, asset = r.amount.String(), strings.ToLower(evm.ChecksumAddress(r.token.Address))
	case "call":
		method = r.intent.Function
	}
	now := millis(s.host.Now())
	if _, err := s.host.Store().Create(ctx, "wallet_tx", hostapi.Row{
		"id": txID, "walletId": w["id"], "userId": pr.UserID, "chain": chain,
		"to": strings.ToLower(evm.ChecksumAddress(r.recip)), "value": value, "nonce": nonce,
		"kind": r.kind, "asset": asset, "method": method,
		"status": "signing", "hash": nil, "createdAt": now, "updatedAt": now,
	}); err != nil {
		resp := s.storeError(err)
		return "", &resp
	}
	return txID, nil
}

// txKind reads a wallet_tx row's kind; rows from before tokens are native.
func txKind(t hostapi.Row) string {
	if k := rowString(t, "kind"); k != "" {
		return k
	}
	return "native"
}

// sentSince adds up what a wallet sent since a time that did not fail:
// native value (asset "") or one token (asset = its lower-case address).
func (s *Service) sentSince(ctx context.Context, walletID string, since time.Time, asset string) (*big.Int, error) {
	total := new(big.Int)
	for offset := 0; ; offset += hostapi.MaxPage {
		rows, err := s.host.Store().FindMany(ctx, "wallet_tx", hostapi.Query{
			Where: hostapi.Where{"walletId": walletID}, OrderBy: "createdAt", Desc: true, Limit: hostapi.MaxPage, Offset: offset,
		})
		if err != nil {
			return nil, err
		}
		for _, t := range rows {
			if rowTime(t, "createdAt").Before(since) {
				return total, nil
			}
			if rowString(t, "status") == "failed" {
				continue
			}
			isToken := txKind(t) == "token"
			if asset == "" && !isToken || isToken && rowString(t, "asset") == asset {
				total.Add(total, bigOf(rowString(t, "value")))
			}
		}
		if len(rows) < hostapi.MaxPage {
			return total, nil
		}
	}
}

// tokenBalance asks the token contract for an address's balance.
func (s *Service) tokenBalance(ctx context.Context, chain string, t *token, owner string) (*big.Int, error) {
	ownerAddr, err := evm.ParseAddress(owner)
	if err != nil {
		return nil, err
	}
	data, _ := evm.EncodeCall(erc20BalanceOf, []json.RawMessage{evm.AddressWord(ownerAddr)})
	raw, err := s.rpc(ctx, chain, "eth_call", map[string]string{"to": evm.ChecksumAddress(t.Address), "data": "0x" + hex.EncodeToString(data)}, "latest")
	if err != nil {
		return nil, err
	}
	var h string
	if err := json.Unmarshal(raw, &h); err != nil {
		return nil, err
	}
	b, err := hex.DecodeString(strings.TrimPrefix(h, "0x"))
	if err != nil {
		return nil, err
	}
	return evm.DecodeUint(b)
}

func (s *Service) checkTokenBalance(ctx context.Context, chain string, t *token, owner string, amount *big.Int) *Response {
	bal, err := s.tokenBalance(ctx, chain, t, owner)
	if err != nil {
		s.host.Log("warn", "wallet RPC failed", map[string]any{"chain": chain, "error": err.Error()})
		r := errorResponse(502, "rpc_failed", "The chain's RPC did not answer as expected. Try again.")
		return &r
	}
	if bal.Cmp(amount) < 0 {
		r := jsonResponse(400, map[string]any{"error": map[string]string{
			"code": "insufficient_funds", "message": "The wallet does not hold enough of this token.",
		}, "balance": FormatAmount(bal, t.Decimals), "needed": FormatAmount(amount, t.Decimals)})
		return &r
	}
	return nil
}

// GET /wallet/balance?chain=...: the native balance and every listed
// token's.
func (s *Service) balance(ctx context.Context, pr *Principal, chain string) Response {
	if _, ok := s.chain(chain); !ok {
		return errorResponse(400, "chain_not_enabled", "This chain is not turned on in wallets.chains.")
	}
	w, err := s.wallet(ctx, pr.UserID, chain)
	if err != nil {
		return s.storeError(err)
	}
	if w == nil {
		return errorResponse(404, "wallet_not_found", "There is no wallet on this chain yet.")
	}
	addr := s.holder(w)
	native, err := s.rpcQuantity(ctx, chain, "eth_getBalance", addr, "latest")
	if err != nil {
		return errorResponse(502, "rpc_failed", "The chain's RPC did not answer as expected. Try again.")
	}
	tokens := map[string]string{}
	for sym, t := range s.assets[chain].tokens {
		b, err := s.tokenBalance(ctx, chain, t, addr)
		if err != nil {
			return errorResponse(502, "rpc_failed", "The chain's RPC did not answer as expected. Try again.")
		}
		tokens[sym] = FormatAmount(b, t.Decimals)
	}
	return jsonResponse(200, map[string]any{"address": addr, "native": FormatUnits(native), "tokens": tokens})
}

// holder is the address that holds the wallet's funds: the smart account
// when there is one, otherwise the key's own address.
func (s *Service) holder(w hostapi.Row) string {
	if isAccount(w) {
		return rowString(w, "accountAddress")
	}
	return rowString(w, "address")
}

// isAccount reports whether the wallet sends from a smart account.
func isAccount(w hostapi.Row) bool { return rowString(w, "account") == "safe" }

// CheckTx is what the client runs before signing a transaction: the
// transaction must make exactly the call the intent asks for, on the
// chain, and the digest is its signing hash.
func CheckTx(intent Intent, chainID uint64, j TxJSON) (string, error) {
	call, err := intent.Call()
	if err != nil {
		return "", err
	}
	tx, err := TxFromJSON(j)
	if err != nil {
		return "", err
	}
	if tx.ChainID.Cmp(new(big.Int).SetUint64(chainID)) != 0 || tx.To == nil || *tx.To != call.To ||
		tx.Value.Cmp(call.Value) != 0 || hex.EncodeToString(tx.Data) != hex.EncodeToString(call.Data) {
		return "", errMismatch
	}
	d := tx.SigningHash()
	return hex.EncodeToString(d[:]), nil
}
