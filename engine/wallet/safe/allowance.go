package safe

import (
	"encoding/json"
	"math/big"

	"github.com/kingsauth/kingsauth/engine/wallet/evm"
)

// Session keys use Safe's AllowanceModule v0.1.0, audited and deployed by
// Safe. A session key is a delegate of the account with an allowance per
// asset: at most an amount, optionally renewed every so many minutes. The
// delegate sends from the account by calling executeAllowanceTransfer
// itself; the module checks the caller is the delegate and the allowance.

// AllowanceModules lists the chains where Safe publishes the module, by
// chain id, among the chains KingsAuth supports.
var AllowanceModules = map[uint64][20]byte{
	11155111: addr("0xCFbFaC74C26F8647cBDb8c5caf80BB5b32E43134"), // Ethereum Sepolia
}

var (
	fnEnableModule    = evm.MustFunction("enableModule(address)")
	fnIsModuleEnabled = evm.MustFunction("isModuleEnabled(address)")
	fnAddDelegate     = evm.MustFunction("addDelegate(address)")
	fnRemoveDelegate  = evm.MustFunction("removeDelegate(address,bool)")
	fnSetAllowance    = evm.MustFunction("setAllowance(address,address,uint96,uint16,uint32)")
	fnAllowanceXfer   = evm.MustFunction("executeAllowanceTransfer(address,address,address,uint96,address,uint96,address,bytes)")
	fnTokenAllowance  = evm.MustFunction("getTokenAllowance(address,address,address)")
)

func num(n int64) json.RawMessage { return evm.UintWord(big.NewInt(n)) }

// EnableModuleCall is the account's call to itself that turns a module on.
func EnableModuleCall(account, module [20]byte) Call {
	d, _ := evm.EncodeCall(fnEnableModule, []json.RawMessage{evm.AddressWord(module)})
	return Call{To: account, Value: new(big.Int), Data: d}
}

// IsModuleEnabledCall reads whether a module is on.
func IsModuleEnabledCall(module [20]byte) []byte {
	d, _ := evm.EncodeCall(fnIsModuleEnabled, []json.RawMessage{evm.AddressWord(module)})
	return d
}

// Allowance is one session key's budget for one asset.
type Allowance struct {
	Delegate     [20]byte
	Token        [20]byte // zero for the native coin
	Amount       *big.Int // smallest unit, at most 2^96 - 1
	ResetMinutes uint16   // 0: a one-time budget
}

// SessionCalls are the calls that set a session key up: turn the module
// on (when it is not yet), add the delegate and give it its allowance,
// then send the delegate its gas float.
func SessionCalls(account, module [20]byte, enable bool, a Allowance, gasFloat *big.Int) []Call {
	var calls []Call
	if enable {
		calls = append(calls, EnableModuleCall(account, module))
	}
	add, _ := evm.EncodeCall(fnAddDelegate, []json.RawMessage{evm.AddressWord(a.Delegate)})
	set, _ := evm.EncodeCall(fnSetAllowance, []json.RawMessage{
		evm.AddressWord(a.Delegate), evm.AddressWord(a.Token), evm.UintWord(a.Amount), num(int64(a.ResetMinutes)), num(0),
	})
	calls = append(calls, Call{To: module, Value: new(big.Int), Data: add}, Call{To: module, Value: new(big.Int), Data: set})
	if gasFloat != nil && gasFloat.Sign() > 0 {
		calls = append(calls, Call{To: a.Delegate, Value: gasFloat})
	}
	return calls
}

// RemoveDelegateCall is the account's call that takes a session key off the
// module, with all its allowances: after it the key can send nothing,
// whoever holds it.
func RemoveDelegateCall(module, delegate [20]byte) Call {
	d, _ := evm.EncodeCall(fnRemoveDelegate, []json.RawMessage{evm.AddressWord(delegate), json.RawMessage("true")})
	return Call{To: module, Value: new(big.Int), Data: d}
}

// AllowanceTransfer is the delegate's own call that sends from the
// account. The signature is empty: the module takes the caller as the
// delegate. No payment: the delegate pays its own gas.
func AllowanceTransfer(account, token, to, delegate [20]byte, amount *big.Int) []byte {
	var zero [20]byte
	d, _ := evm.EncodeCall(fnAllowanceXfer, []json.RawMessage{
		evm.AddressWord(account), evm.AddressWord(token), evm.AddressWord(to), evm.UintWord(amount),
		evm.AddressWord(zero), num(0), evm.AddressWord(delegate), json.RawMessage(`"0x"`),
	})
	return d
}

// TokenAllowanceCall reads [amount, spent, resetTimeMin, lastResetMin,
// nonce] for a delegate and asset.
func TokenAllowanceCall(account, delegate, token [20]byte) []byte {
	d, _ := evm.EncodeCall(fnTokenAllowance, []json.RawMessage{evm.AddressWord(account), evm.AddressWord(delegate), evm.AddressWord(token)})
	return d
}

// MaxAllowance is the largest amount the module holds (uint96).
var MaxAllowance = new(big.Int).Sub(new(big.Int).Lsh(big.NewInt(1), 96), big.NewInt(1))
