//go:build js && wasm

// Command wallet-wasm is wallet.wasm: KingsAuth wallets, loaded only when
// wallets are turned on. The server uses create(); kingsauth/client uses the
// party functions to run the device and backup shares in the browser or Node.
//
// It installs one global, __kingsauthWallet, with:
//
//	create(configJSON, host) -> { handle(requestJSON) -> Promise<responseJSON>, rotate() -> Promise<reportJSON> } | { error }
//	startRun(planJSON, localJSON) -> { id } | { error }
//	deliver(id, messagesJSON) -> "" | error message
//	wait(id, ms) -> Promise<{ messages, done, error? }>
//	result(id) -> { shares: { device? }, backup?: Uint8Array, signature?, address } | { error }
//	close(id)  (also wipes every share the run made or was given)
//	shareInfo(share) -> { party, address } | { error }
//	txSigningHash(txJSON) -> { digest } | { error }
//	checkTx(intentJSON, chainId, txJSON) -> { digest } | { error }: the
//	  transaction makes exactly the call the intent asks for
//	checkUserOp(intentJSON, chainId, owner, userOpJSON, feeJSON?, removalsJSON?) ->
//	  { digest } | { error }: the smart account operation comes from the
//	  owner's own Safe and makes exactly the call the intent asks for,
//	  after approving exactly the token fee shown, if any, and after taking
//	  off exactly the ended session keys named in removals, if any
//	checkRemovalOp(chainId, owner, userOpJSON, removalsJSON, feeJSON?) ->
//	  { digest } | { error }: the operation only takes those ended session
//	  keys off the account
//	checkSessionOp(sessionJSON, chainId, owner, userOpJSON, feeJSON?) ->
//	  { digest } | { error }: the operation sets up exactly this session key
//	chains() -> [{ key, name, id, symbol, testnet, explorer, smartAccounts }]
//	parseUnits(amount) -> wei | "" ; formatUnits(wei) -> amount
//
// Shares cross the boundary as base64 text. They are secret: the client
// keeps them only encrypted.
package main

import (
	"context"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"math/big"
	"sync"
	"syscall/js"
	"time"

	"github.com/kingsauth/kingsauth/engine/hostapi"
	"github.com/kingsauth/kingsauth/engine/internal/jsbridge"
	"github.com/kingsauth/kingsauth/engine/wallet/evm"
	"github.com/kingsauth/kingsauth/engine/wallet/mpc"
	"github.com/kingsauth/kingsauth/engine/wallet/safe"
	"github.com/kingsauth/kingsauth/engine/wallet/service"
)

func main() {
	js.Global().Set("__kingsauthWallet", js.ValueOf(map[string]any{
		"version":        service.Version,
		"hostInterface":  hostapi.Version,
		"create":         js.FuncOf(create),
		"startRun":       js.FuncOf(startRun),
		"deliver":        js.FuncOf(deliver),
		"wait":           js.FuncOf(wait),
		"result":         js.FuncOf(result),
		"close":          js.FuncOf(closeRun),
		"shareInfo":      js.FuncOf(shareInfo),
		"txSigningHash":  js.FuncOf(txSigningHash),
		"checkTx":        js.FuncOf(checkTx),
		"checkUserOp":    js.FuncOf(checkUserOp),
		"checkSessionOp": js.FuncOf(checkSessionOp),
		"checkRemovalOp": js.FuncOf(checkRemovalOp),
		"chains":         js.FuncOf(chains),
		"parseUnits":     js.FuncOf(parseUnits),
		"formatUnits":    js.FuncOf(formatUnits),
	}))
	select {}
}

func fail(err error) any { return js.ValueOf(map[string]any{"error": err.Error()}) }

func toJS(v any) any {
	b, _ := json.Marshal(v)
	return js.Global().Get("JSON").Call("parse", string(b))
}

// ----- server -----

func create(_ js.Value, args []js.Value) any {
	if len(args) < 2 {
		return fail(errors.New("create(configJSON, host) needs two arguments"))
	}
	var cfg service.Config
	if err := json.Unmarshal([]byte(args[0].String()), &cfg); err != nil {
		return fail(errors.New("wallet config is not valid JSON: " + err.Error()))
	}
	s, err := service.New(cfg, jsbridge.NewHost(args[1]))
	if err != nil {
		return fail(err)
	}
	return js.ValueOf(map[string]any{
		"handle": js.FuncOf(func(_ js.Value, a []js.Value) any {
			reqJSON := a[0].String()
			return jsbridge.NewPromise(func() (any, error) {
				var req service.Request
				if err := json.Unmarshal([]byte(reqJSON), &req); err != nil {
					return nil, err
				}
				b, err := json.Marshal(s.Handle(context.Background(), req))
				return string(b), err
			})
		}),
		// rotate() -> Promise<RotateReport JSON>: seal every app share with
		// the current wallet key (npx kingsauth rotate-wallet-key).
		"rotate": js.FuncOf(func(_ js.Value, _ []js.Value) any {
			return jsbridge.NewPromise(func() (any, error) {
				rep, err := s.Rotate(context.Background())
				if err != nil {
					return nil, err
				}
				b, err := json.Marshal(rep)
				return string(b), err
			})
		}),
	})
}

// ----- client parties -----

// A client run, with the shares it was started with, so close() can wipe
// them.
type clientRun struct {
	*mpc.Run
	inputs []*mpc.Share
}

var (
	runsMu sync.Mutex
	runs   = map[int]*clientRun{}
	nextID = 1
)

func getRun(v js.Value) (*clientRun, error) {
	runsMu.Lock()
	defer runsMu.Unlock()
	r := runs[v.Int()]
	if r == nil {
		return nil, errors.New("no such run")
	}
	return r, nil
}

func decodeShares(list []string) ([]*mpc.Share, error) {
	out := make([]*mpc.Share, 0, len(list))
	for _, s := range list {
		b, err := base64.StdEncoding.DecodeString(s)
		if err != nil {
			return nil, errors.New("a share is not valid base64")
		}
		sh, err := mpc.UnmarshalShare(b)
		clear(b)
		if err != nil {
			return nil, err
		}
		out = append(out, sh)
	}
	return out, nil
}

func partiesOf(names []string) ([]mpc.Party, error) {
	out := make([]mpc.Party, 0, len(names))
	for _, n := range names {
		switch n {
		case "device":
			out = append(out, mpc.Device)
		case "backup":
			out = append(out, mpc.Backup)
		default:
			return nil, errors.New("the client holds only the device and backup parties")
		}
	}
	return out, nil
}

// startRun(planJSON, localJSON): local is {parties} for keygen, {shares}
// for sign, {shares, parties} for reshare (old shares, new parties).
func startRun(_ js.Value, args []js.Value) any {
	var plan mpc.Plan
	var local struct {
		Parties []string `json:"parties"`
		Shares  []string `json:"shares"`
	}
	if len(args) < 2 || json.Unmarshal([]byte(args[0].String()), &plan) != nil || json.Unmarshal([]byte(args[1].String()), &local) != nil {
		return fail(errors.New("startRun(planJSON, localJSON) needs a plan and what this side holds"))
	}
	parties, err := partiesOf(local.Parties)
	if err != nil {
		return fail(err)
	}
	shares, err := decodeShares(local.Shares)
	if err != nil {
		return fail(err)
	}
	var run *mpc.Run
	ctx := context.Background()
	switch plan.Op {
	case mpc.OpKeygen:
		run, err = mpc.StartKeygen(ctx, plan, parties...)
	case mpc.OpSign:
		run, err = mpc.StartSign(ctx, plan, shares...)
	case mpc.OpReshare:
		run, err = mpc.StartReshare(ctx, plan, shares, parties...)
	default:
		err = errors.New("unknown plan")
	}
	if err != nil {
		return fail(err)
	}
	runsMu.Lock()
	id := nextID
	nextID++
	runs[id] = &clientRun{run, shares}
	runsMu.Unlock()
	return js.ValueOf(map[string]any{"id": id})
}

func deliver(_ js.Value, args []js.Value) any {
	r, err := getRun(args[0])
	if err != nil {
		return err.Error()
	}
	var msgs []json.RawMessage
	if err := json.Unmarshal([]byte(args[1].String()), &msgs); err != nil {
		return "messages are not valid JSON"
	}
	for _, m := range msgs {
		if err := r.Deliver(m); err != nil {
			return err.Error()
		}
	}
	return ""
}

func wait(_ js.Value, args []js.Value) any {
	idv, ms := args[0], args[1].Int()
	return jsbridge.NewPromise(func() (any, error) {
		r, err := getRun(idv)
		if err != nil {
			return nil, err
		}
		if ms > 0 {
			r.Wait(context.Background(), time.Duration(ms)*time.Millisecond)
		}
		msgs := r.Take()
		if msgs == nil {
			msgs = []json.RawMessage{}
		}
		out := map[string]any{"messages": msgs, "done": r.Done()}
		if err := r.Err(); err != nil {
			out["error"] = err.Error()
		}
		return toJS(out), nil
	})
}

func result(_ js.Value, args []js.Value) any {
	r, err := getRun(args[0])
	if err != nil {
		return fail(err)
	}
	if !r.Done() {
		return fail(errors.New("the run has not finished"))
	}
	out := map[string]any{}
	shares := map[string]string{}
	var backup []byte
	for p, s := range r.Shares() {
		b, err := s.MarshalBinary()
		if err != nil {
			return fail(err)
		}
		out["address"] = evm.ChecksumAddress(s.Address())
		if p == mpc.Backup {
			// As bytes, so the client can wipe them once sealed; a
			// JavaScript string cannot be wiped.
			backup = make([]byte, base64.StdEncoding.EncodedLen(len(b)))
			base64.StdEncoding.Encode(backup, b)
		} else {
			shares[p.String()] = base64.StdEncoding.EncodeToString(b)
		}
		clear(b)
	}
	out["shares"] = shares
	if sig, err := r.Signature(); err == nil {
		out["signature"] = map[string]any{"r": "0x" + sig.R.Text(16), "s": "0x" + sig.S.Text(16), "yParity": sig.YParity}
	}
	v := toJS(out)
	if backup != nil {
		arr := js.Global().Get("Uint8Array").New(len(backup))
		js.CopyBytesToJS(arr, backup)
		clear(backup)
		v.(js.Value).Set("backup", arr)
	}
	return v
}

func closeRun(_ js.Value, args []js.Value) any {
	runsMu.Lock()
	r := runs[args[0].Int()]
	delete(runs, args[0].Int())
	runsMu.Unlock()
	if r != nil {
		r.Wipe(r.inputs...) // the client is done with every share in it
	}
	return nil
}

func shareInfo(_ js.Value, args []js.Value) any {
	shares, err := decodeShares([]string{args[0].String()})
	if err != nil {
		return fail(err)
	}
	return js.ValueOf(map[string]any{"party": shares[0].Party().String(), "address": evm.ChecksumAddress(shares[0].Address())})
}

func txSigningHash(_ js.Value, args []js.Value) any {
	var tj service.TxJSON
	if err := json.Unmarshal([]byte(args[0].String()), &tj); err != nil {
		return fail(err)
	}
	tx, err := service.TxFromJSON(tj)
	if err != nil {
		return fail(err)
	}
	d := tx.SigningHash()
	return js.ValueOf(map[string]any{"digest": hex.EncodeToString(d[:])})
}

func checkTx(_ js.Value, args []js.Value) any {
	if len(args) < 3 {
		return fail(errors.New("checkTx(intentJSON, chainId, txJSON) needs three arguments"))
	}
	var in service.Intent
	var tj service.TxJSON
	if err := json.Unmarshal([]byte(args[0].String()), &in); err != nil {
		return fail(err)
	}
	if err := json.Unmarshal([]byte(args[2].String()), &tj); err != nil {
		return fail(err)
	}
	d, err := service.CheckTx(in, uint64(args[1].Float()), tj)
	if err != nil {
		return fail(err)
	}
	return js.ValueOf(map[string]any{"digest": d})
}

func checkUserOp(_ js.Value, args []js.Value) any {
	if len(args) < 4 {
		return fail(errors.New("checkUserOp(intentJSON, chainId, owner, userOpJSON) needs four arguments"))
	}
	var in service.Intent
	var op safe.JSON
	if err := json.Unmarshal([]byte(args[0].String()), &in); err != nil {
		return fail(err)
	}
	if err := json.Unmarshal([]byte(args[3].String()), &op); err != nil {
		return fail(err)
	}
	fee, err := feeArg(args, 4)
	if err != nil {
		return fail(err)
	}
	removals, err := removalsArg(args, 5)
	if err != nil {
		return fail(err)
	}
	d, err := service.CheckUserOp(in, uint64(args[1].Float()), args[2].String(), op, fee, removals...)
	if err != nil {
		return fail(err)
	}
	return js.ValueOf(map[string]any{"digest": d})
}

func checkRemovalOp(_ js.Value, args []js.Value) any {
	if len(args) < 4 {
		return fail(errors.New("checkRemovalOp(chainId, owner, userOpJSON, removalsJSON) needs four arguments"))
	}
	var op safe.JSON
	if err := json.Unmarshal([]byte(args[2].String()), &op); err != nil {
		return fail(err)
	}
	removals, err := removalsArg(args, 3)
	if err != nil {
		return fail(err)
	}
	fee, err := feeArg(args, 4)
	if err != nil {
		return fail(err)
	}
	d, err := service.CheckRemovalOp(uint64(args[0].Float()), args[1].String(), op, fee, removals)
	if err != nil {
		return fail(err)
	}
	return js.ValueOf(map[string]any{"digest": d})
}

// removalsArg reads an optional JSON array of delegate addresses.
func removalsArg(args []js.Value, i int) ([]string, error) {
	if len(args) <= i || args[i].Type() != js.TypeString || args[i].String() == "" || args[i].String() == "null" {
		return nil, nil
	}
	var out []string
	err := json.Unmarshal([]byte(args[i].String()), &out)
	return out, err
}

// feeArg reads an optional FeeApproval argument ("" or "null" for none).
func feeArg(args []js.Value, i int) (*service.FeeApproval, error) {
	if len(args) <= i || args[i].Type() != js.TypeString || args[i].String() == "" || args[i].String() == "null" {
		return nil, nil
	}
	var f service.FeeApproval
	if err := json.Unmarshal([]byte(args[i].String()), &f); err != nil {
		return nil, err
	}
	return &f, nil
}

func checkSessionOp(_ js.Value, args []js.Value) any {
	if len(args) < 4 {
		return fail(errors.New("checkSessionOp(sessionJSON, chainId, owner, userOpJSON, feeJSON?) needs four arguments"))
	}
	var req service.SessionRequest
	var op safe.JSON
	if err := json.Unmarshal([]byte(args[0].String()), &req); err != nil {
		return fail(err)
	}
	if err := json.Unmarshal([]byte(args[3].String()), &op); err != nil {
		return fail(err)
	}
	fee, err := feeArg(args, 4)
	if err != nil {
		return fail(err)
	}
	d, err := service.CheckSessionOp(req, uint64(args[1].Float()), args[2].String(), op, fee)
	if err != nil {
		return fail(err)
	}
	return js.ValueOf(map[string]any{"digest": d})
}

func chains(js.Value, []js.Value) any { return toJS(evm.Chains) }

func parseUnits(_ js.Value, args []js.Value) any {
	n, err := service.ParseUnits(args[0].String())
	if err != nil {
		return ""
	}
	return n.String()
}

func formatUnits(_ js.Value, args []js.Value) any {
	n, ok := new(big.Int).SetString(args[0].String(), 10)
	if !ok {
		return ""
	}
	return service.FormatUnits(n)
}
