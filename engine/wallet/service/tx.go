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
)

// decimals is the native unit's precision on every supported chain.
const decimals = 18

// ParseUnits reads a decimal amount in native units ("0.01") as the
// smallest unit (wei).
func ParseUnits(s string) (*big.Int, error) { return ParseAmount(s, decimals) }

// FormatUnits writes wei as a decimal amount in native units.
func FormatUnits(n *big.Int) string { return FormatAmount(n, decimals) }

// ParseAmount reads a decimal amount ("12.5") of something with the given
// decimals as its smallest unit.
func ParseAmount(s string, d int) (*big.Int, error) {
	s = strings.TrimSpace(s)
	whole, frac, _ := strings.Cut(s, ".")
	if whole == "" && frac == "" || len(frac) > d || len(whole) > 40 {
		return nil, errors.New("bad amount")
	}
	for _, r := range whole + frac {
		if r < '0' || r > '9' {
			return nil, errors.New("bad amount")
		}
	}
	frac += strings.Repeat("0", d-len(frac))
	n, ok := new(big.Int).SetString(whole+frac, 10)
	if !ok {
		return nil, errors.New("bad amount")
	}
	return n, nil
}

// FormatAmount writes a smallest-unit amount as a decimal amount.
func FormatAmount(n *big.Int, d int) string {
	if d == 0 {
		return n.String()
	}
	u := new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(d)), nil)
	q, r := new(big.Int).QuoRem(n, u, new(big.Int))
	if r.Sign() == 0 {
		return q.String()
	}
	frac := fmt.Sprintf("%0*s", d, r.String())
	return q.String() + "." + strings.TrimRight(frac, "0")
}

// TxJSON is a transaction as the client sees it before signing. The
// client rebuilds the signing hash from it and checks the recipient, the
// amount and the chain against what the person asked for.
type TxJSON struct {
	ChainID              string `json:"chainId"`
	Nonce                uint64 `json:"nonce"`
	MaxPriorityFeePerGas string `json:"maxPriorityFeePerGas"`
	MaxFeePerGas         string `json:"maxFeePerGas"`
	Gas                  uint64 `json:"gas"`
	To                   string `json:"to"`
	Value                string `json:"value"` // wei, decimal
	Data                 string `json:"data"`  // hex, empty for a plain transfer
}

func TxToJSON(t *evm.Tx) TxJSON {
	return TxJSON{
		ChainID: t.ChainID.String(), Nonce: t.Nonce,
		MaxPriorityFeePerGas: t.MaxPriorityFeePerGas.String(), MaxFeePerGas: t.MaxFeePerGas.String(),
		Gas: t.Gas, To: evm.ChecksumAddress(*t.To), Value: t.Value.String(), Data: hex.EncodeToString(t.Data),
	}
}

func TxFromJSON(j TxJSON) (*evm.Tx, error) {
	num := func(s string) (*big.Int, error) {
		n, ok := new(big.Int).SetString(s, 10)
		if !ok || n.Sign() < 0 {
			return nil, fmt.Errorf("bad number %q", s)
		}
		return n, nil
	}
	t := &evm.Tx{Nonce: j.Nonce, Gas: j.Gas}
	var err error
	if t.ChainID, err = num(j.ChainID); err != nil {
		return nil, err
	}
	if t.MaxPriorityFeePerGas, err = num(j.MaxPriorityFeePerGas); err != nil {
		return nil, err
	}
	if t.MaxFeePerGas, err = num(j.MaxFeePerGas); err != nil {
		return nil, err
	}
	if t.Value, err = num(j.Value); err != nil {
		return nil, err
	}
	to, err := evm.ParseAddress(j.To)
	if err != nil {
		return nil, err
	}
	t.To = &to
	if t.Data, err = hex.DecodeString(strings.TrimPrefix(j.Data, "0x")); err != nil {
		return nil, err
	}
	return t, t.Validate()
}

func evmAddress(s *mpc.Share) string { return evm.ChecksumAddress(s.Address()) }

// ----- RPC -----

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

// rpcProblem is what went wrong with the developer's RPC for a chain, kept
// apart so the answer to the caller can say what to fix.
type rpcProblem struct {
	kind   string // "unreachable", "status", "chain" or "answer"
	method string
	status int
	detail string
}

func (e *rpcProblem) Error() string {
	switch e.kind {
	case "unreachable":
		return e.method + ": the RPC could not be reached"
	case "status":
		return fmt.Sprintf("%s: the RPC answered %d", e.method, e.status)
	case "chain":
		return e.method + ": " + e.detail
	}
	return e.method + ": " + e.detail
}

// rpcFailed is the answer when a call to the chain's RPC fails. The code stays
// rpc_failed; the message says which of the common mistakes it looks like.
func rpcFailed(chain string, err error) Response {
	var p *rpcProblem
	msg := "The RPC for " + chain + " did not answer as expected. Try again."
	if errors.As(err, &p) {
		where := "wallets.chains." + chain + ".rpcUrl"
		switch {
		case p.kind == "unreachable":
			msg = "The RPC for " + chain + " could not be reached. Check " + where + " and that your provider is up."
		case p.kind == "status" && (p.status == 401 || p.status == 403):
			msg = fmt.Sprintf("The RPC for %s refused the request (%d). Check the key inside %s.", chain, p.status, where)
		case p.kind == "status" && p.status == 429:
			msg = "The RPC for " + chain + " is limiting requests (429). Wait a moment, or use a plan with more room."
		case p.kind == "status":
			msg = fmt.Sprintf("The RPC for %s answered %d. Check %s.", chain, p.status, where)
		case p.kind == "chain":
			msg = "The RPC for " + chain + " " + p.detail + " Check " + where + "."
		}
	}
	return errorResponse(502, "rpc_failed", msg)
}

// checkRPCChain asks the RPC which chain it serves, once per chain and
// process, so an address meant for another network is caught before anything
// is built or signed.
func (s *Service) checkRPCChain(ctx context.Context, chain string) error {
	key := "rpc:" + chain
	s.liveMu.Lock()
	done := s.checked[key]
	s.liveMu.Unlock()
	if done {
		return nil
	}
	raw, err := s.rpc(ctx, chain, "eth_chainId")
	if err != nil {
		return err
	}
	var h string
	if json.Unmarshal(raw, &h) != nil {
		return &rpcProblem{kind: "answer", method: "eth_chainId", detail: "answered eth_chainId with something that is not a chain id"}
	}
	id, err := parseQuantity(h)
	want := s.chains[chain].ID
	if err != nil || !id.IsUint64() || id.Uint64() != want {
		return &rpcProblem{kind: "chain", method: "eth_chainId", detail: fmt.Sprintf("serves chain %s, not %d.", h, want)}
	}
	s.liveMu.Lock()
	s.checked[key] = true
	s.liveMu.Unlock()
	return nil
}

func (s *Service) rpc(ctx context.Context, chain, method string, params ...any) (json.RawMessage, error) {
	if method != "eth_chainId" {
		if err := s.checkRPCChain(ctx, chain); err != nil {
			return nil, err
		}
	}
	if params == nil {
		params = []any{}
	}
	body, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
	res, err := s.host.HTTP().Do(ctx, hostapi.HTTPRequest{
		Method: "POST", URL: s.cfg.Chains[chain].RPCURL,
		Headers: map[string]string{"content-type": "application/json", "accept": "application/json"},
		Body:    string(body),
	})
	if err != nil {
		return nil, &rpcProblem{kind: "unreachable", method: method}
	}
	if res.Status != 200 {
		return nil, &rpcProblem{kind: "status", method: method, status: res.Status}
	}
	var out struct {
		Result json.RawMessage `json:"result"`
		Error  *rpcError       `json:"error"`
	}
	if err := json.Unmarshal([]byte(res.Body), &out); err != nil {
		return nil, &rpcProblem{kind: "answer", method: method, detail: "the RPC answer could not be read"}
	}
	if out.Error != nil {
		msg := out.Error.Message
		if len(msg) > 200 {
			msg = msg[:200]
		}
		return nil, fmt.Errorf("%s: %s", method, msg)
	}
	return out.Result, nil
}

func (s *Service) rpcQuantity(ctx context.Context, chain, method string, params ...any) (*big.Int, error) {
	raw, err := s.rpc(ctx, chain, method, params...)
	if err != nil {
		return nil, err
	}
	var h string
	if err := json.Unmarshal(raw, &h); err != nil {
		return nil, fmt.Errorf("%s: expected a number", method)
	}
	return parseQuantity(h)
}

func parseQuantity(h string) (*big.Int, error) {
	digits, ok := strings.CutPrefix(h, "0x")
	if !ok || digits == "" || len(digits) > 64 {
		return nil, fmt.Errorf("bad quantity %q", h)
	}
	n, ok := new(big.Int).SetString(digits, 16)
	if !ok {
		return nil, fmt.Errorf("bad quantity %q", h)
	}
	return n, nil
}

func quantity(n *big.Int) string { return "0x" + n.Text(16) }

var gwei = big.NewInt(1_000_000_000)

var errMismatch = errors.New("transaction_mismatch")

// fees are the tip and the most a transaction pays per gas: twice the
// latest base fee plus the tip, so it still goes through if fees rise.
func (s *Service) fees(ctx context.Context, chain string) (tip, maxFee *big.Int, err error) {
	raw, err := s.rpc(ctx, chain, "eth_getBlockByNumber", "latest", false)
	if err != nil {
		return nil, nil, err
	}
	var block struct {
		BaseFee string `json:"baseFeePerGas"`
	}
	if json.Unmarshal(raw, &block) != nil || block.BaseFee == "" {
		return nil, nil, errors.New("latest block has no base fee")
	}
	baseFee, err := parseQuantity(block.BaseFee)
	if err != nil {
		return nil, nil, err
	}
	tip, err = s.rpcQuantity(ctx, chain, "eth_maxPriorityFeePerGas")
	if err != nil {
		tip = new(big.Int).Set(gwei) // not every node has this method
	}
	return tip, new(big.Int).Add(new(big.Int).Mul(baseFee, big.NewInt(2)), tip), nil
}

// buildTx asks the chain for the nonce, fees and gas of a call and checks
// the native balance covers its value and fee.
func (s *Service) buildTx(ctx context.Context, c evm.Chain, from string, call Call) (*evm.Tx, *Response) {
	to, value := call.To, call.Value
	fail := func(err error) (*evm.Tx, *Response) {
		s.host.Log("warn", "wallet RPC failed", map[string]any{"chain": c.Key, "error": err.Error()})
		r := rpcFailed(c.Key, err)
		return nil, &r
	}
	nonce, err := s.rpcQuantity(ctx, c.Key, "eth_getTransactionCount", from, "pending")
	if err != nil {
		return fail(err)
	}
	tip, maxFee, err := s.fees(ctx, c.Key)
	if err != nil {
		return fail(err)
	}
	toHex := evm.ChecksumAddress(to)
	estReq := map[string]string{"from": from, "to": toHex, "value": quantity(value)}
	if len(call.Data) > 0 {
		estReq["data"] = "0x" + hex.EncodeToString(call.Data)
	}
	est, err := s.rpcQuantity(ctx, c.Key, "eth_estimateGas", estReq)
	if err != nil {
		return fail(err)
	}
	if !est.IsUint64() || est.Uint64() > 1_000_000 {
		return fail(errors.New("gas estimate is out of range"))
	}
	gas := est.Uint64() + est.Uint64()/5
	if !nonce.IsUint64() {
		return fail(errors.New("nonce is out of range"))
	}
	tx := &evm.Tx{
		ChainID: new(big.Int).SetUint64(c.ID), Nonce: nonce.Uint64(),
		MaxPriorityFeePerGas: tip, MaxFeePerGas: maxFee, Gas: gas, To: &to, Value: value, Data: call.Data,
	}
	if err := tx.Validate(); err != nil {
		return fail(err)
	}
	balance, err := s.rpcQuantity(ctx, c.Key, "eth_getBalance", from, "latest")
	if err != nil {
		return fail(err)
	}
	cost := new(big.Int).Add(value, new(big.Int).Mul(maxFee, new(big.Int).SetUint64(gas)))
	if balance.Cmp(cost) < 0 {
		r := jsonResponse(400, map[string]any{"error": map[string]string{
			"code": "insufficient_funds", "message": "The wallet does not hold enough to send this and pay the network fee.",
		}, "balance": FormatUnits(balance), "needed": FormatUnits(cost)})
		return nil, &r
	}
	return tx, nil
}
