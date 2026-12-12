package service

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"strings"

	"github.com/kingsauth/kingsauth/engine/wallet/evm"
	"github.com/kingsauth/kingsauth/engine/wallet/safe"
)

// Pro features, for smart accounts, behind wallets.plan "pro": gas paid by
// the developer's own paymaster, fees paid in a listed token through it,
// and session keys (sessions.go).

// PaymasterConfig is a chain's paymaster: the developer's own ERC-7677
// paymaster service.
type PaymasterConfig struct {
	URL string `json:"url"`
	// Context goes to the paymaster as is, such as a sponsorship policy.
	Context map[string]any `json:"context"`
	// FeeToken, a symbol from the chain's tokens, pays fees in that token
	// through the paymaster instead of having them sponsored. The token
	// goes to the paymaster as context.token.
	FeeToken string `json:"feeToken"`
	// MaxFee, in FeeToken units, is the most one send's fee may cost: the
	// account approves the paymaster for this much in the same operation.
	MaxFee string `json:"maxFee"`
}

// SessionKeysConfig turns session keys on for a chain.
type SessionKeysConfig struct {
	Enabled bool `json:"enabled"`
	// MaxSeconds is the longest a session key may live. Default 7 days,
	// at most 30.
	MaxSeconds int `json:"maxSeconds"`
	// GasFloat, in native units, is what a new session key gets to pay
	// its own gas. Default "0.002".
	GasFloat string `json:"gasFloat"`
}

// FeeApproval is the token fee part of an operation: the account approves
// the paymaster for at most Amount of the token. The client shows it and
// checks the operation approves exactly that.
type FeeApproval struct {
	Token   TokenRef `json:"token"`
	Amount  string   `json:"amount"` // token units: the most the fee can be
	Spender string   `json:"spender"`
}

func (f *FeeApproval) call() (safe.Call, error) {
	tok, err := evm.ParseAddress(f.Token.Address)
	if err != nil {
		return safe.Call{}, err
	}
	sp, err := evm.ParseAddress(f.Spender)
	if err != nil {
		return safe.Call{}, err
	}
	amt, err := ParseAmount(f.Amount, f.Token.Decimals)
	if err != nil {
		return safe.Call{}, err
	}
	d, _ := evm.EncodeCall(erc20Approve, []json.RawMessage{evm.AddressWord(sp), evm.UintWord(amt)})
	return safe.Call{To: tok, Value: new(big.Int), Data: d}, nil
}

var erc20Approve = evm.MustFunction("approve(address,uint256)")

// proChain checks a chain's pro settings. a is the chain's allow-list.
func proChain(key string, c evm.Chain, cc ChainConfig, plan string, a *assets) error {
	if cc.Paymaster == nil && (cc.SessionKeys == nil || !cc.SessionKeys.Enabled) {
		return nil
	}
	if plan != "pro" {
		return &ConfigError{"wallets.plan", "Paymasters, fees in tokens and session keys are Pro features. Set wallets.plan to \"pro\"."}
	}
	if cc.Account != "safe" {
		return &ConfigError{"wallets.chains." + key + ".account", "Paymasters and session keys need smart accounts: set account to \"safe\"."}
	}
	if pm := cc.Paymaster; pm != nil {
		if !validRPC(pm.URL) {
			return &ConfigError{"wallets.chains." + key + ".paymaster.url", "Give your paymaster service's https address (ERC-7677)."}
		}
		if pm.FeeToken != "" {
			t := a.tokens[pm.FeeToken]
			if t == nil {
				return &ConfigError{"wallets.chains." + key + ".paymaster.feeToken", "The fee token must be one of this chain's tokens."}
			}
			if n, err := ParseAmount(pm.MaxFee, t.Decimals); err != nil || n.Sign() <= 0 {
				return &ConfigError{"wallets.chains." + key + ".paymaster.maxFee", "Give the most one send's fee may cost, in " + pm.FeeToken + " units, such as \"2\"."}
			}
		} else if pm.MaxFee != "" {
			return &ConfigError{"wallets.chains." + key + ".paymaster.maxFee", "maxFee goes with feeToken."}
		}
	}
	if sk := cc.SessionKeys; sk != nil && sk.Enabled {
		if _, ok := safe.AllowanceModules[c.ID]; !ok {
			return &ConfigError{"wallets.chains." + key + ".sessionKeys", "Session keys need Safe's AllowanceModule, which Safe has not deployed on this chain. See docs/wallets.md."}
		}
		if sk.MaxSeconds < 0 || sk.MaxSeconds > maxSessionSeconds {
			return &ConfigError{"wallets.chains." + key + ".sessionKeys.maxSeconds", "At most 30 days (2592000)."}
		}
		if sk.GasFloat != "" {
			if n, err := ParseUnits(sk.GasFloat); err != nil || n.Sign() <= 0 {
				return &ConfigError{"wallets.chains." + key + ".sessionKeys.gasFloat", "Give an amount in native units, such as \"0.002\"."}
			}
		}
	}
	return nil
}

// paymaster calls the chain's ERC-7677 paymaster service.
func (s *Service) paymaster(ctx context.Context, chain, method string, params ...any) (json.RawMessage, error) {
	pm := s.cfg.Chains[chain].Paymaster
	return s.jsonRPC(ctx, pm.URL, "paymaster", method, params...)
}

type paymasterAnswer struct {
	Paymaster                     string `json:"paymaster"`
	PaymasterData                 string `json:"paymasterData"`
	PaymasterVerificationGasLimit string `json:"paymasterVerificationGasLimit"`
	PaymasterPostOpGasLimit       string `json:"paymasterPostOpGasLimit"`
	IsFinal                       bool   `json:"isFinal"`
}

func (a *paymasterAnswer) apply(op *safe.UserOp) error {
	p, err := evm.ParseAddress(a.Paymaster)
	if err != nil {
		return errors.New("the paymaster gave no address")
	}
	if op.Paymaster != nil && *op.Paymaster != p {
		return errors.New("the paymaster changed its address between its two answers")
	}
	op.Paymaster = &p
	if op.PaymasterData, err = safeHex(a.PaymasterData); err != nil {
		return err
	}
	for _, g := range []struct {
		dst **big.Int
		s   string
	}{{&op.PaymasterVerificationGasLimit, a.PaymasterVerificationGasLimit}, {&op.PaymasterPostOpGasLimit, a.PaymasterPostOpGasLimit}} {
		if g.s == "" {
			continue
		}
		n, err := parseQuantity(g.s)
		if err != nil || n.Cmp(big.NewInt(maxOpGas)) > 0 {
			return errors.New("the paymaster's gas limit is out of range")
		}
		*g.dst = n
	}
	if op.PaymasterVerificationGasLimit == nil {
		op.PaymasterVerificationGasLimit = new(big.Int)
	}
	if op.PaymasterPostOpGasLimit == nil {
		op.PaymasterPostOpGasLimit = new(big.Int)
	}
	return nil
}

func safeHex(h string) ([]byte, error) {
	if h == "" || h == "0x" {
		return nil, nil
	}
	d, ok := strings.CutPrefix(h, "0x")
	if !ok || len(d) > 20000 {
		return nil, errors.New("bad paymaster data")
	}
	b, err := hex.DecodeString(d)
	if err != nil {
		return nil, errors.New("bad paymaster data")
	}
	return b, nil
}

// pmContext is what goes to the paymaster as context.
func (s *Service) pmContext(chain string) map[string]any {
	pm := s.cfg.Chains[chain].Paymaster
	out := map[string]any{}
	for k, v := range pm.Context {
		out[k] = v
	}
	if pm.FeeToken != "" {
		out["token"] = evm.ChecksumAddress(s.assets[chain].tokens[pm.FeeToken].Address)
	}
	return out
}

// usePaymaster asks the paymaster for its stub data, adds the token fee
// approval when fees are paid in a token, and returns the approval. calls
// are the operation's own calls.
func (s *Service) usePaymaster(ctx context.Context, c evm.Chain, op *safe.UserOp, calls []safe.Call) (fee *FeeApproval, final bool, err error) {
	pm := s.cfg.Chains[c.Key].Paymaster
	chainHex := fmt.Sprintf("0x%x", c.ID)
	raw, err := s.paymaster(ctx, c.Key, "pm_getPaymasterStubData", op.ToJSON(), evm.ChecksumAddress(safe.EntryPoint), chainHex, s.pmContext(c.Key))
	if err != nil {
		return nil, false, err
	}
	var stub paymasterAnswer
	if json.Unmarshal(raw, &stub) != nil {
		return nil, false, &bundlerError{"pm_getPaymasterStubData", "the paymaster's answer could not be read"}
	}
	if err := stub.apply(op); err != nil {
		return nil, false, &bundlerError{"pm_getPaymasterStubData", err.Error()}
	}
	if pm.FeeToken == "" {
		return nil, stub.IsFinal, nil
	}
	t := s.assets[c.Key].tokens[pm.FeeToken]
	fee = &FeeApproval{
		Token:  TokenRef{Symbol: t.Symbol, Address: evm.ChecksumAddress(t.Address), Decimals: t.Decimals},
		Amount: pm.MaxFee, Spender: evm.ChecksumAddress(*op.Paymaster),
	}
	approve, err := fee.call()
	if err != nil {
		return nil, false, err
	}
	if op.CallData, err = safe.CallData(append([]safe.Call{approve}, calls...)); err != nil {
		return nil, false, err
	}
	return fee, stub.IsFinal, nil
}

// finishPaymaster asks for the final paymaster data once gas is known.
func (s *Service) finishPaymaster(ctx context.Context, c evm.Chain, op *safe.UserOp) error {
	raw, err := s.paymaster(ctx, c.Key, "pm_getPaymasterData", op.ToJSON(), evm.ChecksumAddress(safe.EntryPoint), fmt.Sprintf("0x%x", c.ID), s.pmContext(c.Key))
	if err != nil {
		return err
	}
	var fin paymasterAnswer
	if json.Unmarshal(raw, &fin) != nil {
		return &bundlerError{"pm_getPaymasterData", "the paymaster's answer could not be read"}
	}
	if err := fin.apply(op); err != nil {
		return &bundlerError{"pm_getPaymasterData", err.Error()}
	}
	return nil
}
