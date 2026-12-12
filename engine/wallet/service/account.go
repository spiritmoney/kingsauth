package service

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"strings"

	"github.com/kingsauth/kingsauth/engine/hostapi"
	"github.com/kingsauth/kingsauth/engine/wallet/evm"
	"github.com/kingsauth/kingsauth/engine/wallet/mpc"
	"github.com/kingsauth/kingsauth/engine/wallet/safe"
)

// Smart accounts. On a chain with account "safe", the split key owns a
// Safe v1.4.1 with the Safe4337Module, and the Safe holds the funds. The
// Safe's address is known from the key alone, so it is shown from the
// start; the Safe is deployed by the first send, in the same user
// operation. Sends go through the developer's bundler as ERC-4337 user
// operations; the split key signs the module's hash of each operation.

// maxOpGas bounds each gas limit of a user operation, so a bundler's
// estimate cannot drain the account in fees.
const maxOpGas = 5_000_000

// opLifetime is how long a signed operation stays valid on chain.
const opLifetime = 15 * 60

// accountSigners: the device and the app sign, as for any send.
var accountSigners = []string{"device", "app"}

func (s *Service) bundler(ctx context.Context, chain, method string, params ...any) (json.RawMessage, error) {
	return s.jsonRPC(ctx, s.cfg.Chains[chain].BundlerURL, "bundler", method, params...)
}

// jsonRPC calls a bundler or paymaster service through host HTTP. Every
// error is a *bundlerError naming the method and the reason.
func (s *Service) jsonRPC(ctx context.Context, url, who, method string, params ...any) (json.RawMessage, error) {
	if params == nil {
		params = []any{}
	}
	body, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
	res, err := s.host.HTTP().Do(ctx, hostapi.HTTPRequest{
		Method: "POST", URL: url,
		Headers: map[string]string{"content-type": "application/json", "accept": "application/json"},
		Body:    string(body),
	})
	if err != nil {
		return nil, &bundlerError{method, "the " + who + " could not be reached"}
	}
	if res.Status != 200 {
		return nil, &bundlerError{method, fmt.Sprintf("the %s answered %d", who, res.Status)}
	}
	var out struct {
		Result json.RawMessage `json:"result"`
		Error  *rpcError       `json:"error"`
	}
	if err := json.Unmarshal([]byte(res.Body), &out); err != nil {
		return nil, &bundlerError{method, "the " + who + "'s answer could not be read"}
	}
	if out.Error != nil {
		msg := out.Error.Message
		if len(msg) > 200 {
			msg = msg[:200]
		}
		return nil, &bundlerError{method, msg}
	}
	return out.Result, nil
}

type bundlerError struct{ method, msg string }

func (e *bundlerError) Error() string { return e.method + ": " + e.msg }

// checkContracts makes sure the chain has the audited contracts, byte for
// byte where Safe publishes a code hash, before a Safe is deployed on it.
func (s *Service) checkContracts(ctx context.Context, chain string) error {
	s.liveMu.Lock()
	done := s.checked[chain]
	s.liveMu.Unlock()
	if done {
		return nil
	}
	for _, a := range []([20]byte){safe.SafeL2, safe.ProxyFactory, safe.MultiSendCallOnly, safe.ModuleSetup, safe.Module, safe.EntryPoint} {
		raw, err := s.rpc(ctx, chain, "eth_getCode", evm.ChecksumAddress(a), "latest")
		if err != nil {
			return err
		}
		var h string
		if json.Unmarshal(raw, &h) != nil {
			return errors.New("eth_getCode: expected hex")
		}
		code, err := hex.DecodeString(strings.TrimPrefix(h, "0x"))
		if err != nil || len(code) == 0 {
			return fmt.Errorf("no contract at %s", evm.ChecksumAddress(a))
		}
		if want, ok := safe.CodeHashes[a]; ok {
			if got := evm.Keccak256(code); hex.EncodeToString(got[:]) != want {
				return fmt.Errorf("the contract at %s is not the published one", evm.ChecksumAddress(a))
			}
		}
	}
	s.liveMu.Lock()
	s.checked[chain] = true
	s.liveMu.Unlock()
	return nil
}

// checkBundler makes sure the bundler serves this chain and the EntryPoint
// v0.7, once per chain and process.
func (s *Service) checkBundler(ctx context.Context, c evm.Chain) error {
	key := "bundler:" + c.Key
	s.liveMu.Lock()
	done := s.checked[key]
	s.liveMu.Unlock()
	if done {
		return nil
	}
	raw, err := s.bundler(ctx, c.Key, "eth_chainId")
	if err != nil {
		return err
	}
	var h string
	if json.Unmarshal(raw, &h) != nil {
		return &bundlerError{"eth_chainId", "expected a number"}
	}
	id, err := parseQuantity(h)
	if err != nil || !id.IsUint64() || id.Uint64() != c.ID {
		return &bundlerError{"eth_chainId", fmt.Sprintf("the bundler serves chain %s, not %d", h, c.ID)}
	}
	raw, err = s.bundler(ctx, c.Key, "eth_supportedEntryPoints")
	if err != nil {
		return err
	}
	var eps []string
	_ = json.Unmarshal(raw, &eps)
	found := false
	for _, e := range eps {
		if a, err := evm.ParseAddress(e); err == nil && a == safe.EntryPoint {
			found = true
		}
	}
	if !found {
		return &bundlerError{"eth_supportedEntryPoints", "the bundler does not serve the EntryPoint v0.7 (" + evm.ChecksumAddress(safe.EntryPoint) + ")"}
	}
	s.liveMu.Lock()
	s.checked[key] = true
	s.liveMu.Unlock()
	return nil
}

// maxReceiptChecks bounds the bundler calls one transactions list makes.
const maxReceiptChecks = 5

// refreshOps asks the bundler what became of sent operations that have no
// transaction hash yet, and records it: the transaction hash, and failed
// when the operation reverted on chain.
func (s *Service) refreshOps(ctx context.Context, chain string, rows []hostapi.Row) {
	if s.cfg.Chains[chain].BundlerURL == "" {
		return
	}
	checks := 0
	for _, t := range rows {
		opHash := rowString(t, "userOpHash")
		if opHash == "" || rowString(t, "hash") != "" || rowString(t, "status") != "sent" || checks >= maxReceiptChecks {
			continue
		}
		checks++
		raw, err := s.bundler(ctx, chain, "eth_getUserOperationReceipt", opHash)
		if err != nil {
			s.host.Log("warn", "wallet bundler failed", map[string]any{"chain": chain, "error": err.Error()})
			return
		}
		var rc *struct {
			Success bool `json:"success"`
			Receipt struct {
				TransactionHash string `json:"transactionHash"`
			} `json:"receipt"`
		}
		if json.Unmarshal(raw, &rc) != nil || rc == nil {
			continue // not included yet
		}
		th := strings.ToLower(rc.Receipt.TransactionHash)
		if b, err := hex.DecodeString(strings.TrimPrefix(th, "0x")); err != nil || len(b) != 32 {
			continue
		}
		status := "sent"
		if !rc.Success {
			status = "failed"
		}
		if _, err := s.host.Store().Update(ctx, "wallet_tx", hostapi.Where{"id": t["id"]}, hostapi.Row{"status": status, "hash": th, "updatedAt": millis(s.host.Now())}); err != nil {
			s.host.Log("error", "could not record a wallet transaction", map[string]any{"error": err.Error()})
			continue
		}
		t["status"], t["hash"] = status, th
	}
}

func (s *Service) deployed(ctx context.Context, chain, addr string) (bool, error) {
	raw, err := s.rpc(ctx, chain, "eth_getCode", addr, "latest")
	if err != nil {
		return false, err
	}
	var h string
	if json.Unmarshal(raw, &h) != nil {
		return false, errors.New("eth_getCode: expected hex")
	}
	return h != "0x" && h != "", nil
}

// buildUserOp makes the user operation for calls from the wallet's smart
// account: nonce from the EntryPoint, the factory call when the account is
// not deployed yet, fees from the chain and gas limits from the bundler.
func (s *Service) buildUserOp(ctx context.Context, c evm.Chain, w hostapi.Row, calls []safe.Call) (*safe.UserOp, *FeeApproval, *Response) {
	fail := func(err error) (*safe.UserOp, *FeeApproval, *Response) {
		var be *bundlerError
		if errors.As(err, &be) {
			s.host.Log("warn", "wallet bundler refused", map[string]any{"chain": c.Key, "error": err.Error()})
			r := errorResponse(502, "bundler_failed", "The bundler or paymaster did not accept the operation: "+be.msg)
			return nil, nil, &r
		}
		s.host.Log("warn", "wallet RPC failed", map[string]any{"chain": c.Key, "error": err.Error()})
		r := errorResponse(502, "rpc_failed", "The chain's RPC did not answer as expected. Try again.")
		return nil, nil, &r
	}
	owner, err := evm.ParseAddress(rowString(w, "address"))
	if err != nil {
		return fail(err)
	}
	sender := safe.Address(owner)
	if !strings.EqualFold(evm.ChecksumAddress(sender), rowString(w, "accountAddress")) {
		return fail(errors.New("the stored account address does not match the key"))
	}
	data, err := safe.CallData(calls)
	if err != nil {
		return fail(err)
	}
	if err := s.checkBundler(ctx, c); err != nil {
		return fail(err)
	}
	now := uint64(s.host.Now().Unix())
	op := &safe.UserOp{Sender: sender, CallData: data, ValidAfter: now - 60, ValidUntil: now + opLifetime}
	isDeployed, err := s.deployed(ctx, c.Key, evm.ChecksumAddress(sender))
	if err != nil {
		return fail(err)
	}
	if !isDeployed {
		if err := s.checkContracts(ctx, c.Key); err != nil {
			s.host.Log("error", "smart account contracts missing", map[string]any{"chain": c.Key, "error": err.Error()})
			r := errorResponse(503, "account_unavailable", "This chain does not have the smart account contracts KingsAuth expects.")
			return nil, nil, &r
		}
		f := safe.ProxyFactory
		op.Factory, op.FactoryData = &f, safe.FactoryData(owner)
	}
	raw, err := s.rpc(ctx, c.Key, "eth_call", map[string]string{"to": evm.ChecksumAddress(safe.EntryPoint), "data": "0x" + hex.EncodeToString(safe.NonceCall(sender))}, "latest")
	if err != nil {
		return fail(err)
	}
	var nh string
	if json.Unmarshal(raw, &nh) != nil {
		return fail(errors.New("getNonce: expected hex"))
	}
	nb, err := hex.DecodeString(strings.TrimPrefix(nh, "0x"))
	if err != nil {
		return fail(err)
	}
	if op.Nonce, err = evm.DecodeUint(nb); err != nil {
		return fail(err)
	}
	if op.MaxPriorityFeePerGas, op.MaxFeePerGas, err = s.fees(ctx, c.Key); err != nil {
		return fail(err)
	}
	op.CallGasLimit, op.VerificationGasLimit, op.PreVerificationGas = new(big.Int), new(big.Int), new(big.Int)
	var fee *FeeApproval
	final := true
	if pm := s.cfg.Chains[c.Key].Paymaster; pm != nil && s.entitled(ctx, FeaturePaymaster) && (pm.FeeToken == "" || s.entitled(ctx, FeatureFeeToken)) {
		if fee, final, err = s.usePaymaster(ctx, c, op, calls); err != nil {
			return fail(err)
		}
	}
	if resp := s.estimateOp(ctx, c.Key, op); resp != nil {
		return nil, nil, resp
	}
	if !final {
		if err := s.finishPaymaster(ctx, c, op); err != nil {
			return fail(err)
		}
	}
	if err := op.Check(); err != nil {
		return fail(err)
	}
	return op, fee, nil
}

// estimateOp asks the bundler for the gas limits, adds a margin and
// bounds them.
func (s *Service) estimateOp(ctx context.Context, chain string, op *safe.UserOp) *Response {
	raw, err := s.bundler(ctx, chain, "eth_estimateUserOperationGas", op.ToJSON(), evm.ChecksumAddress(safe.EntryPoint))
	if err != nil {
		var be *bundlerError
		msg := "The bundler could not be reached. Try again."
		if errors.As(err, &be) {
			msg = "The bundler could not estimate the operation: " + be.msg
		}
		s.host.Log("warn", "wallet bundler failed", map[string]any{"chain": chain, "error": err.Error()})
		r := errorResponse(502, "bundler_failed", msg)
		return &r
	}
	var est struct {
		PreVerificationGas            string `json:"preVerificationGas"`
		VerificationGasLimit          string `json:"verificationGasLimit"`
		CallGasLimit                  string `json:"callGasLimit"`
		PaymasterVerificationGasLimit string `json:"paymasterVerificationGasLimit"`
		PaymasterPostOpGasLimit       string `json:"paymasterPostOpGasLimit"`
	}
	bad := func() *Response {
		s.host.Log("warn", "wallet bundler estimate out of range", map[string]any{"chain": chain, "answer": string(raw)})
		r := errorResponse(502, "bundler_failed", "The bundler's gas estimate was out of range.")
		return &r
	}
	if json.Unmarshal(raw, &est) != nil {
		return bad()
	}
	margin := func(h string, required bool) (*big.Int, bool) {
		if h == "" && !required {
			return nil, true
		}
		n, err := parseQuantity(h)
		if err != nil {
			return nil, false
		}
		n.Add(n, new(big.Int).Div(n, big.NewInt(5)))
		return n, n.Cmp(big.NewInt(maxOpGas)) <= 0
	}
	var ok [3]bool
	op.PreVerificationGas, ok[0] = margin(est.PreVerificationGas, true)
	op.VerificationGasLimit, ok[1] = margin(est.VerificationGasLimit, true)
	op.CallGasLimit, ok[2] = margin(est.CallGasLimit, true)
	if !ok[0] || !ok[1] || !ok[2] {
		return bad()
	}
	if op.Paymaster != nil {
		var ok1, ok2 bool
		if est.PaymasterVerificationGasLimit != "" {
			if op.PaymasterVerificationGasLimit, ok1 = margin(est.PaymasterVerificationGasLimit, true); !ok1 {
				return bad()
			}
		}
		if est.PaymasterPostOpGasLimit != "" {
			if op.PaymasterPostOpGasLimit, ok2 = margin(est.PaymasterPostOpGasLimit, true); !ok2 {
				return bad()
			}
		}
	}
	return nil
}

// opCost is the most an operation can cost the account in fees.
func opCost(op *safe.UserOp) *big.Int {
	gas := new(big.Int).Add(op.CallGasLimit, op.VerificationGasLimit)
	gas.Add(gas, op.PreVerificationGas)
	return gas.Mul(gas, op.MaxFeePerGas)
}

// sendFromAccount is POST /wallet/send for a wallet with a smart account.
func (s *Service) sendFromAccount(ctx context.Context, c evm.Chain, w hostapi.Row, pr *Principal, r *resolved, app *mpc.Share) Response {
	// Session keys that ended leave a delegate on the account. The next
	// operation the device signs takes them off, in the same operation.
	removed, removeCalls, err := s.queuedRemovals(ctx, c, w)
	if err != nil {
		return s.storeError(err)
	}
	op, fee, resp := s.buildUserOp(ctx, c, w, append(removeCalls, safe.Call{To: r.call.To, Value: r.call.Value, Data: r.call.Data}))
	if resp != nil {
		return *resp
	}
	from := s.holder(w)
	if r.native.Sign() > 0 || op.Paymaster == nil {
		balance, err := s.rpcQuantity(ctx, c.Key, "eth_getBalance", from, "latest")
		if err != nil {
			return errorResponse(502, "rpc_failed", "The chain's RPC did not answer as expected. Try again.")
		}
		cost := new(big.Int).Set(r.native)
		if op.Paymaster == nil {
			cost.Add(cost, opCost(op))
		}
		if balance.Cmp(cost) < 0 {
			return jsonResponse(400, map[string]any{"error": map[string]string{
				"code": "insufficient_funds", "message": "The wallet does not hold enough to send this and pay the network fee.",
			}, "balance": FormatUnits(balance), "needed": FormatUnits(cost)})
		}
	}
	if r.kind == "token" || fee != nil {
		if resp := s.checkTokens(ctx, c.Key, r, fee, from); resp != nil {
			return *resp
		}
	}
	digest := op.SafeOpHash(c.ID)
	plan := mpc.Plan{Op: mpc.OpSign, Digest: hex.EncodeToString(digest[:]), Signers: accountSigners, Address: rowString(w, "address")}
	if !op.Nonce.IsInt64() {
		return s.internal(errors.New("account nonce out of range"))
	}
	txID, resp := s.recordTx(ctx, w, pr, c.Key, r, op.Nonce.Int64())
	if resp != nil {
		return *resp
	}
	runID, resp := s.beginRun(ctx, pr, "send", c.Key, rowString(w, "id"), plan, nil, op, txID, func(cx context.Context) (*mpc.Run, error) {
		return mpc.StartSign(cx, plan, app)
	}, "", withRemovals(removed))
	if resp != nil {
		s.setTxStatus(ctx, txID, "failed", "")
		return *resp
	}
	return jsonResponse(200, map[string]any{
		"runId": runID, "plan": plan, "userOp": op.ToJSON(), "intent": r.intent, "transactionId": txID, "removals": removalDelegates(removed),
		"account": map[string]any{"kind": "safe", "address": from, "owner": rowString(w, "address"), "deployed": op.Factory == nil},
		"maxFee":  maxFeeText(op, fee), "fee": fee, "sponsored": op.Paymaster != nil && fee == nil,
	})
}

// maxFeeText is the most the fee can be, as the person sees it.
func maxFeeText(op *safe.UserOp, fee *FeeApproval) string {
	switch {
	case fee != nil:
		return fee.Amount + " " + fee.Token.Symbol
	case op.Paymaster != nil:
		return "0"
	}
	return FormatUnits(opCost(op))
}

// checkTokens checks the token balance covers a token send and the most
// a token fee can be.
func (s *Service) checkTokens(ctx context.Context, chain string, r *resolved, fee *FeeApproval, from string) *Response {
	need := map[*token]*big.Int{}
	if r.kind == "token" {
		need[r.token] = new(big.Int).Set(r.amount)
	}
	if fee != nil {
		t := s.assets[chain].tokens[fee.Token.Symbol]
		n, _ := ParseAmount(fee.Amount, t.Decimals)
		if need[t] == nil {
			need[t] = new(big.Int)
		}
		need[t].Add(need[t], n)
	}
	for t, n := range need {
		if resp := s.checkTokenBalance(ctx, chain, t, from, n); resp != nil {
			return resp
		}
	}
	return nil
}

// finishUserOp is POST /wallet/send/finish for a smart account: put the
// signature on the operation, check it recovers to the owner, and hand
// the operation to the bundler.
func (s *Service) finishUserOp(ctx context.Context, req Request, pr *Principal, p *pending, w hostapi.Row, sig evm.Signature) Response {
	failed := func() { s.setTxStatus(ctx, p.txID, "failed", "") }
	op, err := safe.FromJSON(*p.state.UserOp)
	if err != nil {
		failed()
		return s.internal(err)
	}
	c := s.chains[p.chain]
	op.SetSignature(sig)
	signer, err := op.Signer(c.ID)
	if err != nil || !strings.EqualFold(evm.ChecksumAddress(signer), rowString(w, "address")) {
		failed()
		s.host.Log("error", "wallet signature does not match the wallet", nil)
		return errorResponse(500, "signature_mismatch", "The signature did not check out, so nothing was sent.")
	}
	raw, err := s.bundler(ctx, p.chain, "eth_sendUserOperation", op.ToJSON(), evm.ChecksumAddress(safe.EntryPoint))
	if err != nil {
		failed()
		s.host.Log("warn", "wallet bundler refused", map[string]any{"chain": p.chain, "error": err.Error()})
		msg := "The bundler could not be reached."
		var be *bundlerError
		if errors.As(err, &be) {
			msg = "The bundler did not accept the operation: " + be.msg
		}
		return errorResponse(502, "broadcast_failed", msg)
	}
	want := op.Hash(c.ID)
	opHash := "0x" + hex.EncodeToString(want[:])
	var got string
	if json.Unmarshal(raw, &got) != nil || !strings.EqualFold(got, opHash) {
		// The operation went out; note the bundler's odd answer and go on
		// with the hash the EntryPoint will use.
		s.host.Log("warn", "bundler answered with another operation hash", map[string]any{"chain": p.chain, "answer": string(raw)})
	}
	if _, err := s.host.Store().Update(ctx, "wallet_tx", hostapi.Where{"id": p.txID}, hostapi.Row{
		"status": "sent", "userOpHash": opHash, "updatedAt": millis(s.host.Now()),
	}); err != nil {
		s.host.Log("error", "could not record a wallet transaction", map[string]any{"error": err.Error()})
	}
	s.audit(ctx, pr.UserID, "wallet.sent", map[string]any{
		"chain": p.chain, "account": rowString(w, "accountAddress"), "userOpHash": opHash, "deployed": op.Factory != nil, "ip": req.IP,
	})
	s.noteUsage(ctx, p.txID, "userop")
	s.markRemovalsSent(ctx, p.state.Removals, p.txID)
	if id := p.state.SessionID; id != "" {
		if got, err := s.host.Store().Update(ctx, sessionModel, hostapi.Where{"id": id, "status": "pending"}, hostapi.Row{"status": "active", "updatedAt": millis(s.host.Now())}); err != nil {
			s.host.Log("error", "could not turn a session key on", map[string]any{"error": err.Error()})
		} else if got == nil {
			// The session ended while its setup was being signed: the
			// delegate is on the account now, so it must come off.
			_, _ = s.host.Store().Update(ctx, sessionModel, hostapi.Where{"id": id, "removal": "none"}, hostapi.Row{"removal": "queued"})
		}
		s.audit(ctx, pr.UserID, "wallet.session.created", map[string]any{"chain": p.chain, "session": id, "ip": req.IP})
	}
	return jsonResponse(200, map[string]any{"userOpHash": opHash, "transactionId": p.txID, "status": "sent"})
}

// CheckUserOp is what the client runs before signing for a smart
// account: the operation must come from the owner's own Safe, make
// exactly the call the intent asks for and nothing else, deploy only that
// Safe if it deploys anything, and stay within sane gas and time bounds.
// It answers the digest to sign.
//
// fee, when the server says fees are paid in a token, must be what the
// person is shown: the operation then first approves the paymaster for
// exactly that much of that token, and nothing else.
//
// removals are the session keys the server says the operation takes off the
// account first. The operation may carry those calls and no others, and
// each is checked to be exactly removeDelegate(delegate, true) on the
// chain's AllowanceModule: it can only take power away.
func CheckUserOp(intent Intent, chainID uint64, owner string, j safe.JSON, fee *FeeApproval, removals ...string) (string, error) {
	call, err := intent.Call()
	if err != nil {
		return "", err
	}
	pre, err := removalCallsFor(chainID, removals)
	if err != nil {
		return "", err
	}
	return checkOp(chainID, owner, j, fee, append(pre, safe.Call{To: call.To, Value: call.Value, Data: call.Data}))
}

// CheckRemovalOp is what the client runs before signing an operation that
// only removes ended session keys from the account.
func CheckRemovalOp(chainID uint64, owner string, j safe.JSON, fee *FeeApproval, removals []string) (string, error) {
	pre, err := removalCallsFor(chainID, removals)
	if err != nil || len(pre) == 0 {
		return "", errMismatch
	}
	return checkOp(chainID, owner, j, fee, pre)
}

func removalCallsFor(chainID uint64, delegates []string) ([]safe.Call, error) {
	if len(delegates) == 0 {
		return nil, nil
	}
	module, ok := safe.AllowanceModules[chainID]
	if !ok || len(delegates) > maxRemovals {
		return nil, errMismatch
	}
	calls := make([]safe.Call, 0, len(delegates)+1)
	seen := map[[20]byte]bool{}
	for _, d := range delegates {
		a, err := evm.ParseAddress(d)
		if err != nil || seen[a] {
			return nil, errMismatch
		}
		seen[a] = true
		calls = append(calls, safe.RemoveDelegateCall(module, a))
	}
	return calls, nil
}

// checkOp checks an operation makes exactly one of the given sets of
// calls (after the fee approval, if any), from the owner's own Safe.
func checkOp(chainID uint64, owner string, j safe.JSON, fee *FeeApproval, choices ...[]safe.Call) (string, error) {
	ownerAddr, err := evm.ParseAddress(owner)
	if err != nil {
		return "", err
	}
	op, err := safe.FromJSON(j)
	if err != nil {
		return "", err
	}
	var pre []safe.Call
	if fee != nil {
		sp, err := evm.ParseAddress(fee.Spender)
		if err != nil || op.Paymaster == nil || *op.Paymaster != sp {
			return "", errMismatch
		}
		approve, err := fee.call()
		if err != nil {
			return "", err
		}
		pre = []safe.Call{approve}
	}
	matched := false
	for _, calls := range choices {
		want, err := safe.CallData(append(append([]safe.Call{}, pre...), calls...))
		if err == nil && hex.EncodeToString(op.CallData) == hex.EncodeToString(want) {
			matched = true
		}
	}
	if op.Sender != safe.Address(ownerAddr) || !matched {
		return "", errMismatch
	}
	if op.Factory != nil && (*op.Factory != safe.ProxyFactory || hex.EncodeToString(op.FactoryData) != hex.EncodeToString(safe.FactoryData(ownerAddr))) {
		return "", errMismatch
	}
	limit := big.NewInt(maxOpGas)
	for _, g := range []*big.Int{op.CallGasLimit, op.VerificationGasLimit, op.PreVerificationGas, op.PaymasterVerificationGasLimit, op.PaymasterPostOpGasLimit} {
		if g != nil && g.Cmp(limit) > 0 {
			return "", errMismatch
		}
	}
	if op.ValidUntil == 0 || op.ValidUntil < op.ValidAfter || op.ValidUntil-op.ValidAfter > 3600 {
		return "", errMismatch
	}
	d := op.SafeOpHash(chainID)
	return hex.EncodeToString(d[:]), nil
}
