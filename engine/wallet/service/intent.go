package service

import (
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"sort"
	"strings"

	"github.com/kingsauth/kingsauth/engine/wallet/evm"
	"github.com/kingsauth/kingsauth/engine/wallet/safe"
)

// What a wallet may send: the chain's native coin, tokens on the app's
// list, and calls to contracts on the app's list, each to the functions
// listed for it. Everything else is refused.

// TokenConfig is one ERC-20 token the app allows, by symbol.
type TokenConfig struct {
	Address  string `json:"address"`
	Decimals int    `json:"decimals"`
	// PerTransactionLimit, in token units: sending more needs a fresh
	// step-up. Defaults to a tenth of DailyLimit.
	PerTransactionLimit string `json:"perTransactionLimit"`
	// DailyLimit, in token units: the most one wallet sends in any 24
	// hours. Required.
	DailyLimit string `json:"dailyLimit"`
}

// ContractConfig is one contract the app allows calls to, by name.
type ContractConfig struct {
	Address string `json:"address"`
	// Functions are the signatures that may be called, such as
	// "mint(address,uint256)".
	Functions []string `json:"functions"`
	// Confirm asks for a fresh step-up before every call. Default true.
	Confirm *bool `json:"confirm"`
}

type token struct {
	Symbol   string   `json:"symbol"`
	Address  [20]byte `json:"-"`
	Decimals int      `json:"decimals"`
	perTx    *big.Int
	daily    *big.Int
}

type contract struct {
	Name      string
	Address   [20]byte
	Functions map[string]evm.Function // by signature
	Confirm   bool
}

// assets is what one chain allows.
type assets struct {
	tokens    map[string]*token
	contracts map[string]*contract
}

func validSymbol(s string) bool {
	if s == "" || len(s) > 16 {
		return false
	}
	for _, c := range s {
		if !(c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '.' || c == '-' || c == '_') {
			return false
		}
	}
	return true
}

func parseAssets(chain string, cc ChainConfig) (*assets, error) {
	a := &assets{tokens: map[string]*token{}, contracts: map[string]*contract{}}
	field := "wallets.chains." + chain
	seen := map[[20]byte]string{}
	for sym, tc := range cc.Tokens {
		f := field + ".tokens." + sym
		if !validSymbol(sym) {
			return nil, &ConfigError{f, "Name tokens by their symbol, such as USDC: letters, digits, \".\", \"-\" and \"_\"."}
		}
		addr, err := evm.ParseAddress(tc.Address)
		if err != nil || addr == ([20]byte{}) {
			return nil, &ConfigError{f + ".address", "Give the token contract's address on this chain."}
		}
		if tc.Decimals < 0 || tc.Decimals > 36 {
			return nil, &ConfigError{f + ".decimals", "Give the token's decimals, such as 6 for USDC or 18 for most tokens."}
		}
		daily, err := ParseAmount(tc.DailyLimit, tc.Decimals)
		if err != nil || daily.Sign() <= 0 {
			return nil, &ConfigError{f + ".dailyLimit", "Give the most one wallet may send in a day, in token units, such as \"100\"."}
		}
		perTx := new(big.Int).Quo(daily, big.NewInt(10))
		if tc.PerTransactionLimit != "" {
			if perTx, err = ParseAmount(tc.PerTransactionLimit, tc.Decimals); err != nil || perTx.Sign() <= 0 || perTx.Cmp(daily) > 0 {
				return nil, &ConfigError{f + ".perTransactionLimit", "Give an amount in token units, no more than the daily limit."}
			}
		}
		if other, dup := seen[addr]; dup {
			return nil, &ConfigError{f + ".address", "The same address is listed as " + other + "."}
		}
		seen[addr] = sym
		a.tokens[sym] = &token{Symbol: sym, Address: addr, Decimals: tc.Decimals, perTx: perTx, daily: daily}
	}
	for name, ct := range cc.Contracts {
		f := field + ".contracts." + name
		if !validSymbol(name) {
			return nil, &ConfigError{f, "Name contracts with letters, digits, \".\", \"-\" and \"_\"."}
		}
		addr, err := evm.ParseAddress(ct.Address)
		if err != nil || addr == ([20]byte{}) {
			return nil, &ConfigError{f + ".address", "Give the contract's address on this chain."}
		}
		if safe.Reserved(addr) {
			return nil, &ConfigError{f + ".address", "This is one of the contracts that run smart accounts. Apps may not call it: a call could change who controls an account."}
		}
		if len(ct.Functions) == 0 || len(ct.Functions) > 50 {
			return nil, &ConfigError{f + ".functions", "List 1 to 50 functions that may be called, such as \"mint(address,uint256)\"."}
		}
		c := &contract{Name: name, Address: addr, Functions: map[string]evm.Function{}, Confirm: ct.Confirm == nil || *ct.Confirm}
		for _, sig := range ct.Functions {
			fn, err := evm.ParseFunction(sig)
			if err != nil || fn.Signature() != sig {
				return nil, &ConfigError{f + ".functions", fmt.Sprintf("%q is not a function signature such as \"mint(address,uint256)\" (no spaces or argument names).", sig)}
			}
			c.Functions[sig] = fn
		}
		if other, dup := seen[addr]; dup {
			return nil, &ConfigError{f + ".address", "The same address is listed as " + other + ". Tokens are sent with token, not as contract calls."}
		}
		seen[addr] = name
		a.contracts[name] = c
	}
	return a, nil
}

// Intent is what the person asked to send. The server builds what is
// signed from it, and the client builds the same thing again from what it
// asked for, so a server cannot have something else signed.
type Intent struct {
	// Kind is "native", "token" or "call".
	Kind string `json:"kind"`
	// To is the recipient (native, token) or the contract (call).
	To string `json:"to"`
	// Value is native units text ("0.01"), for native sends and calls.
	Value string `json:"value,omitempty"`
	// Token is the token being sent, as the app lists it.
	Token *TokenRef `json:"token,omitempty"`
	// Amount is token units text ("12.5").
	Amount string `json:"amount,omitempty"`
	// Function and Args are the call, for kind "call".
	Function string            `json:"function,omitempty"`
	Args     []json.RawMessage `json:"args,omitempty"`
}

// TokenRef names a token by its symbol, address and decimals.
type TokenRef struct {
	Symbol   string `json:"symbol"`
	Address  string `json:"address"`
	Decimals int    `json:"decimals"`
}

// Call is one call the account makes.
type Call struct {
	To    [20]byte
	Value *big.Int
	Data  []byte
}

var erc20Transfer = evm.MustFunction("transfer(address,uint256)")
var erc20BalanceOf = evm.MustFunction("balanceOf(address)")

// Call turns an intent into the call the wallet makes. It is pure, so the
// server and the client get the same bytes.
func (in Intent) Call() (Call, error) {
	to, err := evm.ParseAddress(in.To)
	if err != nil || to == ([20]byte{}) {
		return Call{}, errors.New("invalid_address")
	}
	value := new(big.Int)
	if in.Value != "" {
		if value, err = ParseUnits(in.Value); err != nil {
			return Call{}, errors.New("invalid_amount")
		}
	}
	switch in.Kind {
	case "native":
		if value.Sign() <= 0 {
			return Call{}, errors.New("invalid_amount")
		}
		return Call{To: to, Value: value}, nil
	case "token":
		if in.Token == nil || value.Sign() != 0 {
			return Call{}, errors.New("bad_request")
		}
		tokenAddr, err := evm.ParseAddress(in.Token.Address)
		if err != nil || in.Token.Decimals < 0 || in.Token.Decimals > 36 {
			return Call{}, errors.New("bad_request")
		}
		amount, err := ParseAmount(in.Amount, in.Token.Decimals)
		if err != nil || amount.Sign() <= 0 || amount.BitLen() > 256 {
			return Call{}, errors.New("invalid_amount")
		}
		data, err := evm.EncodeCall(erc20Transfer, []json.RawMessage{evm.AddressWord(to), evm.UintWord(amount)})
		if err != nil {
			return Call{}, err
		}
		return Call{To: tokenAddr, Value: new(big.Int), Data: data}, nil
	case "call":
		fn, err := evm.ParseFunction(in.Function)
		if err != nil || fn.Signature() != in.Function {
			return Call{}, errors.New("function_not_allowed")
		}
		data, err := evm.EncodeCall(fn, in.Args)
		if err != nil {
			return Call{}, fmt.Errorf("invalid_arguments: %w", err)
		}
		return Call{To: to, Value: value, Data: data}, nil
	}
	return Call{}, errors.New("bad_request")
}

// tokensJSON and contractsJSON list what the app allows on a chain, for
// GET /wallets.
func (a *assets) tokensJSON() []map[string]any {
	out := []map[string]any{}
	for _, sym := range sortedKeys(a.tokens) {
		t := a.tokens[sym]
		out = append(out, map[string]any{
			"symbol": t.Symbol, "address": evm.ChecksumAddress(t.Address), "decimals": t.Decimals,
			"perTransactionLimit": FormatAmount(t.perTx, t.Decimals), "dailyLimit": FormatAmount(t.daily, t.Decimals),
		})
	}
	return out
}

func (a *assets) contractsJSON() []map[string]any {
	out := []map[string]any{}
	for _, name := range sortedKeys(a.contracts) {
		c := a.contracts[name]
		out = append(out, map[string]any{"name": name, "address": evm.ChecksumAddress(c.Address), "functions": sortedKeys(c.Functions), "confirm": c.Confirm})
	}
	return out
}

func sortedKeys[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

func (a *assets) tokenByAddress(addr string) *token {
	for _, t := range a.tokens {
		if strings.EqualFold(evm.ChecksumAddress(t.Address), addr) {
			return t
		}
	}
	return nil
}
